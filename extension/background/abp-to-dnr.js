// Converts ABP / uBlock Origin network filter lists into Chrome Declarative Net
// Request (DNR) rules. Used both at build time (static rulesets) and at runtime
// in the MV3 service worker (custom filters).
//
// Designed around Chrome's strict DNR schema validation:
//   - ASCII-only urlFilter (no mid-string '|' or '||', no '||*', max 512 chars)
//   - Valid lowercase ASCII domains in requestDomains / initiatorDomains
//   - Never sets both resourceTypes and excludedResourceTypes
//   - Supports @@exceptions, $important, $redirect, $removeparam, $csp,
//     $third-party / ~third-party, $domain / $from, and Brave's Standard vs
//     Aggressive first-party split.

import { safeCsp } from '../shared/safe-csp.js'
import { preprocess } from './lists.js'

export const ALL_RESOURCE_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
  'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other'
]

const TYPE_MAP = {
  document: 'main_frame',
  doc: 'main_frame',
  subdocument: 'sub_frame',
  frame: 'sub_frame',
  stylesheet: 'stylesheet',
  css: 'stylesheet',
  script: 'script',
  image: 'image',
  font: 'font',
  object: 'object',
  'object-subrequest': 'object',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  ping: 'ping',
  beacon: 'ping',
  csp_report: 'csp_report',
  media: 'media',
  websocket: 'websocket',
  other: 'other'
}

// Options that change matching semantics in ways Chrome DNR cannot express;
// rules using these are skipped rather than over-blocking.
const UNSUPPORTED_BLOCK_OPTS = new Set([
  'badfilter', 'popup', 'popunder', 'inline-script', 'inline-font',
  'webrtc', 'cname', 'replace', 'uritransform', 'header', 'permissions',
  'strict1p', 'strict3p', 'ipaddress', 'reason'
])

const COSMETIC_EXCEPTION_OPTS = new Set([
  'elemhide', 'ehide', 'generichide', 'ghide', 'specifichide', 'shide',
  'inline-script', 'inline-font'
])

const ASCII_RE = /^[\x20-\x7e]+$/
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/
const PARAM_RE = /^[A-Za-z0-9_.-]+$/

