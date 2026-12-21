// Background page: the browser-process half of Brave Shields.
//
// What runs where in Brave, and what replaces it here:
//   brave_ad_block_tp_network_delegate_helper.cc  -> webRequest.onBeforeRequest
//   brave_ad_block_csp_network_delegate_helper.cc -> webRequest.onHeadersReceived
//   debounce_navigation_throttle / query_filter   -> onBeforeRequest (main_frame)
//   https_upgrade_navigation_throttle             -> onBeforeRequest + onErrorOccurred
//   global_privacy_control / site_hacks helpers   -> onBeforeSendHeaders
//   cookie settings                               -> header filtering + contentSettings
//   cosmetic_filters_resources (mojo)             -> runtime messages from content.js
//   brave_farbling_service (per-site token)       -> farblingToken()
import { engine } from './engine.js'
import { settings } from './settings.js'
import { Debouncer } from './debounce.js'
import { QueryFilter } from './queryfilter.js'
import { PatternSet, toURL } from './urlpattern.js'
import { PopupBlocker } from './popups.js'
import { applyControls } from './controls.js'
import { dailyCheck, afterUpdate } from './updates.js'
import { handleShared, allowed } from './messages.js'
import { forget } from './forget.js'
import { standIns } from './standins.js'
import { createMenus, onMenu, startPicker } from './menus.js'
import { loadText } from '../shared/lang.js'
import { addNonce } from './csp.js'
import { shouldBlockTwitchAds, TWITCH_SDA_CSS } from '../shared/twitch.js'
import { googleCss } from '../shared/google.js'
import { safeActions } from '../shared/safe-css.js'
import { safeCsp } from '../shared/safe-csp.js'
import { xCss, xResources } from '../shared/x.js'
import { Challenges, CHALLENGE_CONFIG } from '../shared/challenge.js'
import { LANGUAGE_HOSTS, setByPage } from '../shared/language.js'
import { Uncloaker } from './cname.js'

// ---------------------------------------------------------------- state ---
const tabs = new Map() //            tabId -> { url, host, site, stats, blocked: [] }
const upgraded = new Map() //        tabId -> { httpUrl, httpsUrl, mode }
const httpAllowed = new Set() //     hosts that failed HTTPS this session (Standard mode)
const proceedAllowed = new Set() //  hosts the user chose to visit despite domain blocking
const nonces = new Map() //          'tabId:frameId' -> CSP nonce for our page scripts
const redirectSources = new Map() // requestId -> previous URL (for query filter)
let debouncer = null
let queryFilter = null
let webcompat = []
let httpsExceptions = new Set()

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

// ------------------------------------------------------ farbling token ---
// Brave derives a per-session, per-site token: HMAC(session key, eTLD+1).
const sessionKey = crypto.getRandomValues(new Uint8Array(32))
const tokenCache = new Map()
let hmacKey = null
async function farblingToken (site) {
  if (tokenCache.has(site)) return tokenCache.get(site)
  hmacKey ||= await crypto.subtle.importKey('raw', sessionKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(site)))
  const hex = [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
  tokenCache.set(site, hex)
  return hex
}

