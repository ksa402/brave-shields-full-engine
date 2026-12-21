// CNAME uncloaking: a tracker can hide behind a name of the site's own, or of
// anybody's, that only points to it. brave_ad_block_tp_network_delegate_helper.cc
// asks DNS for the real name and checks the address again with that. Only Firefox
// lets an extension ask DNS.
const KEEP = 10 * 60 * 1000
const MAX = 5000
const PATIENCE = 1000 // a slow DNS server must not hold up the page

// A number isn't another name: lists block those to protect the local network
const isName = (host) => !/^[\d.]+$|:|^[^.]*$/.test(host)

export class Uncloaker {
  constructor (dns, now = Date.now) {
    this.dns = dns
    this.now = now
    this.names = new Map() // host -> { name: Promise, until }
  }

  // DNS would answer for this computer, not for the proxy that makes the request
  usable (d) {
    return !!this.dns && !(d.proxyInfo && d.proxyInfo.type !== 'direct')
  }

  // The same address under its real name, or null if it has no other
  async realUrl (url) {
    const u = new URL(url)
    const host = u.hostname
    if (!isName(host)) return null
    let known = this.names.get(host)
    if (!known || known.until < this.now()) {
      known = { until: this.now() + KEEP }
      const name = this.dns.resolve(host, ['canonical_name']).then((r) => (r.canonicalName || '').replace(/\.$/, '').toLowerCase()).catch(() => '')
      known.name = Promise.race([name, new Promise((resolve) => setTimeout(resolve, PATIENCE, ''))])
      name.then((late) => { known.name = late })
      if (this.names.size >= MAX) this.names.clear()
      this.names.set(host, known)
    }
    const name = await known.name
    if (name === host || !isName(name)) return null
    u.hostname = name
    return u.hostname === name ? u.href : null
  }
}
