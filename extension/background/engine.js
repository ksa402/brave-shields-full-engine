// Loads Brave's adblock-rust engine (WASM) and manages filter lists the way
// brave-core's AdBlockService / component providers do:
//   * list catalog = Brave's list_catalog.json
//   * lists with `first_party_protections` go to the default engine, the rest
//     (regional lists, cookie notices, custom filters, ...) to the additional one
//   * the regional list for the browser language is enabled automatically
//   * compiled engines are cached (like Brave's DAT cache) for fast startup
import { FIREFOX } from '../shared/firefox.js'
import init, { EngineBuilder, Shields, registrable_domain as wasmDomain, same_site as wasmSameSite } from '../engine/shields_engine.js'
import { settings, listsDue } from './settings.js'
import { PopupFilters, withoutSlowRules } from './popups.js'
import { PLUS } from '../shared/edition.js'
import { PACKAGE } from '../shared/package.js'
import { htmlLines, HtmlRules } from './htmlfilter.js'
import { EXTRA_LISTS, subscriptionEntry, downloadList, withPackagedScripts } from './lists.js'

// Lists that only make sense in Brave for iOS
const SKIP_LISTS = new Set(['9F38E77A-64AA-4C5F-AF37-727CAE1266FF'])

// Plus: hidden on YouTube in standard mode too. Brave's lists have rules for both, but
// Brave only uses rules with :has() or :has-text() in aggressive mode.
export const PLUS_RULES = [
  // The message it shows to ad blockers. Brave's rule hides every message in that box.
  'www.youtube.com##snackbar-view-model:has-text(Experiencing interruptions?)',
  // Sponsored videos and links between the videos on the home page
  'www.youtube.com##ytd-rich-item-renderer:has(ytd-ad-slot-renderer)',
  'm.youtube.com##ytm-rich-item-renderer:has(ad-slot-renderer)'
].join('\n') + '\n'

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

// Brave's rule files, refreshed from the same repositories Brave builds its
// components from. `check` rejects anything that doesn't have the right shape.
const LISTS_REPO = 'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/'
const RES_REPO = 'https://raw.githubusercontent.com/brave/adblock-resources/master/'
// uBlock Origin's trusted-* scriptlets can write cookies or rewrite responses. The
// resource file doesn't mark them, so any list could use them: require the
// permission Brave's catalog gives to its own lists (permission_mask 1).
// The same for templates: the engine puts a list's words into their code as they are.
const isTemplate = (r) => { try { return /\{\{\d+\}\}/.test(atob(r.content)) } catch { return true } }
export function markTrusted (json) {
  return JSON.stringify(JSON.parse(json).map((r) => [r.name, ...(r.aliases || [])].some((n) => /^trusted[-_]/.test(n)) || isTemplate(r) ? { ...r, permission: (r.permission || 0) | 1 } : r))
}

