// Manifest V3 Service Worker for regular Google Chrome.
//
// Runs Brave's real adblock-rust engine (WASM, restored from IndexedDB in ~25 ms)
// alongside Chrome Declarative Net Request (DNR):
//   - Network ads/trackers, $redirect, $csp, $removeparam, privacy headers,
//     query filtering & HTTPS upgrades  -> DNR (dnr.js)
//   - Cosmetic filtering, procedural filters, scriptlets, domain blocking,
//     popup ad-domain checks            -> adblock-rust WASM
//   - Fingerprinting protection (farbling) & GPC -> chrome.scripting (MAIN world, bypasses CSP)
//   - Twitch video ad blocking (vaft)   -> registered MAIN-world script at document_start
//   - Popups / popunders / tab-unders   -> PopupBlocker + webNavigation
//   - Debouncing, HTTPS fallback, Forget-on-close, Script/Cookie contentSettings
import { engine } from './engine.js'
import { settings } from './settings.js'
import { Debouncer } from './debounce.js'
import { PatternSet, toURL } from './urlpattern.js'
import { PopupBlocker } from './popups.js'
import { DnrManager } from './dnr.js'
import { pageProtections } from '../shared/farbling.js'
import { shouldBlockTwitchAds, TWITCH_SDA_CSS } from '../shared/twitch.js'

// ---------------------------------------------------------------- state ---
const tabs = new Map() //            tabId -> { url, host, site, stats, blocked: [] }
const upgraded = new Map() //        tabId -> { httpUrl, httpsUrl, mode }
const httpAllowed = new Set() //     hosts allowed over HTTP this session
const proceedAllowed = new Set() //  hosts the user chose to visit despite domain block
let debouncer = null
let webcompat = []
let httpsExceptions = new Set()
let readyPromise = null

const dnr = new DnrManager({ settings, engine })

function tabState (tabId) {
  let t = tabs.get(tabId)
  if (!t) {
    t = { url: '', host: '', site: '', stats: newStats(), blocked: [] }
    tabs.set(tabId, t)
  }
  return t
}
function newStats () { return { ads: 0, popups: 0, scripts: 0, fingerprinting: 0, httpsUpgrades: 0, redirects: 0 } }
function hostOf (url) { try { return new URL(url).hostname } catch { return '' } }
const etld1 = (url) => engine.etld1(url)
const sameSite = (a, b) => engine.sameSite(a, b)

function isLocalHost (host) {
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':') || !host.includes('.') || host.endsWith('.onion')
}

// ------------------------------------------------------ session state ---
// Persisted in chrome.storage.session so farbling tokens and session allowances
// remain stable across MV3 service worker restarts, and reset on browser close.
let hmacKey = null
const tokenCache = new Map()
async function getSessionKey () {
  const stored = await chrome.storage.session.get('sessionKey')
  if (Array.isArray(stored.sessionKey) && stored.sessionKey.length === 32) {
    return new Uint8Array(stored.sessionKey)
  }
  const fresh = crypto.getRandomValues(new Uint8Array(32))
  await chrome.storage.session.set({ sessionKey: [...fresh] })
  return fresh
}

async function farblingToken (site) {
  if (tokenCache.has(site)) return tokenCache.get(site)
  if (!hmacKey) {
    const raw = await getSessionKey()
    hmacKey = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  }
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(site)))
  const hex = [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
  tokenCache.set(site, hex)
  return hex
}

async function loadSessionSets () {
  const s = await chrome.storage.session.get(['httpAllowed', 'proceedAllowed'])
  for (const h of s.httpAllowed || []) httpAllowed.add(h)
  for (const h of s.proceedAllowed || []) proceedAllowed.add(h)
}
function saveSessionSets () {
  chrome.storage.session.set({ httpAllowed: [...httpAllowed], proceedAllowed: [...proceedAllowed] }).catch(() => {})
}

