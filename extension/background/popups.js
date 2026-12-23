// Popup / popunder / tab-under blocking.
//
// Brave relies on Chromium's popup blocker, which lets any popup through that is
// opened during a user gesture, and adblock-rust does not implement the `$popup`
// filter option (thousands of `$popup` rules in Brave's lists are ignored).
// Ad networks exploit exactly that: they hook every click on the page and open
// an ad tab from a rotating, never-listed domain.
//
// Three layers, checked in order:
//   1. `$popup` filters from the enabled lists (as uBlock Origin does)
//      and addresses the engine would block, at every hop of the redirect chain
//   2. Link hijack: the user clicked a link to X, but a tab opened to another site
//   3. Dead click: the user clicked empty space or an invisible overlay, and
//      another site opened
// Tabs opened from the browser's own menus, and sign-in and payment windows,
// are never touched.
// Popups from real buttons stay allowed (logins, payments, sharing) unless
// listed; Aggressive mode blocks those too, except trusted login/payment sites.
// Plus tab-under detection: the page opens the real content in a new tab and
// sends the current tab to an ad.

import { globMatcher } from './glob.js'

const GESTURE_WINDOW_MS = 1500
const BROWSER_UI_WINDOW_MS = 60000 // a context menu can stay open for a while
const TABUNDER_WINDOW_MS = 2500
const CHAIN_WINDOW_MS = 10000 // how long a new tab's redirects are checked

// ---------------------------------------------------------------- $popup ---
// JavaScript's regular expressions can take forever on patterns like (a+)+, and any
// list can bring one. For lists that don't come with Brave: an estimate of how many
// steps the worst address could take, as a power of two. Every part that can match in
// several ways multiplies them.
const TESTED_LENGTH = 1024 // of an address: what a popup rule looks for is near the start
export const MAX_COST = 26 // some 60 million steps, a fraction of a second
const ANY_LENGTH = 8 // a repeat without limit, over addresses of that length
export function patternCost (source) {
  // a pattern can begin at every character unless it's tied to the start
  const groups = [{ cost: 0, ways: 1, most: 0 }]
  let anchored = source.startsWith('^')
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    let cost = 0 // of the atom that ends here
    if (c === '\\') {
      if (/[1-9k]/.test(source[i + 1] || '')) return Infinity // refers back to a group
      i++
    } else if (c === '[') {
      while (++i < source.length && source[i] !== ']') if (source[i] === '\\') i++
    } else if (c === '(') {
      groups.push({ cost: 0, ways: 1, most: 0 })
      const kind = /^\?(?:[:=!]|<[=!]|<[^>]*>)/.exec(source.slice(i + 1, i + 80))
      if (kind) i += kind[0].length
      continue
    } else if (c === '|') {
      const g = groups.at(-1)
      if (groups.length === 1) anchored = false
      g.ways++; g.most = Math.max(g.most, g.cost); g.cost = 0
      continue
    } else if (c === ')' && groups.length > 1) {
      const g = groups.pop()
      cost = Math.max(g.most, g.cost) + Math.log2(g.ways)
    }
    const repeat = /^(?:([*+?])|\{(\d+)(,?)(\d*)\})/.exec(source.slice(i + 1, i + 24))
    if (repeat) {
      i += repeat[0].length
      const [, sign, min, comma, max] = repeat
      const unlimited = sign ? sign !== '?' : comma && !max
      if (unlimited) {
        if (cost > 0) return Infinity
        cost = ANY_LENGTH
      } else {
        const most = sign ? 1 : Number(comma ? max : min)
        const ways = sign ? 2 : comma ? Math.max(1, most - Number(min) + 1) : 1
        cost = cost * most + Math.log2(ways)
      }
      if (source[i + 1] === '?') i++ // as few as possible: just as many ways
    }
    groups.at(-1).cost += cost
  }
  const all = groups[0]
  return Math.max(all.most, all.cost) + Math.log2(all.ways) + (anchored ? 0 : Math.log2(TESTED_LENGTH))
}
export const slowPattern = (source) => patternCost(source) > MAX_COST

