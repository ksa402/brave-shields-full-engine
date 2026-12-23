// CNAME uncloaking: a tracker can hide behind a name of the site's own, or of
// anybody's, that only points to it. brave_ad_block_tp_network_delegate_helper.cc
// asks DNS for the real name and checks the address again with that. Firefox holds a
// request while it's asked. Helium has the same question for DNS, but only its built-in
// uBlock Origin may hold a request, so there a name is known from its second use on.
// Other browsers don't let an extension ask.
const KEEP = 10 * 60 * 1000
const MAX = 5000
const PATIENCE = 1000 // a slow DNS server must not hold up the page

// A number isn't another name: lists block those to protect the local network
const isName = (host) => !/^[\d.]+$|:|^[^.]*$/.test(host)

export class Uncloaker {
  // waits: does the browser hold a request until it has an answer?
  constructor (dns, waits = true, now = Date.now) {
    this.dns = dns
    this.waits = waits
    this.now = now
    this.names = new Map() // host -> { name: Promise, known: the answer, until }
  }

  // DNS would answer for this computer, not for the proxy that makes the request
  usable (d) {
    return !!this.dns && !(d.proxyInfo && d.proxyInfo.type !== 'direct')
  }

  // d: the request. Asks at most once in a while, and remembers the answer
  lookUp (d) {
    const host = new URL(d.url).hostname
    if (!isName(host)) return null
    let entry = this.names.get(host)
    if (!entry || entry.until < this.now()) {
      const before = entry?.known // still the best guess until the new answer is here
      entry = { until: this.now() + KEEP, known: before }
      const name = this.ask(host, d).then((r) => (r?.canonicalName || '').replace(/\.$/, '').toLowerCase()).catch(() => '')
      entry.name = Promise.race([name, new Promise((resolve) => setTimeout(resolve, PATIENCE, ''))])
      const own = entry
      name.then((late) => { own.name = late; own.known = late })
      if (this.names.size >= MAX) this.names.clear()
      this.names.set(host, entry)
    }
    return entry
  }

  // Helium also wants to know which request it's for, which Firefox refuses to hear
  async ask (host, d) {
    return this.dns.resolve(host, ['canonical_name'], ...(this.waits ? [] : [d.url, d.requestId]))
  }

  // The same address under its real name, or null if it has no other
  async realUrl (d) {
    return renamed(d.url, await this.lookUp(d)?.name)
  }

  // The same, right now: null too while the name isn't known yet
  knownUrl (d) {
    return renamed(d.url, this.lookUp(d)?.known)
  }
}

function renamed (url, name) {
  const u = new URL(url)
  if (!name || name === u.hostname || !isName(name)) return null
  u.hostname = name
  return u.hostname === name ? u.href : null
}
