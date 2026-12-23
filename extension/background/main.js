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
//   brave_farbling_service (per-site token)       -> tokens.js
import { engine } from './engine.js'
import { settings } from './settings.js'
import { Debouncer } from './debounce.js'
import { QueryFilter } from './queryfilter.js'
import { PatternSet, toURL } from './urlpattern.js'
import { PopupBlocker, slowPattern } from './popups.js'
import { Tabs, pageOf, shownUrl, stillThere, mayUseHttp, authority, isWeb, originOf, hostOf, newStats } from './frames.js'
import { Tokens } from './tokens.js'
import { applyControls } from './controls.js'
import { dailyCheck } from './updates.js'
import { handleShared, allowed } from './messages.js'
import { forget } from './forget.js'
import { standIns } from './standins.js'
import { PACKAGE } from '../shared/package.js'
import { createMenus, onMenu, startPicker } from './menus.js'
import { loadText } from '../shared/lang.js'
import { addNonce, letsBlobWorkersLoad } from './csp.js'
import { watchWorkerFiles } from './workers.js'
import { EARLY } from '../shared/early.js'
import { shouldBlockTwitchAds, TWITCH_SDA_CSS } from '../shared/twitch.js'
import { googleCss } from '../shared/google.js'
import { safeActions, safeSelectors, loadsSomething } from '../shared/safe-css.js'
import { safeCsp } from '../shared/safe-csp.js'
import { xCss, xResources } from '../shared/x.js'
import { Challenges, CHALLENGE_CONFIG, isChallengeHost } from '../shared/challenge.js'
import { LANGUAGE_HOSTS, setByPage } from '../shared/language.js'
import { Uncloaker } from './cname.js'
import { PLUS } from '../shared/edition.js'
import { log } from './log.js'
import { ownRule, countHost, hostList } from './ownrules.js'
import { filterPage } from './htmlfilter.js'

// ---------------------------------------------------------------- state ---
const upgraded = new Map() //        tabId -> { id: requestId, httpUrl, httpsUrl, mode }
const httpAllowed = new Map() //     host[:port] that may use HTTP this session, see mayUseHttp()
const proceedAllowed = new Set() //  hosts the user chose to visit despite domain blocking
const nonces = new Map() //          'tabId:frameId' -> CSP nonce for our page scripts
const redirectSources = new Map() // requestId -> previous URL (for query filter)
let debouncer = null
let queryFilter = null
let webcompat = []
let httpsExceptions = new Set()

const etld1 = (url) => engine.etld1(url)
const tabs = new Tabs(etld1)
const tabState = (tabId) => tabs.state(tabId)
const sameSite = (a, b) => engine.sameSite(a, b)

function isLocalHost (host) {
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':') || !host.includes('.') || host.endsWith('.onion')
}

const tokens = new Tokens()
tabs.watch((open) => { tokens.closed(open); uncloaker.closed(open) })
forget.cleared = (site) => tokens.renew(site)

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
    log.add({ tab: tabId, type: 'popup', url, top: tabs.get(tabId)?.url, did: 'block' })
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