// ------------------------------------------------------------- data ---
async function loadData () {
  const get = async (p) => (await fetch(chrome.runtime.getURL('data/' + p))).text()
  debouncer = new Debouncer(JSON.parse(await get('debounce.json')), etld1)
  const queryFilterRules = JSON.parse(await get('query-filter.json'))
  const webcompatRaw = JSON.parse(await get('webcompat-exceptions.json'))
  webcompat = webcompatRaw.map((r) => ({
    include: new PatternSet(r.include || []), exclude: new PatternSet(r.exclude || []), exceptions: r.exceptions || []
  }))
  httpsExceptions = new Set((await get('https-upgrade-exceptions-list.txt')).split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
  await dnr.init({ queryFilterRules, httpsExceptions, webcompatRaw, httpAllowed: () => httpAllowed })
}

function webcompatExceptions (url) {
  const u = toURL(url)
  if (!u) return []
  const out = []
  for (const r of webcompat) if (r.include.matches(u) && !r.exclude.matches(u)) out.push(...r.exceptions)
  return out
}

// ------------------------------------------------------------- init ---
function ensureReady () {
  if (!readyPromise) {
    readyPromise = (async () => {
      await settings.load()
      await loadSessionSets()
      await engine.init()
      await loadData()
      const all = await chrome.tabs.query({})
      for (const tab of all) {
        if (tab.url && /^https?:/.test(tab.url)) {
          const t = tabState(tab.id)
          if (!t.url) Object.assign(t, { url: tab.url, host: hostOf(tab.url), site: etld1(tab.url) })
        }
      }
    })().catch((e) => { readyPromise = null; throw e })
  }
  return readyPromise
}

// ------------------------------------------------- popup blocking ---
const popups = new PopupBlocker({
  etld1,
  sameSite,
  settingsFor: (host) => settings.forHost(host),
  tabUrl: (tabId) => tabs.get(tabId)?.url || '',
  popupFilters: () => engine.popupFilters,
  isAdUrl (url, opener) {
    if (!engine.ready) return false
    return ['document', 'script'].some((type) => {
      const r = JSON.parse(engine.shields.should_start_request(url, type, opener, 'GET', true))
      return r.important || (r.matched && !r.has_exception)
    })
  },
  onBlocked (tabId, url, reason) {
    record(tabId, 'popups', url)
    console.log(`popup blocked (${reason}):`, url)
  }
})

// ------------------------------------------------- stats & badge ---
const ICON_ON = { 16: 'icons/on-16.png', 32: 'icons/on-32.png' }
const ICON_OFF = { 16: 'icons/off-16.png', 32: 'icons/off-32.png' }
const badgeTimers = new Map()
const hasRuleDebug = !!chrome.declarativeNetRequest.onRuleMatchedDebug

function record (tabId, kind, url) {
  if (tabId < 0) return
  const t = tabState(tabId)
  t.stats[kind]++
  if (t.blocked.length < 500) t.blocked.push({ kind, url })
  scheduleBadge(tabId)
}

function scheduleBadge (tabId) {
  if (tabId < 0 || badgeTimers.has(tabId)) return
  badgeTimers.set(tabId, setTimeout(() => {
    badgeTimers.delete(tabId)
    const t = tabs.get(tabId)
    if (!t) return
    const s = settings.forHost(t.host)
    chrome.action.setIcon({ tabId, path: s.shields ? ICON_ON : ICON_OFF }, () => void chrome.runtime.lastError)
    if (hasRuleDebug) {
      const n = t.stats.ads + t.stats.popups
      chrome.action.setBadgeText({ tabId, text: s.shields && n ? String(n > 999 ? '999+' : n) : '' }, () => void chrome.runtime.lastError)
    }
  }, 250))
}

// Track DNR-blocked subresources (available in unpacked / developer mode)
if (hasRuleDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async (info) => {
    await ensureReady()
    const { ruleId, rulesetId } = info.rule
    // Static block/redirect rules have IDs < 500000; dynamic custom blocks have IDs < 15000.
    const isBlock = (rulesetId !== '_dynamic' && ruleId < 500000) || (rulesetId === '_dynamic' && ruleId < 15000)
    if (!isBlock) return
    const tabId = info.request.tabId
    if (tabId >= 0) record(tabId, 'ads', info.request.url)
  })
} else if (chrome.declarativeNetRequest.setExtensionActionOptions) {
  chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true }).catch(() => {})
}
chrome.action.setBadgeBackgroundColor({ color: '#5f5f5f' })

// ------------------------------------------------- navigation ---
chrome.webNavigation.onCreatedNavigationTarget.addListener(async (d) => {
  await ensureReady()
  if (!tabs.has(d.sourceTabId)) {
    const src = await chrome.tabs.get(d.sourceTabId).catch(() => null)
    if (src?.url && /^https?:/.test(src.url)) {
      Object.assign(tabState(src.id), { url: src.url, host: hostOf(src.url), site: etld1(src.url) })
    }
  }
  popups.onCreated(d)
})

