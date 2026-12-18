// Loads Brave's adblock-rust engine (WASM) and manages filter lists the way
// brave-core's AdBlockService / component providers do:
//   * list catalog = Brave's list_catalog.json
//   * lists with `first_party_protections` go to the default engine, the rest
//     (regional lists, cookie notices, custom filters, ...) to the additional one
//   * the regional list for the browser language is enabled automatically
//   * compiled engines are cached (like Brave's DAT cache) for fast startup
import init, { EngineBuilder, Shields, registrable_domain as wasmDomain, same_site as wasmSameSite } from '../engine/shields_engine.js'
import { settings } from './settings.js'
import { PopupFilters } from './popups.js'

// Lists that only make sense in Brave for iOS
const SKIP_LISTS = new Set(['9F38E77A-64AA-4C5F-AF37-727CAE1266FF'])
const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000

// --- tiny IndexedDB key/value store ---------------------------------------
const db = new Promise((resolve, reject) => {
  const req = indexedDB.open('shields', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('kv')
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})
async function idb (mode, fn) {
  const d = await db
  return new Promise((resolve, reject) => {
    const tx = d.transaction('kv', mode)
    const r = fn(tx.objectStore('kv'))
    tx.oncomplete = () => resolve(r?.result)
    tx.onerror = () => reject(tx.error)
  })
}
const kvGet = (k) => idb('readonly', (s) => s.get(k))
const kvSet = (k, v) => idb('readwrite', (s) => s.put(v, k))

async function hashString (s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// adblock-rust ignores `$popup`; keep those lines for the popup blocker
const POPUP_LINE = /\$(?:[^$]*,)?(?:popup|all)(?:,|$)/
function popupLines (text) {
  let out = ''
  for (const line of text.split('\n')) if (line.includes('popup') || line.includes('$all')) { if (POPUP_LINE.test(line)) out += line + '\n' }
  return out
}

async function fetchText (path) {
  const r = await fetch(chrome.runtime.getURL(path))
  if (!r.ok) throw new Error(`${path}: ${r.status}`)
  return r.text()
}

class EngineManager {
  constructor () {
    this.shields = null
    this.catalog = []
    this.ready = false
    const mode = typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.().manifest_version === 3 ? 'mv3' : 'mv2'
    this.status = { state: 'loading', mode, builtAt: 0, lists: 0, error: null }
    this.listeners = []
    this.popupFilters = new PopupFilters()
  }

  etld1 (url) { return this.wasmLoaded ? wasmDomain(url) : '' }
  sameSite (a, b) { return this.wasmLoaded ? wasmSameSite(a, b) : false }

  async init () {
    await init({ module_or_path: chrome.runtime.getURL('engine/shields_engine_bg.wasm') })
    this.wasmLoaded = true
    this.catalog = JSON.parse(await fetchText('data/list_catalog.json'))
      .filter((e) => !SKIP_LISTS.has(e.uuid))
    this.resourcesJson = await fetchText('data/resources.json')
    // lists that were enabled in the Brave install the data was imported from
    try { this.braveEnabled = new Set(JSON.parse(await fetchText('data/lists/index.json'))) } catch { this.braveEnabled = new Set() }
    await this.load()
  }

  uiLanguage () {
    return (chrome.i18n.getUILanguage() || navigator.language || 'en').slice(0, 2).toLowerCase()
  }

  isEnabled (entry) {
    const o = settings.global.lists[entry.uuid]
    if (typeof o === 'boolean') return o
    if (entry.default_enabled) return true
    if (this.braveEnabled.has(entry.uuid)) return true // enabled in the user's Brave
    if (settings.global.autoRegionalLists && (entry.langs || []).includes(this.uiLanguage())) return true
    return false
  }

  enabledLists () {
    return this.catalog.filter((e) => this.isEnabled(e))
  }

  // Newest text for a list: downloaded update > bundled copy from Brave > download now
  async listText (entry) {
    const cached = await kvGet('list:' + entry.uuid)
    if (cached) return cached.text
    try {
      return await fetchText(`data/lists/${entry.uuid}.txt`)
    } catch {
      const text = await this.download(entry)
      await kvSet('list:' + entry.uuid, { text, at: Date.now() })
      return text
    }
  }

  async download (entry) {
    const parts = []
    for (const src of entry.sources || []) {
      const r = await fetch(src.url, { cache: 'no-store' })
      if (!r.ok) throw new Error(`${src.url}: HTTP ${r.status}`)
      parts.push(await r.text())
    }
    return parts.join('\n')
  }

  async configKey (lists) {
    const versions = []
    for (const e of lists) {
      const c = await kvGet('list:' + e.uuid)
      versions.push(e.uuid + '@' + (c ? c.at : 'bundled'))
    }
    return hashString(chrome.runtime.getManifest().version + '|' + versions.join(',') + '|' + settings.global.customFilters)
  }

  async load ({ force = false } = {}) {
    this.status = { ...this.status, state: 'loading', error: null }
    this.emit()
    try {
      const lists = this.enabledLists()
      const key = await this.configKey(lists)
      let shields = null
      let popupText = ''
      if (!force) {
        const cache = await kvGet('engine')
        if (cache && cache.key === key) {
          try { shields = Shields.deserialize(cache.default, cache.additional); popupText = cache.popup || '' } catch (e) { console.warn('engine cache unusable', e) }
        }
      }
      if (!shields) {
        const t = performance.now()
        const d = new EngineBuilder()
        const a = new EngineBuilder()
        for (const e of lists) {
          let text
          try { text = await this.listText(e) } catch (err) { console.warn('list unavailable', e.title, err); continue }
          ;(e.first_party_protections ? d : a).add_list(text, e.permission_mask || 0)
          popupText += popupLines(text)
        }
        if (settings.global.customFilters.trim()) {
          a.add_list(settings.global.customFilters, 0)
          popupText += popupLines(settings.global.customFilters)
        }
        shields = new Shields(d, a)
        await kvSet('engine', { key, default: shields.serialize_default(), additional: shields.serialize_additional(), popup: popupText })
        console.log(`Shields engine built in ${Math.round(performance.now() - t)} ms from ${lists.length} lists`)
      }
      shields.use_resources(this.resourcesJson)
      const pf = new PopupFilters()
      pf.addList(popupText)
      this.popupFilters = pf
      if (this.shields) this.shields.free()
      this.shields = shields
      this.ready = true
      this.status = { ...this.status, state: 'ready', builtAt: Date.now(), lists: lists.length, error: null }
    } catch (e) {
      console.error(e)
      this.status = { ...this.status, state: this.ready ? 'ready' : 'error', error: String(e) }
    }
    this.emit()
  }

  // Download every enabled list from its sources (Brave's component updater)
  async updateLists () {
    const lists = this.enabledLists()
    const errors = []
    let changed = 0
    for (const e of lists) {
      if (!e.sources || !e.sources.length) continue
      try {
        const text = await this.download(e)
        const prev = await kvGet('list:' + e.uuid)
        if (!prev || prev.text !== text) {
          await kvSet('list:' + e.uuid, { text, at: Date.now() })
          changed++
        }
      } catch (err) {
        errors.push(`${e.title}: ${err.message}`)
      }
    }
    await settings.setGlobal({ lastListUpdate: Date.now() })
    if (changed) await this.load()
    return { changed, errors }
  }

  maybeScheduleUpdate () {
    chrome.alarms.create('update-lists', { periodInMinutes: 60 })
  }

  async onAlarm () {
    if (Date.now() - (settings.global.lastListUpdate || 0) > UPDATE_INTERVAL_MS) {
      await this.updateLists()
    }
  }

  onChange (fn) { this.listeners.push(fn) }
  emit () { for (const fn of this.listeners) { try { fn(this.status) } catch {} } }
}

export const engine = new EngineManager()
