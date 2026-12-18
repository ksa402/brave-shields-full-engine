// Chrome MV3 Declarative Net Request (DNR) + MAIN-world Twitch script manager.
// Maps Brave Shields settings, Brave's list catalog, custom filters, privacy
// headers, query filtering and HTTPS upgrades onto Chrome's static & dynamic DNR.
import { convertFilterList, isValidDnrDomain } from './abp-to-dnr.js'
import { isTwitchHost, shouldBlockTwitchAds } from '../shared/twitch.js'

const ALL_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
  'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other'
]

function primaryLanguage () {
  const l = (navigator.language || 'en-US')
  const base = l.split('-')[0]
  return l === base ? l : `${l},${base};q=0.9`
}

// Extracts valid DNR domains from Brave URL pattern strings like "*://*.x.com/*"
function domainsFromPatterns (patterns) {
  const out = new Set()
  for (const p of patterns || []) {
    if (p === '*://*/*' || p === '<all_urls>') return null // matches everything
    const m = /^[^:]+:\/\/(?:\*\.)?([^/:*]+)/.exec(p)
    if (m) {
      const d = m[1].toLowerCase()
      if (isValidDnrDomain(d)) out.add(d)
    }
  }
  return [...out]
}

export class DnrManager {
  constructor ({ settings, engine }) {
    this.settings = settings
    this.engine = engine
    this.manifest = { lists: {} }
    this.redirectMap = {}
    this.queryFilterRules = []
    this.httpsExceptions = []
    this.langExceptions = []
    this.httpAllowed = () => []
    this._queue = Promise.resolve()
  }

  async init ({ queryFilterRules, httpsExceptions, webcompatRaw, httpAllowed }) {
    this.queryFilterRules = queryFilterRules || []
    this.httpsExceptions = [...(httpsExceptions || [])].filter(isValidDnrDomain)
    this.httpAllowed = httpAllowed || (() => [])

    const langExc = new Set()
    for (const r of webcompatRaw || []) {
      if ((r.exceptions || []).includes('language')) {
        const ds = domainsFromPatterns(r.include)
        if (ds) for (const d of ds) langExc.add(d)
      }
    }
    this.langExceptions = [...langExc]

    try {
      const m = await fetch(chrome.runtime.getURL('rulesets/manifest.json'))
      if (m.ok) this.manifest = await m.json()
    } catch (e) { console.warn('DNR ruleset manifest missing', e) }

    try {
      const r = await fetch(chrome.runtime.getURL('redirects/map.json'))
      if (r.ok) this.redirectMap = await r.json()
    } catch (e) { console.warn('DNR redirect map missing', e) }
  }

  syncAll () {
    this._queue = this._queue.then(() => this._syncAll()).catch((e) => console.error('DNR sync failed:', e))
    return this._queue
  }

  async _syncAll () {
    await this._syncRulesets()
    await this._syncDynamicRules()
    await this._syncTwitchScript()
  }