// ------------------------------------------------------------- data ---
async function loadData () {
  const get = (p) => engine.dataText(p)
  debouncer = new Debouncer(JSON.parse(await get('debounce.json')), etld1)
  queryFilter = new QueryFilter(JSON.parse(await get('query-filter.json')), sameSite)
  webcompat = JSON.parse(await get('webcompat-exceptions.json')).map((r) => ({
    include: new PatternSet(r.include || []), exclude: new PatternSet(r.exclude || []), exceptions: r.exceptions || []
  }))
  httpsExceptions = new Set((await get('https-upgrade-exceptions-list.txt')).split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
}

function webcompatExceptions (url) {
  const u = toURL(url)
  if (!u) return []
  const out = []
  for (const r of webcompat) if (r.include.matches(u) && !r.exclude.matches(u)) out.push(...r.exceptions)
  return out
}

// ------------------------------------------------- popup blocking ---
const popups = new PopupBlocker({
  etld1,
  sameSite,
  settingsFor: (host) => settings.forHost(host),
  tabUrl: (tabId) => tabs.get(tabId)?.url || '',
  popupFilters: () => engine.popupFilters,
  // Would the engine block this address as a page or as a script?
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
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => popups.onCreated(d))

// ------------------------------------------------- network blocking ---
// Chrome webRequest type -> adblock-rust request type (RequestTypeToString)
const REQUEST_TYPES = {
  main_frame: 'document', sub_frame: 'subdocument', stylesheet: 'stylesheet', script: 'script',
  image: 'image', font: 'font', object: 'object', xmlhttprequest: 'xmlhttprequest', ping: 'ping',
  csp_report: 'csp_report', media: 'media', websocket: 'websocket', other: 'other'
}

function topUrlFor (d) {
  if (d.tabId >= 0) {
    const t = tabs.get(d.tabId)
    if (t && t.url) return t.url
  }
  return d.initiator && d.initiator !== 'null' ? d.initiator + '/' : ''
}

function record (tabId, kind, url) {
  if (tabId < 0) return
  const t = tabState(tabId)
  t.stats[kind]++
  if (t.blocked.length < 500) t.blocked.push({ kind, url })
  scheduleBadge(tabId)
}

function onMainFrame (d) {
  const { url, tabId } = d
  // a tab opened by a page: decide on its first real address
  popups.onNavigate(tabId, url)
  const tabUnder = popups.checkTabUnder(tabId, url)
  if (tabUnder) return tabUnder
  const host = hostOf(url)
  const t = tabState(tabId)
  if (t.pendingUrl !== url) {
    // new top-level navigation: reset like Brave's per-page counters
    Object.assign(t, { url, host, site: etld1(url), stats: newStats(), blocked: [], pendingUrl: url })
    scheduleBadge(tabId)
  }
  const s = settings.forHost(host)
  if (!s.shields) return
  const g = settings.global

  if (g.debounce && debouncer) {
    const dest = debouncer.debounce(url)
    if (dest && dest !== url) { t.stats.redirects++; return { redirectUrl: dest } }
  }
  if (g.queryFilter && queryFilter) {
    const clean = queryFilter.maybeApply({ url, method: d.method, initiator: d.initiator, redirectSource: redirectSources.get(d.requestId) })
    if (clean && clean !== url) return { redirectUrl: clean }
  }
  if (s.https !== 'off' && url.startsWith('http://') && !isLocalHost(host) &&
      !httpsExceptions.has(host) && !httpAllowed.has(host)) {
    const httpsUrl = 'https://' + url.slice(7)
    upgraded.set(tabId, { httpUrl: url, httpsUrl, mode: s.https })
    t.stats.httpsUpgrades++
    return { redirectUrl: httpsUrl }
  }
  // Domain blocking (Brave's "This site is blocked" interstitial)
  if (s.adblock !== 'off' && engine.ready && !proceedAllowed.has(host)) {
    const aggressive = s.adblock === 'aggressive'
    const r = JSON.parse(engine.shields.should_start_request(url, 'document', url, d.method, aggressive))
    if (r.important || (aggressive && r.matched && !r.has_exception)) {
      return { redirectUrl: chrome.runtime.getURL('pages/blocked.html') + '?url=' + encodeURIComponent(url) }
    }
    // $removeparam from the additional engine applies to pages too, as in Brave
    if (r.rewritten_url && r.rewritten_url !== url) return { redirectUrl: r.rewritten_url }
  }
}

const uncloaker = new Uncloaker(chrome.dns)
const OWN = new RegExp('^' + chrome.runtime.getURL('').slice(0, -1) + '/?$')
function onBeforeRequest (d) {
  if (!/^(https?|wss?):/.test(d.url)) return
  if (d.tabId < 0 && OWN.test(d.initiator || '')) return // our own list downloads
  if (d.type === 'main_frame') return onMainFrame(d)

  const top = topUrlFor(d)
  const s = settings.forHost(hostOf(top))
  if (!s.shields) return
  const verdict = engine.ready ? checkRequest(d, top, s) : undefined
  return verdict instanceof Promise ? verdict.then((v) => v || withoutTrackingParams(d)) : verdict || withoutTrackingParams(d)
}

function withoutTrackingParams (d) {
  if (!settings.global.queryFilter || !queryFilter) return
  const clean = queryFilter.maybeApply({ url: d.url, method: d.method, initiator: d.initiator, redirectSource: redirectSources.get(d.requestId) })
  if (clean && clean !== d.url) return { redirectUrl: clean }
}

// What to do with a part of a page. Nothing: let it through. A promise in Firefox
// only, when DNS has to be asked first.
function checkRequest (d, top, s) {
  if (d.type === 'csp_report' && settings.global.cspReports) return { cancel: true }
  if ((d.type === 'font' && s.fonts) ||
      (((d.type === 'script' && s.scripts3p) || (d.type === 'sub_frame' && s.frames3p)) && top && !sameSite(d.url, top))) {
    record(d.tabId, 'ads', d.url)
    return { cancel: true }
  }
  if (s.adblock === 'off') return

  const type = REQUEST_TYPES[d.type] || 'other'
  const source = d.initiator && d.initiator !== 'null' ? d.initiator + '/' : top
  if (!source) return
  // Brave always blocks YouTube's own ads too
  const aggressive = s.adblock === 'aggressive' || sameSite(source, 'https://youtube.com/')
  const ask = (url) => JSON.parse(engine.shields.should_start_request(url, type, source, d.method, aggressive))
  const block = (r) => {
    record(d.tabId, 'ads', d.url)
    // Like Brave, serve the neutered resource (mock_data_url) instead of failing
    if (r.redirect && d.type !== 'sub_frame' && d.type !== 'main_frame') return { redirectUrl: standIns.address(r.redirect, d.type) }
    return { cancel: true }
  }
  const r = ask(d.url)
  if (r.important || (r.matched && !r.has_exception)) return block(r)
  if (r.rewritten_url && r.rewritten_url !== d.url) return { redirectUrl: r.rewritten_url }
  if (r.has_exception || !uncloaker.usable(d) || (s.adblock !== 'aggressive' && sameSite(d.url, source))) return
  return uncloaker.realUrl(d.url).then((real) => {
    const hidden = real && ask(real)
    if (hidden && (hidden.important || (hidden.matched && !hidden.has_exception))) return block(hidden)
  })
}

chrome.webRequest.onBeforeRequest.addListener(onBeforeRequest, { urls: ['<all_urls>'] }, ['blocking'])

chrome.webRequest.onBeforeRedirect.addListener((d) => {
  redirectSources.set(d.requestId, d.url)
  setTimeout(() => redirectSources.delete(d.requestId), 30000)
}, { urls: ['<all_urls>'] })

// ---------------------------------------- request headers: GPC, referrer, cookies, language
function primaryLanguage () {
  const l = (navigator.language || 'en-US')
  const base = l.split('-')[0]
  return l === base ? l : `${l},${base};q=0.9`
}

const challenges = new Challenges()
chrome.webRequest.onBeforeSendHeaders.addListener((d) => {
  if (!/^https?:/.test(d.url)) return
  const top = d.type === 'main_frame' ? d.url : topUrlFor(d)
  if (!top) return
  const s = settings.forHost(hostOf(top))
  if (!s.shields) return
  const g = settings.global
  let headers = d.requestHeaders
  let changed = false

  if (g.gpc) { headers.push({ name: 'Sec-GPC', value: '1' }); changed = true }

  if (g.referrers && !webcompatExceptions(top).includes('referrer')) {
    for (const h of headers) {
      if (h.name.toLowerCase() !== 'referer') continue
      if (!sameSite(d.url, h.value)) {
        try { h.value = new URL(h.value).origin + '/'; changed = true } catch {}
      }
    }
  }

  const language = headers.find((h) => h.name.toLowerCase() === 'accept-language')
  if (!language || challenges.keepsLanguage(d.url, top) || setByPage(d.type, language.value, navigator.languages)) {
    // the language stays as the browser or the page sends it
  } else if (g.forceEnglish) {
    language.value = 'en-US,en;q=0.9'; changed = true
  } else if (g.reduceLanguage && s.fingerprinting !== 'off' && !LANGUAGE_HOSTS.includes(hostOf(top)) && !webcompatExceptions(top).includes('language')) {
    language.value = primaryLanguage(); changed = true
  }
  if (changed) return { requestHeaders: headers }
}, { urls: ['<all_urls>'] }, ['blocking', 'requestHeaders', 'extraHeaders'])

// ---------------------------------------- response headers: $csp rules, nonce for our page scripts
chrome.webRequest.onHeadersReceived.addListener((d) => {
  if (!/^https?:/.test(d.url)) return
  const top = d.type === 'main_frame' ? d.url : topUrlFor(d)
  if (!top) return
  const s = settings.forHost(hostOf(top))
  if (!s.shields) return
  let headers = d.responseHeaders
  let changed = false
  const challenge = challenges.onResponse(d)

  if (!challenge && s.adblock !== 'off' && engine.ready) {
    const source = d.type === 'main_frame' ? d.url : top
    const csp = safeCsp(engine.shields.csp_directives(d.url, REQUEST_TYPES[d.type], source))
    if (csp) { headers.push({ name: 'Content-Security-Policy', value: csp }); changed = true }
  }
  // Strict CSPs block inline scripts, including our scriptlets and farbling
  const frame = `${d.tabId}:${d.frameId}`
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  const patched = !challenge && addNonce(headers, nonce)
  if (patched) { headers = patched; changed = true; nonces.set(frame, nonce) } else nonces.delete(frame)
  // Firefox has no contentSettings API: block scripts through the page's CSP
  if (!chrome.contentSettings && s.scripts) { headers.push({ name: 'Content-Security-Policy', value: "script-src 'none'" }); changed = true }
  if (changed) return { responseHeaders: headers }
}, { urls: ['<all_urls>'], types: ['main_frame', 'sub_frame'] },
['blocking', 'responseHeaders', 'extraHeaders'])

if (!chrome.contentSettings) {
  // Firefox: "Block cookies: All" for a single site
  const strip = (key, name) => (d) => {
    const top = d.type === 'main_frame' ? d.url : topUrlFor(d)
    const s = top && settings.forHost(hostOf(top))
    if (s && s.shields && s.cookies === 'all') return { [key]: d[key].filter((h) => h.name.toLowerCase() !== name) }
  }
  chrome.webRequest.onBeforeSendHeaders.addListener(strip('requestHeaders', 'cookie'), { urls: ['<all_urls>'] }, ['blocking', 'requestHeaders'])
  chrome.webRequest.onHeadersReceived.addListener(strip('responseHeaders', 'set-cookie'), { urls: ['<all_urls>'] }, ['blocking', 'responseHeaders'])
}

// ---------------------------------------- HTTPS upgrade fallback
chrome.webRequest.onErrorOccurred.addListener((d) => {
  const u = upgraded.get(d.tabId)
  if (!u || d.url !== u.httpsUrl) return
  upgraded.delete(d.tabId)
  if (d.error === 'net::ERR_ABORTED') return
  if (u.mode === 'strict') {
    chrome.tabs.update(d.tabId, { url: chrome.runtime.getURL('pages/https.html') + '?url=' + encodeURIComponent(u.httpUrl) })
  } else {
    httpAllowed.add(hostOf(u.httpUrl))
    chrome.tabs.update(d.tabId, { url: u.httpUrl })
  }
}, { urls: ['https://*/*'], types: ['main_frame'] })

chrome.webRequest.onCompleted.addListener((d) => {
  const u = upgraded.get(d.tabId)
  if (u && d.url === u.httpsUrl) upgraded.delete(d.tabId)
}, { urls: ['https://*/*'], types: ['main_frame'] })

// ---------------------------------------- per-frame config for content.js
function cosmeticFor (frameUrl, topUrl, frameId, s) {
  if (s.adblock === 'off' || !engine.ready) return null
  const aggressive = s.adblock === 'aggressive'
  const res = xResources(JSON.parse(engine.shields.url_cosmetic_resources(frameUrl, aggressive)), frameUrl, settings.global)
  const site = etld1(frameUrl)
  const label = site.split('.')[0]
  const crossOriginToTop = frameId !== 0 && (() => { try { return new URL(frameUrl).origin !== new URL(topUrl).origin } catch { return true } })()
  const script = res.injected_script || ''
  return {
    hideSelectors: res.hide_selectors || [],
    forceHideSelectors: res.force_hide_selectors || [],
    exceptions: res.exceptions || [],
    proceduralActions: safeActions(res.procedural_actions),
    generichide: !!res.generichide,
    injectedScript: script.replace(/[{}\s]/g, '') ? script : '',
    // enabled_1st_party_cf_ in cosmetic_filters_js_handler.cc
    hide1pContent: aggressive || crossOriginToTop || site === 'youtube.com',
    vettedSearchEngine: ['duckduckgo', 'qwant', 'bing', 'startpage', 'google', 'yandex', 'ecosia', 'brave'].includes(label),
    siteDomain: site,
    siteHost: hostOf(frameUrl),
    isMainFrame: frameId === 0
  }
}

async function frameConfig (tabId, frameId, frameUrl, origin) {
  const t = tabs.get(tabId)
  const topUrl = (frameId === 0 ? frameUrl : t?.url) || frameUrl
  if (!/^https?:/.test(topUrl)) return null
  const s = settings.forHost(hostOf(topUrl))
  if (!s.shields) return { shields: false }
  if (challenges.covers(tabId, frameId, frameUrl, origin)) return { ...CHALLENGE_CONFIG }
  const url = /^https?:/.test(frameUrl) ? frameUrl : topUrl
  const g = settings.global
  const exceptions = webcompatExceptions(topUrl)
  const twitch = shouldBlockTwitchAds(hostOf(url), s, g)
  const twitchOverlay = twitch ? await loadText().then(({ dir, t }) => ({
    dir,
    title: t('twitchAdTitle'),
    countdown: t('twitchAdCountdown', '{n}'),
    soon: t('twitchAdSoon'),
    reason: t('twitchAdReason')
  }), () => null) : null
  return {
    shields: true,
    gpc: g.gpc,
    deAmp: g.deAmp,
    forceEnglish: g.forceEnglish,
    cspNonce: nonces.get(`${tabId}:${frameId}`),
    twitchAdblock: twitch,
    twitchOverlay,
    pageCss: (twitch ? TWITCH_SDA_CSS : '') + (frameId === 0 ? googleCss(url, g) + xCss(url, s, g) : ''),
    farbling: s.fingerprinting === 'off' || exceptions.includes('all-fingerprinting')
      ? null
      : { token: await farblingToken(etld1(topUrl) || hostOf(topUrl)), exceptions, reduceLanguage: g.reduceLanguage && !g.forceEnglish && !exceptions.includes('language') && !challenges.keepsLanguage(url, topUrl) },
    cosmetic: cosmeticFor(url, topUrl, frameId, s)
  }
}

// Fast path: push the config as soon as the frame commits (as uBlock Origin
// does in MV2), so scriptlets and farbling usually land before page scripts.
chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (!/^https?:/.test(d.url)) return
  if (d.frameId === 0) {
    const t = tabState(d.tabId)
    if (t.url !== d.url) Object.assign(t, { url: d.url, host: hostOf(d.url), site: etld1(d.url) })
    t.pendingUrl = null
  }
  const cfg = await frameConfig(d.tabId, d.frameId, d.url)
  if (!cfg) return
  chrome.tabs.executeScript(d.tabId, {
    frameId: d.frameId,
    runAt: 'document_start',
    matchAboutBlank: true,
    code: `(c=>{if(self.__shieldsDeliver)self.__shieldsDeliver(c);else self.__shieldsPending=c})(${JSON.stringify(cfg)})`
  }, () => void chrome.runtime.lastError)
})