const topUrlFor = (d) => tabs.topOf(d)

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
  const { stats } = tabs.asked(tabId, url, d.requestId)
  if (upgraded.get(tabId)?.id !== d.requestId) upgraded.delete(tabId)
  const s = settings.forHost(host)
  if (!s.shields) return
  const g = settings.global

  if (g.debounce && debouncer) {
    const dest = debouncer.debounce(url)
    if (dest && dest !== url) { stats.redirects++; return { redirectUrl: dest } }
  }
  if (g.queryFilter && queryFilter) {
    const clean = queryFilter.maybeApply({ url, method: d.method, initiator: d.initiator, redirectSource: redirectSources.get(d.requestId) })
    if (clean && clean !== url) return { redirectUrl: clean }
  }
  if (s.https !== 'off' && url.startsWith('http://') && !isLocalHost(host) &&
      !httpsExceptions.has(host) && !mayUseHttp(httpAllowed, authority(url), s.https)) {
    const httpsUrl = 'https://' + url.slice(7)
    upgraded.set(tabId, { id: d.requestId, httpUrl: url, httpsUrl, mode: s.https })
    stats.httpsUpgrades++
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

const uncloaker = new Uncloaker(chrome.dns, !!chrome.webRequest.filterResponseData) // only Firefox has that, and waits
const OWN = new RegExp('^' + chrome.runtime.getURL('').slice(0, -1) + '/?$')
function onBeforeRequest (d) {
  if (!/^(https?|wss?):/.test(d.url)) return
  if (d.type !== 'main_frame' && OWN.test(d.initiator || '')) {
    // Our own list downloads: never over HTTP, not even on the way to somewhere else
    if (/^http:/.test(d.url)) return { cancel: true }
    if (d.tabId < 0) return
  }
  if (d.type === 'main_frame') {
    const verdict = onMainFrame(d)
    if (log.on) note(d, d.url, verdict)
    return verdict
  }

  const top = topUrlFor(d)
  const s = settings.forHost(hostOf(top))
  if (!s.shields) { if (log.on) note(d, top); return }
  const verdict = engine.ready ? checkRequest(d, top, s) : undefined
  const done = (v) => {
    const out = v || withoutTrackingParams(d)
    if (PLUS) note(d, top, out)
    return out
  }
  return verdict instanceof Promise ? verdict.then(done) : done(verdict)
}

// Plus: what became of a request, for the panel's list of hosts and the request log
function note (d, top, out) {
  const did = out?.cancel ? 'block' : d.why?.standIn ? 'replace' : out?.redirectUrl ? 'redirect' : 'allow'
  if (d.type !== 'main_frame' && d.tabId >= 0) countHost(tabs.statsFor(d.tabId, top).hosts, hostOf(d.url), did === 'block' || did === 'replace')
  if (!log.on) return
  const { by, ask, cname } = d.why || {}
  log.add({ tab: d.tabId, type: d.type, method: d.method, url: d.url, top, did, by, ask, cname, to: did === 'redirect' ? out.redirectUrl : undefined })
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
  const own = (url) => {
    const rule = PLUS && ownRule({ s, rules: settings.hostRules, url, type: d.type, top, third: !top || !sameSite(url, top) })
    if (rule) d.why = { by: rule.by }
    return rule?.action
  }
  const mine = own(d.url)
  if (mine === 'block') {
    record(d.tabId, 'ads', d.url)
    return { cancel: true }
  }
  if (mine === 'allow' || s.adblock === 'off') return

  const type = REQUEST_TYPES[d.type] || 'other'
  const source = d.initiator && d.initiator !== 'null' ? d.initiator + '/' : top
  if (!source) return
  // Brave always blocks YouTube's own ads too
  const aggressive = s.adblock === 'aggressive' || sameSite(source, 'https://youtube.com/')
  const ask = (url) => JSON.parse(engine.shields.should_start_request(url, type, source, d.method, aggressive))
  const block = (r) => {
    record(d.tabId, 'ads', d.url)
    // Like Brave, serve the neutered resource (mock_data_url) instead of failing
    d.why = { ...d.why, standIn: !!r.redirect && d.type !== 'sub_frame' }
    if (d.why.standIn) return { redirectUrl: standIns.address(r.redirect, d.type) }
    return { cancel: true }
  }
  if (log.on) d.why = { by: d.why?.by, ask: [d.url, type, source, aggressive] }
  const r = ask(d.url)
  if (r.important || (r.matched && !r.has_exception)) return block(r)
  if (r.rewritten_url && r.rewritten_url !== d.url) return { redirectUrl: r.rewritten_url }
  if (r.has_exception || !uncloaker.usable(d)) return
  // Brave's Standard mode doesn't look behind names of the site itself, which is where
  // trackers hide best. Plus does, except for the page's own address, like uBlock Origin.
  const ownName = s.adblock !== 'aggressive' && sameSite(d.url, source)
  if (ownName && (!PLUS || hostOf(d.url) === hostOf(top))) return
  const behind = (real) => {
    if (!real || (ownName && sameSite(real, source))) return
    const cname = hostOf(real)
    const before = d.why
    const mine = PLUS && settings.hostRules.forDomain(hostOf(top), cname)
    if (mine?.action === 'block') {
      d.why = { by: mine.rule, cname }
      record(d.tabId, 'ads', d.url)
      return { cancel: true }
    }
    if (mine?.action === 'allow') return
    const hidden = ask(real)
    d.why = { ...before, cname, ...(before?.ask ? { ask: [real, ...before.ask.slice(1)] } : {}) }
    if (hidden.important || (hidden.matched && !hidden.has_exception)) return block(hidden)
    d.why = before && { ...before, cname }
  }
  const context = tabs.contextNow(d)
  return uncloaker.waits ? uncloaker.realUrl(d, context).then(behind) : behind(uncloaker.knownUrl(d, context))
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

const workersOpen = new Map() // frame -> can its blob: workers load scripts?
const challenges = new Challenges()
let earlyHash = ''
crypto.subtle.digest('SHA-256', new TextEncoder().encode(EARLY)).then((h) => { earlyHash = 'sha256-' + btoa(String.fromCharCode(...new Uint8Array(h))) })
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
const INLINE_OFF = "script-src * blob: data: 'unsafe-eval'" // every script but those
chrome.webRequest.onHeadersReceived.addListener((d) => {
  if (!/^https?:/.test(d.url)) return
  const top = d.type === 'main_frame' ? d.url : topUrlFor(d)
  if (!top) return
  const s = settings.forHost(hostOf(top))
  if (!s.shields) return
  let headers = d.responseHeaders
  let changed = false
  // A page that only looks like a check, until its server is known, is treated as any
  // other here: our scripts may have to get past its CSP.
  const check = isChallengeHost(d.url)

  if (!check && s.adblock !== 'off' && engine.ready) {
    const source = d.type === 'main_frame' ? d.url : top
    const csp = safeCsp(engine.shields.csp_directives(d.url, REQUEST_TYPES[d.type], source))
    if (csp) { headers.push({ name: 'Content-Security-Policy', value: csp }); changed = true }
    const html = PLUS && engine.htmlRules.for(hostOf(d.url), etld1(d.url))
    if (html) {
      const told = (rule) => log.add({ tab: d.tabId, type: 'html', url: d.url, top, did: 'block', by: '##^' + rule })
      const left = headers.filter((h) => !html.headers.includes(h.name.toLowerCase()))
      if (left.length < headers.length) { headers = left; changed = true; html.headers.forEach((h) => told(`responseheader(${h})`)) }
      if (html.selectors.length) filterPage(d, headers, html.selectors, told)
    }
  }
  // Rules per site: scripts written into the page itself. Ours get a nonce below.
  const inline = PLUS && settings.hostRules.verdict({ from: hostOf(top), to: hostOf(d.url), type: 'inline-script' })
  if (inline?.action === 'block') {
    headers.push({ name: 'Content-Security-Policy', value: INLINE_OFF })
    changed = true
    log.add({ tab: d.tabId, type: 'inline-script', url: d.url, top, did: 'block', by: inline.rule })
  }
  // Strict CSPs block inline scripts, including our scriptlets and farbling
  const frame = `${d.tabId}:${d.frameId}`
  workersOpen.set(frame, letsBlobWorkersLoad(headers))
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  const patched = !check && addNonce(headers, nonce, earlyHash)
  if (patched) { headers = patched; changed = true; nonces.set(frame, nonce) } else nonces.delete(frame)
  // Firefox has no contentSettings API: block scripts through the page's CSP
  if (!chrome.contentSettings && s.scripts) { headers.push({ name: 'Content-Security-Policy', value: "script-src 'none'" }); changed = true }
  if (changed) return { responseHeaders: headers }
}, { urls: ['<all_urls>'], types: ['main_frame', 'sub_frame'] },
['blocking', 'responseHeaders', 'extraHeaders'])

chrome.webRequest.onResponseStarted.addListener((d) => challenges.onResponse(d), { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] }, ['responseHeaders'])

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
  if (!u || u.id !== d.requestId || d.url !== u.httpsUrl) return
  upgraded.delete(d.tabId)
  if (d.error === 'net::ERR_ABORTED') return
  if (u.mode === 'strict') {
    chrome.tabs.update(d.tabId, { url: chrome.runtime.getURL('pages/https.html') + '?url=' + encodeURIComponent(u.httpUrl) })
  } else {
    httpAllowed.set(authority(u.httpUrl), 'auto')
    chrome.tabs.update(d.tabId, { url: u.httpUrl })
  }
}, { urls: ['https://*/*'], types: ['main_frame'] })

