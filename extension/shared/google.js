// Optional clean-up of Google Search (Plus): AI answers, "People also ask" and
// the AI Mode tab.
//
// Nothing here looks at text, so it works in every language. It relies on
// Google's internal attributes, on links (AI Mode is always udm=50) and on
// position: an AI answer is a block next to the results that doesn't contain
// the results list (#rso).

const HOST = /^(www\.)?google\.(com|[a-z]{2,3})(\.[a-z]{2})?$/
const AI = ':is([data-dvz-sf="aio"], [data-subtree="aimc"], [data-aim-bootstrapper], #m-x-content)'
const HIDE = '{display:none !important}'

const RULES = {
  googleAi: [
    // the whole block above (or beside) the results
    `[role="main"] > :has(${AI}):not(:has(#rso))`,
    `#center_col > :has(${AI}):not(:has(#rso))`,
    `#rcnt > :has(${AI}):not(:has(#rso))`,
    // an AI answer inside the results, e.g. in an opened "People also ask" question
    `#rso [data-subtree="mfc"]:has(${AI})`,
    // the AI Mode button in the search box
    'button[jsname="B6rgad"]'
  ],
  googlePaa: [
    '#rso > :has([data-initq]):not(:has(a[href] h3))',
    '[data-initq]'
  ],
  googleAiTab: [
    '[role="navigation"] [role="listitem"]:has(a[href*="udm=50"])'
  ]
}

export const GOOGLE_OPTIONS = Object.keys(RULES)

// CSS for a page address, '' when it isn't Google Search or nothing is on
export function googleCss (url, global) {
  let u
  try { u = new URL(url) } catch { return '' }
  if (!HOST.test(u.hostname) || !['/search', '/', '/webhp'].includes(u.pathname)) return ''
  // someone who opens AI Mode itself wants to see it
  const on = GOOGLE_OPTIONS.filter((k) => global[k] && !(k === 'googleAi' && u.searchParams.get('udm') === '50'))
  // one rule per selector: an unsupported one can't take the others down
  return on.flatMap((k) => RULES[k]).map((s) => s + HIDE).join('\n')
}
