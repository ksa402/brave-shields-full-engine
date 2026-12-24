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
import { PopupBlocker, slowPattern } from './popups.js'
import { Tabs, pageOf, shownUrl, mayUseHttp, authority, isWeb, originOf, hostOf, newStats } from './frames.js'
import { Tokens } from './tokens.js'
import { DnrManager, isBlockingId } from './dnr.js'
import { applyControls } from './controls.js'
import { dailyCheck } from './updates.js'
import { handleShared, allowed } from './messages.js'
import { forget } from './forget.js'
import { createMenus, onMenu, startPicker } from './menus.js'
import { loadText } from '../shared/lang.js'
import { SCRIPTLETS } from './scriptlets.js'
import { scriptletCalls } from './scriptlet-calls.js'
import { shouldBlockTwitchAds, TWITCH_SDA_CSS } from '../shared/twitch.js'
import { googleCss } from '../shared/google.js'
import { safeActions, safeSelectors, loadsSomething } from '../shared/safe-css.js'
import { isValidDnrDomain } from './abp-to-dnr.js'
import { xCss, xResources } from '../shared/x.js'
import { letsBlobWorkersLoad } from './csp.js'
import { PLUS } from '../shared/edition.js'
import { log } from './log.js'
import { ownRule, countHost, hostList } from './ownrules.js'
import { Challenges, CHALLENGE_CONFIG, nativeAcceptLanguage } from '../shared/challenge.js'

// ---------------------------------------------------------------- state ---
const upgraded = new Map() //        tabId -> { httpUrl, httpsUrl, mode }
const httpAllowed = new Map() //     host[:port] that may use HTTP this session, see mayUseHttp()
const proceedAllowed = new Set() //  hosts the user chose to visit despite domain block
let debouncer = null
let webcompat = []
let httpsExceptions = new Set()
let readyPromise = null

const dnr = new DnrManager({ settings, engine })

const etld1 = (url) => engine.etld1(url)
const tabs = new Tabs(etld1)
const tabState = (tabId) => tabs.state(tabId)
const sameSite = (a, b) => engine.sameSite(a, b)

function isLocalHost (host) {
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':') || !host.includes('.') || host.endsWith('.onion')
}

// ------------------------------------------------------ session state ---
// Persisted in chrome.storage.session so farbling tokens and session allowances
// remain stable across MV3 service worker restarts, and reset on browser close.
const tokens = new Tokens({
  load: async () => (await chrome.storage.session.get('tokens')).tokens,
  save: (tokens) => chrome.storage.session.set({ tokens })
})
tabs.watch((open) => tokens.closed(open))
forget.cleared = (site) => tokens.renew(site)

async function loadSessionSets () {
  const s = await chrome.storage.session.get(['httpAllowed', 'proceedAllowed'])
  for (const [h, by] of s.httpAllowed || []) httpAllowed.set(h, by)
  for (const h of s.proceedAllowed || []) proceedAllowed.add(h)
}
function saveSessionSets () {
  chrome.storage.session.set({ httpAllowed: [...httpAllowed], proceedAllowed: [...proceedAllowed] }).catch(() => {})
}