chrome.webRequest.onCompleted.addListener((d) => {
  const u = upgraded.get(d.tabId)
  if (u && d.url === u.httpsUrl) upgraded.delete(d.tabId)
}, { urls: ['https://*/*'], types: ['main_frame'] })

// Later answers to "which rules are there for these classes and ids?"
function hiddenClassIds (msg) {
  const r = JSON.parse(engine.shields.hidden_class_id_selectors(msg.classes || [], msg.ids || [], msg.exceptions || []))
  return { ...r, hide_selectors: safeSelectors(r.hide_selectors), force_hide_selectors: safeSelectors(r.force_hide_selectors) }
}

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
    hideSelectors: safeSelectors(res.hide_selectors),
    forceHideSelectors: safeSelectors(res.force_hide_selectors),
    exceptions: res.exceptions || [],
    proceduralActions: safeActions(res.procedural_actions, slowPattern),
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
    cspNonce: nonces.get(`${tabId}:${frameId}`),
    open: isWeb(frameUrl) ? workersOpen.get(`${tabId}:${frameId}`) : undefined,
    twitchAdblock: twitch,
    twitchOverlay,
    pageCss: (twitch ? TWITCH_SDA_CSS : '') + (frameId === 0 ? googleCss(url, g) + xCss(url, s, g) : ''),
    farbling: s.fingerprinting === 'off' || exceptions.includes('all-fingerprinting')
      ? null
      : { token, exceptions, reduceLanguage: g.reduceLanguage && !g.forceEnglish && !exceptions.includes('language') && !challenges.keepsLanguage(url, topUrl) },
    cosmetic: cosmeticFor(url, topUrl, frameId, s)
  }
}

