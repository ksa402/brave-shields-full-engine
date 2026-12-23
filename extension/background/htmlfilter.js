// Plus: rules that change a page before the browser reads it, as in uBlock Origin:
//   example.com##^script:has-text(adblock)     the script never exists, so it can't run
//   example.com##^responseheader(refresh)      the page comes without that header
// Brave's engine ignores them. Only Firefox lets an extension change a response's body
// (webRequest.filterResponseData); headers can be removed in every MV2 browser.
//
// uBlock Origin writes the whole page anew from what it parsed. Reading and writing HTML
// isn't always the same page twice, which has been a way to smuggle scripts in. Here the
// page is only searched: the bytes of what was found are left out, all others stay as
// they came, in any encoding.
import { slowPattern } from './popups.js'

const LINE = /^([^#]*)#(@?)#\^(.+)$/
const HEADERS = new Set(['location', 'refresh', 'report-to', 'set-cookie']) // the ones uBlock Origin allows
const TAGS = { script: true, style: true, meta: false, link: false, source: false } // has it an end tag?
const MAX_BYTES = 10 * 1024 * 1024
const MAX_PIECES = 5000 // different ones that are looked at closely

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
  return (text) => pattern.test(text)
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
    for (const text of on) {
      const header = /^responseheader\(([\w-]+)\)$/.exec(text)?.[1].toLowerCase()
      if (header) { if (HEADERS.has(header)) out.headers.push(header); continue }
      const steps = parseSelector(text)
      if (steps) out.selectors.push({ text, steps })
    }
    return out.headers.length || out.selectors.length ? out : null
  }
}

// ---------------------------------------------------------- the page ---
// Reads a tag from the end of its name, as the browser does: a > inside a quoted value
// doesn't end it. Returns { end: -1 if it never ends, attributes }
const ATTRIBUTE = /[\t\n\f\r /]*(?:(>)|[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|(?!["'])[^\t\n\f\r >]*))?)/y
function readTag (html, from, most = Infinity) {
  ATTRIBUTE.lastIndex = from
  for (let attributes = 0, m; (m = ATTRIBUTE.exec(html)); attributes++) {
    if (m[1]) return { end: ATTRIBUTE.lastIndex, attributes }
    if (attributes >= most) return { end: ATTRIBUTE.lastIndex, attributes }
    from = ATTRIBUTE.lastIndex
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

// [start, end] of every element with one of these tags, outside comments. One way through
// the page, however it's written: a regular expression for all of it took hours for a page
// made to be slow, and the whole extension waits meanwhile.
export function findElements (html, tags) {
  const out = []
  const start = new RegExp(`<!--|<(${tags.join('|')})(?=[\\s/>])`, 'gi')
  const without = new Set() // end tags that don't come any more
  let unended = 0
  for (let m; (m = start.exec(html));) {
    if (!m[1]) {
      const end = without.has('--') ? -1 : html.indexOf('-->', start.lastIndex)
      if (end < 0) without.add('--')
      else start.lastIndex = end + 3
      continue
    }
    const tag = m[1].toLowerCase()
    let { end } = readTag(html, start.lastIndex)
    // the browser drops a tag that never ends, with all that follows
    if (end < 0) { if (++unended > 20) break; continue }
    start.lastIndex = end
    if (TAGS[tag]) {
      if (without.has(tag)) continue
      const close = new RegExp(`</${tag}\\s*>`, 'gi')
      close.lastIndex = end
      if (!close.test(html)) { without.add(tag); continue }
      end = start.lastIndex = close.lastIndex
    }
    out.push([m.index, end])
  }
  return out
}

// bytes: the page. Returns { ranges: [[start, end]], rules: texts that matched }
export function findPieces (bytes, charset, selectors) {
  const page = new TextDecoder(charset || 'utf-8').decode(bytes)
  if (tooSlow(page)) { console.warn('Shields: page left as it is, it would take too long'); return { ranges: [], rules: [] } }
  const decoder = new TextDecoder(charset || 'utf-8')
  const parse = (html) => new DOMParser().parseFromString(html, 'text/html')
  const doc = parse(page)
  const rules = []
  const found = new Set()
  for (const { text, steps } of selectors) {
    let nodes = []
    try { nodes = select(doc, steps) } catch {} // not valid CSS
    nodes = nodes.filter((n) => Object.hasOwn(TAGS, n.localName))
    if (!nodes.length) continue
    rules.push(text)
    for (const n of nodes) found.add(n)
  }
  const ranges = []
  if (!found.size) return { ranges, rules }
  // one character per byte, so a place in the text is a place in the page
  const plain = new TextDecoder('latin1').decode(bytes)
  const tags = [...new Set([...found].map((n) => n.localName))]
  const wanted = new Set([...found].map((n) => n.outerHTML))
  const known = new Map() // the same piece can be there many times
  for (const [from, to] of findElements(plain, tags)) {
    const text = plain.slice(from, to)
    if (!known.has(text)) {
      if (known.size >= MAX_PIECES) continue
      known.set(text, wanted.has(parse(decoder.decode(bytes.subarray(from, to))).querySelector(tags.join())?.outerHTML))
    }
    if (known.get(text)) ranges.push([from, to])
  }
  return { ranges, rules }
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
        const kept = new Uint8Array(size)
        let length = 0
        at = 0
        for (const [from, to] of [...ranges, [size, size]]) { kept.set(bytes.subarray(at, from), length); length += from - at; at = to }
        chunks = [kept.slice(0, length).buffer]
        rules.forEach(removed)
      }
    } catch (e) { console.warn('Shields: page left as it is:', e) }
    for (const c of chunks) body.write(c)
    body.close()
  }
}