chrome.tabs.onRemoved.addListener((tabId) => {
  tabs.delete(tabId)
  upgraded.delete(tabId)
  challenges.forget(tabId)
  for (const k of nonces.keys()) if (k.startsWith(tabId + ':')) nonces.delete(k)
})

// ---------------------------------------- badge (blocked count, like the Shields icon)
const badgeTimers = new Map()
function scheduleBadge (tabId) {
  if (tabId < 0 || badgeTimers.has(tabId)) return
  badgeTimers.set(tabId, setTimeout(() => {
    badgeTimers.delete(tabId)
    const t = tabs.get(tabId)
    if (!t) return
    const s = settings.forHost(t.host)
    const n = t.stats.ads + t.stats.popups
    chrome.browserAction.setBadgeText({ tabId, text: s.shields && n ? String(n > 999 ? '999+' : n) : '' }, () => void chrome.runtime.lastError)
    chrome.browserAction.setIcon({ tabId, path: s.shields ? ICON_ON : ICON_OFF }, () => void chrome.runtime.lastError)
  }, 250))
}
const ICON_ON = { 16: 'icons/on-16.png', 32: 'icons/on-32.png' }
const ICON_OFF = { 16: 'icons/off-16.png', 32: 'icons/off-32.png' }
chrome.browserAction.setBadgeBackgroundColor({ color: '#5f5f5f' })

