// Chrome MV3 network layer: maps Shields settings and filter lists onto
// declarativeNetRequest (DNR).
//
// Priorities (higher wins):
//     1..30   Aggressive-only rules: first-party requests from Brave's default lists
//        50   "Standard mode spares first-party requests" allow rule
//   101..130  every other list rule
//   201..230  the user's own custom filters
//      1000   Trackers & ads blocking = "Allow all" for a site
//      2000   optional per-site blocking of third-party scripts / frames / fonts, and
//             the user's rules per site and domain
//      5000   privacy features: GPC, referrer, language, query filter, HTTPS
//      5100   never upgrade local addresses, or a port that may use HTTP
//     10000   Shields down
//     10001   the extension itself never uses HTTP
//
// Dynamic rule ids: 1..999999 come from filter lists (blocking ones below
// 500000), 1000000+ from settings (blocking ones from 2000000).
import { CHALLENGE_HOSTS } from '../shared/challenge.js'
import { LANGUAGE_HOSTS } from '../shared/language.js'
import { convertFilterList, removeParamRules, isValidDnrDomain, ALL_RESOURCE_TYPES as ALL_TYPES, isStandIn } from './abp-to-dnr.js'
import { LIST_PRIORITY } from './priorities.js'
import { withParents } from '../shared/hostrules.js'
import { isTwitchHost, shouldBlockTwitchAds } from '../shared/twitch.js'

const USER_PRIORITY = 200
const SETTINGS_ID = 1000000
const SETTINGS_BLOCK_ID = 1000000 // added to the id of rules that block
const ALLOW_ID = 500000
const RESERVED_FOR_SETTINGS = 1000
const MAX_EXACT = 300 // hosts with an expression of their own; Chrome has a limit for those

// Router pages, NAS boxes, dev servers: plain HTTP is normal there
export const LOCAL_HTTP = '^http://(\\d+\\.\\d+\\.\\d+\\.\\d+|\\[[0-9a-f:.]+\\]|[^/.:]+|[^/:]+\\.(local|localhost|lan|internal|home\\.arpa|onion|test))(:\\d+)?/'

function acceptLanguage (g) {
  if (g.forceEnglish) return 'en-US,en;q=0.9'
  const l = navigator.language || 'en-US'
  const base = l.split('-')[0]
  return l === base ? l : `${l},${base};q=0.9`
}

// Valid DNR domains from Brave patterns like "*://*.x.com/*"; null = everything
function domainsFromPatterns (patterns) {
  const out = new Set()
  for (const p of patterns || []) {
    if (p === '*://*/*' || p === '<all_urls>') return null
    const m = /^[^:]+:\/\/(?:\*\.)?([^/:*]+)/.exec(p)
    if (m && isValidDnrDomain(m[1].toLowerCase())) out.add(m[1].toLowerCase())
  }
  return [...out]
}

// Did this matched rule block something (or replace it with a stand-in)?
export const isBlockingId = (id) => id < ALLOW_ID || id >= SETTINGS_ID + SETTINGS_BLOCK_ID

const isUnsafe = (r) => r.action.type === 'redirect' || r.action.type === 'modifyHeaders'

