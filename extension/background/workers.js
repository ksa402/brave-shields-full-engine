// Firefox: fingerprint protection in workers that come from a file.
//
// Extensions can change a response there (webRequest.filterResponseData), so our code is
// put in front of the worker's own. Chromium can't: see watchWorkers() in shared/farbling.js,
// which also does the blob: and data: workers of both. Service workers are left alone:
// the browser keeps their file, and a new token would make it a new version every day.
import { pageProtections } from '../shared/farbling.js'

const codeFor = (cfg) => `(${pageProtections})(${JSON.stringify({ farbling: cfg.farbling, gpc: cfg.gpc, forceEnglish: cfg.forceEnglish, word: cfg.word, hook: null, worker: { pending: null, url: null, load: false, open: false, ff: true, ints: null } })});\n`

// Imports run first in a module, whatever is in front of them
const IMPORTS = /(^|[;}\s])import\s*(["'{*]|[\w$]+[\s,])/
export function withProtection (text, code, limited) {
  if (limited || !IMPORTS.test(text)) return code
  return `import ${JSON.stringify('data:text/javascript,' + encodeURIComponent(code))};\n`
}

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
    body.ondata = (e) => chunks.push(e.data)
    body.onstop = async () => {
      const cfg = await config
      if (cfg?.shields && (cfg.farbling || cfg.gpc || cfg.forceEnglish)) {
        const text = await new Blob(chunks).text()
        body.write(new TextEncoder().encode(withProtection(text, codeFor(cfg), limited)))
      }
      for (const c of chunks) body.write(c)
      body.close()
    }
  }, filter, ['blocking', 'responseHeaders'])
  for (const done of ['onCompleted', 'onErrorOccurred']) chrome.webRequest[done].addListener((d) => { files.delete(d.requestId) }, filter)
}

const originOf = (url) => { try { return new URL(url).origin } catch { return '' } }