// ---------------------------------------- messages
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!allowed(msg, sender)) return
  const tabId = sender.tab ? sender.tab.id : msg.tabId
  const shared = handleShared(msg, sender)
  if (shared) { shared.then(reply); return true }
  switch (msg.type) {
    case 'frameConfig':
      frameConfig(tabId, sender.frameId, msg.url, sender.origin).then(reply)
      return true
    case 'hiddenClassIdSelectors': {
      if (!engine.ready) return reply(null)
      reply(JSON.parse(engine.shields.hidden_class_id_selectors(msg.classes || [], msg.ids || [], msg.exceptions || [])))
      return
    }
    case 'userGesture':
      popups.recordGesture(tabId, { href: msg.href, target: msg.target, newTabIntent: msg.newTabIntent, interactive: msg.interactive, browserUi: msg.browserUi })
      return
    case 'injectStylesheet':
      chrome.tabs.insertCSS(tabId, { code: msg.css, frameId: sender.frameId, cssOrigin: 'user', runAt: 'document_start', matchAboutBlank: true }, () => void chrome.runtime.lastError)
      return
    case 'fingerprintingAttempt':
      if (tabId >= 0) { tabState(tabId).stats.fingerprinting++; scheduleBadge(tabId) }
      return
    case 'getTabState': {
      const t = tabs.get(msg.tabId) || { url: '', host: '', stats: newStats(), blocked: [] }
      reply({ url: t.url, host: t.host, site: t.site, stats: t.stats, blocked: t.blocked.slice(-200), settings: { ...settings.forHost(t.host), forget: forget.has(t.url) }, engine: engine.status })
      return
    }
    case 'startPicker':
      startPicker(msg.tabId, msg.mode).then(() => reply(true), () => reply(false))
      return true
    case 'updateLists':
      engine.updateLists().then(async (r) => { await loadData(); reply(r) })
      return true
    case 'proceed':
      proceedAllowed.add(hostOf(msg.url))
      reply(true)
      return
    case 'allowHttp':
      httpAllowed.add(hostOf(msg.url))
      reply(true)
      return
  }
})