// The rules per site and domain (shared/hostrules.js) together with the three switches
// for third-party parts, which they can overrule. In Chrome's rules a "noop" can't
// switch off another one, so nothing here overlaps: for each site its verdicts are
// worked out first, and every rule only covers what it decides.
export const MOST_HOST_RULES = 600
export function hostConditions (settings) {
  const rules = settings.hostRules
  // sites with rules, or with their own say about one of the switches
  const switched = Object.keys(settings.sites).filter((h) => ['scripts3p', 'frames3p', 'fonts'].some((k) => k in settings.sites[h]))
  const others = [...new Set([...rules.sites(), ...switched])].filter(isValidDnrDomain)
  const domains = rules.domains().filter(isValidDnrDomain)
  const parts = ALL_TYPES.filter((t) => t !== 'main_frame')
  const out = []
  for (const site of ['*', ...others]) {
    const inner = others.filter((h) => site === '*' || h.endsWith('.' + site))
    const where = { ...(site === '*' ? {} : { initiatorDomains: [site] }), ...(inner.length ? { excludedInitiatorDomains: inner } : {}) }
    const s = site === '*' ? settings.defaults : settings.forHost(site)
    if (!s.shields) continue
    const pageRule = rules.verdict({ from: site, to: site, type: 'inline-script' })
    if (pageRule?.action === 'block') out.push({ action: 'inline', condition: { ...(site === '*' ? {} : { requestDomains: [site] }), ...(inner.length ? { excludedRequestDomains: inner } : {}), resourceTypes: ['main_frame', 'sub_frame'] } })

    // rules about a domain
    const known = new Map()
    for (const d of domains) { const v = rules.find(site, d, '*'); if (v) known.set(d, v.action) }
    const plain = { block: [], allow: [] }
    for (const [d, action] of known) {
      const above = withParents(d).slice(1).find((h) => known.has(h))
      if (action === 'noop' || (above && known.get(above) === action)) continue
      const below = [...known].filter(([h, a]) => h.endsWith('.' + d) && a !== action).map(([h]) => h)
      if (below.length) out.push({ action, condition: { ...where, requestDomains: [d], excludedRequestDomains: below, resourceTypes: parts } })
      else plain[action].push(d)
    }
    for (const action of ['block', 'allow']) if (plain[action].length) out.push({ action, condition: { ...where, requestDomains: plain[action], resourceTypes: parts } })

    // rules about a type, and the switches, for all other domains
    const rest = known.size ? { excludedRequestDomains: [...known.keys()] } : {}
    for (const third of [false, true]) {
      const by = { block: [], allow: [] }
      for (const type of parts) {
        const v = rules.verdict({ from: site, to: '', type, third })
        const action = v ? v.action : (type === 'font' && s.fonts) || (third && ((type === 'script' && s.scripts3p) || (type === 'sub_frame' && s.frames3p))) ? 'block' : null
        if (by[action]) by[action].push(type)
      }
      for (const action of ['block', 'allow']) if (by[action].length) out.push({ action, condition: { ...where, ...rest, domainType: third ? 'thirdParty' : 'firstParty', resourceTypes: by[action] } })
    }
  }
  return out
}
const INLINE_OFF = "script-src * blob: data: 'unsafe-eval'"

