import { FIREFOX } from '../shared/firefox.js'
// Optional filter lists from other blockers, list preprocessing and validation.
//
// Everything here is OFF by default: out of the box the extension uses exactly
// Brave's lists. `permission_mask` stays 0, so these lists cannot use Brave's
// privileged ("trusted") scriptlets.

const AG = 'https://filters.adtidy.org/extension/ublock/filters/'
const list = (uuid, group, title, desc, url, home) => ({
  uuid, group, title, desc, langs: [], default_enabled: false, permission_mask: 0,
  sources: [{ url, support_url: home }]
})
const AG_HOME = 'https://github.com/AdguardTeam/AdguardFilters'

// Not here because Brave's catalog has them: URLhaus and uBO Badware (part of its
// default list), uBO Annoyances ("Annoying distractions blocker") and AdGuard URL
// Tracking ("Tracking URL blocker").
export const MOVED_LISTS = {
  'adguard-url': 'E2FA7D98-0BD5-493E-8AF4-950604ADE9CB',
  'ubo-annoyances': '67E792D4-AE03-4D1A-9EDE-80E01C81F9B8'
}

export const EXTRA_LISTS = [
  list('adguard-base', 'adguard', 'AdGuard Base (without EasyList)', 'AdGuard’s own ad rules, on top of EasyList', AG + '2_without_easylist.txt', AG_HOME),
  list('adguard-tracking', 'adguard', 'AdGuard Tracking Protection', 'Counters, analytics and trackers', AG + '3.txt', AG_HOME),
  list('adguard-social', 'adguard', 'AdGuard Social Media', 'Like and share buttons. May hide wanted widgets', AG + '4.txt', AG_HOME),
  list('adguard-annoyances', 'adguard', 'AdGuard Annoyances', 'Popups, chat widgets, app banners. May break some sites', AG + '14.txt', AG_HOME),
  list('adguard-dns', 'adguard', 'AdGuard DNS filter', 'The ad and tracker domains used by AdGuard DNS', 'https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt', 'https://github.com/AdguardTeam/AdGuardSDNSFilter'),
  list('phishing', 'security', 'Phishing URL Blocklist', 'Known phishing sites', 'https://malware-filter.gitlab.io/malware-filter/phishing-filter.txt', 'https://gitlab.com/malware-filter/phishing-filter'),
  list('peter-lowe', 'other', 'Peter Lowe’s Ad and tracking server list', 'A small, well kept list of ad servers', 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext', 'https://pgl.yoyo.org/adservers/')
]

// User subscriptions ("add a list by URL")
export function subscriptionEntry (s) {
  return { uuid: 'sub:' + s.url, group: 'custom', title: s.title || s.url, desc: s.url, langs: [], default_enabled: false, permission_mask: 0, sources: [{ url: s.url }] }
}

export function validSubscriptionUrl (url) {
  try { return new URL(url).protocol === 'https:' ? new URL(url).href : null } catch { return null }
}

// ------------------------------------------------------- preprocessing ---
// uBO / AdGuard directives. adblock-rust treats them as comments, which would
// apply rules meant only for Firefox, Safari or AdGuard.
export { FIREFOX }
const TRUE_TOKENS = new Set(['true', 'ext_ublock', 'cap_user_stylesheet', ...(FIREFOX ? ['env_firefox', 'adguard_ext_firefox'] : ['env_chromium', 'adguard_ext_chromium'])])
const runsMv3 = () => globalThis.chrome?.runtime?.getManifest?.().manifest_version === 3

export function evalCondition (expr, mv3 = runsMv3()) {
  const tokens = expr.match(/&&|\|\||!|\(|\)|[\w.]+/g) || []
  let i = 0
  const or = () => { let v = and(); while (tokens[i] === '||') { i++; const r = and(); v = v || r } return v }
  const and = () => { let v = not(); while (tokens[i] === '&&') { i++; const r = not(); v = v && r } return v }
  const not = () => {
    if (tokens[i] === '!') { i++; return !not() }
    if (tokens[i] === '(') { i++; const v = or(); i++; return v }
    const token = tokens[i++]
    if (token === 'env_mv3' || token === 'env_mv2') return (token === 'env_mv3') === mv3
    return TRUE_TOKENS.has(token)
  }
  return or()
}

// Resolves !#if / !#else / !#endif and returns { text, includes }
export function preprocess (text, mv3 = runsMv3()) {
  if (!text.includes('!#')) return { text, includes: [] }
  const out = []
  const includes = []
  const stack = []
  const active = () => stack.every(Boolean)
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('!#if ')) stack.push(evalCondition(line.slice(5), mv3))
    else if (line.startsWith('!#else')) { if (stack.length) stack.push(!stack.pop()) } else if (line.startsWith('!#endif')) stack.pop()
    else if (!active()) continue
    else if (line.startsWith('!#include ')) includes.push(line.slice(10).trim())
    else out.push(line)
  }
  return { text: out.join('\n'), includes }
}

