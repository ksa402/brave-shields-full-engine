// Chromium extension match patterns (extensions::URLPattern), as used by every
// Brave rule file: debounce.json, query-filter.json, clean-urls.json,
// webcompat-exceptions.json, request-otr.json.
//
// Like URLPattern::MatchesURL, the path part is matched against path + query.

function escapeRe (s) {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
}

export function compilePattern (pattern) {
  if (pattern === '<all_urls>') return () => true
  const m = /^(\*|https?|wss?|ftp|file):\/\/([^/]*)(\/.*)?$/.exec(pattern)
  if (!m) return () => false
  const [, scheme, host, path = '/*'] = m
  const schemeOk = scheme === '*'
    ? (s) => s === 'http:' || s === 'https:'
    : (s) => s === scheme + ':'
  let hostOk
  if (host === '*' || host === '') {
    hostOk = () => true
  } else if (host.startsWith('*.')) {
    const base = host.slice(2).toLowerCase()
    hostOk = (h) => h === base || h.endsWith('.' + base)
  } else {
    const exact = host.toLowerCase().replace(/:\d+$/, '')
    hostOk = (h) => h === exact
  }
  const pathRe = new RegExp('^' + path.split('*').map(escapeRe).join('.*') + '$', 's')
  return (u) => schemeOk(u.protocol) && hostOk(u.hostname) && pathRe.test(u.pathname + u.search)
}

export class PatternSet {
  constructor (patterns = []) {
    this.matchers = patterns.map(compilePattern)
  }

  matches (u) {
    for (const m of this.matchers) if (m(u)) return true
    return false
  }

  get empty () {
    return this.matchers.length === 0
  }
}

export function toURL (u) {
  if (u instanceof URL) return u
  try { return new URL(u) } catch { return null }
}
