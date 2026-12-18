// Promoted posts on X (Plus switch, on by default).
//
// Brave's lists already cut them out of X's own data before they're drawn. This
// adds a rule for any that still get drawn: X puts its ad-impression pixels
// only in promoted posts, so the label ("Ad", "Ad from ...") and the language
// don't matter. Switched off, the list rules for promoted posts are left out too.

const HIDE = '{display:none !important}'
const CELL = '[data-testid="cellInnerDiv"] > div'
const RULES = [
  `${CELL}:has([data-testid$="-impression-pixel"])`,
  // the same tracking wrapper sits inside ordinary video posts, but only around promoted ones
  `${CELL}:has([data-testid="placementTracking"] article[data-testid="tweet"])`
]
const AD_RULE = /promot|placementTracking|impression-pixel|10H8\.996V8h7v7z/i

export const isXHost = (host) => /^((www|mobile)\.)?(x|twitter)\.com$/.test(host)
const onX = (url) => { try { return isXHost(new URL(url).hostname) } catch { return false } }

export function xCss (url, site, global) {
  return global.xAds && site.adblock !== 'off' && onX(url) ? RULES.map((s) => s + HIDE).join('\n') : ''
}

// The engine's answer for a page, without the promoted-post rules when the
// switch is off. (The plain edition has no switch: xAds is undefined there.)
export function xResources (res, url, global) {
  if (global.xAds !== false || !onX(url)) return res
  const keep = (list) => (list || []).filter((s) => !AD_RULE.test(s))
  return {
    ...res,
    hide_selectors: keep(res.hide_selectors),
    force_hide_selectors: keep(res.force_hide_selectors),
    procedural_actions: keep(res.procedural_actions),
    injected_script: (res.injected_script || '').replace(/^try \{\n[\w$]+\(.*\)\n\} catch \( e \) \{ \}$/gm, (call) => call.includes('promotedMetadata') ? '' : call)
  }
}