// ------------------------------------------------------------- data ---
async function loadData () {
  const get = (p) => engine.dataText(p)
  debouncer = new Debouncer(JSON.parse(await get('debounce.json')), etld1)
  const queryFilterRules = JSON.parse(await get('query-filter.json'))
  const webcompatRaw = JSON.parse(await get('webcompat-exceptions.json'))
  webcompat = webcompatRaw.map((r) => ({
    include: new PatternSet(r.include || []), exclude: new PatternSet(r.exclude || []), exceptions: r.exceptions || []
  }))
  httpsExceptions = new Set((await get('https-upgrade-exceptions-list.txt')).split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
  dnr.setData({ queryFilterRules, httpsExceptions, webcompatRaw })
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
      await loadChallengeHosts()
      await engine.init()
      await dnr.init({ httpAllowed: () => [...httpAllowed.keys()].filter((h) => mayUseHttp(httpAllowed, h, settings.forHost(h.replace(/:\d+$/, '')).https)) })
      await loadData()
      const all = await chrome.tabs.query({})
      for (const tab of all) {
        if (tab.url && /^https?:/.test(tab.url)) {
          tabs.context(tab.id, tab)
          const t = tabState(tab.id)
          if (!t.url) {
            Object.assign(t, { url: tab.url, host: hostOf(tab.url), site: etld1(tab.url) })
            const kept = PLUS && (await chrome.storage.session.get(`hosts:${tab.id}`))[`hosts:${tab.id}`]
            if (kept?.url === t.url) Object.assign(t.stats.hosts, kept.hosts)
          }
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
    log.add({ tab: tabId, type: 'popup', url, top: tabs.get(tabId)?.url, did: 'block' })
    console.log(`popup blocked (${reason}):`, url)
  }
})

// ------------------------------------------------- Cloudflare checks ---
// Sites that showed a check get the browser's own Accept-Language again, so it
// matches what their pages see. A session rule: gone when the browser closes.
const CHALLENGE_RULE = 1
const challenges = new Challenges(async () => {
  const value = nativeAcceptLanguage(await chrome.i18n.getAcceptLanguages())
  const domains = [...challenges.hosts].filter(isValidDnrDomain) // one bad name would void the rule
  if (!domains.length) return
  const action = { type: 'modifyHeaders', requestHeaders: [{ header: 'Accept-Language', operation: 'set', value }] }
  const rest = Object.values(chrome.declarativeNetRequest.ResourceType).filter((t) => t !== 'main_frame')
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [CHALLENGE_RULE, CHALLENGE_RULE + 1],
    addRules: [
      { id: CHALLENGE_RULE, priority: 5001, action, condition: { requestDomains: domains, resourceTypes: ['main_frame'] } },
      { id: CHALLENGE_RULE + 1, priority: 5001, action, condition: { initiatorDomains: domains, resourceTypes: rest } }
    ]
  }).catch((e) => console.warn('Shields:', e))
})
async function loadChallengeHosts () {
  const rule = (await chrome.declarativeNetRequest.getSessionRules()).find((r) => r.id === CHALLENGE_RULE)
  for (const h of rule?.condition.requestDomains || []) challenges.hosts.add(h)
}
chrome.webRequest.onResponseStarted.addListener((d) => { if (d.tabId >= 0) challenges.onResponse(d) }, { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] }, ['responseHeaders'])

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
    const n = t.stats.ads + t.stats.popups
    chrome.action.setBadgeText({ tabId, text: s.shields && n ? String(n > 999 ? '999+' : n) : '' }, () => void chrome.runtime.lastError)
  }, 250))
}

// Count what Chrome's rules block. It only tells an extension loaded from a folder which
// rule that was. One from a store or a .crx sees that the request failed.
if (hasRuleDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async (info) => {
    await ensureReady()
    const { ruleId, rulesetId } = info.rule
    const isBlock = isBlockingId(ruleId)
    if (!isBlock) return
    const tabId = info.request.tabId
    if (tabId >= 0) record(tabId, 'ads', info.request.url)
  })
} else {
  // Older versions left the badge to Chrome
  chrome.declarativeNetRequest.setExtensionActionOptions?.({ displayActionCountAsBadgeText: false }).catch(() => {})
  // Another extension's blocking looks the same, so at least not where ours is off
  const count = async (d) => { await ensureReady(); if (settings.forHost(hostOf(tabs.topOf(d))).shields) record(d.tabId, 'ads', d.url) }
  const own = [chrome.runtime.getURL(''), 'data:']
  const all = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }
  chrome.webRequest.onErrorOccurred.addListener((d) => { if (d.error === 'net::ERR_BLOCKED_BY_CLIENT') count(d) }, all)
  chrome.webRequest.onBeforeRedirect.addListener((d) => { if (d.type !== 'main_frame' && own.some((x) => d.redirectUrl.startsWith(x))) count(d) }, all)
}
chrome.action.setBadgeBackgroundColor({ color: '#5f5f5f' })