// An error page or captive portal must never replace a working list
export function looksLikeList (text) {
  const head = text.slice(0, 2000).trimStart().toLowerCase()
  if (!head || head.startsWith('<') || head.startsWith('{')) return false
  return /^(\ufeff)?(!|\[|#)|\|\||##|\$/m.test(head)
}

// The Chrome Web Store wants everything that runs in a page to be in the package it has
// reviewed. A list's scriptlet rules only name one of the packaged scripts, but which
// runs where counts too: there, a downloaded list keeps the scriptlet rules that the
// package has for it, and brings none of its own.
// The engine takes #?# as well. An exception (#@#) only stops a script, so it may stay.
const SCRIPT_RULE = /#\??#\+js\(/
export const withPackagedScripts = (downloaded, packaged = '') => [
  ...downloaded.split('\n').filter((l) => !SCRIPT_RULE.test(l)),
  ...packaged.split(/\r?\n/).filter((l) => SCRIPT_RULE.test(l))
].join('\n')

const MAX_LIST_BYTES = 30 * 1024 * 1024 // with everything it includes
const MAX_INCLUDES = 50 // the biggest lists in use need about a dozen
const TIME_LIMIT = 2 * 60000 // for one file

// The text of an answer, given up as soon as it's too long
async function readText (r, state, url) {
  const reader = r.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    state.left -= value.byteLength
    if (state.left < 0) { reader.cancel().catch(() => {}); throw new Error(`${url}: list is too large`) }
    text += decoder.decode(value, { stream: true })
  }
}

export async function downloadList (url, depth = 0, state = { seen: new Set(), left: MAX_LIST_BYTES }) {
  const { seen } = state
  seen.add(url)
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(new Error(`${url}: took too long`)), TIME_LIMIT)
  let raw
  try {
    const r = await fetch(url, { cache: 'no-cache', credentials: 'omit', signal: abort.signal })
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
    // A redirect must not end on an address anyone on the network could change. One on
    // the way there is stopped by the background scripts: fetch() doesn't tell.
    if (url.startsWith('https:') && r.url && !r.url.startsWith('https:')) throw new Error(`${url}: redirected to an unencrypted address`)
    raw = await readText(r, state, url)
  } finally { clearTimeout(timer) }
  if (!looksLikeList(raw)) throw new Error(`${url}: not a filter list`)
  const { text, includes } = preprocess(raw)
  const parts = [text]
  if (depth < 2) {
    for (const inc of includes) {
      let u
      try { u = new URL(inc, url) } catch { continue }
      // same rule as uBO: includes may only come from the list's own site
      if (u.origin !== new URL(url).origin || seen.has(u.href) || seen.size > MAX_INCLUDES) continue
      parts.push(await downloadList(u.href, depth + 1, state))
    }
  }
  return parts.join('\n')
}