// Rules derived from settings. Pure, so it can be unit-tested.
export function settingsRules ({ settings: s, queryFilterRules = [], httpsExceptions = [], langExceptions = [], referrerExceptions = [], httpAllowed = [], ownId = null }) {
  const g = s.global
  const d = s.defaults
  const rules = []
  let id = SETTINGS_ID
  const add = (priority, action, condition) => rules.push({ id: (action.type === 'block' ? SETTINGS_BLOCK_ID : 0) + id++, priority, action, condition })
  const hosts = Object.keys(s.sites).filter(isValidDnrDomain).map((h) => [h, s.forHost(h)])
  const pick = (fn) => hosts.filter(([, e]) => fn(e)).map(([h]) => h)
  const up = (e) => e.shields
  const some = (key, list) => list.length ? { [key]: [...new Set(list)] } : {}
  // Exactly this host as the page, not its subdomains and not embeds of it
  const allowPage = (host, priority) => {
    for (const scheme of ['http', 'https']) {
      add(priority, { type: 'allowAllRequests' }, { regexFilter: `^${scheme}://${host.replace(/\./g, '\\.')}(:\\d+)?/`, resourceTypes: ['main_frame'] })
    }
  }

  // --- our own list downloads: names like "cookie-notice" match filters ---
  if (ownId) {
    add(10000, { type: 'allow' }, { initiatorDomains: [ownId] })
    // not even on the way to somewhere else: anyone on the network could answer
    add(10001, { type: 'block' }, { initiatorDomains: [ownId], urlFilter: '|http://' })
  }

  // --- Shields down / Allow all ---
  if (!d.shields) add(10000, { type: 'allowAllRequests' }, { resourceTypes: ['main_frame'], ...some('excludedRequestDomains', pick(up)) })
  for (const h of pick((e) => !up(e))) allowPage(h, 10000)
  if (d.adblock === 'off') add(1000, { type: 'allow' }, { ...some('excludedInitiatorDomains', pick((e) => up(e) && e.adblock !== 'off')) })
  else for (const h of pick((e) => up(e) && e.adblock === 'off')) allowPage(h, 1000)

  // --- Standard vs Aggressive, per site ---
  // The first-party rulesets are on whenever any site is Aggressive; this rule
  // switches them back off everywhere else. Brave always blocks YouTube's own ads too.
  const aggressive = [...new Set(['youtube.com', ...pick((e) => up(e) && e.adblock === 'aggressive')])]
  if (d.adblock !== 'aggressive') {
    add(50, { type: 'allow' }, { domainType: 'firstParty', excludedInitiatorDomains: aggressive })
  } else {
    const standard = pick((e) => up(e) && e.adblock === 'standard').filter((h) => !/(^|\.)youtube\.com$/.test(h))
    if (standard.length) add(50, { type: 'allow' }, { domainType: 'firstParty', initiatorDomains: standard })
  }

  // --- optional third-party switches ---
  const mine = s.hostRules?.size ? hostConditions(s) : null
  if (mine?.length > MOST_HOST_RULES) console.warn(`Shields: ${mine.length - MOST_HOST_RULES} rules per site left out`)
  for (const { action, condition } of (mine || []).slice(0, MOST_HOST_RULES)) {
    if (action === 'inline') add(5000, { type: 'modifyHeaders', responseHeaders: [{ header: 'Content-Security-Policy', operation: 'append', value: INLINE_OFF }] }, condition)
    else add(2000, { type: action }, condition)
  }
  if (!mine) for (const [key, type, party] of [['scripts3p', 'script', true], ['frames3p', 'sub_frame', true], ['fonts', 'font', false]]) {
    const cond = { resourceTypes: [type], ...(party ? { domainType: 'thirdParty' } : {}) }
    if (d[key]) add(2000, { type: 'block' }, { ...cond, ...some('excludedInitiatorDomains', pick((e) => !up(e) || !e[key])) })
    else {
      const on = pick((e) => up(e) && e[key])
      if (on.length) add(2000, { type: 'block' }, { ...cond, initiatorDomains: on })
    }
  }
  if (g.cspReports) add(2000, { type: 'block' }, { resourceTypes: ['csp_report'] })

  // --- privacy headers ---
  if (g.gpc) add(5000, { type: 'modifyHeaders', requestHeaders: [{ header: 'Sec-GPC', operation: 'set', value: '1' }] }, { resourceTypes: ALL_TYPES })
  if (g.referrers) {
    // Chrome's default already caps cross-site referrers; only sites asking for
    // MORE need correcting. Stricter policies (no-referrer) are left alone.
    add(5000, { type: 'modifyHeaders', responseHeaders: [{ header: 'Referrer-Policy', operation: 'set', value: 'strict-origin-when-cross-origin' }] }, {
      resourceTypes: ['main_frame', 'sub_frame'],
      ...some('excludedRequestDomains', referrerExceptions),
      responseHeaders: [{ header: 'referrer-policy', values: ['*unsafe-url*', '*no-referrer-when-downgrade*'] }]
    })
  }
  // Not for requests made by scripts: a rule can't tell whether the page chose the
  // language itself, and replacing that breaks sites (see shared/language.js).
  const PARTS = ALL_TYPES.filter((t) => t !== 'main_frame' && t !== 'xmlhttprequest')
  const language = { type: 'modifyHeaders', requestHeaders: [{ header: 'Accept-Language', operation: 'set', value: acceptLanguage(g) }] }
  if (g.forceEnglish) add(5000, language, { resourceTypes: ['main_frame', ...PARTS], excludedRequestDomains: CHALLENGE_HOSTS })
  else if (g.reduceLanguage) {
    const fpOff = pick((e) => e.fingerprinting === 'off')
    if (d.fingerprinting !== 'off') {
      const skip = [...fpOff, ...langExceptions]
      add(5000, language, { resourceTypes: ['main_frame'], excludedRequestDomains: [...skip, ...CHALLENGE_HOSTS] })
      add(5000, language, { resourceTypes: PARTS, excludedRequestDomains: CHALLENGE_HOSTS, ...some('excludedInitiatorDomains', skip) })
    } else {
      const on = pick((e) => up(e) && e.fingerprinting !== 'off').filter((h) => !langExceptions.includes(h))
      if (on.length) {
        add(5000, language, { resourceTypes: ['main_frame'], requestDomains: on })
        add(5000, language, { resourceTypes: PARTS, excludedRequestDomains: CHALLENGE_HOSTS, initiatorDomains: on })
      }
    }
  }

  // --- tracking parameters (query-filter.json) ---
  if (g.queryFilter) {
    for (const q of queryFilterRules) {
      if (!q.params?.length) continue
      const inc = domainsFromPatterns(q.include)
      if (inc && !inc.length) continue
      const exc = ['urldefense.com', ...(domainsFromPatterns(q.exclude) || [])]
      const cond = { resourceTypes: ALL_TYPES.filter((t) => t !== 'websocket'), requestMethods: ['get'], domainType: 'thirdParty', ...(inc ? { requestDomains: inc } : {}), excludedRequestDomains: exc }
      for (const r of removeParamRules(q.params, cond, 5000)) add(r.priority, r.action, r.condition)
    }
  }

  // --- HTTPS upgrades ---
  // An exception is for one host, but a domain in a rule includes its subdomains:
  // upgrade those again. httpAllowed can name a port: any other is upgraded too.
  const off = pick((e) => up(e) && e.https === 'off')
  const allowed = httpAllowed.filter(isValidDnrDomain)
  const plain = [...allowed, ...httpsExceptions].filter(isValidDnrDomain)
  const all = [...new Set([...plain, ...(d.https !== 'off' ? off : [])])]
  const re = (h) => h.replace(/\./g, '\\.')
  const page = { resourceTypes: ['main_frame'] }
  const upgrade = { urlFilter: '|http://', resourceTypes: ['main_frame'] }
  if (d.https !== 'off') add(5000, { type: 'upgradeScheme' }, { ...upgrade, ...some('excludedRequestDomains', all) })
  else {
    const on = pick((e) => up(e) && e.https !== 'off').filter((h) => !plain.includes(h))
    if (on.length) add(5000, { type: 'upgradeScheme' }, { ...upgrade, requestDomains: on })
  }
  for (const h of (d.https !== 'off' ? all : []).slice(0, MAX_EXACT)) {
    const inner = all.filter((x) => x.endsWith('.' + h))
    const ports = allowed.includes(h) && !off.includes(h) && !httpsExceptions.includes(h) ? `|${re(h)}:\\d+/` : ''
    add(5000, { type: 'upgradeScheme' }, { ...page, regexFilter: `^http://([^/]+\\.${re(h)}[:/]${ports})`, requestDomains: [h], ...some('excludedRequestDomains', inner) })
  }
  for (const h of httpAllowed) {
    const [host, port] = h.split(':')
    if (port && /^\d+$/.test(port) && isValidDnrDomain(host)) add(5100, { type: 'allow' }, { ...page, regexFilter: `^http://${re(host)}:${port}/` })
  }
  add(5100, { type: 'allow' }, { ...page, regexFilter: LOCAL_HTTP })
  return rules
}

