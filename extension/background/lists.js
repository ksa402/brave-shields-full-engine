// Optional filter lists from other blockers, list preprocessing and validation.
//
// Everything here is OFF by default: out of the box the extension uses exactly
// Brave's lists. `permission_mask` stays 0, so these lists cannot use Brave's
// privileged ("trusted") scriptlets.

const AG = 'https://filters.adtidy.org/extension/ublock/filters/'
const UBO = 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/'
const list = (uuid, group, title, desc, url, home) => ({
  uuid, group, title, desc, langs: [], default_enabled: false, permission_mask: 0,
  sources: [{ url, support_url: home }]
})
const AG_HOME = 'https://github.com/AdguardTeam/AdguardFilters'
const UBO_HOME = 'https://github.com/uBlockOrigin/uAssets'

export const EXTRA_LISTS = [
  list('adguard-base', 'adguard', 'AdGuard Base (without EasyList)', 'AdGuard’s own ad rules, on top of EasyList', AG + '2_without_easylist.txt', AG_HOME),
  list('adguard-tracking', 'adguard', 'AdGuard Tracking Protection', 'Counters, analytics and trackers', AG + '3.txt', AG_HOME),
  list('adguard-url', 'adguard', 'AdGuard URL Tracking', 'Removes many more tracking parameters from links', AG + '17.txt', AG_HOME),
  list('adguard-social', 'adguard', 'AdGuard Social Media', 'Like and share buttons. May hide wanted widgets', AG + '4.txt', AG_HOME),
  list('adguard-annoyances', 'adguard', 'AdGuard Annoyances', 'Popups, chat widgets, app banners. May break some sites', AG + '14.txt', AG_HOME),
  list('adguard-dns', 'adguard', 'AdGuard DNS filter', 'The ad and tracker domains used by AdGuard DNS', 'https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt', 'https://github.com/AdguardTeam/AdGuardSDNSFilter'),
  list('ubo-annoyances', 'ublock', 'uBlock filters – Other Annoyances', 'uBlock Origin’s annoyance rules', UBO + 'annoyances-others.txt', UBO_HOME),
  list('ubo-badware', 'security', 'uBlock filters – Badware risks', 'Sites known for malware and scams', UBO + 'badware.txt', UBO_HOME),
  list('urlhaus', 'security', 'Online Malicious URL Blocklist', 'Active malware addresses from URLhaus', 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt', 'https://gitlab.com/malware-filter/urlhaus-filter'),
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
export const FIREFOX = typeof browser !== 'undefined' && !!browser.runtime?.getBrowserInfo
const TRUE_TOKENS = new Set(['true', 'env_mv2', 'ext_ublock', 'cap_user_stylesheet', ...(FIREFOX ? ['env_firefox', 'adguard_ext_firefox'] : ['env_chromium', 'adguard_ext_chromium'])])

export function evalCondition (expr) {
  const tokens = expr.match(/&&|\|\||!|\(|\)|[\w.]+/g) || []
  let i = 0
  const or = () => { let v = and(); while (tokens[i] === '||') { i++; const r = and(); v = v || r } return v }
  const and = () => { let v = not(); while (tokens[i] === '&&') { i++; const r = not(); v = v && r } return v }
  const not = () => {
    if (tokens[i] === '!') { i++; return !not() }
    if (tokens[i] === '(') { i++; const v = or(); i++; return v }
    return TRUE_TOKENS.has(tokens[i++])
  }
  return or()
}

// Resolves !#if / !#else / !#endif and returns { text, includes }
export function preprocess (text) {
  if (!text.includes('!#')) return { text, includes: [] }
  const out = []
  const includes = []
  const stack = []
  const active = () => stack.every(Boolean)
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('!#if ')) stack.push(evalCondition(line.slice(5)))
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

const MAX_LIST_BYTES = 30 * 1024 * 1024

export async function downloadList (url, depth = 0) {
  const r = await fetch(url, { cache: 'no-cache', credentials: 'omit' })
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  const raw = await r.text()
  if (raw.length > MAX_LIST_BYTES) throw new Error(`${url}: list is too large`)
  if (!looksLikeList(raw)) throw new Error(`${url}: not a filter list`)
  const { text, includes } = preprocess(raw)
  const parts = [text]
  if (depth < 2) {
    for (const inc of includes) {
      const u = new URL(inc, url)
      // same rule as uBO: includes may only come from the list's own site
      if (u.origin === new URL(url).origin) parts.push(await downloadList(u.href, depth + 1))
    }
  }
  return parts.join('\n')
}
