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

// Cloudflare marks the full-page check with this header
export const isChallengeResponse = (headers) => (headers || []).some((h) => h.name.toLowerCase() === 'cf-mitigated' && /^\s*challenge\s*$/i.test(h.value || ''))

export class Challenges {
  constructor (onHost) {
    this.frames = new Set() // "tab:frame" showing a check
    this.hosts = new Set() // sites that showed one: same language there as during the check
    this.onHost = onHost
  }

  // For every page and frame response. True when it's a check.
  onResponse ({ tabId, frameId, url, responseHeaders }) {
    if (frameId === 0) this.forget(tabId)
    const found = isChallengeResponse(responseHeaders)
    if (!found) this.frames.delete(`${tabId}:${frameId}`)
    else {
      this.frames.add(`${tabId}:${frameId}`)
      const host = hostOf(url)
      if (host && !this.hosts.has(host)) { this.hosts.add(host); this.onHost?.(host) }
    }
    return found || isChallengeHost(url)
  }

  forget (tabId) {
    for (const k of this.frames) if (k.startsWith(tabId + ':')) this.frames.delete(k)
  }

  // `origin` finds the blank frames a check creates
  covers (tabId, frameId, url, origin) {
    return isChallengeHost(url) || isChallengeHost(origin) || this.frames.has(`${tabId}:0`) || this.frames.has(`${tabId}:${frameId}`)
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