// ---------------------------------------- startup
settings.onChange(async (e) => {
  if (e.type === 'all' || (e.type === 'global' && e.keys.includes('language'))) createMenus()
  if (e.type === 'global' && e.keys.every((k) => ['lastListUpdate', 'listUpdateHours', 'language'].includes(k))) return
  if (e.type === 'all' || (e.type === 'global' && e.keys.some((k) => ['lists', 'customFilters', 'autoRegionalLists', 'subscriptions'].includes(k)))) await engine.load()
  await applyControls(settings)
  for (const id of tabs.keys()) scheduleBadge(id)
})
chrome.contextMenus.onClicked.addListener(onMenu)
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'update-lists') { dailyCheck(); engine.onAlarm().then((c) => c && loadData()) } })

let loaded
const ready = new Promise((resolve) => { loaded = resolve })
forget.listen(etld1, () => ready)
standIns.listen()

;(async () => {
  await settings.load()
  await engine.init()
  standIns.load(...await Promise.all(['data/resources.json', 'data/standins.json'].map(async (f) => (await fetch(chrome.runtime.getURL(f))).json())))
  loaded()
  forget.start()
  await loadData()
  applyControls(settings)
  createMenus()
  afterUpdate()
  engine.maybeScheduleUpdate()
  // pick up tabs that were open before the extension started
  chrome.tabs.query({}, (all) => {
    for (const tab of all) {
      if (tab.url && /^https?:/.test(tab.url)) Object.assign(tabState(tab.id), { url: tab.url, host: hostOf(tab.url), site: etld1(tab.url) })
    }
  })
})()