chrome.webNavigation.onBeforeNavigate.addListener(async (d) => {
  if (d.frameId !== 0 || !/^https?:/.test(d.url)) return
  await ensureReady()
  const { url, tabId } = d

  popups.onNavigate(tabId, url)
  const tabUnder = popups.checkTabUnder(tabId, url)
  if (tabUnder) {
    chrome.tabs.update(tabId, { url: tabUnder.redirectUrl }, () => void chrome.runtime.lastError)
    return
  }

  const host = hostOf(url)
  const t = tabState(tabId)
  if (t.pendingUrl !== url) {
    Object.assign(t, { url, host, site: etld1(url), stats: newStats(), blocked: [], pendingUrl: url })
    scheduleBadge(tabId)
  }

  const s = settings.forHost(host)
  if (!s.shields) return
  const g = settings.global

  // Debouncing
  if (g.debounce && debouncer) {
    const dest = debouncer.debounce(url)
    if (dest && dest !== url) {
      t.stats.redirects++
      chrome.tabs.update(tabId, { url: dest }, () => void chrome.runtime.lastError)
      return
    }
  }

  // Track HTTPS upgrades so we can fall back or show the Strict interstitial on error
  if (s.https !== 'off' && url.startsWith('http://') && !isLocalHost(host) &&
      !httpsExceptions.has(host) && !httpAllowed.has(host)) {
    const httpsUrl = 'https://' + url.slice(7)
    upgraded.set(tabId, { httpUrl: url, httpsUrl, mode: s.https })
    t.stats.httpsUpgrades++
  }

  // Domain blocking interstitial
  if (s.adblock !== 'off' && engine.ready && !proceedAllowed.has(host)) {
    const aggressive = s.adblock === 'aggressive'
    const r = JSON.parse(engine.shields.should_start_request(url, 'document', url, 'GET', aggressive))
    if (r.important || (aggressive && r.matched && !r.has_exception)) {
      chrome.tabs.update(tabId, { url: chrome.runtime.getURL('pages/blocked.html') + '?url=' + encodeURIComponent(url) }, () => void chrome.runtime.lastError)
    }
  }
})

chrome.webNavigation.onErrorOccurred.addListener(async (d) => {
  if (d.frameId !== 0) return
  await ensureReady()
  const u = upgraded.get(d.tabId)
  if (!u || d.url !== u.httpsUrl) return
  upgraded.delete(d.tabId)
  if (d.error === 'net::ERR_ABORTED') return
  if (u.mode === 'strict') {
    chrome.tabs.update(d.tabId, { url: chrome.runtime.getURL('pages/https.html') + '?url=' + encodeURIComponent(u.httpUrl) }, () => void chrome.runtime.lastError)
  } else {
    httpAllowed.add(hostOf(u.httpUrl))
    saveSessionSets()
    await dnr.syncAll()
    chrome.tabs.update(d.tabId, { url: u.httpUrl }, () => void chrome.runtime.lastError)
  }
})

chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId !== 0) return
  const u = upgraded.get(d.tabId)
  if (u && d.url === u.httpsUrl) upgraded.delete(d.tabId)
})

// ---------------------------------------- per-frame config & MAIN-world injection
function cosmeticFor (frameUrl, topUrl, frameId, s) {
  if (s.adblock === 'off' || !engine.ready) return null
  const aggressive = s.adblock === 'aggressive'
  const res = JSON.parse(engine.shields.url_cosmetic_resources(frameUrl, aggressive))
  const site = etld1(frameUrl)
  const label = site.split('.')[0]
  const crossOriginToTop = frameId !== 0 && (() => { try { return new URL(frameUrl).origin !== new URL(topUrl).origin } catch { return true } })()
  const script = res.injected_script || ''
  return {
    hideSelectors: res.hide_selectors || [],
    forceHideSelectors: res.force_hide_selectors || [],
    exceptions: res.exceptions || [],
    proceduralActions: res.procedural_actions || [],
    generichide: !!res.generichide,
    injectedScript: script.replace(/[{}\s]/g, '') ? script : '',
    hide1pContent: aggressive || crossOriginToTop || site === 'youtube.com',
    vettedSearchEngine: ['duckduckgo', 'qwant', 'bing', 'startpage', 'google', 'yandex', 'ecosia', 'brave'].includes(label),
    siteDomain: site,
    siteHost: hostOf(frameUrl),
    isMainFrame: frameId === 0
  }
}

