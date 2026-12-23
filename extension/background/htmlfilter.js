// Plus: rules that change a page before the browser reads it, as in uBlock Origin:
//   example.com##^script:has-text(adblock)     the script never exists, so it can't run
//   example.com##^responseheader(refresh)      the page comes without that header
// Brave's engine ignores them. Only Firefox lets an extension change a response's body
// (webRequest.filterResponseData); headers can be removed in every MV2 browser.
//
// uBlock Origin writes the whole page anew from what it parsed. Reading and writing HTML
// isn't always the same page twice, which has been a way to smuggle scripts in. Here the
// page is only searched: the bytes of what was found are left out, all others stay as
// they came, in any encoding. Then the rest is read once more: unless it's the same page
// without those elements, and nothing else, all of it stays.
import { slowPattern, patternCost, MAX_COST } from './popups.js'

const LINE = /^([^#]*)#(@?)#\^(.+)$/
const HEADERS = new Set(['location', 'refresh', 'report-to', 'set-cookie']) // the ones uBlock Origin allows
const CUT = new Set(['script', 'style', 'meta', 'link', 'source'])
const MAX_BYTES = 10 * 1024 * 1024
const MAX_RULES = 200 // for one page
// What a page protects itself with. A list has no business there
const KEPT = 'meta[http-equiv="content-security-policy" i], meta[name="referrer" i]'

export function htmlLines (text) {
  let out = ''
  for (const line of text.split('\n')) if (line.includes('#^') && line[0] !== '!' && LINE.test(line.trim())) out += line.trim() + '\n'
  return out
}

// ---------------------------------------------------------- selectors ---
const OPERATOR = /^:(has-text|upward|min-text-length)\(/

function textTest (arg) {
  const re = /^\/(.+)\/([imsu]*)$/.exec(arg)
  if (!re) { const s = arg.replace(/^(["'])(.*)\1$/, '$2'); return (text) => text.includes(s) }
  if (slowPattern(re[1])) return null
  const pattern = new RegExp(re[1], re[2])
  return Object.assign((text) => pattern.test(text), { cost: 2 ** patternCost(re[1]) })
}

// Plain CSS and operators in turn: [{ css }, { op, arg }, ...], or null if it has
// something this doesn't know
export function parseSelector (raw) {
  const steps = []
  let css = ''
  let several = false // a, b: fine alone, but not before an operator
  const end = (from) => { // of the brackets that open at `from`
    let depth = 0
    for (let i = from; i < raw.length; i++) {
      if (raw[i] === '\\') i++
      else if (raw[i] === '(') depth++
      else if (raw[i] === ')' && --depth === 0) return i
    }
    return -1
  }
  for (let i = 0; i < raw.length;) {
    const op = OPERATOR.exec(raw.slice(i))
    if (op) {
      const open = i + op[0].length - 1
      const close = end(open)
      if (close < 0) return null
      if (css) { steps.push({ css }); css = '' }
      const arg = raw.slice(open + 1, close)
      const step = { op: op[1], arg }
      if (step.op === 'has-text') { try { step.test = textTest(arg) } catch {} if (!step.test) return null }
      if (step.op === 'min-text-length' && !/^\d+$/.test(arg)) return null
      steps.push(step)
      i = close + 1
      continue
    }
    if (raw[i] === '(' || raw[i] === '[') { // copied whole: the operators inside aren't ours
      let close
      if (raw[i] === '(') close = end(i)
      else { const m = /^\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]/.exec(raw.slice(i)); close = m ? i + m[0].length - 1 : -1 }
      if (close < 0) return null
      css += raw.slice(i, close + 1)
      i = close + 1
      continue
    }
    if (raw[i] === ',') { if (steps.length) return null; several = true }
    css += raw[i++]
  }
  if (css) steps.push({ css })
  if (several && steps.length > 1) return null
  // after an operator only a part, a child or something further in can follow
  return steps.slice(1).some((s) => s.css && !/^(\s*>|\s+[^+~\s]|[.#[:])/.test(s.css)) ? null : steps
}

function select (doc, steps) {
  let nodes = [doc]
  steps.forEach(({ css, op, arg, test }, i) => {
    if (op === 'has-text') nodes = nodes.filter((n) => test(n.textContent || ''))
    else if (op === 'min-text-length') nodes = nodes.filter((n) => (n.textContent || '').length >= Number(arg))
    else if (op === 'upward') {
      nodes = nodes.map((n) => {
        if (!/^\d+$/.test(arg)) return n.parentElement?.closest(arg)
        for (let left = Number(arg); left > 0 && n; left--) n = n.parentElement
        return n
      })
    } else if (i === 0) nodes = [...doc.querySelectorAll(css)]
    else if (/^[\s>]/.test(css)) nodes = nodes.flatMap((n) => [...n.querySelectorAll(':scope' + css)])
    else nodes = nodes.filter((n) => n.matches(css))
    nodes = [...new Set(nodes)].filter(Boolean)
  })
  return nodes
}

// -------------------------------------------------------------- rules ---
export class HtmlRules {
  constructor (text = '') {
    this.byHost = new Map() // host or name.* -> [{ not, text }]
    this.never = new Set() // exceptions for every site
    for (const line of text.split('\n')) {
      const m = LINE.exec(line)
      if (!m) continue
      const [, hosts, at, rule] = m
      if (!hosts) { if (at) this.never.add(rule); continue } // a rule for every page is not allowed
      for (const h of hosts.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) {
        const not = !!at || h[0] === '~'
        const host = h.replace(/^~/, '')
        if (!this.byHost.has(host)) this.byHost.set(host, [])
        this.byHost.get(host).push({ not, text: rule })
      }
    }
  }

  // { headers: names to remove, selectors: [{ text, steps }] }, or null. domain: the host's eTLD+1
  for (host, domain) {
    if (!this.byHost.size) return null
    const names = []
    for (let h = host; h; h = h.includes('.') ? h.slice(h.indexOf('.') + 1) : '') names.push(h)
    const suffix = domain?.includes('.') ? domain.slice(domain.indexOf('.')) : ''
    if (suffix && host.endsWith(domain)) for (const n of [...names]) if (n.length >= domain.length) names.push(n.slice(0, -suffix.length) + '.*')
    const found = names.flatMap((n) => this.byHost.get(n) || [])
    if (!found.length) return null
    const not = new Set(found.filter((r) => r.not).map((r) => r.text))
    const on = [...new Set(found.filter((r) => !r.not && !not.has(r.text) && !this.never.has(r.text)).map((r) => r.text))]
    const out = { headers: [], selectors: [] }
    let left = 2 ** (MAX_COST + 2) // many patterns take long too, even if none does alone
    for (const text of on) {
      const header = /^responseheader\(([\w-]+)\)$/.exec(text)?.[1].toLowerCase()
      if (header) { if (HEADERS.has(header)) out.headers.push(header); continue }
      const steps = out.selectors.length < MAX_RULES && parseSelector(text)
      if (!steps) continue
      const cost = steps.reduce((sum, { test }) => sum + (test?.cost || 0), 0)
      if (cost > left) continue
      left -= cost
      out.selectors.push({ text, steps })
    }
    return out.headers.length || out.selectors.length ? out : null
  }
}

// ---------------------------------------------------------- the page ---
// Reads a tag from the end of its name, as the browser does: a > inside a quoted value
// doesn't end it. Returns { end: -1 if it never ends, attributes }
const ATTRIBUTE = /[\t\n\f\r /]*(?:(>)|[^\t\n\f\r />][^\t\n\f\r />=]*([\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|(?!["'])[^\t\n\f\r >]*))?)/y
const OPEN_QUOTE = /[\t\n\f\r ]*=/y
function readTag (html, from, most = Infinity) {
  ATTRIBUTE.lastIndex = from
  for (let attributes = 0, m; (m = ATTRIBUTE.exec(html)); attributes++) {
    if (m[1]) return { end: ATTRIBUTE.lastIndex, attributes }
    if (attributes >= most) return { end: ATTRIBUTE.lastIndex, attributes }
    from = OPEN_QUOTE.lastIndex = ATTRIBUTE.lastIndex
    if (m[2] === undefined && OPEN_QUOTE.test(html)) break // a quote that never closes
  }
  return { end: -1, attributes: 0 }
}

// Firefox needs a second for 40,000 elements inside each other or a tag with 70,000
// attributes, and four times as long for twice as many. The whole extension would wait, so
// a page that could be like that is left alone. What only looks like a tag counts too:
// telling them apart is where a page could trick this.
const MAX_TAGS = 25000
const MAX_ATTRIBUTES = 5000
export function tooSlow (html) {
  const start = /<[a-z][^\t\n\f\r />]*/gi
  let tags = 0
  let work = 5 * html.length + 1e6
  while (start.test(html)) {
    const from = start.lastIndex
    const { end, attributes } = readTag(html, from, MAX_ATTRIBUTES)
    work -= (end < 0 ? html.length : end) - from
    if (++tags > MAX_TAGS || attributes >= MAX_ATTRIBUTES || work < 0) return true
  }
  return false
}

// Where the text of a script ends: [start, end] of its end tag, or null. After <!-- it can
// hold a whole other script, with its end tag.
function scriptEnd (html, from) {
  const mark = /<!--|-->|<(\/?)script(?=[\t\n\f\r />])/gi
  mark.lastIndex = from
  let comment = false
  let inner = false
  for (let m; (m = mark.exec(html));) {
    if (m[0] === '<!--') { if (!comment) { comment = true; mark.lastIndex -= 2 } } // <!--> is a whole one
    else if (m[0] === '-->') comment = inner = false
    else if (!m[1]) inner = comment
    else if (inner) inner = false
    else return [m.index, mark.lastIndex]
  }
  return null
}

// Elements the browser reads as text up to their end tag, whatever is in there
const TEXT = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'])
const MARKUP = /<(?:!--|[!?]|\/?([a-z][^\t\n\f\r />]*)|\/(?!>))/gi

// Every element with one of these tags, in order: { tag, from, to }. to: -1 if it isn't
// complete. Goes through the page as the browser does, so what only looks like an element,
// in a comment, a quoted value or a text field, is none. One way through, however the page
// is written: the whole extension waits meanwhile.
export function findElements (html, tags) {
  const out = []
  const ends = new Map()
  let drawing = false // in <svg> or <math>, where a tag can close itself
  MARKUP.lastIndex = 0
  for (let m; (m = MARKUP.exec(html));) {
    if (!m[1]) {
      let end
      if (m[0] === '<!--') {
        const close = /--!?>/g
        close.lastIndex = MARKUP.lastIndex - 2 // <!--> is a whole one
        if (html.startsWith('!>', MARKUP.lastIndex)) close.lastIndex += 2 // but <!--!> isn't
        end = close.test(html) ? close.lastIndex : 0
      } else end = html.indexOf('>', m.index) + 1
      if (!end) break
      MARKUP.lastIndex = end
      continue
    }
    const tag = m[1].toLowerCase()
    const { end } = readTag(html, MARKUP.lastIndex)
    if (end < 0) break // the browser drops a tag that never ends, with all that follows
    MARKUP.lastIndex = end
    if (tag === 'svg' || tag === 'math') drawing = m[0][1] !== '/' && html[end - 2] !== '/'
    if (m[0][1] === '/') continue
    let to = end
    if (TEXT.has(tag) && !(drawing && html[end - 2] === '/')) {
      if (tag === 'script') to = scriptEnd(html, end)?.[1] ?? -1
      else {
        if (!ends.has(tag)) ends.set(tag, new RegExp(`</${tag}(?=[\\t\\n\\f\\r />])`, 'gi'))
        const close = ends.get(tag)
        close.lastIndex = end
        to = close.test(html) ? close.lastIndex : -1
      }
      if (to > 0) to = readTag(html, to).end
    }
    if (tags.includes(tag)) out.push({ tag, from: m.index, to })
    if (to < 0 || tag === 'plaintext') break
    MARKUP.lastIndex = to
  }
  return out
}

// The same elements in the parsed page, in the same order
function elementsOf (root, tags, out = []) {
  for (const n of root.querySelectorAll([...tags, 'template'].join())) {
    if (n.closest('noscript')) continue // text, where scripts run
    if (tags.includes(n.localName)) out.push(n)
    if (n.localName === 'template' && n.content) elementsOf(n.content, tags, out)
  }
  return out
}

// Spaces between elements can go to another place when one before them is gone
const shape = (doc) => doc.documentElement.outerHTML.replace(/[\t\n\f\r ]+/g, '')
function samePage (a, b) {
  if (shape(a) === shape(b)) return true
  // so can comments, which do nothing
  for (const doc of [a, b]) {
    const comments = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT)
    const all = []
    while (comments.nextNode()) all.push(comments.currentNode)
    all.forEach((c) => c.remove())
  }
  return shape(a) === shape(b)
}

// bytes: the page. Returns { ranges: [[start, end]], rules: texts that matched }
export function findPieces (bytes, charset, selectors) {
  const nothing = { ranges: [], rules: [] }
  const leave = (why) => { console.warn('Shields: page left as it is, ' + why); return nothing }
  const read = (part) => new TextDecoder(charset || 'utf-8').decode(part)
  const page = read(bytes)
  if (tooSlow(page)) return leave('it would take too long')
  const parse = (html) => new DOMParser().parseFromString(html, 'text/html')
  const doc = parse(page)
  const found = new Map() // element -> rules
  for (const { text, steps } of selectors) {
    let nodes = []
    try { nodes = select(doc, steps) } catch {} // not valid CSS
    for (const n of nodes) {
      if (!CUT.has(n.localName) || n.matches(KEPT)) continue
      if (!found.has(n)) found.set(n, [])
      found.get(n).push(text)
    }
  }
  if (!found.size) return nothing
  // one character per byte, so a place in the text is a place in the page
  const plain = new TextDecoder('latin1').decode(bytes)
  const tags = [...new Set([...found.keys()].map((n) => n.localName))]
  const places = findElements(plain, tags)
  const ranges = []
  const rules = new Set()
  for (const tag of tags) {
    const here = places.filter((p) => p.tag === tag)
    const nodes = elementsOf(doc, [tag])
    if (here.length !== nodes.length) continue // it isn't clear which is which
    nodes.forEach((n, i) => {
      if (!found.has(n) || here[i].to < 0) return
      ranges.push([here[i].from, here[i].to])
      found.get(n).forEach((r) => rules.add(r))
      n.remove()
    })
  }
  if (!ranges.length) return leave('what a rule is about has no clear place')
  ranges.sort((a, b) => a[0] - b[0])
  const rest = read(without(bytes, ranges))
  if (tooSlow(rest) || !samePage(parse(rest), doc)) return leave('it would become another one')
  return { ranges, rules: [...rules] }
}

// The page without these parts
function without (bytes, ranges) {
  const kept = new Uint8Array(bytes.length)
  let length = 0
  let at = 0
  for (const [from, to] of [...ranges, [bytes.length, bytes.length]]) { kept.set(bytes.subarray(at, from), length); length += from - at; at = to }
  return kept.subarray(0, length)
}

const charsetOf = (text) => /charset\s*=\s*["']?\s*([\w-]+)/i.exec(text)?.[1]

// Firefox: reads the page that is coming and leaves out what the rules are about.
// removed(rule) is told which ones did something.
export function filterPage (d, headers, selectors, removed) {
  const header = (name) => headers.find((h) => h.name.toLowerCase() === name)?.value || ''
  if (!chrome.webRequest.filterResponseData || !/^\s*text\/html/i.test(header('content-type')) || /^\s*attachment/i.test(header('content-disposition'))) return
  if (d.statusCode >= 300 && d.statusCode < 400) return
  const body = chrome.webRequest.filterResponseData(d.requestId)
  let chunks = []
  let size = 0
  const giveUp = () => { for (const c of chunks) body.write(c); chunks = []; body.disconnect() }
  body.ondata = (e) => {
    chunks.push(e.data)
    size += e.data.byteLength
    if (size > MAX_BYTES) giveUp()
  }
  body.onstop = () => {
    try {
      const bytes = new Uint8Array(size)
      let at = 0
      for (const c of chunks) { bytes.set(new Uint8Array(c), at); at += c.byteLength }
      const charset = charsetOf(header('content-type')) || charsetOf(new TextDecoder('latin1').decode(bytes.subarray(0, 1024)))
      const { ranges, rules } = findPieces(bytes, charset, selectors)
      if (ranges.length) {
        chunks = [without(bytes, ranges).slice().buffer]
        rules.forEach(removed)
      }
    } catch (e) { console.warn('Shields: page left as it is:', e) }
    for (const c of chunks) body.write(c)
    body.close()
  }
}