// ------------------------------------------------- hosts and request log ---
// Plus: Chrome's rules decide on their own. These events, which can't change anything,
// tell what became of each request.
const OWN = chrome.runtime.getURL('')
const pending = new Map() // requestId -> what the log says about it
const hostsKey = (tabId) => `hosts:${tabId}`
const saveTimers = new Map()
function keepHosts (tabId) { // the worker is stopped when idle
  if (saveTimers.has(tabId)) return
  saveTimers.set(tabId, setTimeout(() => {
    saveTimers.delete(tabId)
    const t = tabs.get(tabId)
    if (t) chrome.storage.session.set({ [hostsKey(tabId)]: { url: t.url, hosts: t.stats.hosts } }).catch(() => {})
  }, 500))
}

async function onRequest (d) {
  const entry = { tab: d.tabId, type: d.type, method: d.method, url: d.url }
  pending.set(d.requestId, entry)
  await ensureReady()
  const top = d.type === 'main_frame' ? d.url : tabs.topOf(d)
  const s = settings.forHost(hostOf(top))
  entry.top = top
  if (d.type !== 'main_frame' && d.tabId >= 0) {
    entry.hosts = tabs.statsFor(d.tabId, top).hosts
    countHost(entry.hosts, hostOf(d.url), false)
    keepHosts(d.tabId)
  }
  if (!log.on || !s.shields || d.type === 'main_frame') return
  const rule = ownRule({ s, rules: settings.hostRules, url: d.url, type: d.type, top, third: !top || !sameSite(d.url, top) })
  entry.by = rule?.by
  const source = isWeb(d.initiator) ? d.initiator + '/' : top
  if ((!rule || rule.action === 'noop') && s.adblock !== 'off' && source) entry.ask = [d.url, REQUEST_TYPES[d.type] || 'other', source, s.adblock === 'aggressive' || sameSite(source, 'https://youtube.com/')]
}
const REQUEST_TYPES = { sub_frame: 'subdocument', stylesheet: 'stylesheet', script: 'script', image: 'image', font: 'font', object: 'object', xmlhttprequest: 'xmlhttprequest', ping: 'ping', csp_report: 'csp_report', media: 'media', websocket: 'websocket' }

async function onOutcome (d, did, to) {
  await ensureReady()
  const entry = pending.get(d.requestId)
  if (!entry) return
  pending.delete(d.requestId)
  const { hosts, ...rest } = entry
  const n = hosts?.[hostOf(entry.url)]
  if (n && (did === 'block' || did === 'replace')) { n[0]--; n[1]++; keepHosts(entry.tab) }
  log.add({ ...rest, did, to })
}

if (PLUS) {
  log.listen()
  const all = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }
  chrome.webRequest.onBeforeRequest.addListener((d) => { if (!OWN.startsWith(d.initiator || '-')) onRequest(d) }, all)
  chrome.webRequest.onErrorOccurred.addListener((d) => { onOutcome(d, d.error === 'net::ERR_BLOCKED_BY_CLIENT' ? 'block' : 'allow') }, all)
  chrome.webRequest.onBeforeRedirect.addListener((d) => { onOutcome(d, /^(chrome-extension|data):/.test(d.redirectUrl) ? 'replace' : 'redirect', d.redirectUrl) }, all)
  chrome.webRequest.onResponseStarted.addListener((d) => { onOutcome(d, 'allow') }, all)
}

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

// Sends the tab somewhere else than its page wanted, still in that page's name: with
// tabs.update() it would be the user's own doing, and the other site would get cookies
// that are only for that (SameSite=Strict).
async function goTo (tabId, url) {
  const asPage = await chrome.scripting.executeScript({ target: { tabId }, injectImmediately: true, func: (u) => { location.href = u }, args: [url] }).then(() => true, () => false)
  if (!asPage) chrome.tabs.update(tabId, { url }, () => void chrome.runtime.lastError)
}