async function frameConfig (tabId, frameId, frameUrl, { mainWorldInjected = false } = {}) {
  const t = tabs.get(tabId)
  const topUrl = (frameId === 0 ? frameUrl : t?.url) || frameUrl
  if (!/^https?:/.test(topUrl)) return null
  const s = settings.forHost(hostOf(topUrl))
  if (!s.shields) return { shields: false }
  const url = /^https?:/.test(frameUrl) ? frameUrl : topUrl
  const g = settings.global
  const exceptions = webcompatExceptions(topUrl)
  const twitch = shouldBlockTwitchAds(hostOf(url), s, g)
  return {
    shields: true,
    gpc: g.gpc,
    deAmp: g.deAmp,
    skipMainWorldProtections: mainWorldInjected,
    skipTwitchVaft: true, // MV3 injects twitch/vaft.js directly via registered MAIN-world content script
    twitchAdblock: twitch,
    twitchSdaCss: twitch ? TWITCH_SDA_CSS : '',
    farbling: s.fingerprinting === 'off'
      ? null
      : { token: await farblingToken(etld1(topUrl) || hostOf(topUrl)), exceptions, reduceLanguage: g.reduceLanguage && !exceptions.includes('language') },
    cosmetic: cosmeticFor(url, topUrl, frameId, s)
  }
}

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (!/^https?:/.test(d.url)) return
  await ensureReady()
  if (d.frameId === 0) {
    const t = tabState(d.tabId)
    if (t.url !== d.url) Object.assign(t, { url: d.url, host: hostOf(d.url), site: etld1(d.url) })
    t.pendingUrl = null
    maybeForgetPrevious(d.tabId, t)
    scheduleBadge(d.tabId)
  }

  const cfg = await frameConfig(d.tabId, d.frameId, d.url, { mainWorldInjected: true })
  if (!cfg) return

  // In MV3, inject farbling + GPC natively in the MAIN world (bypasses strict page CSP!)
  if (cfg.shields && (cfg.farbling || cfg.gpc)) {
    chrome.scripting.executeScript({
      target: { tabId: d.tabId, frameIds: [d.frameId] },
      world: 'MAIN',
      injectImmediately: true,
      func: pageProtections,
      args: [{ farbling: cfg.farbling, gpc: cfg.gpc }]
    }).catch(() => {})
  }

  // Push config into content.js early in the ISOLATED world
  chrome.scripting.executeScript({
    target: { tabId: d.tabId, frameIds: [d.frameId] },
    world: 'ISOLATED',
    injectImmediately: true,
    func: (c) => {
      if (self.__shieldsDeliver) self.__shieldsDeliver(c)
      else self.__shieldsPending = c
    },
    args: [cfg]
  }).catch(() => {})
})

// ---------------------------------------- script & cookie contentSettings
function patternFor (host) { return `*://${host}/*` }
async function applyScriptSettings () {
  await new Promise((r) => chrome.contentSettings.javascript.clear({}, r))
  if (settings.defaults.scripts) {
    chrome.contentSettings.javascript.set({ primaryPattern: '<all_urls>', setting: 'block' })
  }
  for (const [host, s] of Object.entries(settings.sites)) {
    const eff = settings.forHost(host)
    const on = eff.shields && eff.scripts
    if (on !== settings.defaults.scripts || s.shields === false) {
      chrome.contentSettings.javascript.set({ primaryPattern: patternFor(host), setting: on ? 'block' : 'allow' })
    }
  }
}
async function applyCookieSettings () {
  await new Promise((r) => chrome.contentSettings.cookies.clear({}, r))
  for (const host of Object.keys(settings.sites)) {
    const eff = settings.forHost(host)
    if (eff.shields && eff.cookies === 'all') {
      chrome.contentSettings.cookies.set({ primaryPattern: patternFor(host), setting: 'block' })
    }
  }
  if (settings.defaults.cookies === 'all') {
    chrome.contentSettings.cookies.set({ primaryPattern: '<all_urls>', setting: 'block' })
  }
}

// ---------------------------------------- forget me when I close this site
const FORGET_TYPES = { cookies: true, localStorage: true, indexedDB: true, cacheStorage: true, serviceWorkers: true, fileSystems: true, webSQL: true }
function forgetSite (host, site, exceptTabId) {
  for (const [id, t] of tabs) if (id !== exceptTabId && t.site === site) return
  const origins = [...new Set([host, site, 'www.' + site])].flatMap((h) => [`https://${h}`, `http://${h}`])
  chrome.browsingData.remove({ origins }, FORGET_TYPES)
}
function maybeForgetPrevious (tabId, t) {
  if (t.prevSite && t.prevSite !== t.site && settings.forHost(t.prevHost).forget) forgetSite(t.prevHost, t.prevSite, tabId)
  t.prevSite = t.site
  t.prevHost = t.host
}
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureReady()
  const t = tabs.get(tabId)
  tabs.delete(tabId)
  upgraded.delete(tabId)
  if (t && t.site && settings.forHost(t.host).forget) forgetSite(t.host, t.site, tabId)
})