// Firefox: our code goes into the files of workers
watchWorkerFiles(frameConfig)

// Fast path: push the config as soon as the frame commits (as uBlock Origin
// does in MV2), so scriptlets and farbling usually land before page scripts.
chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId === 0) {
    tabs.committed(d.tabId, d.url)
    challenges.onCommitted(d.tabId, d.url)
    scheduleBadge(d.tabId)
  }
  if (!/^(https?|blob|data):/.test(d.url)) return // blank ones ask for themselves
  const cfg = await frameConfig(d.tabId, d.frameId, d.url, originOf(d.url))
  if (!cfg) return
  chrome.tabs.executeScript(d.tabId, {
    frameId: d.frameId,
    runAt: 'document_start',
    matchAboutBlank: true,
    // The frame can have moved on to another page by now: that one asks for itself
    code: `((c,u)=>{if(location.href.split('#')[0]!==u)return;if(self.__shieldsDeliver)self.__shieldsDeliver(c);else self.__shieldsPending=c})(${JSON.stringify(cfg)},${JSON.stringify(d.url.split('#')[0])})`
  }, () => void chrome.runtime.lastError)
})

chrome.tabs.onRemoved.addListener((tabId) => {
  tabs.forget(tabId)
  upgraded.delete(tabId)
  challenges.forget(tabId)
  for (const map of [nonces, workersOpen]) for (const k of map.keys()) if (k.startsWith(tabId + ':')) map.delete(k)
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
  const shared = handleShared(msg, sender)
  if (shared) { shared.then(reply); return true }
  switch (msg.type) {
    case 'frameConfig':
      frameConfig(tabId, sender.frameId, sender.url, sender.origin, sender.tab).then(reply, () => reply(null))
      return true
    case 'hiddenClassIdSelectors': {
      if (!engine.ready) return reply(null)
      reply(hiddenClassIds(msg))
      return
    }
    case 'userGesture':
      popups.recordGesture(tabId, { href: msg.href, target: msg.target, newTabIntent: msg.newTabIntent, interactive: msg.interactive, browserUi: msg.browserUi })
      return
    case 'injectStylesheet':
      if (typeof msg.css !== 'string' || loadsSomething(msg.css)) return
      stillThere(tabId, sender).then((yes) => yes && chrome.tabs.insertCSS(tabId, { code: msg.css, frameId: sender.frameId, cssOrigin: 'user', runAt: 'document_start', matchAboutBlank: true }, () => void chrome.runtime.lastError))
      return
    case 'fingerprintingAttempt':
      if (tabId >= 0) { tabState(tabId).stats.fingerprinting++; scheduleBadge(tabId) }
      return
    case 'getTabState': {
      chrome.tabs.get(msg.tabId, (tab) => {
        void chrome.runtime.lastError
        reply(tabReport(msg.tabId, tab))
      })
      return true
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
      httpAllowed.set(authority(msg.url), 'user')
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
if (PLUS) log.listen()

;(async () => {
  await settings.load()
  await engine.init()
  // the build makes these files: without them the engine's data: addresses are used
  if (PACKAGE !== 'source') standIns.load(...await Promise.all(['data/resources.json', 'data/standins.json'].map(async (f) => (await fetch(chrome.runtime.getURL(f))).json())))
  loaded()
  forget.start()
  await loadData()
  applyControls(settings)
  createMenus()
  engine.maybeScheduleUpdate()
  // pick up tabs that were open before the extension started
  chrome.tabs.query({}, (all) => {
    for (const tab of all) {
      if (tab.url && /^https?:/.test(tab.url)) Object.assign(tabState(tab.id), { url: tab.url, host: hostOf(tab.url), site: etld1(tab.url) })
    }
  })
})()