chrome.webNavigation.onBeforeNavigate.addListener(async (d) => {
  if (d.frameId !== 0 || !/^https?:/.test(d.url)) return
  await ensureReady()
  const { url, tabId } = d

  popups.onNavigate(tabId, url)
  const tabUnder = popups.checkTabUnder(tabId, url)
  if (tabUnder) {
    goTo(tabId, tabUnder.redirectUrl)
    return
  }

  const host = hostOf(url)
  const { stats } = tabs.asked(tabId, url, d.timeStamp)
  upgraded.delete(tabId) // of a navigation that this one replaces

  const s = settings.forHost(host)
  if (!s.shields) return
  const g = settings.global

  // Debouncing
  if (g.debounce && debouncer) {
    const dest = debouncer.debounce(url)
    if (dest && dest !== url) {
      stats.redirects++
      goTo(tabId, dest)
      return
    }
  }

  // Track HTTPS upgrades so we can fall back or show the Strict interstitial on error
  if (s.https !== 'off' && url.startsWith('http://') && !isLocalHost(host) &&
      !httpsExceptions.has(host) && !mayUseHttp(httpAllowed, authority(url), s.https)) {
    const httpsUrl = 'https://' + url.slice(7)
    upgraded.set(tabId, { httpUrl: url, httpsUrl, mode: s.https })
    stats.httpsUpgrades++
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
    httpAllowed.set(authority(u.httpUrl), 'auto')
    saveSessionSets()
    await dnr.syncSettings()
    chrome.tabs.update(d.tabId, { url: u.httpUrl }, () => void chrome.runtime.lastError)
  }
})

chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId !== 0) return
  const u = upgraded.get(d.tabId)
  if (u && d.url === u.httpsUrl) upgraded.delete(d.tabId)
})

// Later answers to "which rules are there for these classes and ids?"
function hiddenClassIds (msg) {
  const r = JSON.parse(engine.shields.hidden_class_id_selectors(msg.classes || [], msg.ids || [], msg.exceptions || []))
  return { ...r, hide_selectors: safeSelectors(r.hide_selectors), force_hide_selectors: safeSelectors(r.force_hide_selectors) }
}

// ---------------------------------------- per-frame config & MAIN-world injection
function cosmeticFor (frameUrl, topUrl, frameId, s) {
  if (s.adblock === 'off' || !engine.ready) return null
  const aggressive = s.adblock === 'aggressive'
  const res = xResources(JSON.parse(engine.shields.url_cosmetic_resources(frameUrl, aggressive)), frameUrl, settings.global)
  const site = etld1(frameUrl)
  const label = site.split('.')[0]
  const crossOriginToTop = frameId !== 0 && (() => { try { return new URL(frameUrl).origin !== new URL(topUrl).origin } catch { return true } })()
  const script = res.injected_script || ''
  return {
    hideSelectors: safeSelectors(res.hide_selectors),
    forceHideSelectors: safeSelectors(res.force_hide_selectors),
    exceptions: res.exceptions || [],
    proceduralActions: safeActions(res.procedural_actions, slowPattern),
    generichide: !!res.generichide,
    injectedScript: script.replace(/[{}\s]/g, '') ? script : '',
    hide1pContent: aggressive || crossOriginToTop || site === 'youtube.com',
    vettedSearchEngine: ['duckduckgo', 'qwant', 'bing', 'startpage', 'google', 'yandex', 'ecosia', 'brave'].includes(label),
    siteDomain: site,
    siteHost: hostOf(frameUrl),
    isMainFrame: frameId === 0
  }
}