// ---------------------------------------- messages
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab ? sender.tab.id : msg.tabId
  ;(async () => {
    await ensureReady()
    switch (msg.type) {
      case 'frameConfig': {
        const cfg = await frameConfig(tabId, sender.frameId, msg.url, { mainWorldInjected: true })
        if (cfg?.shields && (cfg.farbling || cfg.gpc) && tabId >= 0) {
          chrome.scripting.executeScript({
            target: { tabId, frameIds: [sender.frameId] },
            world: 'MAIN',
            injectImmediately: true,
            func: pageProtections,
            args: [{ farbling: cfg.farbling, gpc: cfg.gpc }]
          }).catch(() => {})
        }
        reply(cfg)
        return
      }
      case 'hiddenClassIdSelectors': {
        if (!engine.ready) { reply(null); return }
        reply(JSON.parse(engine.shields.hidden_class_id_selectors(msg.classes || [], msg.ids || [], msg.exceptions || [])))
        return
      }
      case 'userGesture':
        popups.recordGesture(tabId, { href: msg.href, target: msg.target, newTabIntent: msg.newTabIntent, interactive: msg.interactive })
        reply(true)
        return
      case 'injectStylesheet':
        if (msg.css && tabId >= 0) {
          chrome.scripting.insertCSS({
            target: { tabId, frameIds: [sender.frameId] },
            css: msg.css,
            origin: 'USER'
          }).catch(() => {})
        }
        reply(true)
        return
      case 'fingerprintingAttempt':
        if (tabId >= 0) { tabState(tabId).stats.fingerprinting++; scheduleBadge(tabId) }
        reply(true)
        return
      case 'getTabState': {
        let t = tabs.get(msg.tabId)
        if (!t || !t.url) {
          const tab = await chrome.tabs.get(msg.tabId).catch(() => null)
          if (tab?.url && /^https?:/.test(tab.url)) {
            t = Object.assign(tabState(tab.id), { url: tab.url, host: hostOf(tab.url), site: etld1(tab.url) })
          }
        }
        t ||= { url: '', host: '', site: '', stats: newStats(), blocked: [] }
        reply({ url: t.url, host: t.host, site: t.site, stats: t.stats, blocked: t.blocked.slice(-200), settings: settings.forHost(t.host), engine: engine.status })
        return
      }
      case 'setSite':
        await settings.setSite(msg.host, msg.patch)
        reply(settings.forHost(msg.host))
        return
      case 'getOptions':
        reply({
          global: settings.global,
          defaults: settings.defaults,
          sites: settings.sites,
          engine: engine.status,
          lists: engine.catalog.map((e) => ({ uuid: e.uuid, title: e.title, desc: e.desc, langs: e.langs, hidden: !!e.hidden, enabled: engine.isEnabled(e), firstParty: !!e.first_party_protections }))
        })
        return
      case 'resetAll':
        await settings.resetAll()
        reply(true)
        return
      case 'setDefaults':
        await settings.setDefaults(msg.patch)
        reply(true)
        return
      case 'setGlobal':
        await settings.setGlobal(msg.patch)
        reply(true)
        return
      case 'setList':
        await settings.setGlobal({ lists: { ...settings.global.lists, [msg.uuid]: msg.enabled } })
        reply(true)
        return
      case 'updateLists': {
        const res = await engine.updateLists()
        await dnr.syncAll()
        reply(res)
        return
      }
      case 'proceed':
        proceedAllowed.add(hostOf(msg.url))
        saveSessionSets()
        reply(true)
        return
      case 'allowHttp':
        httpAllowed.add(hostOf(msg.url))
        saveSessionSets()
        await dnr.syncAll()
        reply(true)
        return
    }
  })().catch((err) => { console.error(err); reply(null) })
  return true
})

// ---------------------------------------- settings sync & lifecycle
settings.onChange(async (e) => {
  if (e.type === 'global' && e.keys.some((k) => k === 'lists' || k === 'customFilters' || k === 'autoRegionalLists')) {
    await engine.load()
  }
  if (e.type === 'site' || e.type === 'defaults') {
    applyScriptSettings()
    applyCookieSettings()
    for (const id of tabs.keys()) scheduleBadge(id)
  }
  await dnr.syncAll()
})

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === 'update-lists') {
    await ensureReady()
    await engine.onAlarm()
    await dnr.syncAll()
  }
})

async function onBoot () {
  await ensureReady()
  await dnr.syncAll()
  applyScriptSettings()
  applyCookieSettings()
  engine.maybeScheduleUpdate()
}

chrome.runtime.onInstalled.addListener(() => { onBoot() })
chrome.runtime.onStartup.addListener(() => { onBoot() })
ensureReady()
