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
  forget: false, //               Forget me when I close this site
  popups: true //                 Block popups, popunders and tab-unders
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
  lists: {}, //                   uuid -> boolean (overrides catalog default_enabled)
  customFilters: '', //           "Create custom filters"
  lastListUpdate: 0
}

class Settings {
  constructor () {
    this.global = { ...GLOBAL_DEFAULTS }
    this.defaults = { ...SITE_DEFAULTS }
    this.sites = {} // hostname -> partial settings
    this.listeners = []
  }

  async load () {
    const s = await chrome.storage.local.get(['global', 'defaults', 'sites'])
    this.global = { ...GLOBAL_DEFAULTS, ...(s.global || {}) }
    this.defaults = { ...SITE_DEFAULTS, ...(s.defaults || {}) }
    this.sites = s.sites || {}
  }

  save () {
    return chrome.storage.local.set({ global: this.global, defaults: this.defaults, sites: this.sites })
  }

  forHost (host) {
    return { ...this.defaults, ...(this.sites[host] || {}) }
  }

  async setSite (host, patch) {
    const cur = { ...(this.sites[host] || {}), ...patch }
    // drop values equal to the defaults so changing a default still applies
    for (const k of Object.keys(cur)) if (cur[k] === this.defaults[k]) delete cur[k]
    if (Object.keys(cur).length) this.sites[host] = cur
    else delete this.sites[host]
    await this.save()
    this.emit({ type: 'site', host })
  }

  async setDefaults (patch) {
    Object.assign(this.defaults, patch)
    await this.save()
    this.emit({ type: 'defaults' })
  }

  async setGlobal (patch) {
    Object.assign(this.global, patch)
    await this.save()
    this.emit({ type: 'global', keys: Object.keys(patch) })
  }

  // Everything back to Brave's defaults. Custom filters are user content: kept.
  async resetAll () {
    const { customFilters, lastListUpdate } = this.global
    this.global = { ...GLOBAL_DEFAULTS, lists: {}, customFilters, lastListUpdate }
    this.defaults = { ...SITE_DEFAULTS }
    this.sites = {}
    await this.save()
    this.emit({ type: 'global', keys: ['lists'] })
    this.emit({ type: 'defaults' })
  }

  onChange (fn) { this.listeners.push(fn) }
  emit (e) { for (const fn of this.listeners) { try { fn(e) } catch (err) { console.error(err) } } }
}

export const settings = new Settings()