// frame -> can its blob: workers load scripts? (its CSP)
const workersOpen = new Map()
chrome.webRequest.onHeadersReceived.addListener((d) => { if (d.tabId >= 0) workersOpen.set(`${d.tabId}:${d.frameId}`, letsBlobWorkersLoad(d.responseHeaders)) },
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame', 'sub_frame'] }, ['responseHeaders'])

// tab: known when a frame asked itself
async function frameConfig (tabId, frameId, frameUrl, origin, tab) {
  const page = pageOf({ frameId, url: frameUrl, origin, tabUrl: isWeb(tab?.url) ? tab.url : tabs.get(tabId)?.url })
  if (!page) return null
  const { top: topUrl, url } = page
  const s = settings.forHost(hostOf(topUrl))
  if (!s.shields) return { shields: false }
  if (challenges.covers(tabId, frameId, frameUrl, origin)) return { ...CHALLENGE_CONFIG }
  const g = settings.global
  const exceptions = webcompatExceptions(topUrl)
  const { token, word, hook } = await tokens.for(etld1(topUrl) || hostOf(topUrl), await tabs.context(tabId, tab))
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
    gpc: !!g.gpc,
    deAmp: g.deAmp,
    forceEnglish: !!g.forceEnglish,
    word,
    hook,
    skipMainWorldProtections: true, // see runInPage()
    open: isWeb(frameUrl) ? workersOpen.get(`${tabId}:${frameId}`) : undefined,
    skipTwitchVaft: true, // MV3 injects twitch/vaft.js directly via registered MAIN-world content script
    twitchAdblock: twitch,
    twitchOverlay,
    pageCss: (twitch ? TWITCH_SDA_CSS : '') + (frameId === 0 ? googleCss(url, g) + xCss(url, s, g) : ''),
    farbling: s.fingerprinting === 'off' || exceptions.includes('all-fingerprinting')
      ? null
      : { token, exceptions, reduceLanguage: g.reduceLanguage && !g.forceEnglish && !exceptions.includes('language') && !challenges.keepsLanguage(url, topUrl) },
    cosmetic: cosmeticFor(url, topUrl, frameId, s)
  }
}

chrome.webNavigation.onCommitted.addListener(async (d) => {
  await ensureReady()
  if (d.frameId === 0) {
    tabs.committed(d.tabId, d.url)
    challenges.onCommitted(d.tabId, d.url)
    upgraded.delete(d.tabId)
    scheduleBadge(d.tabId)
  }
  if (!/^(https?|blob|data):/.test(d.url)) return // blank ones ask for themselves

  const cfg = await frameConfig(d.tabId, d.frameId, d.url, originOf(d.url))
  if (!cfg) return
  runInPage(d.tabId, d.frameId, d.documentId, cfg)
  chrome.scripting.executeScript({
    target: frameTarget(d.tabId, d.frameId, d.documentId),
    injectImmediately: true,
    func: (c) => { if (self.__shieldsDeliver) self.__shieldsDeliver(c); else self.__shieldsPending = c },
    args: [cfg]
  }).catch(() => {})
})

// Farbling, GPC and scriptlets in the page's own world. chrome.scripting isn't
// subject to the page's CSP. Once per document: the commit event and the content
// script's own request both end up here.
const frameTarget = (tabId, frameId, documentId) => documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [frameId] }
const injected = new Set()
function runInPage (tabId, frameId, documentId, cfg) {
  const script = cfg.cosmetic?.injectedScript
  if (cfg.cosmetic) cfg.cosmetic.injectedScript = '' // not for content.js
  if (!cfg.shields || tabId < 0) return
  if (documentId) {
    if (injected.has(documentId)) return
    injected.add(documentId)
    if (injected.size > 2000) injected.delete(injected.values().next().value)
  }
  const run = (func, args) => chrome.scripting.executeScript({ target: frameTarget(tabId, frameId, documentId), world: 'MAIN', injectImmediately: true, func, args }).catch(() => {})
  if (cfg.twitchOverlay) run((o) => window.dispatchEvent(new CustomEvent('shields-twitch-i18n', { detail: o })), [cfg.twitchOverlay])
  for (const [key, calls] of scriptletCalls(script)) run(SCRIPTLETS[key], [calls, cfg.deAmp])
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ensureReady()
  tabs.forget(tabId)
  if (PLUS) chrome.storage.session.remove(hostsKey(tabId)).catch(() => {})
  challenges.forget(tabId)
  upgraded.delete(tabId)
  for (const k of workersOpen.keys()) if (k.startsWith(tabId + ':')) workersOpen.delete(k)
})
forget.listen(etld1, ensureReady)