  async _syncRulesets () {
    const enabled = new Set(await chrome.declarativeNetRequest.getEnabledRulesets())
    const want = new Set()
    const adblockMode = this.settings.defaults.adblock

    if (adblockMode !== 'off') {
      const aggressive = adblockMode === 'aggressive'
      for (const entry of this.engine.catalog) {
        const rs = this.manifest.lists[entry.uuid]
        if (!rs) continue
        if (!this.engine.isEnabled(entry)) continue
        if (rs.std) want.add(rs.std)
        if (aggressive && rs.agg1p) want.add(rs.agg1p)
      }
    }

    const enableRulesetIds = [...want].filter((id) => !enabled.has(id))
    const disableRulesetIds = [...enabled].filter((id) => !want.has(id))
    if (enableRulesetIds.length || disableRulesetIds.length) {
      await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds, disableRulesetIds })
    }
  }

  async _syncDynamicRules () {
    const s = this.settings
    const g = s.global
    const d = s.defaults
    const rules = []

    const shieldsOffHosts = []
    const adblockOffHosts = []
    const httpsOffHosts = []
    const httpsOnHosts = []
    const fpOffHosts = []
    const cookiesAllHosts = []
    const cookiesCrossHosts = []
    const cookiesOffHosts = []

    for (const host of Object.keys(s.sites)) {
      if (!isValidDnrDomain(host)) continue
      const eff = s.forHost(host)
      if (!eff.shields) { shieldsOffHosts.push(host); continue }
      if (eff.adblock === 'off') adblockOffHosts.push(host)
      if (eff.https === 'off') httpsOffHosts.push(host)
      else if (d.https === 'off') httpsOnHosts.push(host)
      if (eff.fingerprinting === 'off') fpOffHosts.push(host)
      if (eff.cookies === 'all' && d.cookies !== 'all') cookiesAllHosts.push(host)
      else if (eff.cookies === 'cross-site' && d.cookies !== 'cross-site') cookiesCrossHosts.push(host)
      else if (eff.cookies === 'off' && d.cookies !== 'off') cookiesOffHosts.push(host)
    }

    // --- 1..19999: Custom filters + extra non-bundled enabled lists ---
    if (d.adblock !== 'off') {
      let extraText = ''
      if (g.customFilters && g.customFilters.trim()) extraText += g.customFilters + '\n'
      for (const entry of this.engine.enabledLists()) {
        if (this.manifest.lists[entry.uuid]) continue // already covered by static ruleset
        try { extraText += (await this.engine.listText(entry)) + '\n' } catch {}
      }
      if (extraText.trim()) {
        const { rules: customRules } = convertFilterList(extraText, {
          startId: 1,
          allowStartId: 15000,
          maxRules: 14000,
          mode: 'all',
          redirectMap: this.redirectMap
        })
        let blockCount = 0
        let allowCount = 0
        for (const r of customRules) {
          if (r.id < 15000) {
            if (blockCount++ < 14999) rules.push(r)
          } else if (r.id < 20000) {
            if (allowCount++ < 4999) rules.push(r)
          }
        }
      }
    }

    // --- 20000..20999: Query parameter filtering (Brave's query-filter.json) ---
    let qid = 20000
    if (g.queryFilter) {
      for (const q of this.queryFilterRules) {
        if (!q.params || !q.params.length) continue
        const inc = domainsFromPatterns(q.include)
        const exc = domainsFromPatterns(q.exclude) || []
        const cond = {
          resourceTypes: ['main_frame'],
          domainType: 'thirdParty'
        }
        if (inc && inc.length) cond.requestDomains = inc
        const exclReq = [...new Set([...exc, ...shieldsOffHosts])]
        if (exclReq.length) cond.excludedRequestDomains = exclReq
        rules.push({
          id: qid++,
          priority: 50000,
          action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: q.params } } } },
          condition: cond
        })
      }
    }

    // --- 21000..21999: Privacy headers (GPC, Referrers, Accept-Language, Cookies) ---
    let pid = 21000
    if (g.gpc) {
      const cond = { resourceTypes: ALL_TYPES }
      if (shieldsOffHosts.length) cond.excludedInitiatorDomains = shieldsOffHosts
      rules.push({
        id: pid++,
        priority: 50000,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Sec-GPC', operation: 'set', value: '1' }] },
        condition: cond
      })
    }

    if (g.referrers) {
      const cond = { resourceTypes: ['main_frame', 'sub_frame'] }
      if (shieldsOffHosts.length) cond.excludedRequestDomains = shieldsOffHosts
      rules.push({
        id: pid++,
        priority: 50000,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [{ header: 'Referrer-Policy', operation: 'set', value: 'strict-origin-when-cross-origin' }]
        },
        condition: cond
      })
    }

    if (g.reduceLanguage && d.fingerprinting !== 'off') {
      const excluded = [...new Set([...shieldsOffHosts, ...fpOffHosts, ...this.langExceptions])]
      const cond = { resourceTypes: ALL_TYPES }
      if (excluded.length) cond.excludedInitiatorDomains = excluded
      rules.push({
        id: pid++,
        priority: 50000,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'Accept-Language', operation: 'set', value: primaryLanguage() }]
        },
        condition: cond
      })
    }

    // Cookie header stripping
    const cookieAction = {
      type: 'modifyHeaders',
      requestHeaders: [{ header: 'Cookie', operation: 'remove' }],
      responseHeaders: [{ header: 'Set-Cookie', operation: 'remove' }]
    }
    const subTypes = ALL_TYPES.filter((t) => t !== 'main_frame')
    if (d.cookies === 'all') {
      const excluded = [...new Set([...shieldsOffHosts, ...cookiesOffHosts, ...cookiesCrossHosts])]
      const cond = { resourceTypes: ALL_TYPES }
      if (excluded.length) cond.excludedInitiatorDomains = excluded
      rules.push({ id: pid++, priority: 50000, action: cookieAction, condition: cond })
      if (cookiesCrossHosts.length) {
        rules.push({
          id: pid++,
          priority: 50000,
          action: cookieAction,
          condition: { resourceTypes: subTypes, domainType: 'thirdParty', initiatorDomains: cookiesCrossHosts }
        })
      }
    } else if (d.cookies === 'cross-site') {
      const excluded = [...new Set([...shieldsOffHosts, ...cookiesOffHosts])]
      const cond = { resourceTypes: subTypes, domainType: 'thirdParty' }
      if (excluded.length) cond.excludedInitiatorDomains = excluded
      rules.push({ id: pid++, priority: 50000, action: cookieAction, condition: cond })
      if (cookiesAllHosts.length) {
        rules.push({
          id: pid++,
          priority: 50000,
          action: cookieAction,
          condition: { resourceTypes: ALL_TYPES, initiatorDomains: cookiesAllHosts }
        })
      }
    } else {
      if (cookiesAllHosts.length) {
        rules.push({
          id: pid++,
          priority: 50000,
          action: cookieAction,
          condition: { resourceTypes: ALL_TYPES, initiatorDomains: cookiesAllHosts }
        })
      }
      if (cookiesCrossHosts.length) {
        rules.push({
          id: pid++,
          priority: 50000,
          action: cookieAction,
          condition: { resourceTypes: subTypes, domainType: 'thirdParty', initiatorDomains: cookiesCrossHosts }
        })
      }
    }

    // --- 22000..22999: HTTPS upgrades ---
    let hid = 22000
    const allowedHttp = [...this.httpAllowed()].filter(isValidDnrDomain)
    const httpsExcluded = [...new Set(['localhost', '127.0.0.1', ...this.httpsExceptions, ...allowedHttp, ...shieldsOffHosts, ...httpsOffHosts])]
    if (d.https !== 'off') {
      rules.push({
        id: hid++,
        priority: 50000,
        action: { type: 'upgradeScheme' },
        condition: {
          urlFilter: '|http://',
          resourceTypes: ['main_frame'],
          excludedRequestDomains: httpsExcluded
        }
      })
    } else if (httpsOnHosts.length) {
      const inc = httpsOnHosts.filter((h) => !httpsExcluded.includes(h))
      if (inc.length) {
        rules.push({
          id: hid++,
          priority: 50000,
          action: { type: 'upgradeScheme' },
          condition: {
            urlFilter: '|http://',
            resourceTypes: ['main_frame'],
            requestDomains: inc
          }
        })
      }
    }

    // --- 23000..24999: Per-site Shields OFF & Adblock OFF overrides ---
    let oid = 23000
    if (shieldsOffHosts.length) {
      rules.push({
        id: oid++,
        priority: 100000,
        action: { type: 'allowAllRequests' },
        condition: { requestDomains: shieldsOffHosts, resourceTypes: ['main_frame', 'sub_frame'] }
      })
      rules.push({
        id: oid++,
        priority: 100000,
        action: { type: 'allow' },
        condition: { initiatorDomains: shieldsOffHosts, resourceTypes: ALL_TYPES }
      })
    }
    if (adblockOffHosts.length) {
      rules.push({
        id: oid++,
        priority: 90000,
        action: { type: 'allowAllRequests' },
        condition: { requestDomains: adblockOffHosts, resourceTypes: ['main_frame', 'sub_frame'] }
      })
      rules.push({
        id: oid++,
        priority: 90000,
        action: { type: 'allow' },
        condition: { initiatorDomains: adblockOffHosts, resourceTypes: ALL_TYPES }
      })
    }

    const existing = await chrome.declarativeNetRequest.getDynamicRules()
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existing.map((r) => r.id),
      addRules: rules
    })
  }

  async _syncTwitchScript () {
    if (!chrome.scripting?.registerContentScripts) return
    const id = 'twitch-vaft'
    const baseEnabled = shouldBlockTwitchAds('www.twitch.tv', this.settings.forHost('www.twitch.tv'), this.settings.global)
    const excludeMatches = []
    for (const host of Object.keys(this.settings.sites)) {
      if (!isTwitchHost(host)) continue
      if (!shouldBlockTwitchAds(host, this.settings.forHost(host), this.settings.global)) {
        excludeMatches.push(`*://${host}/*`)
      }
    }

    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id] }).catch(() => [])
    if (!baseEnabled) {
      if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => {})
      return
    }

    const def = {
      id,
      matches: ['*://*.twitch.tv/*', '*://twitch.tv/*'],
      excludeMatches: excludeMatches.length ? excludeMatches : undefined,
      js: ['twitch/vaft.js'],
      world: 'MAIN',
      runAt: 'document_start',
      allFrames: true,
      persistAcrossSessions: true
    }
    if (existing.length) {
      await chrome.scripting.updateContentScripts([def]).catch(async () => {
        await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => {})
        await chrome.scripting.registerContentScripts([def])
      })
    } else {
      await chrome.scripting.registerContentScripts([def])
    }
  }
}
