// Port of brave-core components/debounce/core/browser/debounce_rule.cc and
// debounce_service.cc. Uses Brave's debounce.json unchanged.
//
// Debouncing skips known bounce-tracking URLs (e.g. https://tracker/r?url=X)
// and navigates straight to X.
import { PatternSet, toURL } from './urlpattern.js'

const ACTIONS = new Set(['redirect', 'base64,redirect', 'regex-path', 'regex-path-template'])
const MAX_REGEX_LENGTH = 200
// Brave's expressions run in linear time there, but not in JavaScript
const MAX_PATH_LENGTH = 4096

function naiveHostname (url) {
  let rest = url
  const lower = url.toLowerCase()
  if (lower.startsWith('https://')) rest = url.slice(8)
  else if (lower.startsWith('http://')) rest = url.slice(7)
  const parts = rest.split(/[:/?]/).filter(Boolean)
  return parts.length ? parts[0] : ''
}

function unescapeComponent (s) {
  // base::UnescapeURLComponent with SPACES | PATH_SEPARATORS |
  // URL_SPECIAL_CHARS_EXCEPT_PATH_SEPARATORS | REPLACE_PLUS_WITH_SPACE
  const plus = s.replace(/\+/g, ' ')
  try { return decodeURIComponent(plus) } catch { return plus }
}

function base64UrlDecode (s) {
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/')
    if (/[^A-Za-z0-9+/=]/.test(b64)) return null
    return atob(b64.replace(/=+$/, '') + '==='.slice((b64.replace(/=+$/, '').length + 3) % 4))
  } catch { return null }
}

export class Debouncer {
  // etld1(host) -> registrable domain ('' if none)
  constructor (rulesJson, etld1) {
    this.etld1 = etld1
    this.rules = []
    this.hosts = new Set()
    for (const r of rulesJson || []) {
      if (!ACTIONS.has(r.action)) continue
      const rule = {
        include: new PatternSet(r.include || []),
        exclude: new PatternSet(r.exclude || []),
        action: r.action,
        param: r.param || '',
        prepend: r.prepend_scheme || null,
        template: r.redirect_url_template || ''
      }
      this.rules.push(rule)
      for (const p of r.include || []) {
        const m = /^[^:]+:\/\/(?:\*\.)?([^/]+)/.exec(p)
        if (m && m[1] !== '*') {
          const d = etld1('https://' + m[1] + '/')
          if (d) this.hosts.add(d)
        }
      }
    }
  }

  // DebounceRule::Apply. Returns the destination URL string or null.
  applyRule (rule, original) {
    if (rule.exclude.matches(original)) return null
    if (!rule.include.matches(original)) return null

    let value = ''
    if (rule.action === 'regex-path' || rule.action === 'regex-path-template') {
      if (rule.param.length > MAX_REGEX_LENGTH || original.pathname.length > MAX_PATH_LENGTH) return null
      let re
      try { re = new RegExp(rule.param) } catch { return null }
      const m = re.exec(original.pathname)
      if (!m || m.length < 2) return null
      const groups = m.slice(1).map((g) => g ?? '')
      if (rule.action === 'regex-path-template') {
        if (groups.length > 9) return null
        const placeholders = new Set()
        for (let j = 0; j + 1 < rule.template.length; j++) {
          const c = rule.template[j + 1]
          if (rule.template[j] === '$' && c >= '1' && c <= '9') placeholders.add(+c)
        }
        for (let i = 1; i <= groups.length; i++) {
          if (!placeholders.delete(i)) return null
        }
        if (placeholders.size) return null
        value = rule.template
        groups.forEach((g, i) => { value = value.split('$' + (i + 1)).join(g) })
      } else {
        value = groups.filter(Boolean).join('')
      }
      if (value) value = unescapeComponent(value)
    } else {
      const params = new URLSearchParams(original.search)
      if (!params.has(rule.param)) return null
      value = params.get(rule.param)
      if (rule.action === 'base64,redirect') {
        value = base64UrlDecode(value)
        if (value == null) return null
      }
    }

    let spec = value
    let next = toURL(spec)
    // A prepend_scheme rule that already got a valid URL is an erroneous rule
    if (rule.prepend && next) return null
    if (rule.prepend && !next) {
      spec = `${rule.prepend}://${value}`
      next = toURL(spec)
    }
    if (!next || (next.protocol !== 'http:' && next.protocol !== 'https:')) return null
    // never redirect to the same site
    if (this.etld1(original.href) && this.etld1(original.href) === this.etld1(next.href)) return null
    if (naiveHostname(spec) !== next.hostname) return null
    // destination must have a real eTLD+1 (no single-label hosts)
    if (!next.hostname.includes('.') || !this.etld1(next.href)) return null
    return next.href
  }

  // DebounceService::Debounce
  debounce (url) {
    const original = toURL(url)
    if (!original || (original.protocol !== 'http:' && original.protocol !== 'https:')) return null
    if (!this.hosts.has(this.etld1(original.href))) return null
    for (const rule of this.rules) {
      const r = this.applyRule(rule, original)
      if (r) return r
    }
    return null
  }
}
