// What filter lists may put into a page's style sheets. The engine checks each rule,
// but reads some of them differently from a browser: comments, braces and src(), a newer
// spelling of url(). With those a list could write rules of its own, and a rule that
// loads something can tell its server what someone types.

// The text without its strings, escapes resolved. null: it doesn't end as it should, or
// has a comment, which can hide where a string begins
function bare (text) {
  let out = ''
  const open = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '/' && text[i + 1] === '*') return null
    if (c === '"' || c === "'") {
      for (i++; text[i] !== c; i++) {
        if (i >= text.length || text[i] === '\n' || text[i] === '\r' || text[i] === '\f') return null
        if (text[i] === '\\') i++
      }
      out += '""'
    } else if (c === '\\') {
      const hex = /^[0-9a-f]{1,6}/i.exec(text.slice(i + 1, i + 7))?.[0]
      if (hex) {
        i += hex.length
        // A space after it belongs to it, and \r\n counts as one
        if (/\s/.test(text[i + 1] || '')) i += text.startsWith('\r\n', i + 1) ? 2 : 1
        const code = parseInt(hex, 16)
        out += /[a-z0-9-]/i.test(String.fromCharCode(code)) && code < 128 ? String.fromCharCode(code) : '_'
      } else {
        if (++i >= text.length || /[\n\r\f]/.test(text[i])) return null
        out += /[a-z]/i.test(text[i]) ? text[i] : '_'
      }
    } else {
      if (c === '(' || c === '[') open.push(c === '(' ? ')' : ']')
      else if ((c === ')' || c === ']') && open.pop() !== c) return null
      out += c
    }
  }
  return open.length ? null : out
}

const LOADS = /(?:url|src|image|image-set|cross-fade)\(|@import|@font-face/i

// Nothing that ends the rule it is put in, or starts something else
export function safeSelector (selector) {
  if (typeof selector !== 'string') return false
  if (/^[\w\s.#>+~,:-]*$/.test(selector)) return true // most of them
  const text = bare(selector)
  return text !== null && !/[{}<;]|\*\//.test(text) && !LOADS.test(text)
}
export const safeSelectors = (list) => (list || []).filter(safeSelector)

const safeStyle = (style) => {
  const text = typeof style === 'string' ? bare(style) : null
  return text !== null && !/[{}<]/.test(style) && !LOADS.test(text)
}
const REGEX = /^\/(.+)\/[a-z]*$/s
// Procedural rules: selectors at any place, a style, and expressions that are run on
// the page's text. slow: (source) => would it take too long?
export const safeActions = (list, slow = () => false) => (list || []).filter((json) => {
  try {
    const { action, selector } = JSON.parse(json)
    if (action?.type === 'style' && !safeStyle(action.arg)) return false
    return parts(selector).every(({ type, arg }) => {
      if (type === 'css-selector') return safeSelector(arg)
      const source = typeof arg === 'string' ? REGEX.exec(arg)?.[1] : null
      return !source || !slow(source)
    })
  } catch { return false }
})
const parts = (selector) => selector.flatMap((op) => [op, ...(Array.isArray(op.arg) ? parts(op.arg) : [])])

// A whole style sheet of ours: does any of it load something, or can't that be told?
export function loadsSomething (css) {
  const text = bare(css)
  return text === null || LOADS.test(text)
}