export function mergeResources (base, overlay) {
  const all = new Map(base.map((r) => [r.name, r]))
  for (const r of overlay) all.set(r.name, r)
  return [...all.values()]
}
const isRuleArray = (t) => { const j = JSON.parse(t); return Array.isArray(j) && j.length > 0 && j.every((r) => Array.isArray(r.include)) }
const BRAVE_DATA = {
  'debounce.json': { url: LISTS_REPO + 'debounce.json', check: isRuleArray },
  'query-filter.json': { url: LISTS_REPO + 'query-filter.json', check: isRuleArray },
  'clean-urls.json': { url: LISTS_REPO + 'clean-urls.json', check: isRuleArray },
  'webcompat-exceptions.json': { url: LISTS_REPO + 'webcompat-exceptions.json', check: isRuleArray },
  'https-upgrade-exceptions-list.txt': { url: LISTS_REPO + 'https-upgrade-exceptions-list.txt', check: (t) => t.length > 0 && !t.includes('<') },
  'list_catalog.json': { url: RES_REPO + 'filter_lists/list_catalog.json', check: (t) => { const j = JSON.parse(t); return Array.isArray(j) && j.length > 20 && j.every((e) => e.uuid && Array.isArray(e.sources)) } },
  // Scriptlets are code. Chrome (MV3) and Mozilla only allow code from inside the
  // package, so only Chromium's MV2 package updates them. This file holds Brave's own scriptlets; the rest (from uBlock Origin)
  // comes with the package, so the download is laid over it.
  'resources.json': {
    url: RES_REPO + 'dist/resources.json',
    mv2Only: true,
    check: (t) => { const j = JSON.parse(t); return Array.isArray(j) && j.length > 20 && j.every((r) => r.name && typeof r.content === 'string') },
    merge: (packaged, t) => JSON.stringify(mergeResources(JSON.parse(packaged), JSON.parse(t)))
  }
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
    this.mode = chrome.runtime.getManifest().manifest_version === 3 ? 'mv3' : 'mv2'
    this.status = { state: 'loading', mode: this.mode, builtAt: 0, lists: 0, error: null, missing: [] }
    this.listeners = []
    this.popupFilters = new PopupFilters()
    this.htmlRules = new HtmlRules()
    this.queue = Promise.resolve()
  }

  etld1 (url) { return this.wasmLoaded ? wasmDomain(url) : '' }
  sameSite (a, b) { return this.wasmLoaded ? wasmSameSite(a, b) : false }

  async prepare () {
    await init({ module_or_path: chrome.runtime.getURL('engine/shields_engine_bg.wasm') })
    this.wasmLoaded = true
    // lists that were enabled in the Brave install the data was imported from
    try { this.braveEnabled = new Set(JSON.parse(await fetchText('data/lists/index.json'))) } catch { this.braveEnabled = new Set() }
    await this.loadCatalog()
  }

  async init () {
    await this.prepare()
    await this.load()
  }

  // Downloaded Brave data file > the copy in the package
  async dataText (name) {
    const version = chrome.runtime.getManifest().version
    const c = await kvGet('data:' + name)
    // a newer extension package may carry newer data than an old download
    if (c && c.version === version) return c.text
    return fetchText('data/' + name)
  }

  async loadCatalog () {
    this.resourcesJson = markTrusted(await this.dataText('resources.json'))
    const brave = JSON.parse(await this.dataText('list_catalog.json')).filter((e) => !SKIP_LISTS.has(e.uuid))
    this.braveCatalog = brave.map((e) => ({ ...e, group: (e.langs || []).length ? 'regional' : 'brave' }))
    this.refreshCatalog()
  }

  refreshCatalog () {
    this.catalog = [...this.braveCatalog, ...(PLUS ? EXTRA_LISTS : []), ...settings.global.subscriptions.map(subscriptionEntry)]
  }

  // The browser's own language and the ones it asks sites for
  languages () {
    return new Set([chrome.i18n.getUILanguage(), ...(navigator.languages || [])].filter(Boolean).map((l) => l.slice(0, 2).toLowerCase()))
  }

  isEnabled (entry) {
    const o = settings.global.lists[entry.uuid]
    if (typeof o === 'boolean') return o
    if (entry.default_enabled) return true
    // regional lists follow the user's languages, not the Brave the data came from
    if ((entry.langs || []).length) return settings.global.autoRegionalLists && entry.langs.some((l) => this.languages().has(l))
    return this.braveEnabled.has(entry.uuid)
  }

  enabledLists () {
    return this.catalog.filter((e) => this.isEnabled(e))
  }

  bundledText (entry) { return fetchText(`data/lists/${entry.uuid}.txt`) }

  // { text, updated }: downloaded update > bundled copy from Brave > download now
  async listInfo (entry) {
    const cached = await kvGet('list:' + entry.uuid)
    if (cached) return { text: cached.text, updated: true }
    if (entry.group === 'brave' || entry.group === 'regional') {
      try { return { text: await this.bundledText(entry), updated: false } } catch {}
    }
    const text = await this.download(entry)
    await kvSet('list:' + entry.uuid, { text, at: Date.now() })
    return { text, updated: true }
  }

  async listText (entry) { return (await this.listInfo(entry)).text }

  async download (entry) {
    if (!(entry.sources || []).length) throw new Error(`${entry.title}: no source`)
    const text = (await Promise.all(entry.sources.map((src) => downloadList(src.url)))).join('\n')
    if (PACKAGE !== 'plus-chromium-store') return text
    return withPackagedScripts(text, await this.bundledText(entry).catch(() => ''))
  }

  load (opts) {
    this.queue = this.queue.then(() => this._load(opts))
    return this.queue
  }

  // One engine: restored from cache, or compiled when its lists changed
  async part (name, lists, custom, force) {
    const versions = []
    for (const e of lists) versions.push(e.uuid + '@' + ((await kvGet('list:' + e.uuid))?.at || 'bundled'))
    const key = await hashString([chrome.runtime.getManifest().version, ...versions, custom].join('|'))
    if (!force) {
      const cache = await kvGet('engine:' + name)
      if (cache && cache.key === key) return { ...cache, missing: [] }
    }
    const builder = new EngineBuilder()
    const missing = []
    let popup = ''
    let html = ''
    const wantsHtml = PLUS && this.mode === 'mv2'
    const texts = await Promise.all(lists.map((e) => this.listText(e).catch((err) => {
      console.warn('list unavailable:', e.title, err.message)
      missing.push(e.title)
      return null
    })))
    texts.forEach((text, i) => {
      if (text === null) return
      builder.add_list(text, lists[i].permission_mask || 0)
      const lines = popupLines(text)
      if (wantsHtml) html += htmlLines(text)
      popup += ['brave', 'regional'].includes(lists[i].group) ? lines : withoutSlowRules(lines) + '\n'
    })
    if (custom.trim()) { builder.add_list(custom, 0); popup += withoutSlowRules(popupLines(custom)) + '\n'; if (wantsHtml) html += htmlLines(custom) }
    const built = { key, dat: builder.build(), popup, html }
    // don't cache an engine with holes: the next load retries the missing lists
    if (!missing.length) await kvSet('engine:' + name, built)
    return { ...built, missing }
  }

  async _load ({ force = false } = {}) {
    this.status = { ...this.status, state: 'loading', error: null }
    this.emit()
    try {
      this.refreshCatalog()
      const lists = this.enabledLists()
      const d = await this.part('default', lists.filter((e) => e.first_party_protections), '', force)
      const a = await this.part('additional', lists.filter((e) => !e.first_party_protections), (PLUS ? PLUS_RULES : '') + settings.global.customFilters, force)
      let shields
      try {
        shields = Shields.deserialize(d.dat, a.dat)
      } catch (e) {
        if (force) throw e
        console.warn('engine cache unusable, rebuilding', e)
        return this._load({ force: true })
      }
      shields.use_resources(this.resourcesJson)
      const pf = new PopupFilters()
      pf.addList(d.popup + a.popup)
      this.htmlRules = new HtmlRules((d.html || '') + (a.html || ''))
      const old = this.shields
      this.popupFilters = pf
      this.shields = shields
      if (old) old.free()
      this.ready = true
      const missing = [...d.missing, ...a.missing]
      this.status = { ...this.status, state: 'ready', builtAt: Date.now(), lists: lists.length - missing.length, error: null, missing }
    } catch (e) {
      console.error(e)
      this.status = { ...this.status, state: this.ready ? 'ready' : 'error', error: String(e) }
    }
    this.emit()
  }

  // For the request log, in the log's own page: engines that remember the text of every
  // rule, to name the one that decided. They take much memory, which is free again when
  // that page closes. Returns (url, type, source, aggressive) => { rule, list, exception }
  async explainer () {
    await this.prepare()
    const parts = [new EngineBuilder(true), new EngineBuilder(true)]
    const texts = []
    await Promise.all(this.enabledLists().map(async (e) => {
      const text = await this.listText(e).catch(() => null)
      if (text === null) return
      parts[e.first_party_protections ? 0 : 1].add_list(text, e.permission_mask || 0)
      texts.push([e.title, text])
    }))
    texts.unshift([null, settings.global.customFilters])
    parts[1].add_list(settings.global.customFilters, 0)
    const shields = new Shields(...parts)
    const known = new Map()
    const listOf = (rule) => {
      if (!known.has(rule)) known.set(rule, texts.find(([, text]) => { for (let i = -1; (i = text.indexOf(rule, i + 1)) >= 0;) if ((!i || text[i - 1] === '\n') && /^\s*(\n|$)/.test(text.slice(i + rule.length, i + rule.length + 3))) return true; return false }))
      const found = known.get(rule)
      return found && { title: found[0], own: found[0] === null }
    }
    return (...ask) => {
      const [url, type, source, aggressive] = ask
      const r = JSON.parse(shields.should_start_request(url, type, source, 'GET', aggressive))
      const rule = r.has_exception && !r.important ? r.exception : r.filter
      return rule ? { rule, list: listOf(rule), exception: rule === r.exception } : null
    }
  }

  // Brave's rule files. Returns how many changed.
  async updateBraveData (errors) {
    let changed = 0
    const version = chrome.runtime.getManifest().version
    await Promise.all(Object.entries(BRAVE_DATA).map(async ([name, f]) => {
      if (f.mv2Only && (this.mode !== 'mv2' || FIREFOX)) return
      try {
        const r = await fetch(f.url, { cache: 'no-cache', credentials: 'omit' })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        let text = await r.text()
        if (!f.check(text)) throw new Error('unexpected format')
        if (f.merge) text = f.merge(await fetchText('data/' + name), text)
        if (text !== await this.dataText(name)) {
          await kvSet('data:' + name, { text, version, at: Date.now() })
          changed++
        }
      } catch (err) { errors.push(`${name}: ${err.message}`) }
    }))
    if (changed) await this.loadCatalog()
    return changed
  }

  // Brave's component updater: rule files, then every enabled list
  async updateLists () {
    const errors = []
    const data = await this.updateBraveData(errors)
    const lists = this.enabledLists().filter((e) => (e.sources || []).length)
    let changed = 0
    await Promise.all(lists.map(async (e) => {
      try {
        const text = await this.download(e)
        const prev = await this.listText(e).catch(() => '')
        // a list that suddenly loses most of its rules is a broken download
        if (prev.length > 50000 && text.length < prev.length / 3) throw new Error('the new version is suspiciously small')
        if (prev !== text) { await kvSet('list:' + e.uuid, { text, at: Date.now() }); changed++ }
      } catch (err) { errors.push(`${e.title}: ${err.message}`) }
    }))
    if (lists.length && errors.length < lists.length) await settings.setGlobal({ lastListUpdate: Date.now() })
    if (changed || data) await this.load()
    return { changed: changed + data, errors }
  }

  maybeScheduleUpdate () {
    chrome.alarms.create('update-lists', { periodInMinutes: 60, delayInMinutes: 2 })
  }

  // Returns true when something was reloaded
  async onAlarm () {
    if (listsDue(settings.global)) {
      return (await this.updateLists()).changed > 0
    }
    if (this.status.missing.length) { await this.load(); return true }
    return false
  }

  onChange (fn) { this.listeners.push(fn) }
  emit () { for (const fn of this.listeners) { try { fn(this.status) } catch {} } }
}

export const engine = new EngineManager()