// What the panel shows
function tabReport (tabId, tab) {
  const url = shownUrl(tab?.url)
  const host = hostOf(url)
  const t = tabs.get(tabId)
  const { stats, blocked } = t && t.host === host ? t : { stats: newStats(), blocked: [] }
  const plus = PLUS ? { hosts: hostList(stats.hosts, etld1), rules: settings.global.hostRules } : {}
  return { ...plus, url, host, site: url && etld1(url), stats, blocked: blocked.slice(-200), settings: { ...settings.forHost(host), forget: forget.has(url) }, engine: engine.status }
}

// ---------------------------------------- messages
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!allowed(msg, sender)) return
  const tabId = sender.tab ? sender.tab.id : msg.tabId
  ;(async () => {
    await ensureReady()
    const shared = handleShared(msg, sender)
    if (shared) { reply(await shared); return }
    switch (msg.type) {
      case 'frameConfig': {
        const cfg = await frameConfig(tabId, sender.frameId, sender.url, sender.origin, sender.tab)
        if (cfg) runInPage(tabId, sender.frameId, sender.documentId, cfg)
        reply(cfg)
        return
      }
      case 'hiddenClassIdSelectors': {
        if (!engine.ready) { reply(null); return }
        reply(hiddenClassIds(msg))
        return
      }
      case 'userGesture':
        popups.recordGesture(tabId, { href: msg.href, target: msg.target, newTabIntent: msg.newTabIntent, interactive: msg.interactive, browserUi: msg.browserUi })
        reply(true)
        return
      case 'injectStylesheet':
        if (typeof msg.css === 'string' && tabId >= 0 && sender.documentId && !loadsSomething(msg.css)) {
          chrome.scripting.insertCSS({
            target: { tabId, documentIds: [sender.documentId] },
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
        reply(tabReport(msg.tabId, await chrome.tabs.get(msg.tabId).catch(() => null)))
        return
      }
      case 'startPicker':
        reply(await startPicker(msg.tabId, msg.mode).then(() => true, () => false))
        return
      case 'updateLists': {
        const res = await engine.updateLists()
        await loadData()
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
        httpAllowed.set(authority(msg.url), 'user')
        saveSessionSets()
        await dnr.syncSettings()
        reply(true)
        return
    }
  })().catch((err) => { console.error(err); reply(null) })
  return true
})

// ---------------------------------------- settings sync & lifecycle
settings.onChange(async (e) => {
  if (e.type === 'all' || (e.type === 'global' && e.keys.includes('language'))) createMenus()
  if (e.type === 'global' && e.keys.every((k) => ['lastListUpdate', 'listUpdateHours', 'language'].includes(k))) return
  if (e.type === 'all' || (e.type === 'global' && e.keys.some((k) => ['lists', 'customFilters', 'autoRegionalLists', 'subscriptions'].includes(k)))) {
    await engine.load()
    await dnr.syncFilters()
  }
  await Promise.all([dnr.syncSettings(), applyControls(settings)])
  for (const id of tabs.keys()) scheduleBadge(id)
})
chrome.contextMenus.onClicked.addListener(onMenu)

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === 'update-lists') {
    await ensureReady()
    await dailyCheck()
    if (await engine.onAlarm()) { await loadData(); await dnr.syncAll() }
  }
})

async function onBoot () {
  await ensureReady()
  forget.start()
  await dnr.syncAll()
  await applyControls(settings)
  createMenus()
  engine.maybeScheduleUpdate()
}

chrome.runtime.onInstalled.addListener(() => { onBoot() })
chrome.runtime.onStartup.addListener(() => { onBoot() })
ensureReady()