// RE2 (used by Chrome) has no lookaround or backreferences
export function isRe2Compatible (re) {
  if (!ASCII_RE.test(re) || re.length > 500) return false
  if (/\(\?[=!<]/.test(re) || /\\[1-9]/.test(re)) return false
  // RE2 caps repetitions at 1000; large counted repeats also blow Chrome's 2 KB budget
  if ([...re.matchAll(/\{(\d+)(?:,(\d*))?\}/g)].some((m) => Math.max(+m[1], +(m[2] || 0)) > 60)) return false
  try { return !!new RegExp(re) } catch { return false }
}

// `$badfilter` cancels the rule that is identical apart from that option
function canonical (line) {
  const i = line.lastIndexOf('$')
  if (i < 0) return line
  const opts = line.slice(i + 1).split(',').filter((o) => o !== 'badfilter').sort()
  return opts.length ? line.slice(0, i) + '$' + opts.join(',') : line.slice(0, i)
}

export function isValidDnrDomain (d) {
  return !!d && d.length <= 253 && DOMAIN_RE.test(d)
}

function isCosmeticLine (line) {
  return line.includes('##') || line.includes('#@#') || line.includes('#?#') ||
    line.includes('#$#') || line.includes('#@$#') || line.includes('#@?#') ||
    line.includes('#$?#')
}

function isValidUrlFilter (f) {
  if (!f || f.length > 512 || !ASCII_RE.test(f) || /\s/.test(f)) return false
  if (f === '*' || f === '|' || f === '||' || f === '|||') return false
  if (f.startsWith('||*')) return false
  // '||' is only valid at index 0
  const start = f.startsWith('||') ? 2 : f.startsWith('|') ? 1 : 0
  const end = f.endsWith('|') ? f.length - 1 : f.length
  if (end <= start) return false
  // No '|' allowed in the middle
  if (f.indexOf('|', start) !== -1 && f.indexOf('|', start) < end) return false
  return true
}

function parsePureDomain (pattern) {
  // ||example.com^ or ||example.com^|
  if (!pattern.startsWith('||')) return null
  let d = pattern.slice(2)
  if (d.endsWith('|')) d = d.slice(0, -1)
  if (d.endsWith('^')) d = d.slice(0, -1)
  else return null
  d = d.toLowerCase()
  return isValidDnrDomain(d) ? d : null
}

/**
 * Convert a single ABP/uBO filter line into a Chrome DNR rule (without `id`).
 * Returns `null` if the line is a comment, cosmetic rule, or unsupported in DNR.
 *
 * @param {string} rawLine
 * @param {object} [opts]
 * @param {'all'|'standard-default'|'aggressive-1p'} [opts.mode='all']
 * @param {Record<string, string>} [opts.redirectMap={}] resource name -> '/redirects/file'
 * @param {number} [opts.priorityOffset=0]
 */
export function convertFilterLine (rawLine, { mode = 'all', redirectMap = {}, priorityOffset = 0 } = {}) {
  const line = rawLine.trim()
  if (!line || line[0] === '!' || line[0] === '[' || line.startsWith('#')) return null
  if (isCosmeticLine(line)) return null

  // Split pattern and $options (ignore '$' inside /regex/ or URLs without valid options)
  let pattern = line
  let optStr = ''
  const isRegex = (s) => s.length > 2 && s.startsWith('/') && s.endsWith('/')
  // /regex/$options: an option can hold slashes and a $ of its own, like header=x:/^y$/
  const start = line.startsWith('@@/') ? 2 : line.startsWith('/') ? 0 : -1
  const split = start < 0 ? -1 : [...line.matchAll(/\/\$(?=~?[a-z0-9_-]+(?:[=,]|$))/gi)].find((m) => m.index > start)?.index ?? -1
  const dollar = split >= 0 ? split + 1 : line.lastIndexOf('$')
  if (split >= 0) {
    pattern = line.slice(0, dollar)
    optStr = line.slice(dollar + 1)
  } else if (dollar >= 0) {
    const before = line.slice(0, dollar)
    const after = line.slice(dollar + 1)
    // Don't treat a '$' inside a regex literal without options as an option delimiter
    if (!isRegex(line) && !after.includes('/') || after.includes('=') || /^[a-z0-9_~,-]+$/i.test(after)) {
      // Wait: $csp=... or $removeparam=/.../ can contain '/', handle carefully
      pattern = before
      optStr = after
    }
  }

  let exception = false
  if (pattern.startsWith('@@')) {
    exception = true
    pattern = pattern.slice(2)
  }

  // Chrome allows 1000 regex rules; convertFilterList enforces the budget
  const regex = isRegex(pattern) ? pattern.slice(1, -1) : null
  if (regex !== null && !isRe2Compatible(regex)) return null

  const rawOpts = optStr ? optStr.split(',').map((s) => s.trim()).filter(Boolean) : []

  let thirdParty = null // true | false | null
  let important = false
  let matchCase = false
  let allTypes = false
  let redirectName = null
  let redirectRuleOnly = false
  let removeParam = null
  let cspValue = null
  let isDocException = false
  const includeTypes = new Set()
  const excludeTypes = new Set()
  const initInclude = new Set()
  const initExclude = new Set()
  const reqInclude = new Set()
  const reqExclude = new Set()
  let hadInvalidInitInclude = false
  let hadUnsupportedOpt = false
  let hasPopup = false
  let hasNonCosmeticOpt = false

  for (const raw of rawOpts) {
    const eq = raw.indexOf('=')
    const key = (eq >= 0 ? raw.slice(0, eq) : raw).toLowerCase()
    const val = eq >= 0 ? raw.slice(eq + 1) : ''

    if (key === 'badfilter') return null
    if (key === 'important') { important = true; hasNonCosmeticOpt = true; continue }
    if (key === 'match-case') { matchCase = true; hasNonCosmeticOpt = true; continue }
    if (key === 'third-party' || key === '3p') { thirdParty = true; hasNonCosmeticOpt = true; continue }
    if (key === '~third-party' || key === 'first-party' || key === '1p') { thirdParty = false; hasNonCosmeticOpt = true; continue }
    if (key === 'all') { allTypes = true; hasNonCosmeticOpt = true; continue }
    if (key === 'empty') { redirectName = 'empty'; hasNonCosmeticOpt = true; continue }
    if (key === 'mp4') { redirectName = 'noop-1s.mp4'; includeTypes.add('media'); hasNonCosmeticOpt = true; continue }
    if (key === 'redirect' || key === 'redirect-rule') {
      redirectRuleOnly = key === 'redirect-rule'
      // Strip optional ':priority' suffix (e.g. 'noopjs:2')
      redirectName = val.split(':')[0].trim()
      hasNonCosmeticOpt = true
      continue
    }
    if (key === 'removeparam') {
      if (!val && exception) { removeParam = '*'; hasNonCosmeticOpt = true; continue }
      if (!val || val.startsWith('~') || val.startsWith('/') || val.includes('=')) return null
      if (!PARAM_RE.test(val)) return null
      removeParam = val
      hasNonCosmeticOpt = true
      continue
    }
    if (key === 'csp') {
      if (!val || !ASCII_RE.test(val) || /[\r\n]/.test(val)) return null
      cspValue = safeCsp(val)
      if (!cspValue) return null
      hasNonCosmeticOpt = true
      continue
    }
    if (key === 'domain' || key === 'from') {
      if (!val) continue
      hasNonCosmeticOpt = true
      for (const part of val.split('|')) {
        const neg = part.startsWith('~')
        const d = (neg ? part.slice(1) : part).toLowerCase().trim()
        if (!d) continue
        if (isValidDnrDomain(d)) {
          ;(neg ? initExclude : initInclude).add(d)
        } else if (!neg) {
          hadInvalidInitInclude = true
        }
      }
      continue
    }
    if (key === 'to' || key === 'denyallow') {
      if (!val) continue
      hasNonCosmeticOpt = true
      for (const part of val.split('|')) {
        const neg = part.startsWith('~')
        const d = (neg ? part.slice(1) : part).toLowerCase().trim()
        if (!d) continue
        if (key === 'denyallow') {
          if (isValidDnrDomain(d)) reqExclude.add(d)
        } else if (isValidDnrDomain(d)) {
          ;(neg ? reqExclude : reqInclude).add(d)
        } else if (!neg) {
          hadUnsupportedOpt = true
        }
      }
      continue
    }
    if (key === 'popup') {
      hasPopup = true
      continue
    }
    if (COSMETIC_EXCEPTION_OPTS.has(key)) {
      if (!exception) return null
      continue
    }
    if (key.startsWith('~')) {
      const mapped = TYPE_MAP[key.slice(1)]
      if (mapped) { excludeTypes.add(mapped); hasNonCosmeticOpt = true; continue }
      if (key === '~popup') continue
      hadUnsupportedOpt = true
      continue
    }
    if (TYPE_MAP[key]) {
      if (exception && (key === 'document' || key === 'doc')) isDocException = true
      includeTypes.add(TYPE_MAP[key])
      hasNonCosmeticOpt = true
      continue
    }
    if (UNSUPPORTED_BLOCK_OPTS.has(key) || key.startsWith('method')) {
      hadUnsupportedOpt = true
      continue
    }
    // Unknown option: skip to avoid misinterpreting
    hadUnsupportedOpt = true
  }

  if (hadUnsupportedOpt) return null
  // If an include-domain list ONLY contained invalid/entity domains (e.g. domain=example.*),
  // dropping it would turn a site-scoped rule into a global block. Skip safely.
  if (hadInvalidInitInclude && initInclude.size === 0) return null
  // Pure $popup rule (no other resource type): handled by PopupBlocker
  if (hasPopup && includeTypes.size === 0 && !allTypes) return null
  // Pure cosmetic exception (@@||site.com^$elemhide): handled by WASM engine
  if (exception && rawOpts.length > 0 && !hasNonCosmeticOpt) return null
  // CSP exception (@@...$csp=...): don't turn it into a broad network allow rule
  if (exception && cspValue) return null
  // The same for one that only cancels a stand-in, not the blocking
  if (exception && redirectName !== null) return null
  // ... and for a tracking parameter that has to stay: convertFilterList() leaves the
  // site out of the rules that remove it
  if (exception && removeParam) {
    const site = parsePureDomain(pattern)
    return site ? { keepParam: removeParam, site } : null
  }

  // Brave Standard vs Aggressive split for first_party_protections lists
  if (mode === 'standard-default') {
    if (removeParam) return null // Brave ignores $removeparam in the default engine
    if (!exception) {
      if (thirdParty === false) return null // 1p rule belongs in aggressive-1p
      thirdParty = true
    }
  } else if (mode === 'aggressive-1p') {
    // Only emit the first-party side of default-list blocking/redirect rules
    if (exception) return null
    if (thirdParty === true) return null
    if (cspValue || removeParam) return null
    thirdParty = false
  }

  // Resolve action & priority
  let action
  let priority
  if (exception) {
    if (isDocException && includeTypes.size === 1) {
      action = { type: 'allowAllRequests' }
      priority = important ? 30 : 12
    } else {
      action = { type: 'allow' }
      priority = important ? 30 : 10
    }
  } else if (cspValue) {
    action = {
      type: 'modifyHeaders',
      responseHeaders: [{ header: 'Content-Security-Policy', operation: 'append', value: cspValue }]
    }
    priority = important ? 22 : 3
  } else if (removeParam) {
    action = {
      type: 'redirect',
      redirect: { transform: { queryTransform: { removeParams: [removeParam] } } }
    }
    priority = important ? 21 : 2
  } else if (redirectRuleOnly && !exception && (pattern === '' || pattern === '*' || regex !== null)) {
    // `redirect-rule` means "IF another rule blocks it, serve this instead". DNR
    // can't express the "if": `*$script,redirect-rule=noopjs,domain=x.com` would
    // replace every script on x.com. Only keep it for a specific address.
    return null
  } else if (redirectName) {
    const extPath = redirectMap[redirectName]
    if (extPath) {
      action = { type: 'redirect', redirect: { extensionPath: extPath } }
      priority = important ? 21 : 2
    } else if (redirectRuleOnly) {
      return null
    } else {
      action = { type: 'block' }
      priority = important ? 20 : 1
    }
  } else {
    action = { type: 'block' }
    priority = important ? 20 : 1
  }

  // Build condition
  const condition = {}
  const pureDomain = parsePureDomain(pattern)
  if (pureDomain && !matchCase) {
    reqInclude.add(pureDomain)
  } else if (regex !== null) {
    condition.regexFilter = regex
    if (matchCase) condition.isUrlFilterCaseSensitive = true
  } else if (pattern && pattern !== '*') {
    if (!isValidUrlFilter(pattern)) return null
    condition.urlFilter = pattern
    if (matchCase) condition.isUrlFilterCaseSensitive = true
  }

  // Clean domain overlaps
  for (const d of initExclude) initInclude.delete(d)
  for (const d of reqExclude) reqInclude.delete(d)
  if (reqInclude.size) condition.requestDomains = [...reqInclude]
  if (reqExclude.size) condition.excludedRequestDomains = [...reqExclude]
  if (initInclude.size) condition.initiatorDomains = [...initInclude]
  if (initExclude.size) condition.excludedInitiatorDomains = [...initExclude]

  // Must have at least one URL/domain constraint so we never accidentally block everything
  // (removing a tracking parameter everywhere is fine)
  if (!removeParam && !condition.urlFilter && !condition.regexFilter && !condition.requestDomains && !condition.initiatorDomains) {
    return null
  }

  if (thirdParty === true) condition.domainType = 'thirdParty'
  else if (thirdParty === false) condition.domainType = 'firstParty'

  // Resource types
  if (action.type === 'allowAllRequests') {
    condition.resourceTypes = ['main_frame', 'sub_frame']
  } else if (cspValue) {
    condition.resourceTypes = ['main_frame', 'sub_frame']
  } else if (allTypes) {
    // all types, optionally minus excluded
    if (excludeTypes.size) {
      const types = ALL_RESOURCE_TYPES.filter((t) => !excludeTypes.has(t))
      if (!types.length) return null
      condition.resourceTypes = types
    }
  } else if (includeTypes.size) {
    const types = [...includeTypes].filter((t) => !excludeTypes.has(t))
    if (!types.length) return null
    condition.resourceTypes = types
  } else if (excludeTypes.size) {
    // Non-document block rules must also exclude main_frame so they don't block whole pages
    if (!exception && !removeParam) excludeTypes.add('main_frame')
    if (excludeTypes.size >= ALL_RESOURCE_TYPES.length) return null
    condition.excludedResourceTypes = [...excludeTypes]
  } else if (removeParam) {
    // Without explicit types DNR skips main_frame, where it matters most
    condition.resourceTypes = ['main_frame', 'sub_frame', 'xmlhttprequest']
  } else if (!exception) {
    // Standard ABP subresource rule: never block top-level navigation
    condition.excludedResourceTypes = ['main_frame']
  }

  // DNR redirect extensionPath cannot target main_frame
  if (action.type === 'redirect' && action.redirect.extensionPath) {
    if (condition.resourceTypes) {
      condition.resourceTypes = condition.resourceTypes.filter((t) => t !== 'main_frame' && t !== 'sub_frame')
      if (!condition.resourceTypes.length) return null
    } else {
      const exc = new Set(condition.excludedResourceTypes || [])
      exc.add('main_frame')
      exc.add('sub_frame')
      condition.excludedResourceTypes = [...exc]
    }
  }

  return {
    priority: priority + priorityOffset,
    action,
    condition
  }
}

/**
 * Rules that strip query parameters. Chrome applies one redirect at a time and
 * counts a rule that changes nothing as "applied", so a rule must only match
 * addresses that really contain the parameter. Parameters are grouped so an
 * address with many of them is cleaned in few redirects.
 */
export function removeParamRules (names, condition, priority) {
  const action = (list) => ({ type: 'redirect', redirect: { transform: { queryTransform: { removeParams: list } } } })
  if (condition.urlFilter || condition.regexFilter) return [{ priority, action: action(names), condition }]
  return names.map((name, i) => {
    const start = i - i % 50
    return { priority: priority + 1, action: action(names.slice(start, start + 50)), condition: { ...condition, urlFilter: `^${name}=` } }
  })
}

/**
 * Convert a full filter list text into an array of Chrome DNR rules.
 * Merges pure `requestDomains` rules with identical action/condition into chunks
 * (cutting rule count by ~5x to stay comfortably inside Chrome's static quota),
 * deduplicates identical rules, and assigns sequential IDs starting at `startId`.
 */
// A page can see where a fetch was answered from, and an unpacked extension's
// address is different on every computer. So fetch and XHR get the stand-in's
// content itself (or a plain block, when it's big) and everything else the file.
export const isStandIn = (action) => action.type === 'redirect' && !!(action.redirect?.extensionPath || action.redirect?.url?.startsWith('data:'))
export function hideExtensionAddress (rule, standInData) {
  const file = rule.action.redirect?.extensionPath
  if (!file || !standInData) return [rule]
  const { resourceTypes: types, excludedResourceTypes: except, ...condition } = rule.condition
  if (types ? !types.includes('xmlhttprequest') : except?.includes('xmlhttprequest')) return [rule]
  const data = standInData[file]
  const answer = { ...rule, action: data ? { type: 'redirect', redirect: { url: data } } : { type: 'block' }, condition: { ...condition, resourceTypes: ['xmlhttprequest'] } }
  if (types?.length === 1) return [answer]
  const rest = types ? { resourceTypes: types.filter((t) => t !== 'xmlhttprequest') } : { excludedResourceTypes: [...(except || ['main_frame']), 'xmlhttprequest'] }
  return [{ ...rule, condition: { ...condition, ...rest } }, answer]
}

export function convertFilterList (text, {
  startId = 1,
  allowStartId = null,
  maxRules = Infinity,
  mode = 'all',
  redirectMap = {},
  standInData = null,
  tooBig = null,
  priorityOffset = 0,
  mergeDomains = true,
  domainChunkSize = 1000,
  maxRegex = 1000
} = {}) {
  text = preprocess(text, true).text // only MV3 uses DNR rules
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  const bad = new Set(lines.filter((l) => l[0] !== '!' && /[$,]badfilter(,|$)/.test(l)).map(canonical))
  let regexCount = 0
  const rawRules = []
  const keep = [] // { keepParam, site }: exceptions for tracking parameters
  const seen = new Set()
  let skipped = 0

  for (const line of lines) {
    if (bad.size && bad.has(canonical(line))) { skipped++; continue }
    const rule = convertFilterLine(line, { mode, redirectMap, priorityOffset })
    if (!rule) { skipped++; continue }
    if (rule.keepParam) { keep.push(rule); continue }
    if (rule.condition.regexFilter && tooBig?.has(rule.condition.regexFilter)) { skipped++; continue }
    const parts = hideExtensionAddress(rule, standInData)
    if (rule.condition.regexFilter && regexCount + parts.length > maxRegex) { skipped++; continue }
    const key = JSON.stringify(rule)
    if (seen.has(key)) continue
    seen.add(key)
    if (rule.condition.regexFilter) regexCount += parts.length
    rawRules.push(...parts)
  }

  for (const r of keep.length ? rawRules : []) {
    const param = r.action.redirect?.transform?.queryTransform?.removeParams[0]
    const sites = param ? keep.filter((k) => k.keepParam === '*' || k.keepParam === param).map((k) => k.site) : []
    if (sites.length) r.condition.excludedRequestDomains = [...new Set([...(r.condition.excludedRequestDomains || []), ...sites])]
  }

  let finalRules = rawRules
  if (mergeDomains) {
    const groups = new Map()
    const params = new Map()
    const merged = []
    for (const r of rawRules) {
      const c = r.condition
      const remove = r.action.redirect?.transform?.queryTransform?.removeParams
      if (remove) {
        const key = JSON.stringify([r.priority, c])
        if (!params.has(key)) params.set(key, { template: r, names: [] })
        params.get(key).names.push(...remove)
        continue
      }
      if (!c.urlFilter && !c.regexFilter && c.requestDomains && c.requestDomains.length === 1 && !c.excludedRequestDomains) {
        const key = JSON.stringify([
          r.priority, r.action, c.domainType, c.resourceTypes,
          c.excludedResourceTypes, c.initiatorDomains, c.excludedInitiatorDomains
        ])
        let g = groups.get(key)
        if (!g) groups.set(key, (g = { template: r, domains: new Set() }))
        g.domains.add(c.requestDomains[0])
      } else {
        merged.push(r)
      }
    }
    for (const { template, names } of params.values()) merged.push(...removeParamRules(names, template.condition, template.priority))
    for (const { template, domains } of groups.values()) {
      const arr = [...domains]
      for (let i = 0; i < arr.length; i += domainChunkSize) {
        merged.push({
          priority: template.priority,
          action: template.action,
          condition: { ...template.condition, requestDomains: arr.slice(i, i + domainChunkSize) }
        })
      }
    }
    finalRules = merged
  }

  const rules = []
  let id = startId
  let nonBlockId = allowStartId
  for (const r of finalRules) {
    if (rules.length >= maxRules) break
    const isBlockLike = r.action.type === 'block' || isStandIn(r.action)
    const nextId = (nonBlockId !== null && !isBlockLike) ? nonBlockId++ : id++
    rules.push({ id: nextId, ...r })
  }

  return { rules, skipped, rawCount: rawRules.length }
}