// Keeps rules within Chrome's dynamic limits, in the order given
export function withinLimits (rules, { total, unsafe, regex }) {
  const kept = []
  let u = 0
  let x = 0
  for (const r of rules) {
    if (kept.length >= total) break
    if (isUnsafe(r)) { if (u >= unsafe) continue; u++ }
    if (r.condition.regexFilter) { if (x >= regex) continue; x++ }
    kept.push(r)
  }
  return { kept, dropped: rules.length - kept.length }
}

// Where the Twitch script runs: everywhere on twitch.tv except hosts that are
// switched off, or only on hosts that are switched on.
export function twitchMatches (settings, on) {
  const hosts = Object.keys(settings.sites).filter(isTwitchHost)
  const pattern = (h) => `*://${h}/*`
  // a host without its own settings shows what the default is
  if (on('default.twitch.tv')) return { matches: ['*://*.twitch.tv/*'], excludeMatches: hosts.filter((h) => !on(h)).map(pattern) }
  return { matches: hosts.filter(on).map(pattern), excludeMatches: [] }
}

export class DnrManager {
  constructor ({ settings, engine }) {
    this.settings = settings
    this.engine = engine
    this.manifest = { lists: {} }
    this.redirectMap = {}
    this.data = {}
    this.httpAllowed = () => []
    this.queue = Promise.resolve()
  }

