// Plus: the user's own rules per site and domain ("dynamic filtering"), written and
// ranked as in uBlock Origin, so rules from its "My rules" work here:
//
//   <site> <domain> <type> <action>      news.com cdn.net * noop
//
// site and domain include their subdomains, * is any. A type other than * is only for
// any domain. block and allow have the last word over the lists; noop leaves the
// request to them, whatever a broader rule says.
export const TYPES = ['*', '3p', 'image', 'inline-script', '1p-script', '3p-script', '3p-frame']
export const ACTIONS = ['block', 'allow', 'noop']

function hostName (text) {
  if (text === '*') return text
  if (!text || /[/?#@:%\\*]/.test(text.replace(/^\[[0-9a-f:.]+\]$/i, ''))) return null
  try { return new URL(`http://${text}/`).hostname } catch { return null }
}

// a.b.com -> a.b.com, b.com, com, *
export function withParents (host) {
  if (!host || host === '*') return ['*']
  if (/^[\d.]+$|:/.test(host)) return [host, '*']
  const out = [host]
  for (let i; (i = host.indexOf('.')) >= 0;) out.push(host = host.slice(i + 1))
  return [...out, '*']
}

// Which types a request belongs to, most specific first
export function typesOf (type, third) {
  const own = {
    script: third ? '3p-script' : '1p-script',
    sub_frame: third ? '3p-frame' : null,
    object: third ? '3p-frame' : null
  }[type]
  return [own, third && type !== 'inline-script' ? '3p' : null, ['image', 'inline-script'].includes(type) ? type : null, '*'].filter(Boolean)
}

export class HostRules {
  constructor (text = '') {
    this.map = new Map()
    this.bad = []
    for (const line of String(text).split(/\r?\n/)) {
      const rule = line.replace(/(^|\s)#.*$/, '').trim()
      // uBlock Origin keeps its per-site switches in the same place
      if (!rule || /^[a-z-]+: /.test(rule)) continue
      const parts = rule.split(/\s+/)
      if (parts.length !== 4 || !this.set(...parts)) this.bad.push(line.trim())
    }
  }

  get size () { return this.map.size }
  get (from, to, type) { return this.map.get(`${from} ${to} ${type}`) || null }

  // action null: no rule any more. false: that isn't a rule
  set (from, to, type, action) {
    from = hostName(from)
    to = hostName(to)
    if (!from || !to || !TYPES.includes(type) || (to !== '*' && type !== '*')) return false
    const key = `${from} ${to} ${type}`
    if (action === null) this.map.delete(key)
    else if (ACTIONS.includes(action)) this.map.set(key, action)
    else return false
    return true
  }

  // The rule of the nearest site
  find (from, to, type) {
    for (const f of withParents(from)) {
      const action = this.get(f, to, type)
      if (action) return { action, rule: `${f} ${to} ${type} ${action}` }
    }
    return null
  }

  // The rule about a domain, whatever is asked from it
  forDomain (from, to) {
    for (const t of withParents(to)) {
      const found = t !== '*' && this.find(from, t, '*')
      if (found) return found
    }
    return null
  }

  // What decides a request: a rule about its domain, else one about its type
  verdict ({ from, to, type, third }) {
    if (!this.map.size) return null
    const found = this.forDomain(from, to)
    if (found) return found
    for (const t of typesOf(type, third)) {
      const rule = this.find(from, '*', t)
      if (rule) return rule
    }
    return null
  }

  sites () { return [...new Set([...this.map.keys()].map((k) => k.split(' ')[0]))].filter((h) => h !== '*') }
  domains () { return [...new Set([...this.map.keys()].map((k) => k.split(' ')[1]))].filter((h) => h !== '*') }
  toString () { return [...this.map].map(([k, action]) => `${k} ${action}`).join('\n') }
}