// Many patterns that are each just fast enough would add up: they share one allowance
export function withoutSlowRules (text) {
  let left = 2 ** (MAX_COST + 2)
  return text.split('\n').filter((line) => {
    const pattern = line.trim().replace(/^@@/, '').replace(/\$[^$]*$/, '')
    if (!(pattern.length > 2 && pattern.startsWith('/') && pattern.endsWith('/'))) return pattern.split('*').length <= 8
    const cost = patternCost(pattern.slice(1, -1))
    if (cost > MAX_COST || 2 ** cost > left) return false
    left -= 2 ** cost
    return true
  }).join('\n')
}

// Minimal ABP/uBO network-pattern compiler for `$popup` rules.
function compilePattern (p) {
  if (p.length > 2 && p.startsWith('/') && p.endsWith('/')) {
    try { return new RegExp(p.slice(1, -1), 'i') } catch { return null }
  }
  let body = p.toLowerCase()
  const domain = body.startsWith('||')
  const start = domain || body.startsWith('|')
  body = body.slice(domain ? 2 : start ? 1 : 0)
  const end = body.endsWith('|')
  if (end) body = body.slice(0, -1)
  const matches = globMatcher(body, { start, end, separators: true })
  if (!domain) return { test: (url) => matches(url.toLowerCase()) }
  return {
    // || : at the start of the host name or of any part of it
    test (url) {
      const text = url.toLowerCase()
      const m = /^[a-z][a-z0-9+.-]*:\/\//.exec(text)
      if (!m) return false
      let at = m[0].length
      const hostEnd = at + text.slice(at).search(/[/?#]|$/)
      for (;;) {
        if (matches(text, at)) return true
        const dot = text.indexOf('.', at)
        if (dot < 0 || dot >= hostEnd) return false
        at = dot + 1
      }
    }
  }
}

export class PopupFilters {
  constructor () { this.block = []; this.allow = [] }

  addList (text) {
    for (let line of text.split(/\r?\n/)) {
      line = line.trim()
      if (!line || line[0] === '!' || line.includes('##') || line.includes('#@#') || line.includes('#?#') || line.includes('#$#')) continue
      const dollar = line.lastIndexOf('$')
      if (dollar < 0) continue
      const opts = line.slice(dollar + 1).split(',')
      if (!opts.some((o) => o === 'popup' || o === 'all')) continue
      if (opts.some((o) => o === '~popup')) continue
      let pattern = line.slice(0, dollar)
      const exception = pattern.startsWith('@@')
      if (exception) pattern = pattern.slice(2)
      const rule = { re: pattern ? compilePattern(pattern) : /.*/, include: [], exclude: [], thirdParty: null }
      if (!rule.re) continue
      const bare = !pattern || pattern === '*'
      for (const o of opts) {
        if (o.startsWith('domain=') || o.startsWith('from=')) {
          for (const d of o.slice(o.indexOf('=') + 1).split('|')) (d.startsWith('~') ? rule.exclude : rule.include).push(d.replace(/^~/, '').toLowerCase())
        } else if (o === 'third-party' || o === '3p') rule.thirdParty = true
        else if (o === '~third-party' || o === '1p' || o === 'first-party') rule.thirdParty = false
      }
      // a pattern-less rule only makes sense when tied to specific sites
      if (bare && !rule.include.length) continue
      ;(exception ? this.allow : this.block).push(rule)
    }
  }

  static domainMatch (host, list) {
    return list.some((d) => host === d || host.endsWith('.' + d) || (d.endsWith('.*') && (host.startsWith(d.slice(0, -1)) || host.includes('.' + d.slice(0, -1)))))
  }

  matches (url, openerUrl, thirdParty) {
    let openerHost = ''
    try { openerHost = new URL(openerUrl).hostname } catch {}
    const text = url.slice(0, TESTED_LENGTH)
    const test = (r) => (r.thirdParty === null || r.thirdParty === thirdParty) &&
      (!r.include.length || PopupFilters.domainMatch(openerHost, r.include)) &&
      !(r.exclude.length && PopupFilters.domainMatch(openerHost, r.exclude)) &&
      r.re.test(text)
    if (!this.block.some(test)) return false
    return !this.allow.some(test)
  }

  get size () { return this.block.length }
}

// ----------------------------------------------------------- the blocker ---
// Sites that open login / payment windows from buttons; never treated as ads.
const TRUSTED_POPUP_SITES = new Set([
  'google.com', 'youtube.com', 'apple.com', 'microsoft.com', 'microsoftonline.com', 'live.com',
  'facebook.com', 'twitter.com', 'x.com', 'github.com', 'paypal.com', 'stripe.com', 'discord.com',
  'linkedin.com', 'amazon.com', 'twitch.tv', 'steampowered.com', 'steamcommunity.com', 'okta.com',
  'auth0.com', 'yahoo.com', 'tiktok.com', 'instagram.com', 'reddit.com', 'spotify.com'
])

// Some browsers and extensions offer to search for selected text. Popunders
// don't lead to a search engine's results.
export function isSearch (url) {
  try {
    const u = new URL(url)
    return /^(www\.|search\.)?(google|bing|duckduckgo|brave|yandex|ecosia|startpage|qwant|yahoo|baidu)\.(com|org|[a-z]{2}|com?\.[a-z]{2})$/.test(u.hostname) &&
      /^\/($|search|web|sp\/search|do\/|s$)/.test(u.pathname) && /[?&](q|p|query|text|wd)=/.test(u.search)
  } catch { return false }
}

// Sign-in and payment windows, whatever was clicked to open them. Known
// providers by address, everyone else by the parameters that OAuth, OpenID
// Connect and SAML requests must carry.
const SIGN_IN_HOSTS = /^(accounts\.google\.(com|org|[a-z]{2}|com?\.[a-z]{2})|accounts\.youtube\.com|appleid\.apple\.com|idmsa\.apple\.com|login\.(microsoftonline|live|microsoft|yahoo)\.com|login\.windows\.net|[\w-]+\.b2clogin\.com|([\w-]+\.)+(okta|oktapreview|auth0|onelogin)\.com|steamcommunity\.com|id\.twitch\.tv|accounts\.spotify\.com|oauth\.(telegram\.org|vk\.com)|id\.vk\.com|passport\.yandex\.(com|org|[a-z]{2}|com?\.[a-z]{2})|(checkout|hooks|connect)\.stripe\.com|([\w-]+\.)*paypal\.com|pay\.google\.com)$/
const SIGN_IN_PATHS = [
  [/(^|\.)facebook\.com$/, /^\/(v[\d.]+\/)?(dialog|login)/],
  [/(^|\.)(twitter|x)\.com$/, /^\/(i\/)?(oauth|flow\/login|login)/],
  [/^(www\.)?github\.com$/, /^\/(login|sessions)/],
  [/^(www\.)?discord\.com$/, /^\/(api\/)?(oauth2|login)/],
  [/(^|\.)linkedin\.com$/, /^\/(oauth|login|uas)/],
  [/(^|\.)amazon\.(com|org|[a-z]{2}|com?\.[a-z]{2})$/, /^\/ap\//],
  [/(^|\.)reddit\.com$/, /^\/(api\/v1\/authorize|login)/]
]
export function isSignIn (url) {
  let u
  try { u = new URL(url) } catch { return false }
  if (u.protocol !== 'https:') return false
  if (SIGN_IN_HOSTS.test(u.hostname)) return true
  return SIGN_IN_PATHS.some(([h, path]) => h.test(u.hostname) && path.test(u.pathname))
}
export function looksLikeSignIn (url) {
  let q
  try { const u = new URL(url); if (u.protocol !== 'https:') return false; q = u.searchParams } catch { return false }
  return (q.has('client_id') && (q.has('redirect_uri') || q.has('response_type'))) || q.has('SAMLRequest') || q.has('openid.mode') || (q.has('oauth_token') && !q.has('zoneid'))
}

export class PopupBlocker {
  // deps: { etld1, sameSite, settingsFor(host), tabUrl(tabId), isAdUrl(url, opener), onBlocked(tabId, url, reason), popupFilters() }
  constructor (deps) {
    this.d = deps
    this.gestures = new Map() //  tabId -> { t, href, target, newTabIntent }
    this.pending = new Map() //   new tabId -> { opener, openerUrl, gesture, created }
    this.tabUnder = new Map() //  opener tabId -> { href, newTabId, until }
  }

  recordGesture (tabId, g) {
    const href = /^https?:\/\//i.test(g.href || '') ? g.href : null // may be opened later
    this.gestures.set(tabId, { ...g, href, t: Date.now() })
  }

  recentGesture (tabId) {
    const g = this.gestures.get(tabId)
    return g && Date.now() - g.t < (g.browserUi ? BROWSER_UI_WINDOW_MS : GESTURE_WINDOW_MS) ? g : null
  }

  // webNavigation.onCreatedNavigationTarget
  onCreated (details) {
    const { sourceTabId, tabId, url } = details
    // "Search with Google", "Open link in new tab", a link dragged to the tab bar
    if (this.recentGesture(sourceTabId)?.browserUi) return
    const openerUrl = this.d.tabUrl(sourceTabId)
    if (!openerUrl || !/^https?:/.test(openerUrl)) return
    const s = this.d.settingsFor(new URL(openerUrl).hostname)
    if (!s.shields || !s.popups) return
    const info = { opener: sourceTabId, openerUrl, gesture: this.recentGesture(sourceTabId), aggressive: s.adblock === 'aggressive', hop: 0, seen: null }
    this.pending.set(tabId, info)
    setTimeout(() => this.pending.delete(tabId), CHAIN_WINDOW_MS)
    if (url) this.onNavigate(tabId, url)
  }

  // First real URL of a freshly opened tab (it often starts as about:blank)
  onNavigate (tabId, url) {
    const info = this.pending.get(tabId)
    if (!info || !/^https?:/.test(url) || info.seen === url) return
    info.seen = url
    this.evaluate(tabId, url)
  }

  // Is `url` a listed popup / ad address?
  listed (url, openerUrl, thirdParty) {
    if (this.d.popupFilters().matches(url, openerUrl, thirdParty)) return 'filter'
    if (thirdParty && !TRUSTED_POPUP_SITES.has(this.d.etld1(url)) && this.d.isAdUrl(url, openerUrl)) return 'ad-domain'
    return null
  }

  evaluate (tabId, url) {
    const info = this.pending.get(tabId)
    if (!info) return
    const { openerUrl, gesture } = info
    const thirdParty = !this.d.sameSite(url, openerUrl)
    if (isSignIn(url)) { this.pending.delete(tabId); return }

    // Later hops of a redirect chain: ad networks bounce through several domains
    if (info.hop++ > 0) {
      const reason = this.listed(url, openerUrl, thirdParty)
      if (reason) this.block(tabId, info.opener, url, reason)
      return
    }

    const toLink = !!gesture && !!gesture.href && this.d.sameSite(url, gesture.href)
    if (toLink) {
      // The tab went where the user clicked. Trust it (and its redirects), but
      // watch the opener for a tab-under.
      this.pending.delete(tabId)
      if (!gesture.newTabIntent) {
        this.tabUnder.set(info.opener, { href: gesture.href, newTabId: tabId, until: Date.now() + TABUNDER_WINDOW_MS })
      }
      return
    }

    let reason = this.listed(url, openerUrl, thirdParty)
    // (an unknown sign-in service still has to pass the lists above)
    if (!reason && thirdParty && gesture && !looksLikeSignIn(url)) {
      // clicked a link to X, but a different site opened
      if (gesture.href) reason = 'hijack'
      // clicked empty space, or an invisible overlay
      else if (!gesture.interactive && !isSearch(url)) reason = 'dead-click'
      // clicked a button: only Aggressive mode blocks unlisted sites
      else if (info.aggressive && !TRUSTED_POPUP_SITES.has(this.d.etld1(url))) reason = 'aggressive'
    }
    if (reason) this.block(tabId, info.opener, url, reason)
  }

  // Called from onBeforeRequest(main_frame) for every tab; may redirect.
  checkTabUnder (tabId, url) {
    const w = this.tabUnder.get(tabId)
    if (!w) return null
    if (Date.now() > w.until) { this.tabUnder.delete(tabId); return null }
    const openerUrl = this.d.tabUrl(tabId)
    if (this.d.sameSite(url, w.href) || (openerUrl && this.d.sameSite(url, openerUrl))) return null
    this.tabUnder.delete(tabId)
    // Keep the user where they wanted to go, close the duplicate tab
    chrome.tabs.remove(w.newTabId, () => void chrome.runtime.lastError)
    this.d.onBlocked(tabId, url, 'tab-under')
    return { redirectUrl: w.href }
  }

  block (tabId, openerTabId, url, reason) {
    this.pending.delete(tabId)
    chrome.tabs.remove(tabId, () => void chrome.runtime.lastError)
    // popunders steal focus from the opener; give it back
    chrome.tabs.update(openerTabId, { active: true }, () => void chrome.runtime.lastError)
    this.d.onBlocked(openerTabId, url, reason)
  }
}