  async init ({ httpAllowed }) {
    this.httpAllowed = httpAllowed
    const json = async (p) => (await fetch(chrome.runtime.getURL(p))).json()
    this.manifest = await json('rulesets/manifest.json')
    this.redirectMap = await json('redirects/map.json')
    this.standInData = await json('redirects/data.json')
  }

  setData ({ queryFilterRules, httpsExceptions, webcompatRaw }) {
    const except = (name) => webcompatRaw.filter((r) => (r.exceptions || []).includes(name)).flatMap((r) => domainsFromPatterns(r.include) || [])
    this.data = { queryFilterRules, httpsExceptions: [...httpsExceptions], langExceptions: [...new Set([...except('language'), ...LANGUAGE_HOSTS])], referrerExceptions: except('referrer') }
  }

  run (fn) {
    const p = this.queue.then(fn)
    this.queue = p.catch((e) => console.error('DNR sync failed:', e))
    return this.queue
  }

  // Settings changed
  syncSettings () { return this.run(async () => { await this.rulesets(); await this.settingsRules(); await this.twitch() }) }
  // Lists or custom filters changed
  syncFilters () { return this.run(async () => { await this.rulesets(); await this.filterRules() }) }
  syncAll () { return Promise.all([this.syncSettings(), this.syncFilters()]) }

