import { LANGS } from '../shared/lang.js'
import { validSubscriptionUrl, MOVED_LISTS } from './lists.js'
import { PLUS } from '../shared/edition.js'
import { HostRules } from '../shared/hostrules.js'

// Shields settings: global defaults + per-site overrides, mirroring Brave's
// Shields panel and brave://settings/shields. Kept in memory so the webRequest
// handlers can read them synchronously, persisted to chrome.storage.local.

export const SITE_DEFAULTS = {
  shields: true, //               Shields up / down for the site
  adblock: 'standard', //         'aggressive' | 'standard' | 'off'   (Trackers & ads blocking)
  https: 'standard', //           'strict' | 'standard' | 'off'       (Upgrade connections to HTTPS)
  scripts: false, //              Block scripts
  fingerprinting: 'standard', //  'standard' | 'off'                  (Block fingerprinting)
  cookies: 'cross-site', //       'all' | 'cross-site' | 'off'        (Block cookies)
  forget: false, //               Forget me when I close this site (per site only, see forget.js)
  popups: true, //                Block popups, popunders and tab-unders
  // Optional, off by default (uBlock Origin's "medium mode" style switches)
  scripts3p: false, //            Block scripts from other sites
  frames3p: false, //             Block frames from other sites
  fonts: false //                 Block remote fonts
}

export const GLOBAL_DEFAULTS = {
  debounce: true, //              Auto-redirect tracking URLs
  queryFilter: true, //           Strip tracking query parameters
  gpc: true, //                   Global Privacy Control
  deAmp: true, //                 De-AMP (used by scriptlets)
  referrers: true, //             Cap cross-site referrers to the origin
  reduceLanguage: true, //        Prevent sites from fingerprinting me based on my language
  autoRegionalLists: true, //     Enable the regional list for the browser language, like Brave
  twitchAdblock: true, //         Dedicated Twitch video & display ad blocking (TwitchAdSolutions vaft)
  xAds: true, //                  Hide promoted posts on X
  noPings: true, //               Disable hyperlink auditing and Chrome's ad APIs (Brave removes both)
  // Optional, off by default
  webrtc: false, //               Hide local/VPN-bypassing IP addresses from WebRTC
  noPrefetch: false, //           Don't connect to links before they're clicked
  noNotifications: false, //      Block notification permission prompts
  cspReports: false, //           Block CSP violation reports
  forceEnglish: false, //         Tell every site the language is English (US)
  googleAi: false, //             Google Search: hide AI answers
  googlePaa: false, //            Google Search: hide "People also ask"
  googleAiTab: false, //          Google Search: hide the AI Mode tab
  hostRules: '', //              Rules per site and domain, see shared/hostrules.js
  subscriptions: [], //           [{ url, title }] lists added by URL
  updateCheck: true, //           Look for a new release on GitHub once a day
  lists: {}, //                   uuid -> boolean (overrides catalog default_enabled)
  customFilters: '', //           "Create custom filters"
  listUpdateHours: 24, //         How often lists and rules are updated, see LIST_HOURS
  language: 'auto', //            Interface language: 'auto' or one of shared/lang.js
  lastListUpdate: 0
}

export const LIST_HOURS = [1, 6, 12, 24]
// Asked once an hour. The few minutes off keep "every hour" from being missed by
// seconds and becoming every two.
export function listsDue (global, now = Date.now()) {
  const hours = LIST_HOURS.includes(global.listUpdateHours) ? global.listUpdateHours : GLOBAL_DEFAULTS.listUpdateHours
  return now - (global.lastListUpdate || 0) > hours * 3600000 - 5 * 60000
}

// Features Brave Shields doesn't have: gone in the plain edition, so nothing can
// turn them on (unknown keys are ignored everywhere).
export const PLUS_SITE = ['popups', 'scripts3p', 'frames3p', 'fonts']
export const PLUS_GLOBAL = ['twitchAdblock', 'xAds', 'webrtc', 'noPrefetch', 'noNotifications', 'cspReports', 'forceEnglish', 'googleAi', 'googlePaa', 'googleAiTab', 'hostRules']
if (!PLUS) {
  for (const k of PLUS_SITE) delete SITE_DEFAULTS[k]
  for (const k of PLUS_GLOBAL) delete GLOBAL_DEFAULTS[k]
}

const SITE_VALUES = {
  adblock: ['aggressive', 'standard', 'off'],
  https: ['strict', 'standard', 'off'],
  fingerprinting: ['standard', 'off'],
  cookies: ['all', 'cross-site', 'off']
}

class Settings {
  constructor () {
    this.global = { ...GLOBAL_DEFAULTS }
    this.defaults = { ...SITE_DEFAULTS }
    this.rules = new HostRules()
    this.rulesText = ''
    this.sites = {} // hostname -> partial settings
    this.listeners = []
  }

