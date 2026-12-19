// Cloudflare's "verify you are human" checks.
//
// They compare what the browser says about itself. Farbling from an extension
// can't reach everything (workers, mouse coordinates), so inside the check a
// real browser contradicts itself and the check starts over, forever. The
// check's own pages and frames therefore see the browser as it is: nothing is
// changed or injected there, and the person still has to pass it. The site's
// real pages keep every protection.

const WIDGET = 'challenges.cloudflare.com' // the check, also inside other sites (Turnstile)
export const CHALLENGE_HOSTS = [WIDGET]

const hostOf = (url) => { try { return new URL(url).hostname } catch { return '' } }
export const isChallengeHost = (url) => hostOf(url) === WIDGET

// Cloudflare marks the full-page check with this header. Any site could send it
// to switch the protections off, so it only counts for what a real check is: an
// error page from Cloudflare's server, shown as the page itself.
export function isChallengeResponse ({ type, statusCode, responseHeaders }) {
  const header = (name) => (responseHeaders || []).find((h) => h.name.toLowerCase() === name)?.value?.trim().toLowerCase()
  return type === 'main_frame' && [403, 429, 503].includes(statusCode) && header('cf-mitigated') === 'challenge' && header('server') === 'cloudflare'
}

export class Challenges {
  constructor (onHost) {
    this.pages = new Map() // tab showing a check -> its host
    this.hosts = new Set() // sites that showed one: same language there as during the check
    this.onHost = onHost
  }

  // For every page and frame response. True when it's a check.
  onResponse (d) {
    if (d.type === 'main_frame') this.forget(d.tabId)
    const found = isChallengeResponse(d)
    if (found) {
      const host = hostOf(d.url)
      this.pages.set(d.tabId, host)
      if (host && !this.hosts.has(host)) { this.hosts.add(host); this.onHost?.(host) }
    }
    return found || isChallengeHost(d.url)
  }

  forget (tabId) { this.pages.delete(tabId) }

  // The check's page, its own frames and the blank ones they create (known by
  // `origin`). Frames of other sites inside that page stay protected.
  covers (tabId, frameId, url, origin) {
    if (isChallengeHost(url) || isChallengeHost(origin)) return true
    const host = this.pages.get(tabId)
    if (!host) return false
    if (frameId === 0 || hostOf(url) === host) return true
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
