// Firefox: fingerprint protection in workers that come from a file.
//
// Extensions can change a response there (webRequest.filterResponseData), so our code is
// put in front of the worker's own. Chromium can't: see watchWorkers() in shared/farbling.js,
// which also does the blob: and data: workers of both. Service workers are left alone:
// the browser keeps their file, and a new token would make it a new version every day.
import { pageProtections } from '../shared/farbling.js'

const codeFor = (cfg) => `(${pageProtections})(${JSON.stringify({ farbling: cfg.farbling, gpc: cfg.gpc, forceEnglish: cfg.forceEnglish, word: cfg.word, hook: null, worker: { pending: null, url: null, load: false, open: false, ff: true, ints: null } })});\n`

// Imports run first in a module, whatever is in front of them. Only a module can have
// one, and one of ours would stop any other worker, so the words "import" and "from" in a
// comment or a string must not count: those are skipped.
const PARTS = new RegExp([
  /\/\/[^\n\r\u2028\u2029]*/, /\/\*[^]*?(?:\*\/|$)/, // comments
  /"[^"\\\n\r]*(?:\\[^][^"\\\n\r]*)*"?/, /'[^'\\\n\r]*(?:\\[^][^'\\\n\r]*)*'?/, /`[^`\\]*(?:\\[^][^`\\]*)*`?/,
  /\/(?<=(?:[(,=:[!&|?{};+\-*%<>^~\n\r]|\breturn|^)[ \t]*\/)(?:[^\\/[\n\r]|\\.|\[(?:[^\]\\\n\r]|\\.){0,200}\]){1,200}\//, // a regular expression
  /(?<![\w$.#])import\s*(?=["'{*\w$])(?:(?:(?!import\b)[\w$\s{},*])*[\s}]from\s*)?["']/
].map((x) => x.source).join('|'), 'g')
const hasImports = (text) => { PARTS.lastIndex = 0; for (let m; (m = PARTS.exec(text));) if (m[0].startsWith('import')) return true; return false }
export function withProtection (text, code, limited) {
  if (limited || !hasImports(text)) return code
  return `import ${JSON.stringify('data:text/javascript,' + encodeURIComponent(code))};\n`
}

const MAX_BYTES = 2 * 1024 * 1024 // kept while waiting. Imports are at the start of a file

export function watchWorkerFiles (frameConfig) {
  if (!chrome.webRequest.filterResponseData) return
  const files = new Set() // requests for a worker's file
  const filter = { urls: ['http://*/*', 'https://*/*'], types: ['script'] }
  chrome.webRequest.onBeforeSendHeaders.addListener((d) => {
    const dest = d.requestHeaders.find((h) => h.name.toLowerCase() === 'sec-fetch-dest')?.value
    if (dest === 'worker' || dest === 'sharedworker') files.add(d.requestId)
  }, filter, ['requestHeaders'])
  chrome.webRequest.onHeadersReceived.addListener((d) => {
    if (!files.has(d.requestId) || (d.statusCode >= 300 && d.statusCode < 400)) return
    files.delete(d.requestId)
    if (d.statusCode !== 200) return
    const owner = d.documentUrl || d.originUrl || ''
    const top = d.frameAncestors?.at(-1)?.url || owner
    const config = frameConfig(d.tabId, d.frameId, owner, originOf(owner), { url: top, incognito: d.incognito, cookieStoreId: d.cookieStoreId }).catch(() => null)
    const limited = d.responseHeaders.some((h) => h.name.toLowerCase() === 'content-security-policy')
    const body = chrome.webRequest.filterResponseData(d.requestId)
    const chunks = []
    let size = 0
    let state = 'reading' // then 'waiting' for the settings, then 'through'
    let stopped = false
    // Our code, then what has come of the file. A worker must start even if this fails
    const pass = async () => {
      state = 'waiting'
      try {
        const cfg = await config
        if (cfg?.shields && (cfg.farbling || cfg.gpc || cfg.forceEnglish)) {
          const text = await new Blob(chunks).text()
          body.write(new TextEncoder().encode(withProtection(text, codeFor(cfg), limited)))
        }
      } catch (e) { console.warn('Shields: worker left as it is:', e) }
      try {
        for (const c of chunks.splice(0)) body.write(c)
        state = 'through'
        if (stopped) body.close()
        else body.resume()
      } catch {} // the tab is gone, and nobody waits for the worker
    }
    body.ondata = (e) => {
      if (state === 'through') {
        // Not right after suspend(): Firefox can lose the rest of the file then
        try { body.write(e.data); body.disconnect() } catch {}
        return
      }
      chunks.push(e.data)
      size += e.data.byteLength
      if (state === 'waiting' || size <= MAX_BYTES) return
      try { body.suspend() } catch {} // the rest waits in the network, not here
      pass()
    }
    body.onstop = () => {
      stopped = true
      if (state === 'reading') pass()
      else if (state === 'through') try { body.close() } catch {}
    }
  }, filter, ['blocking', 'responseHeaders'])
  for (const done of ['onCompleted', 'onErrorOccurred']) chrome.webRequest[done].addListener((d) => { files.delete(d.requestId) }, filter)
}

const originOf = (url) => { try { return new URL(url).origin } catch { return '' } }
