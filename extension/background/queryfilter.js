// Port of brave-core components/query_filter/browser/utils.cc and
// common/internal/schema_utils.cc. Strips tracking query parameters
// (fbclid, gclid, ...) from cross-site top-level navigations, using Brave's
// query-filter.json unchanged.

import { globMatcher } from './glob.js'

const CONDITIONAL_TRACKERS = {
  ck_subscriber_id: /\/unsubscribe/,
  h_sid: /\/email\//,
  h_slt: /\/email\//,
  mkt_tok: /([uU]nsubscribe|emailWebview)/
}
const EXEMPTED_HOSTS = new Set(['urldefense.com'])

// url_pattern_index::UrlPattern glob over the whole URL spec
function glob (p) {
  const matches = globMatcher(p.trim().toLowerCase(), { start: true, end: true })
  return { test: (spec) => matches(spec.toLowerCase()) }
}

export class QueryFilter {
  constructor (rules, sameSite) {
    this.sameSite = sameSite
    this.rules = (rules || []).map((r) => ({
      include: (r.include || []).filter((s) => s.trim()).map(glob),
      exclude: (r.exclude || []).filter((s) => s.trim()).map(glob),
      params: new Set(r.params || [])
    }))
  }

  blockedParamsFor (spec) {
    const out = new Set()
    for (const r of this.rules) {
      if (r.exclude.some((re) => re.test(spec))) continue
      if (!r.include.some((re) => re.test(spec))) continue
      for (const p of r.params) out.add(p)
    }
    return out
  }

  // ApplyQueryFilter
  apply (url) {
    const u = new URL(url)
    const query = u.search.slice(1)
    if (!query) return null
    const blocked = this.blockedParamsFor(u.href)
    const kept = []
    let stripped = false
    for (const token of query.split('&')) {
      const eq = token.indexOf('=')
      if (eq < 0) { kept.push(token); continue }
      const param = token.slice(0, eq)
      const value = token.slice(eq + 1)
      if (!param || !value) { kept.push(token); continue }
      if (blocked.has(param)) { stripped = true; continue }
      const cond = CONDITIONAL_TRACKERS[param]
      if (cond && !cond.test(u.href)) { stripped = true; continue }
      kept.push(token)
    }
    if (!stripped) return null
    const clean = kept.join('&')
    if (clean.length >= query.length) return null
    u.search = clean ? '?' + clean : ''
    return u.href
  }

  // MaybeApplyQueryStringFilter
  maybeApply ({ url, method, initiator, redirectSource }) {
    let u
    try { u = new URL(url) } catch { return null }
    if (!u.search) return null
    if (method !== 'GET') return null
    if (EXEMPTED_HOSTS.has(u.hostname)) return null
    if (redirectSource) {
      if (this.sameSite(redirectSource, url)) return null
    } else if (initiator && initiator !== 'null' && this.sameSite(url, initiator)) {
      return null
    }
    return this.apply(url)
  }
}