  async load () {
    // Content scripts run beside the pages: keep them away from what is stored here
    // (Firefox can't; nothing that decides what code runs is kept there)
    chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }, () => void chrome.runtime.lastError)
    const s = await chrome.storage.local.get(['global', 'defaults', 'sites'])
    this.global = { ...GLOBAL_DEFAULTS, ...(s.global || {}) }
    this.defaults = { ...SITE_DEFAULTS, ...(s.defaults || {}), forget: false }
    this.sites = s.sites || {}
    // lists that turned out to be in Brave's catalog under another name
    for (const [old, now] of Object.entries(MOVED_LISTS)) if (this.global.lists[old]) this.global.lists = { [now]: true, ...this.global.lists, [old]: false }
  }

  save () {
    return chrome.storage.local.set({ global: this.global, defaults: this.defaults, sites: this.sites })
  }

  forHost (host) {
    return { ...this.defaults, ...(this.sites[host] || {}) }
  }

  // The rules per site and domain, read again only when they changed
  get hostRules () {
    const text = this.global.hostRules || ''
    if (this.rulesText !== text) { this.rulesText = text; this.rules = new HostRules(text) }
    return this.rules
  }

  async setSite (host, patch) {
    const cur = { ...(this.sites[host] || {}), ...patch }
    // drop values equal to the defaults so changing a default still applies
    for (const k of Object.keys(cur)) if (cur[k] === this.defaults[k]) delete cur[k]
    if (Object.keys(cur).length) this.sites[host] = cur
    else delete this.sites[host]
    await this.save()
    await this.emit({ type: 'site', host })
  }

  async setDefaults (patch) {
    Object.assign(this.defaults, patch, { forget: false }) // only ever per site
    await this.save()
    await this.emit({ type: 'defaults' })
  }

  async setGlobal (patch) {
    Object.assign(this.global, patch)
    await this.save()
    await this.emit({ type: 'global', keys: Object.keys(patch) })
  }

  // Everything back to Brave's defaults. Custom filters and added lists are user
  // content: kept (added lists are switched off).
  async resetAll () {
    const { customFilters, subscriptions, lastListUpdate, language } = this.global
    this.global = { ...GLOBAL_DEFAULTS, lists: {}, customFilters, subscriptions, lastListUpdate, language }
    this.defaults = { ...SITE_DEFAULTS }
    this.sites = {}
    await this.save()
    await this.emit({ type: 'all' })
  }

  onChange (fn) { this.listeners.push(fn) }
  // Resolves when every listener is done, so callers can reload a page knowing
  // the new rules are in place.
  emit (e) { return Promise.all(this.listeners.map(async (fn) => { try { await fn(e) } catch (err) { console.error(err) } })) }

  exportData () {
    const { lastListUpdate, ...global } = this.global
    return { app: 'brave-shields-full-engine', format: 1, global, defaults: this.defaults, sites: this.sites }
  }

  // Only known keys with the right type and a known value get in
  async importData (data) {
    if (!data || data.app !== 'brave-shields-full-engine' || data.format !== 1) throw new Error('not a Shields backup')
    const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o)
    const site = (o) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k, v]) =>
      Object.hasOwn(SITE_DEFAULTS, k) && (SITE_VALUES[k] ? SITE_VALUES[k].includes(v) : typeof v === 'boolean')))
    const g = isObj(data.global) ? data.global : {}
    const global = { ...GLOBAL_DEFAULTS, lastListUpdate: this.global.lastListUpdate }
    for (const [k, def] of Object.entries(GLOBAL_DEFAULTS)) if (typeof def === 'boolean' && typeof g[k] === 'boolean') global[k] = g[k]
    if (LIST_HOURS.includes(g.listUpdateHours)) global.listUpdateHours = g.listUpdateHours
    if (Object.hasOwn(LANGS, g.language)) global.language = g.language
    if (typeof g.customFilters === 'string') global.customFilters = g.customFilters
    if (PLUS && typeof g.hostRules === 'string') global.hostRules = new HostRules(g.hostRules).toString()
    global.lists = Object.fromEntries(Object.entries(isObj(g.lists) ? g.lists : {}).filter(([, v]) => typeof v === 'boolean'))
    global.subscriptions = (Array.isArray(g.subscriptions) ? g.subscriptions : [])
      .map((s) => ({ url: validSubscriptionUrl(s?.url), title: String(s?.title || '').slice(0, 200) })).filter((s) => s.url)
    this.global = global
    this.defaults = { ...SITE_DEFAULTS, ...site(data.defaults), forget: false }
    this.sites = Object.fromEntries(Object.entries(isObj(data.sites) ? data.sites : {})
      .filter(([h]) => /^[a-z0-9.-]+$/i.test(h)).map(([h, o]) => [h, site(o)]).filter(([, o]) => Object.keys(o).length))
    await this.save()
    await this.emit({ type: 'all' })
  }
}

export const settings = new Settings()