  async rulesets () {
    const s = this.settings
    const effective = [s.defaults, ...Object.keys(s.sites).map((h) => s.forHost(h))]
    const blocking = effective.some((e) => e.shields && e.adblock !== 'off')
    const want = new Set()
    if (blocking) {
      for (const entry of this.engine.catalog) {
        const rs = this.manifest.lists[entry.uuid]
        if (!rs || !this.engine.isEnabled(entry)) continue
        want.add(rs.std)
        if (rs.agg1p) want.add(rs.agg1p) // for YouTube and Aggressive sites, see settingsRules()
      }
    }
    const have = new Set(await chrome.declarativeNetRequest.getEnabledRulesets())
    const enableRulesetIds = [...want].filter((x) => !have.has(x))
    const disableRulesetIds = [...have].filter((x) => !want.has(x))
    if (enableRulesetIds.length || disableRulesetIds.length) {
      await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds, disableRulesetIds })
    }
  }

  async replace (inRange, rules) {
    const old = (await chrome.declarativeNetRequest.getDynamicRules()).map((r) => r.id).filter(inRange)
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old })
    return this.addSafely(rules)
  }

  // One invalid rule makes Chrome reject the whole batch: split until found
  async addSafely (rules) {
    if (!rules.length) return 0
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({ addRules: rules })
      return 0
    } catch (e) {
      if (rules.length === 1) { console.warn('rule rejected:', e.message, rules[0]); return 1 }
      const mid = rules.length >> 1
      return await this.addSafely(rules.slice(0, mid)) + await this.addSafely(rules.slice(mid))
    }
  }

  async settingsRules () {
    const rules = settingsRules({ settings: this.settings, ...this.data, httpAllowed: [...this.httpAllowed()], ownId: chrome.runtime.id })
    // in one call, so there is no moment without e.g. a "Shields down" rule
    const old = (await chrome.declarativeNetRequest.getDynamicRules()).map((r) => r.id).filter((i) => i >= SETTINGS_ID)
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old, addRules: rules })
    } catch (e) {
      console.error('settings rules rejected, adding one by one', e)
      await this.replace((i) => i >= SETTINGS_ID, rules)
    }
  }

  // Custom filters, lists that aren't in the package, and what has been added
  // to packaged lists since the package was built.
  async filterRules () {
    const DNR = chrome.declarativeNetRequest
    const opts = { redirectMap: this.redirectMap, standInData: this.standInData, allowStartId: null }
    const all = convertFilterList(this.settings.global.customFilters, { ...opts, priorityOffset: USER_PRIORITY }).rules
    for (const entry of this.engine.enabledLists()) {
      const packaged = this.manifest.lists[entry.uuid]
      let info
      try { info = await this.engine.listInfo(entry) } catch { continue }
      if (!packaged) {
        all.push(...convertFilterList(info.text, { ...opts, priorityOffset: LIST_PRIORITY }).rules)
      } else if (info.updated) {
        const known = new Set((await this.engine.bundledText(entry)).split(/\r?\n/))
        const added = info.text.split(/\r?\n/).filter((l) => !known.has(l)).join('\n')
        if (entry.first_party_protections) {
          all.push(...convertFilterList(added, { ...opts, mode: 'standard-default', priorityOffset: LIST_PRIORITY }).rules)
          all.push(...convertFilterList(added, { ...opts, mode: 'aggressive-1p' }).rules)
        } else all.push(...convertFilterList(added, { ...opts, priorityOffset: LIST_PRIORITY }).rules)
      }
    }
    // Ask first: a pattern over Chrome's size limit would be refused with a warning
    const fits = await Promise.all(all.map(async ({ condition: c }) => !c.regexFilter || (await DNR.isRegexSupported({ regex: c.regexFilter, isCaseSensitive: !!c.isUrlFilterCaseSensitive })).isSupported))
    const usable = all.filter((_, i) => fits[i])
    const { kept, dropped } = withinLimits(usable, {
      total: (DNR.MAX_NUMBER_OF_DYNAMIC_RULES || 30000) - RESERVED_FOR_SETTINGS,
      unsafe: (DNR.MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES || 5000) - RESERVED_FOR_SETTINGS,
      regex: (DNR.MAX_NUMBER_OF_REGEX_RULES || 1000) - 500
    })
    let block = 1
    let other = ALLOW_ID
    const rules = kept.map((r) => ({ ...r, id: r.action.type === 'block' || isStandIn(r.action) ? block++ : other++ }))
    const rejected = await this.replace((i) => i < SETTINGS_ID, rules)
    this.engine.status = { ...this.engine.status, dynamicRules: rules.length - rejected, droppedRules: dropped + rejected + all.length - usable.length }
  }

  async twitch () {
    const id = 'twitch-vaft'
    const on = (host) => shouldBlockTwitchAds(host, this.settings.forHost(host), this.settings.global)
    const t = twitchMatches(this.settings, on)
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id] })
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [id] })
    if (!t.matches.length) return
    await chrome.scripting.registerContentScripts([{
      id,
      matches: t.matches,
      ...(t.excludeMatches.length ? { excludeMatches: t.excludeMatches } : {}),
      js: ['twitch/vaft.js'],
      world: 'MAIN',
      runAt: 'document_start',
      allFrames: true
    }])
  }
}
