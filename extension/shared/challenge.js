// Cloudflare's "verify you are human" checks.
//
// They compare what the browser says about itself. Farbling from an extension
// can't reach everything (workers), so inside the check a
// real browser contradicts itself and the check starts over, forever. The
// check's own pages and frames therefore see the browser as it is: nothing is
// changed or injected there, and the person still has to pass it. The site's
// real pages keep every protection.

const WIDGET = 'challenges.cloudflare.com' // the check, also inside other sites (Turnstile)
export const CHALLENGE_HOSTS = [WIDGET]

const hostOf = (url) => { try { return new URL(url).hostname } catch { return '' } }
export const isChallengeHost = (url) => hostOf(url) === WIDGET

// Cloudflare marks the full-page check with this header, and it's an error page shown
// as the page itself. Any site could send the same to switch the protections off, so
// that alone only makes it a candidate: see fromCloudflare().
export function isChallengeResponse ({ type, statusCode, responseHeaders }) {
  const header = (name) => (responseHeaders || []).find((h) => h.name.toLowerCase() === name)?.value?.trim().toLowerCase()
  return type === 'main_frame' && [403, 429, 503].includes(statusCode) && header('cf-mitigated') === 'challenge' && header('server') === 'cloudflare'
}

// https://www.cloudflare.com/ips-v4 and ips-v6
const RANGES = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32']
// The first 32 bits are all these ranges need
function prefix (ip) {
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/i.exec(ip)
  if (v4) return { v: 4, bits: v4.slice(1).reduce((n, x) => n * 256 + Number(x), 0) }
  const [a, b] = ip.split(':')
  return /^[0-9a-f]{1,4}$/i.test(a) && /^[0-9a-f]{0,4}$/i.test(b ?? '') ? { v: 6, bits: parseInt(a, 16) * 65536 + parseInt(b || '0', 16) } : { v: 6, bits: 0 }
}
const NETS = RANGES.map((r) => { const [ip, length] = r.split('/'); return { ...prefix(ip), size: 2 ** (32 - length) } })
const within = ({ v, bits }, net) => net.v === v && Math.floor(bits / net.size) === Math.floor(net.bits / net.size)

// Did the answer come from one of Cloudflare's servers? The address is the browser's own
// knowledge, not the site's word. Behind a proxy or VPN on this computer or in the home
// every site has the proxy's address, or a made-up one from a reserved range. No site on
// the internet can have one of those, so there the headers have to do.
const LOCAL = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|198\.1[89]\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|^::1$|^f[cd][0-9a-f]{2}:/i
// Networks with only IPv6 put the IPv4 address at the end of one of their own
function plainAddress (ip) {
  const text = ip.replace(/^\[|\]$/g, '')
  const mapped = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(text)
  if (!mapped) return text
  if (mapped[1]) return mapped[1]
  const [high, low] = [parseInt(mapped[2], 16), parseInt(mapped[3], 16)]
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}
export function fromCloudflare (ip) {
  if (!ip) return false
  const plain = plainAddress(ip)
  if (LOCAL.test(plain)) return true
  const address = prefix(plain)
  return NETS.some((net) => within(address, net))
}

const page = (url) => url.split('#')[0]

export class Challenges {
  constructor (onHost) {
    this.coming = new Map() // tab -> address of a check that has answered but isn't shown yet
    this.pages = new Map() // tab showing a check -> its host
    this.hosts = new Set() // sites that showed one: same language there as during the check
    this.onHost = onHost
  }

  // For every page and frame, once its server is known (webRequest.onResponseStarted)
  onResponse (d) {
    if (d.type !== 'main_frame') return
    this.coming.delete(d.tabId)
    if (!isChallengeResponse(d) || !fromCloudflare(d.ip)) return
    this.coming.set(d.tabId, page(d.url))
    const host = hostOf(d.url)
    if (host && !this.hosts.has(host)) { this.hosts.add(host); this.onHost?.(host) }
  }

  // The tab now shows this page. Until then the old one is still there, and a page that
  // never arrives, or comes from a service worker without an answer, is no check.
  onCommitted (tabId, url) {
    if (this.coming.get(tabId) === page(url)) this.pages.set(tabId, hostOf(url))
    else this.pages.delete(tabId)
    // A new tab's own blank page can be reported after the check has answered
    if (url !== 'about:blank') this.coming.delete(tabId)
  }

  forget (tabId) { this.pages.delete(tabId); this.coming.delete(tabId) }

  // The check's page, its own frames and the blank ones they create (known by
  // `origin`). Frames of other sites inside that page stay protected.
  covers (tabId, frameId, url, origin) {
    if (isChallengeHost(url) || isChallengeHost(origin)) return true
    if (frameId === 0 && this.coming.get(tabId) === page(url)) return true
    const host = this.pages.get(tabId)
    if (!host) return false
    if (hostOf(url) === host) return true
    if (frameId === 0) return false
    return !/^https?:/.test(url) && (!origin || origin === 'null' || hostOf(origin) === host)
  }

  keepsLanguage (url, topUrl) {
    return isChallengeHost(url) || this.hosts.has(hostOf(topUrl))
  }
}

export const CHALLENGE_CONFIG = Object.freeze({ shields: true, farbling: null, gpc: false, deAmp: false, forceEnglish: false, twitchAdblock: false, pageCss: '', cosmetic: null })

// The Accept-Language header Chromium itself sends for these preferences
export function nativeAcceptLanguage (languages) {
  const out = []
  languages.forEach((l, i) => {
    if (!out.includes(l)) out.push(l)
    const base = l.split('-')[0]
    const next = languages[i + 1]
    if (base !== l && (!next || next.split('-')[0] !== base) && !languages.includes(base) && !out.includes(base)) out.push(base)
  })
  return out.map((l, i) => i ? `${l};q=${Math.max(0.1, 1 - i / 10).toFixed(1)}` : l).join(',')
}
