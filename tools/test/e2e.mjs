// End-to-end test in a real browser, against a local server that answers for
// every host name (nothing touches the internet). Uses a throwaway profile.
//
//   node tools/test/e2e.mjs chromium-mv3 "<path to Chrome>"
//   node tools/test/e2e.mjs chromium-mv2 "<path to an MV2-capable Chromium browser>"
//   node tools/test/e2e.mjs firefox "<path to Firefox>"
// chromium-store and firefox-store test the packages for the stores.
// Add "brave" as a third argument to test the plain edition.
import { spawn, execFileSync } from 'node:child_process'
import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [pkg, browser, edition = 'plus'] = process.argv.slice(2)
const store = pkg.endsWith('-store')
const mode = pkg === 'chromium-store' ? 'mv3' : pkg.replace('chromium-', '')
const ff = pkg.startsWith('firefox')
const plus = edition === 'plus'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shields-e2e-'))
// Chrome on Windows can't read paths over 260 characters: test from a short one
const extDir = path.join(tmp, 'ext')
fs.cpSync(path.join(root, 'dist', `${edition}-${pkg}`), extDir, { recursive: true })
const MANIFEST = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until (fn, ms = 10000) {
  const end = Date.now() + ms
  let v
  do { v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; await sleep(100) } while (Date.now() < end)
  return v
}

// ------------------------------------------------------------ server ---
// Is a window farbled? Nothing marks it, so look at what farbling does: sound samples
// come back slightly quieter. (Not canvas: Helium adds noise of its own there.)
const FARBLED = `(w) => { const b = new w.AudioBuffer({ length: 8, sampleRate: 44100 }); b.copyToChannel(new w.Float32Array(8).fill(1), 0); return b.getChannelData(0)[0] !== 1 }`
const seen = [] // { scheme, host, url, headers }
let githubAsked = 0
let githubLimit = false // as after 60 questions in an hour
const reports = [] // bodies sent to the report service
const page = (body, head = '') => `<!doctype html><title>t</title>${head}<body style="margin:0">${body}`
const RELEASE = { body: Buffer.from('not the file that was announced') }
function handler (scheme) {
  return (req, res) => {
    const host = req.headers.host.replace(/:\d+$/, '')
    const u = new URL(req.url, `${scheme}://${host}`)
    seen.push({ scheme, host, url: u.href, headers: req.headers })
    const send = (type, body, headers = {}, status = 200) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...headers }); res.end(body) }
    if (u.hostname === 'github.com' && u.pathname.endsWith('/releases/latest')) return send('text/html', '', { location: '/ksa402/brave-shields-full-engine/releases/tag/v99.0.0' }, 302)
    if (u.hostname === 'api.github.com') {
      githubAsked++
      if (githubLimit) return send('application/json', '{}', {}, 403)
      const name = `shields-${edition}-${pkg}.${ff ? 'xpi' : 'zip'}`
      return send('application/json', JSON.stringify({ tag_name: 'v99.0.0', assets: [{ name, digest: 'sha256:' + '0'.repeat(64), browser_download_url: 'https://github.com/ksa402/brave-shields-full-engine/releases/download/v99.0.0/' + name }] }))
    }
    if (u.hostname === 'api.web3forms.com') {
      let body = ''
      req.on('data', (d) => { body += d }).on('end', () => { if (req.method === 'POST') reports.push(body); send('application/json', '{"success":true}', { 'access-control-allow-headers': '*' }) })
      return
    }
    if (u.pathname.endsWith('.zip')) return send('application/zip', RELEASE.body)
    if (u.pathname === '/worker.js') return send('text/javascript', `${u.search === '?words' ? '// please import data from "the page"\n' : u.search === '?big' ? `/*${'x'.repeat(5e6)}*/` : ''}fetch('answer.json').then((r) => r.text()).then((answer) => postMessage({ ...${LOOK}, place: location.href, answer }))`)
    if (u.pathname.endsWith('.js')) return send('text/javascript', `window.loaded=(window.loaded||[]);loaded.push(${JSON.stringify(host + u.pathname)})`)
    if (u.pathname === '/setcookie') return send('text/html', page('c'), { 'set-cookie': ['plain=1; SameSite=None; Secure; Path=/', 'chips=1; SameSite=None; Secure; Path=/; Partitioned'] })
    if (u.pathname === '/font.woff2') return send('font/woff2', 'x')
    if (u.pathname === '/csp') return send('text/html', page('csp'), { 'content-security-policy': "default-src 'none'; script-src 'none'" })
    if (u.pathname === '/unsafe') return send('text/html', page('<img src="https://other.example/ref.png">'), { 'referrer-policy': 'unsafe-url' })
    if (u.pathname === '/noref') return send('text/html', page('<img src="https://other.example/ref.png">'), { 'referrer-policy': 'no-referrer' })
    if (u.pathname === '/ads') return send('text/html', page(`<script src="https://www.googletagmanager.com/gtm.js?id=1"></script><script src="https://securepubads.g.doubleclick.net/x.js"></script><script src="https://cdn.example/lib.js"></script><script src="${FP_PATH}"></script>`))
    if (u.pathname === '/parts') return send('text/html', page('<img src="https://cdn.example/p.png?fbclid=1&x=2"><img src="/own.png?fbclid=1&x=2">'))
    if (u.pathname === '/cookies') return send('text/html', page('<iframe src="https://embed.example/setcookie"></iframe>'))
    if (u.pathname === '/frame') return send('text/html', page('<iframe src="https://embed.example/inner"></iframe>'))
    if (u.pathname === '/font') return send('text/html', page('<p style="font-family:f">x', '<style>@font-face{font-family:f;src:url(/font.woff2)}</style>'))
    if (u.pathname === '/pop') return send('text/html', page('<div id="empty" style="height:300px"></div><a id="link" href="/next" style="display:block;height:60px">next</a><script>document.addEventListener("click",()=>window.open("https://"+Math.random().toString(36).slice(2)+".example/ad"))</script>'))
    if (u.pathname === '/signin') return send('text/html', page(`<div style="height:300px">x</div><script>document.addEventListener("click",()=>window.open(decodeURIComponent(${JSON.stringify(encodeURIComponent(u.searchParams.get('to')))})))</script>`))
    if (u.hostname === 'challenges.cloudflare.com') return send('text/html', page(`<script>const look = (w) => ({ farbled: (${FARBLED})(w), gpc: w.navigator.globalPrivacyControl === true, languages: w.navigator.languages.length })
      addEventListener('load', () => { const f = document.body.appendChild(document.createElement('iframe')); let early = 0; const watch = setInterval(() => { if (look(f.contentWindow).farbled) early++ }, 1); if (look(f.contentWindow).farbled) early++; setTimeout(() => { clearInterval(watch); parent.postMessage({ widget: look(window), blank: look(f.contentWindow), early }, '*') }, 600) })</script>`))
    if (u.pathname === '/verify' || u.pathname === '/widget') {
      const check = u.pathname === '/verify' && !u.searchParams.has('passed') && !u.searchParams.has('fake')
      return send('text/html', page(`<script nonce="n">addEventListener('message', (e) => { if (e.data.widget) window.inside = e.data })</script><iframe src="https://challenges.cloudflare.com/turnstile" style="width:300px;height:65px"></iframe>`), check ? { 'cf-mitigated': 'challenge', server: 'cloudflare', 'content-security-policy': "script-src 'nonce-n'" } : u.searchParams.has('fake') ? { 'cf-mitigated': 'challenge', server: 'cloudflare' } : {}, check ? 403 : 200)
    }
    if (u.pathname === '/standin') {
      return send('text/html', page(`<script nonce="n">window.result = {}; const done = (k, v) => { result[k] = v }
        const s = document.createElement('script'); s.src = 'https://ads.example/a.js'; s.onload = () => done('script', 'ok'); s.onerror = () => done('script', 'error'); document.head.append(s)
        fetch('https://ads.example/a.txt').then((r) => r.text().then((t) => done('fetch', 'ok ' + t.length + ' ' + r.url))).catch((e) => done('fetch', 'error'))
        const x = new XMLHttpRequest(); x.open('GET', 'https://ads.example/b.txt'); x.onload = () => done('xhr', 'ok ' + x.responseText.length); x.onerror = () => done('xhr', 'error'); x.send()
        const i = new Image(); i.onload = () => done('image', 'ok ' + i.naturalWidth); i.onerror = () => done('image', 'error'); i.src = 'https://ads.example/c.gif'</script>`),
      u.searchParams.has('csp') ? { 'content-security-policy': "default-src 'none'; script-src 'nonce-n' https://ads.example; connect-src https://ads.example; img-src https://ads.example" } : {})
    }
    if (u.pathname === '/jack') return send('text/html', page(`<iframe src="${u.searchParams.get('src')}" style="width:700px;height:500px"></iframe>`))
    if (u.pathname === '/zoomed') return send('text/html', page('<div class="promo-box" style="height:100px;width:200px;margin:40px 60px">ad</div><div style="height:3000px">', `<style>html{${u.searchParams.get('css')}}</style>`).replace('<!doctype html>', '<!doctype html><html dir="rtl">'))
    // Reads in the very first script, and in one of a data: frame, faster than any settings arrive
    if (u.pathname === '/first') return send('text/html', page(`<script>window.first = (${FARBLED})(window); addEventListener('message', (e) => { window.frame = e.data }); document.write('<iframe src="data:text/html,' + encodeURIComponent('<script>parent.postMessage((' + ${JSON.stringify(FARBLED)} + ')(window), "*")<' + '/script>') + '"></iframe>')</script>`))
    if (u.pathname === '/workers') return send('text/html', page(`<script>window.told = {}; window.look = () => ${LOOK}
      const blob = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' })); const now = ${JSON.stringify(`postMessage(${LOOK})`)}
      const start = (name, url, options) => { new Worker(url, options).onmessage = (e) => { told[name] = e.data } }
      start('atOnce', blob(now)); setTimeout(() => { start('blob', blob(now)); start('module', blob(now), { type: 'module' }); start('data', 'data:text/javascript,' + encodeURIComponent(now))
      start('file', '/worker.js?a=1'); start('fileModule', '/worker.js', { type: 'module' }); start('words', '/worker.js?words'); start('big', '/worker.js?big') }, 500)</script>`))
    if (u.pathname === '/answer.json') return send('application/json', 'ok')
    if (u.pathname === '/source') return send('text/html; charset=windows-1256', Buffer.concat([Buffer.from(page('<script>window.one=1</script><script id="t">window.trap="spyOnBlocker"</script><!-- <script id="t">window.trap="spyOnBlocker"</script> --><script>window.two=2</script><p id="w">')), Buffer.from([0xe3, 0xd1]), Buffer.from('</p>')]), { refresh: '900' })
    // Safe as it is: what looks like an element is in quotes. Cut out of there, the quotes would pair up differently
    if (u.pathname === '/quotes') return send('text/html', page(`<script src="/ad.js"></script><a title="<script src='/ad.js' src='">one</a><a title='></script>" onmouseover="window.trap=1" id="bad" x="'>two</a><p class="c">site</p><script>window.two=2</script>`))
    if (u.pathname === '/endless') return send('text/html', page('<script>window.trap="spyOnBlocker"</script><script>window.two=2</script>' + '<!--'.repeat(500000)))
    if (u.pathname === '/named') return send('text/html', page('<script src="https://metrics.news.example/a.js"></script><script src="https://static.news.example/b.js"></script>'))
    if (u.pathname === '/pick') return send('text/html', page('<div class="promo-box" style="height:100px">ad</div><p id="keep">text</p>'))
    if (u.hostname === 'www.google.com' && u.pathname === '/search') {
      const [ai, all, ask, dir] = { ar: ['\u0648\u0636\u0639 AI', '\u0627\u0644\u0643\u0644', '\u0623\u0633\u0626\u0644\u0629 \u0623\u062e\u0631\u0649', 'rtl'], ja: ['AI \u30e2\u30fc\u30c9', '\u3059\u3079\u3066', '\u95a2\u9023\u3059\u308b\u8cea\u554f', 'ltr'] }[u.searchParams.get('hl')] || ['AI Mode', 'All', 'People also ask', 'ltr']
      const answer = (id) => `<div data-subtree="mfc"><div id="m-x-content"><div data-aim-bootstrapper><div data-dvz-sf="aio" id="${id}">answer</div></div></div></div>`
      return send('text/html; charset=utf-8', page(`<div role="navigation"><div role="list"><div role="listitem" id="tab-ai"><a href="/search?udm=50&q=x">${ai}</a></div><div role="listitem" id="tab-all"><a href="/search?q=x">${all}</a></div></div></div>
        <div id="rcnt"><div role="main" dir="${dir}"><div id="ai-block"><h2>x</h2>${answer('ai')}</div><div id="center_col"><div id="search"><div id="rso">
        <div><div id="paa" data-initq="x"><h2>${ask}</h2><div class="related-question-pair"><span id="q">q</span>${answer('ai-in-paa')}</div></div></div>
        <div id="r1"><a href="https://site.example/"><h3>Result</h3></a></div></div></div></div></div></div>`))
    }
    if (u.hostname === 'x.com' && u.pathname === '/home') {
      const cell = (id, post) => `<div data-testid="cellInnerDiv"><div><div><div id="${id}">${post}</div></div></div></div>`
      const post = (inside) => `<article data-testid="tweet">post ${inside}</article>`
      const pixel = '<div data-testid="left-impression-pixel"></div>'
      return send('text/html', page(`<div data-testid="primaryColumn">${cell('post', post('<time>1h</time>'))}${cell('video', post('<div data-testid="placementTracking">video</div>'))}
        ${cell('ad', `<div data-testid="placementTracking">${pixel}${post('Ad')}</div>`)}${cell('ad-from', `<div data-testid="placementTracking">${post('<a>Ad from shop.example</a>')}</div>`)}</div>
        <script>const count=(j)=>j.data.home.home_timeline_urt.instructions[0].entries.length;addEventListener('load',()=>setTimeout(()=>{fetch('/i/api/graphql/x/HomeTimeline').then((r)=>r.json()).then((j)=>{window.viaFetch=count(j)});const x=new XMLHttpRequest();x.open('GET','/i/api/graphql/x/HomeTimeline');x.onload=()=>{window.viaXhr=count(JSON.parse(x.responseText))};x.send()},300))</script>`))
    }
    if (u.pathname.endsWith('/HomeTimeline')) return send('application/json', JSON.stringify({ data: { home: { home_timeline_urt: { instructions: [{ entries: [{ content: { itemContent: { a: 1 } } }, { content: { itemContent: { promotedMetadata: { b: 1 } } } }] }] } } } }))
    if (u.pathname.endsWith('.png')) return send('image/png', '')
    send('text/html', page('ok'))
  }
}
// What a page and its workers can both see. Helium has canvas noise of its own.
const LOOK = `(() => {
  const c = new OffscreenCanvas(200, 200); const x = c.getContext('2d'); x.fillStyle = 'rgb(100,120,140)'; x.fillRect(0, 0, 200, 200)
  const d = x.getImageData(0, 0, 200, 200).data; let noise = false; for (let i = 4; i < d.length; i++) if (d[i] !== d[i % 4]) noise = true
  const g = new OffscreenCanvas(9, 9).getContext('webgl'); if (g) g.getExtension('WEBGL_debug_renderer_info')
  return { cores: navigator.hardwareConcurrency, languages: navigator.languages.join(), gpc: navigator.globalPrivacyControl === true, connection: 'connection' in navigator, gpu: g ? g.getParameter(37446) : null, noise }
})()`
// Is the page's processor count the browser's own?
const NATIVE = "/hardwareConcurrency/.test(Function.prototype.toString.call(Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency').get))"
let FP_PATH = '/x.js' // a first-party path Brave's default lists match

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=shields-e2e', '-keyout', path.join(tmp, 'k.pem'), '-out', path.join(tmp, 'c.pem')], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
const plain = http.createServer(handler('http')).listen(0, '127.0.0.1')
const secure = https.createServer({ key: fs.readFileSync(path.join(tmp, 'k.pem')), cert: fs.readFileSync(path.join(tmp, 'c.pem')) }, handler('https')).listen(0, '127.0.0.1')
await Promise.all([plain, secure].map((s) => s.listening || new Promise((resolve) => s.once('listening', resolve))))

// ------------------------------------------------------------ browsers ---
const ready = (p) => until(() => p.run('document.readyState === "complete" && location.href !== "about:blank"'))

// Chromium, through the DevTools protocol over a pipe
function chromium () {
  const child = spawn(browser, [
    `--user-data-dir=${path.join(tmp, 'profile')}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--lang=en-US',
    '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--ignore-certificate-errors', '--disable-component-update',
    `--host-resolver-rules=MAP noshttps.example:443 127.0.0.1:1, MAP *:443 127.0.0.1:${secure.address().port}, MAP *:80 127.0.0.1:${plain.address().port}`,
    ...(mode === 'mv2' ? [`--load-extension=${extDir}`] : []), 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  let seq = 0
  const pending = new Map()
  let buffer = ''
  child.stdio[4].setEncoding('utf8')
  child.stdio[4].on('data', (chunk) => {
    buffer += chunk
    for (let i; (i = buffer.indexOf('\0')) >= 0; buffer = buffer.slice(i + 1)) {
      const m = JSON.parse(buffer.slice(0, i))
      const p = pending.get(m.id)
      if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result) }
    }
  })
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    setTimeout(() => { if (pending.delete(id)) reject(new Error('timeout: ' + method)) }, 60000).unref()
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0')
  })
  const targets = async () => (await cdp('Target.getTargets')).targetInfos
  const pages = async () => (await targets()).filter((t) => t.type === 'page')
  async function attach (targetId) {
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
    const send = (m, p) => cdp(m, p, sessionId)
    const run = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result.value
    }
    return { targetId, send, run, close: () => cdp('Target.closeTarget', { targetId }).catch(() => {}) }
  }
  async function open (url) {
    const p = await attach((await cdp('Target.createTarget', { url: 'about:blank' })).targetId)
    seen.length = 0
    await p.send('Page.navigate', { url })
    await ready(p)
    await sleep(700) // let late subresources and content scripts settle
    return p
  }
  async function click (p, x, y) {
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  return { child, cdp, targets, pages, attach, open, click, quit: () => cdp('Browser.close') }
}

// Firefox, through WebDriver BiDi
// BiDi may not open moz-extension: pages. In the throwaway copy under test, a
// small bridge lets https://bridge.example/ talk to the background page.
function addBridge () {
  fs.writeFileSync(path.join(extDir, 'test-bridge-content.js'), `addEventListener('shields-cmd', (e) => {
    const { id, m } = JSON.parse(e.detail)
    browser.runtime.sendMessage({ type: '__test', m }).then((r) => dispatchEvent(new CustomEvent('shields-reply-' + id, { detail: JSON.stringify(r === undefined ? null : r) })))
  })
  document.documentElement.dataset.bridge = browser.runtime.getURL('')`)
  fs.writeFileSync(path.join(extDir, 'test-bridge.js'), `import { handleShared } from './background/messages.js'
    import { startPicker } from './background/menus.js'
    const ask = browser.dns.resolve
    browser.dns.resolve = async (host, flags) => host === 'metrics.news.example' ? { addresses: [], canonicalName: 'securepubads.g.doubleclick.net' } : ask.call(browser.dns, host, flags)
    browser.runtime.onMessage.addListener((msg, sender) => {
      if (msg.type !== '__test') return
      const m = msg.m
      if (m.type === '__tab') return browser.tabs.query({}).then((ts) => ts.find((t) => t.url === m.url)?.id)
      // tests can't open the extension's own pages in Firefox, but it can itself
      if (m.type === '__page') return browser.tabs.create({ url: browser.runtime.getURL(m.page) }).then(async (tab) => {
        let seen = null
        for (let i = 0; i < 40 && seen?.title !== m.title; i++) {
          await new Promise((resolve) => setTimeout(resolve, 100))
          const doc = browser.extension.getViews({ type: 'tab' }).find((w) => w.location.href.includes(m.page))?.document
          if (doc) seen = { title: doc.querySelector(m.at)?.textContent, dir: doc.documentElement.dir }
        }
        await browser.tabs.remove(tab.id)
        return seen
      })
      // the request log: what does it say about a page opened after it?
      if (m.type === '__log') return browser.tabs.create({ url: browser.runtime.getURL('log/log.html') }).then(async (tab) => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
        await wait(1500)
        const other = await browser.tabs.create({ url: m.url })
        let text = ''
        for (let i = 0; i < 150 && !m.until.every((x) => text.includes(x)); i++) {
          await wait(100)
          text = browser.extension.getViews({ type: 'tab' }).find((w) => w.location.href.includes('log/log.html'))?.document.getElementById('rows').textContent || ''
        }
        await browser.tabs.remove([tab.id, other.id])
        return text
      })
      if (m.type === 'startPicker') return startPicker(m.tabId, m.mode).then(() => true, (e) => String(e))
      return handleShared(m, { url: browser.runtime.getURL('') })
    })`)
  const bg = path.join(extDir, 'background.html')
  if (process.env.TRACE) {
    const f = path.join(extDir, 'content', 'content.js')
    const note = (x) => `;(() => { const w = window.wrappedJSObject; w.__trace = (w.__trace || '') + (${x}) + ' '; })();`
    let c = fs.readFileSync(f, 'utf8')
    c = c.replace('  let applied = false\n', `  ${note("'load'")}\n  let applied = false\n`)
      .replace('    applied = true\n', `    applied = true\n    ${note("'deliver:' + (cfg.cspNonce || 'NO-NONCE').slice(0, 6) + ':' + !!document.documentElement + ':' + cfg.shields")}\n`)
      .replace("console.error('Shields:', e)", `${note("'error:' + e")}`)
      .replace('      script.remove()\n', `      ${note("'inserted'")}\n      script.remove()\n`)
      .replace('      if (chrome.runtime.lastError) return\n      self', `      ${note("'reply:' + typeof cfg + (chrome.runtime.lastError ? chrome.runtime.lastError.message : '')")}\n      if (chrome.runtime.lastError) return\n      self`)
    fs.writeFileSync(f, c)
  }
  fs.appendFileSync(bg, '<script type="module" src="test-bridge.js"></script>\n')
  MANIFEST.content_scripts.push({ matches: ['https://bridge.example/*'], js: ['test-bridge-content.js'], run_at: 'document_start' })
  fs.writeFileSync(path.join(extDir, 'manifest.json'), JSON.stringify(MANIFEST))
}

const FF_UUID = 'b7a5c1de-0000-4000-8000-5e1d5e1d5e1d'
async function firefox () {
  addBridge()
  const profile = path.join(tmp, 'profile')
  fs.mkdirSync(profile)
  const pref = (k, v) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`
  fs.writeFileSync(path.join(profile, 'user.js'), [
    pref('network.dns.forceResolve', '127.0.0.1'),
    pref('network.socket.forcePort', `443=${secure.address().port};80=${plain.address().port}`),
    pref('extensions.webextensions.uuids', JSON.stringify({ [MANIFEST.browser_specific_settings.gecko.id]: FF_UUID })),
    pref('intl.accept_languages', 'en-US, en'), pref('browser.shell.checkDefaultBrowser', false), pref('datareporting.policy.dataSubmissionEnabled', false),
    pref('dom.disable_open_during_load', true), pref('browser.safebrowsing.malware.enabled', false), pref('privacy.trackingprotection.enabled', false),
    pref('dom.security.https_first', false), pref('dom.security.https_first_schemeless', false), pref('network.trr.mode', 5)
  ].join('\n'))
  const child = spawn(browser, ['--headless', '--profile', profile, '--remote-debugging-port', '0', '--no-remote'], { stdio: ['ignore', 'ignore', 'pipe'] })
  let log = ''
  child.stderr.setEncoding('utf8').on('data', (c) => { log += c; if (process.env.DEBUG) process.stderr.write(c) })
  const ws = new WebSocket(await until(() => /WebDriver BiDi listening on (ws:\S+)/.exec(log)?.[1], 60000) + '/session')
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let seq = 0
  const pending = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); const p = pending.get(m.id); if (p) { pending.delete(m.id); m.type === 'error' ? p.reject(new Error(`${m.error}: ${m.message}`)) : p.resolve(m.result) } }
  const bidi = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    setTimeout(() => { if (pending.delete(id)) reject(new Error('timeout: ' + method)) }, 60000).unref()
    ws.send(JSON.stringify({ id, method, params }))
  })
  await bidi('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } })
  await bidi('webExtension.install', { extensionData: { type: 'path', path: extDir } })
  const pages = async () => (await bidi('browsingContext.getTree', { maxDepth: 0 })).contexts
  const page = (context) => ({
    context,
    run: async (expression) => {
      const r = await bidi('script.evaluate', { expression: `(async () => JSON.stringify(await (${expression})) ?? "null")()`, target: { context }, awaitPromise: true, userActivation: false })
      if (r.type === 'exception') throw new Error(r.exceptionDetails.text)
      return JSON.parse(r.result.value)
    },
    close: () => bidi('browsingContext.close', { context }).catch(() => {})
  })
  const open = async (url) => {
    const p = page((await bidi('browsingContext.create', { type: 'tab' })).context)
    seen.length = 0
    await bidi('browsingContext.navigate', { context: p.context, url, wait: 'none' })
    await ready(p)
    await sleep(700)
    return p
  }
  const click = (p, x, y) => bidi('input.performActions', { context: p.context, actions: [{ type: 'pointer', id: 'mouse', actions: [{ type: 'pointerMove', x: Math.round(x), y: Math.round(y) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] })
  return { child, pages, open, click, closeContext: (context) => bidi('browsingContext.close', { context }), quit: () => bidi('browser.close') }
}

const drv = ff ? await firefox() : chromium()
const { cdp, targets, pages, attach, open, click } = drv

let failed = 0
let passed = 0
function check (name, good, info) {
  good ? passed++ : failed++
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${good ? '' : '  ' + JSON.stringify(info)}`)
}
const hit = (s) => seen.filter((r) => r.url.includes(s))

try {
  const id = ff ? FF_UUID : mode === 'mv2'
    ? await until(async () => {
      for (const t of (await targets()).filter((t) => t.type === 'background_page')) {
        const b = await attach(t.targetId)
        if (await b.run('chrome.runtime.getManifest().name') === MANIFEST.name) return new URL(t.url).host
      }
    }, 30000)
    : (await cdp('Extensions.loadUnpacked', { path: extDir })).id
  if (!id) throw new Error('the extension did not load')
  const ui = await open(ff ? 'https://bridge.example/' : `chrome-extension://${id}/options/options.html`)
  if (!ff) {
    // another bundled blocker (Helium ships uBlock Origin) would hide our mistakes
    const ext = await open('chrome://extensions/')
    await ext.run(`chrome.management.getAll().then((l) => Promise.all(l.filter((e) => e.id !== '${id}' && e.enabled && e.type === 'extension').map((e) => chrome.management.setEnabled(e.id, false).catch(() => {}))))`).catch(() => {})
    await ext.close()
  }
  let cmd = 0
  const msg = (m) => ff ? ui.run(`new Promise((resolve) => { const id = ${++cmd}; addEventListener('shields-reply-' + id, (e) => resolve(JSON.parse(e.detail)), { once: true }); dispatchEvent(new CustomEvent('shields-cmd', { detail: JSON.stringify({ id, m: ${JSON.stringify(m)} }) })) })`) : ui.run(`chrome.runtime.sendMessage(${JSON.stringify(m)}).then((r) => r === undefined ? null : r)`)
  const opts = await until(async () => { const o = await msg({ type: 'getOptions' }); return o?.engine.state === 'ready' && o }, 60000)
  if (!opts) throw new Error('the engine did not start')
  if (opts.engine.missing.length) throw new Error('lists missing: ' + opts.engine.missing)
  console.log(`# ${edition} ${pkg}: ${await ui.run('navigator.userAgent.match(/(Chrome|Firefox)\\/\\S+/)[0]')}, ${opts.engine.lists} lists`)
  if (mode === 'mv3') check('static rulesets and settings rules are active', await until(async () => (await ui.run('chrome.declarativeNetRequest.getEnabledRulesets()')).length >= 8 && (await ui.run('chrome.declarativeNetRequest.getDynamicRules()')).length >= 6, 20000))
  if (mode === 'mv3') {
    // Chrome skips patterns over its size limit with a warning on the extensions page.
    // UPDATE_REGEX=1 writes them to mv3/regex-too-big.json for the build (after new lists).
    const patterns = [...new Set(MANIFEST.declarative_net_request.rule_resources.flatMap((r) => JSON.parse(fs.readFileSync(path.join(extDir, r.path), 'utf8'))).filter((r) => r.condition.regexFilter).map((r) => JSON.stringify([r.condition.regexFilter, !!r.condition.isUrlFilterCaseSensitive])))].map((x) => JSON.parse(x))
    const big = await ui.run(`Promise.all(${JSON.stringify(patterns)}.map(async ([regex, isCaseSensitive]) => (await chrome.declarativeNetRequest.isRegexSupported({ regex, isCaseSensitive })).isSupported ? null : regex)).then((l) => l.filter(Boolean))`)
    if (process.env.UPDATE_REGEX) {
      const file = path.join(root, 'mv3', 'regex-too-big.json')
      fs.writeFileSync(file, JSON.stringify([...new Set([...JSON.parse(fs.readFileSync(file, 'utf8')), ...big])].sort(), null, 1) + '\n')
      console.log(`${big.length} patterns added; build again`); await drv.quit().catch(() => {}); process.exit(0)
    }
    check('Chrome accepts every packaged pattern', !big.length, big.slice(0, 3))
  }
  const site = (host, patch) => msg({ type: 'setSite', host, patch })
  // everything the test changes is undone by this between groups
  const reset = async () => { await msg({ type: 'resetAll' }); await msg({ type: 'setGlobal', patch: { customFilters: '' } }) }
  if (!plus) {
    check('no extra lists, switches or values', !opts.lists.some((l) => ['adguard', 'ublock', 'security', 'other'].includes(l.group)) && !('popups' in opts.defaults) && !('twitchAdblock' in opts.global) && !('webrtc' in opts.global))
    if (!ff) check('no controls for features Brave lacks', await ui.run('!document.querySelector("[data-plus]") && !document.querySelector("#exportBtn")'))
    await site('news.example', { scripts3p: true, popups: true })
    check('extras cannot be switched on', !Object.keys((await msg({ type: 'getOptions' })).sites).length)
  }

  // a first-party address that only Aggressive mode blocks
  const wasm = await import('../../extension/engine/shields_engine.js')
  wasm.initSync({ module: fs.readFileSync(path.join(root, 'extension/engine/shields_engine_bg.wasm')) })
  const b = new wasm.EngineBuilder(); b.add_list(fs.readFileSync(path.join(root, 'extension/data/lists/default.txt'), 'utf8'), 1)
  const engine = wasm.Shields.deserialize(b.build(), new wasm.EngineBuilder().build())
  FP_PATH = ['/adsbygoogle.js', '/pagead/js/adsbygoogle.js', '/ads/js/ads.js', '/prebid.js', '/advert.js', '/adframe.js', '/banner-ads.js'].find((x) => JSON.parse(engine.should_start_request('https://news.example' + x, 'script', 'https://news.example/', 'GET', true)).matched)

  // ---- network
  let p = await open('https://news.example/ads')
  check('tracker replaced by a harmless stand-in', !hit('googletagmanager').length, hit('googletagmanager'))
  check('ad script blocked', !hit('doubleclick').length)
  check('normal third-party script loads', hit('cdn.example/lib.js').length === 1)
  check('Standard: first-party script allowed', hit('news.example' + FP_PATH).length === 1, FP_PATH)
  check('Global Privacy Control header', hit('cdn.example')[0]?.headers['sec-gpc'] === '1')
  await site('news.example', { adblock: 'aggressive' }); await p.close(); p = await open('https://news.example/ads')
  check('Aggressive for one site blocks the first-party script', !hit('news.example' + FP_PATH).length)
  await p.close(); p = await open('https://blog.example/ads')
  check('... and other sites stay on Standard', hit('blog.example' + FP_PATH).length === 1)
  await site('news.example', { adblock: 'off' }); await p.close(); p = await open('https://news.example/ads')
  check('"Allow all" lets ads load', await until(() => hit('doubleclick').length === 1 && hit('cdn.example').length === 1, 5000))
  check('... but keeps GPC', hit('cdn.example')[0]?.headers['sec-gpc'] === '1')
  await site('news.example', { shields: false, adblock: 'standard' }); await p.close(); p = await open('https://news.example/ads')
  check('Shields down: nothing blocked, no GPC', await until(() => hit('doubleclick').length === 1 && hit('cdn.example').length === 1, 5000) && !hit('cdn.example')[0].headers['sec-gpc'], seen.map((r) => [r.url, r.headers['sec-gpc']]))
  await p.close()
  if (pkg === 'chromium-store') {
    // this package can't ask Chrome who blocked something: another blocker isn't ours to count
    const other = path.join(tmp, 'other'); fs.mkdirSync(other)
    fs.writeFileSync(path.join(other, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'other blocker', version: '1', permissions: ['declarativeNetRequest'], declarative_net_request: { rule_resources: [{ id: 'r', enabled: true, path: 'r.json' }] } }))
    fs.writeFileSync(path.join(other, 'r.json'), JSON.stringify([{ id: 1, action: { type: 'block' }, condition: { urlFilter: '||cdn.example^' } }]))
    const { id: blocker } = await cdp('Extensions.loadUnpacked', { path: other })
    p = await open('https://news.example/ads')
    const tabId = await ui.run('chrome.tabs.query({url: "https://news.example/ads"}).then((t) => t[0].id)')
    check('... and nothing counted that another extension blocks', !hit('cdn.example').length && !(await msg({ type: 'getTabState', tabId })).blocked.length, seen.map((r) => r.url))
    await p.close(); await cdp('Extensions.uninstall', { id: blocker })
  }
  await reset()

  p = await open('https://www.youtube.com/ads')
  check("YouTube's own ad scripts are always blocked, as in Brave", !hit('www.youtube.com' + FP_PATH).length && hit('cdn.example').length === 1, FP_PATH)
  await p.close(); p = await open('https://news.example/parts')
  check('tracking parameters: gone from requests to other sites, kept on its own', hit('cdn.example/p.png')[0]?.url.endsWith('?x=2') && hit('news.example/own.png')[0]?.url.includes('fbclid'), seen.map((r) => r.url))
  await p.close(); await reset()

  // ---- fingerprint values, as Brave gives them
  const fingerprint = `(async () => {
    const gl = (type) => { const c = document.createElement('canvas').getContext(type); if (!c) return null
      const before = c.getExtension('WEBGL_debug_renderer_info') ? c.getParameter(0x9246) : 'none'
      const fake = c.getSupportedExtensions().filter((x) => /^EXT_(texture|expanded|polygon|circle|triangle|blend|draw)_(sampler|compressor|blender)$/.test(x))
      c.clearColor(1, 0.5, 0, 1); c.clear(c.COLOR_BUFFER_BIT); const px = new Uint8Array(4); c.readPixels(0, 0, 1, 1, c.RGBA, c.UNSIGNED_BYTE, px)
      return { unmasked: before, fake: fake.length, object: fake[0] && Object.prototype.toString.call(c.getExtension(fake[0])), renderer: c.getParameter(c.RENDERER), px: [...px].join(), limit: type === 'webgl2' ? c.getParameter(0x8A2F) : 1 } }
    const e = new MouseEvent('click', { clientX: 100, clientY: 50, screenX: 900, screenY: 900, view: window })
    const plugins = [...navigator.plugins]
    const battery = navigator.getBattery ? await navigator.getBattery() : null
    return { cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory, keyboard: String(navigator.keyboard), connection: 'connection' in navigator,
      screen: [screen.width, screen.height], avail: [screen.availWidth, screen.availHeight, screen.availLeft, screen.availTop], outer: [outerWidth - innerWidth, outerHeight - innerHeight],
      pointer: [e.screenX - 100, e.screenY - 50], made: new MouseEvent('click', { screenX: 900 }).screenX,
      battery: battery && [battery.level, battery.charging], gl: gl('webgl'), gl2: gl('webgl2'),
      plugins: plugins.length, named: navigator.plugins.namedItem(plugins[0]?.name) === plugins[0], real: plugins.some((x) => x.name === 'Chrome PDF Viewer'), array: navigator.plugins instanceof PluginArray, keys: Object.keys(navigator.plugins).length, pdf: plugins.filter((x) => x[0]?.type === 'application/pdf').length,
      names: plugins.map((x) => x.name).join(), again: [...navigator.plugins].map((x) => x.name).join() }
  })()`
  p = await open('https://news.example/')
  const f = await p.run(fingerprint)
  const near = (v, a = 0, b = 8) => v.every((x) => x >= a && x <= b)
  check('processor and memory: a value the computer could have', f.cores >= Math.min(4, os.cpus().length) && f.cores <= os.cpus().length && (ff || [4, 8, 16, 32].includes(f.memory)), [f.cores, f.memory])
  check('screen: a common size, window and pointer agree with it', ['1280,800', '1366,768', '1440,900', '1680,1050', '1920,1080', '2560,1440', '3840,2160'].includes(f.screen.join()) && f.avail.join() === f.screen.join() + ',0,0' && near(f.outer) && near(f.pointer) && f.made === 900, f)
  check('no network type, keyboard layout or battery level', !f.connection && ['null', 'undefined'].includes(f.keyboard) && (!f.battery || f.battery.join() === '1,true'), f)
  const glOk = (g) => !g || (['Brave', 'none'].includes(g.unmasked) && g.fake === 1 && /^\[object Ext[A-Z][a-z]+[A-Z][a-z]+\]$/.test(g.object) && ['WebKit WebGL', 'Mozilla'].includes(g.renderer) && /^255,12[78],0,255$/.test(g.px) && g.limit > 1 - (g === f.gl))
  check('graphics card hidden, and pixels read exactly', glOk(f.gl) && glOk(f.gl2), [f.gl, f.gl2])
  check('plugins: one renamed, two made up, and still a normal list', !f.plugins || (f.plugins === 7 && !f.real && f.array && f.named && f.keys === 7 && f.pdf === 5 && f.names === f.again), f)
  await p.close(); p = await open('https://blog.example/')
  const other = await p.run(fingerprint)
  check('... different for another site', !f.plugins || other.names !== f.names)
  await p.close(); p = await open('https://news.example/first')
  await until(() => p.run('window.frame !== undefined'), 5000)
  const first = await p.run('[window.first, window.frame]')
  check('a page\'s first script is too late to read real values, in a data: frame too', first[0] === true && first[1] === true, first)
  // Workers: the same values as the page, from a blob, a file and a module, at once and later
  await p.close(); p = await open('https://news.example/workers')
  await until(() => p.run('Object.keys(window.told).length === 8'), 8000)
  const w = await p.run('({ page: window.look(), told: window.told })')
  const kinds = ['blob', 'module', 'data', 'file', 'fileModule', 'words', 'big']
  if (ff) { // Firefox used to lose the end of one large file in ten
    let started = 0
    for (let i = 0; i < 8; i++) {
      await p.run("(() => { window.big = 0; for (let j = 0; j < 4; j++) new Worker('/worker.js?big').onmessage = () => { window.big++ }; return 1 })()")
      await until(() => p.run('window.big === 4'), 5000)
      started += await p.run('window.big')
    }
    check('large worker files always arrive whole', started === 32, started)
  }
  // before the settings arrive: made-up values, like the page's own first script
  // (navigator.connection only goes once the settings are here, for both)
  check('a worker started at once gets no real graphics card, languages or canvas', w.told.atOnce?.gpu === w.page.gpu && w.told.atOnce.noise && w.told.atOnce.languages === w.page.languages, w.told.atOnce)
  check('workers see what the page sees', kinds.every((k) => w.told[k] && ['cores', 'languages', 'gpc', 'connection', 'gpu'].every((v) => w.told[k][v] === w.page[v]) && w.told[k].noise), w)
  check('... and a file still knows where it is', w.told.file?.place === 'https://news.example/worker.js?a=1' && w.told.file.answer === 'ok', w.told.file)
  await p.close(); p = await open('https://web.whatsapp.com/')
  check("sites on Brave's exception list get the real value", await p.run(NATIVE), [await p.run('navigator.hardwareConcurrency'), os.cpus().length])
  await p.close(); await site('news.example', { fingerprinting: 'off' }); p = await open('https://news.example/')
  check('fingerprint protection off: the real values', await p.run(NATIVE) && await p.run(`!(${FARBLED})(window)`))
  await p.close(); p = await open('https://news.example/workers')
  await until(() => p.run('Object.keys(window.told).length === 8'), 8000); await sleep(1000)
  const real = await p.run('({ page: window.look(), told: window.told })')
  check('... in workers too', ['blob', 'module', 'file'].every((k) => real.told[k]?.cores === real.page.cores && real.told[k].gpu === real.page.gpu && real.page.gpu !== 'Brave'), real)
  await p.close(); await reset()

  // ---- optional switches
  if (plus) {
    await site('news.example', { scripts3p: true, frames3p: true, fonts: true })
    p = await open('https://news.example/ads'); check('optional: third-party scripts blocked', !hit('cdn.example').length)
    if (!ff) check('... and counted', await until(async () => { const id = await ui.run('chrome.tabs.query({url: "https://news.example/ads"}).then((t) => t[0].id)'); return (await msg({ type: 'getTabState', tabId: id })).blocked.some((b) => b.url.includes('cdn.example')) }, 4000))
    await p.close(); p = await open('https://news.example/frame'); check('optional: third-party frames blocked', !hit('embed.example').length)
    await p.close(); p = await open('https://news.example/font'); check('optional: remote fonts blocked', !hit('font.woff2').length)
    await p.close(); await reset()
    p = await open('https://news.example/font'); check('... and off by default', hit('font.woff2').length === 1); await p.close()
    await msg({ type: 'setGlobal', patch: { forceEnglish: true } })
    p = await open('https://news.example/'); check('optional: English version requested', hit('news.example')[0].headers['accept-language'] === 'en-US,en;q=0.9' && await p.run('navigator.languages.join()') === 'en-US,en')
    // a page can't find the real language elsewhere, and still gets a language it names
    const lang = await p.run(`(async () => {
      const f = document.createElement('iframe'); document.body.append(f)
      const x = await fetch('/lang-a').catch(() => {}); await fetch('/lang-b', { headers: { 'Accept-Language': 'ar' } }).catch(() => {}); await fetch(new Request('/lang-c', { method: 'POST', body: 'q' })).catch(() => {})
      await new Promise((resolve) => { const x = new XMLHttpRequest(); x.onloadend = resolve; x.open('GET', '/lang-d'); x.send() })
      const d = new Date(0); const o = { timeZone: 'UTC', month: 'long' }
      class Mine extends Intl.NumberFormat {}
      return [Intl.DateTimeFormat().resolvedOptions().locale, new Intl.NumberFormat([]).resolvedOptions().locale, d.toLocaleDateString(undefined, o), d.toLocaleDateString('fr', o), new Intl.Collator('de').resolvedOptions().locale,
        new Intl.PluralRules() instanceof Intl.PluralRules, new Mine() instanceof Mine, 'b'.localeCompare('a'), f.contentWindow.navigator.languages.join()].join('|')
    })()`)
    check('... also by dates, numbers and frames', lang === 'en-US|en-US|January|janvier|de|true|true|1|en-US,en', lang)
    const sent = ['a', 'b', 'c', 'd'].map((n) => hit('/lang-' + n)[0]?.headers['accept-language'])
    check('... and by requests of scripts, unless the page chose', sent.join('|') === 'en-US,en;q=0.9|ar|en-US,en;q=0.9|en-US,en;q=0.9', sent)
    await p.close(); await reset()
  }

  // ---- rules per site and domain, request log, rules for the page's source
  if (plus) {
    const rules = (text) => msg({ type: 'setHostRules', text })
    const settle = () => sleep(mode === 'mv3' ? 700 : 100)
    const got = () => ['gtm.js', 'doubleclick', 'cdn.example'].map((x) => hit(x).length)
    check('a line that is no rule is refused', JSON.stringify((await rules('news.example cdn.example * block\nnonsense')).bad) === '["nonsense"]')
    await rules('news.example cdn.example * block\nnews.example doubleclick.net * allow'); await settle()
    p = await open('https://news.example/ads'); await sleep(300)
    check('rules per site: blocks a domain, and allows one the lists block', got().join() === '0,1,0', got())
    if (!ff) { // the test's way into Firefox can't ask this
      const state = await msg({ type: 'getTabState', tabId: await ui.run('chrome.tabs.query({url: "https://news.example/ads"}).then((t) => t[0].id)') })
      const count = (h) => { const x = state.hosts.find((y) => y.host === h); return x && [x.ok, x.blocked].join() }
      const panel = await open(`chrome-extension://${id}/popup/popup.html?tab=${await ui.run('chrome.tabs.query({url: "https://news.example/ads"}).then((t) => t[0].id)')}`)
      await panel.run('document.getElementById("hosts").open = true')
      const cell = (rule) => `document.querySelector('[data-rule="${rule}"]')`
      await until(() => panel.run(`!!${cell('* googletagmanager.com *')}`))
      const looks = []
      for (const rule of ['* googletagmanager.com *', '* googletagmanager.com *', 'news.example cdn.example *', 'news.example * image']) { await panel.run(`${cell(rule)}.click()`); await sleep(250); looks.push(await panel.run(`${cell(rule)}.className`)) }
      const saved = (await msg({ type: 'getOptions' })).global.hostRules.split('\n').sort()
      check('a click in the panel sets a rule, the next one changes it', looks.join() === 'cell block,cell noop,cell noop,cell block' && saved.join() === '* googletagmanager.com * noop,news.example * image block,news.example cdn.example * noop,news.example doubleclick.net * allow', [looks, saved])
      await panel.close(); await rules('news.example cdn.example * block\nnews.example doubleclick.net * allow'); await settle()
      check('the panel knows the domains of the page', count('cdn.example') === '0,1' && count('securepubads.g.doubleclick.net') === '1,0' && count('www.googletagmanager.com') === '0,1', state.hosts)
    }
    await p.close(); p = await open('https://other.example/ads'); check('... on that site only', got().join() === '0,0,1', got()); await p.close()
    await rules('* * 3p-script block\nnews.example cdn.example * noop'); await settle()
    p = await open('https://news.example/ads'); check('leaving a domain to the lists', got().join() === '0,0,1', got()); await p.close()
    p = await open('https://other.example/ads'); check('... while scripts of others stay blocked elsewhere', got().join() === '0,0,0', got()); await p.close()
    await rules('news.example * inline-script block'); await settle()
    p = await open('https://news.example/source'); check("scripts inside the page don't run", await p.run('window.one === undefined && window.two === undefined')); await p.close()
    p = await open('https://news.example/ads'); check('... its files do', hit('cdn.example').length === 1); await p.close()
    await rules('news.example cdn.example * block'); await site('news.example', { shields: false }); await settle()
    p = await open('https://news.example/ads'); check('no rules while Shields are down', got().join() === '1,1,1', got()); await p.close()
    await reset(); await rules('news.example cdn.example * block'); await settle()

    let text
    if (ff) text = await msg({ type: '__log', url: 'https://news.example/ads', until: ['doubleclick', 'cdn.example * block', 'EasyList'] })
    else {
      const l = await open(`chrome-extension://${id}/log/log.html`)
      p = await open('https://news.example/ads')
      text = await until(async () => { const x = await l.run('document.getElementById("rows").textContent'); return ['doubleclick', 'cdn.example * block', 'googletagmanager.com^'].every((y) => x.includes(y)) && x }, 25000) || await l.run('document.getElementById("rows").textContent')
      const row = `[...document.querySelectorAll('tr.entry')].find((r) => r.textContent.includes('cdn.example/lib.js'))`
      await l.run(`${row}.click()`); await sleep(400)
      const was = await l.run(`(async () => { const a = document.querySelectorAll('.details .decide select')[2]; const was = a?.value; if (a) { a.value = 'allow'; a.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 300)) } return was ?? document.querySelector('.details')?.textContent ?? 'closed' })()`)
      const now = (await msg({ type: 'getOptions' })).global.hostRules
      check('a rule can be changed from the log', was === 'block' && now === 'news.example cdn.example * allow', [was, now])
      if (process.env.SHOTS) { await l.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 520, deviceScaleFactor: 1, mobile: false }); fs.writeFileSync(path.join(process.env.SHOTS, `log-${mode}.png`), Buffer.from((await l.send('Page.captureScreenshot', {})).data, 'base64')) }
      await l.close(); await p.close()
    }
    check('the log names the rule and its list', ['doubleclick', 'cdn.example * block'].every((x) => text.includes(x)) && opts.lists.some((x) => x.enabled && text.includes(x.title)), text.slice(0, 1500))
    await reset()

    await msg({ type: 'setGlobal', patch: { customFilters: 'news.example##^script:has-text(spyOnBlocker)\nnews.example##^responseheader(refresh)' } }); await sleep(1500)
    await until(async () => (await msg({ type: 'getOptions' })).engine.state === 'ready')
    p = await open('https://news.example/source')
    const source = await p.run('({ trap: window.trap || null, one: window.one, two: window.two, word: document.getElementById("w").textContent, there: !!document.getElementById("t"), comment: document.body.innerHTML.includes("<!-- <script") })')
    if (ff) check('a script is taken out of the page before it runs, the rest stays', source.trap === null && !source.there && source.one === 1 && source.two === 2 && source.word === '\u0645\u0631' && source.comment, source)
    else check('a rule for the source leaves the page alone in Chromium', source.trap === 'spyOnBlocker' && source.two === 2, source)
    await p.close()
    if (ff) {
      await msg({ type: 'setGlobal', patch: { customFilters: 'news.example##^script[src="/ad.js"]\nnews.example##^script:has-text(spyOnBlocker)' } }); await sleep(1500)
      await until(async () => (await msg({ type: 'getOptions' })).engine.state === 'ready')
      p = await open('https://news.example/quotes')
      const quotes = await p.run('({ bad: !!document.querySelector("[onmouseover]"), two: window.two, scripts: document.querySelectorAll("script[src]").length, title: document.querySelector("a").title })')
      check('what only looks like an element stays, so nothing in quotes gets out of them', !quotes.bad && quotes.two === 2 && quotes.scripts === 0 && quotes.title.startsWith('<script'), quotes)
      await p.close()
    }
    if (ff) { p = await open('https://news.example/endless'); check('... also on a page made to be slow to search', await until(() => p.run('window.two === 2 && window.trap === undefined'), 10000)); await p.close() }
    await reset()
    if (mode === 'mv2') {
      const t = (await targets()).find((x) => x.type === 'background_page' && x.url.includes(id))
      const b = await attach(t.targetId)
      const can = await b.run('typeof chrome.dns?.resolve')
      if (can !== 'function') console.log('#    this browser has no DNS for extensions')
      else {
        await b.run(`(() => { const ask = chrome.dns.resolve; chrome.dns.resolve = async (host, ...a) => host === 'metrics.news.example' ? { addresses: [], canonicalName: 'securepubads.g.doubleclick.net' } : ask.call(chrome.dns, host, ...a) })()`)
        p = await open('https://news.example/named'); const first = hit('metrics.news.example').length; await p.close()
        p = await open('https://news.example/named')
        check('a tracker behind a name of the site itself is found from the second time on', first === 1 && !hit('metrics.news.example').length && hit('static.news.example').length === 1, [first, seen.map((x) => x.url)]); await p.close()
      }
    }
    if (ff) { p = await open('https://news.example/named'); check('a tracker behind a name of the site itself is found', !hit('metrics.news.example').length && hit('static.news.example').length === 1); await p.close() }
  }

  // ---- Google Search clean-up
  if (plus) {
    const shown = (q) => q.run(`Object.fromEntries(['ai', 'ai-block', 'ai-in-paa', 'paa', 'q', 'tab-ai', 'tab-all', 'r1'].map((id) => [id, document.getElementById(id).getClientRects().length > 0]))`)
    const google = async (hl, good) => {
      const q = await open('https://www.google.com/search?q=x&hl=' + hl)
      let v
      const okay = await until(async () => { v = await shown(q); return good(v) }, 4000)
      await q.close()
      return [!!okay, v]
    }
    const [off, offInfo] = await google('en', (v) => Object.values(v).every(Boolean))
    check('Google: untouched by default', off, offInfo)
    await msg({ type: 'setGlobal', patch: { googleAi: true } })
    for (const hl of ['en', 'ar', 'ja']) {
      const [good, info] = await google(hl, (v) => !v.ai && !v['ai-block'] && !v['ai-in-paa'] && v.paa && v.q && v['tab-ai'] && v.r1)
      check(`Google (${hl}): AI answers hidden, the rest stays`, good, info)
    }
    await msg({ type: 'setGlobal', patch: { googlePaa: true, googleAiTab: true } })
    for (const hl of ['en', 'ar', 'ja']) {
      const [good, info] = await google(hl, (v) => !v.ai && !v.paa && !v['tab-ai'] && v['tab-all'] && v.r1)
      check(`Google (${hl}): questions and AI Mode tab hidden too`, good, info)
    }
    await reset()
  }

  // ---- Cloudflare checks: the real browser inside the check, protections everywhere else
  {
    const own = (q) => q.run(`({ farbled: (${FARBLED})(window), gpc: navigator.globalPrivacyControl === true, languages: navigator.languages.length })`)
    const untouched = (v) => v && !v.farbled && !v.gpc && v.languages > 1
    const inside = (q) => until(() => q.run('window.inside'), 6000)
    p = await open('https://shop.example/widget')
    let seenInside = await inside(p); let outer = await own(p)
    check('check inside a page: its frames see the real browser', untouched(seenInside?.widget) && untouched(seenInside?.blank), seenInside)
    check('... from the first moment', seenInside?.early === 0, seenInside)
    check('... and the page around it stays protected', outer.farbled && outer.gpc && outer.languages === 1, outer)
    await p.close(); p = await open('https://shop.example/verify')
    seenInside = await inside(p); outer = await own(p)
    check('full-page check: nothing is changed or injected', untouched(outer) && untouched(seenInside?.widget), [outer, seenInside])
    const blanks = await p.run(`new Promise((done) => { let early = 0; const f = document.body.appendChild(document.createElement('iframe')); const look = () => { if ((${FARBLED})(f.contentWindow)) early++ }; look(); const watch = setInterval(look, 1); setTimeout(() => { clearInterval(watch); f.remove(); done(early) }, 600) })`)
    check('... nor in its blank frames, from the first moment', blanks === 0, blanks)
    await p.close(); p = await open('https://shop.example/verify?passed')
    outer = await until(async () => { const v = await own(p); return v.farbled && v }, 4000)
    check('... protections are back once it is passed', outer?.farbled && outer.gpc && outer.languages > 1, outer)
    await p.close()
  }

  // ---- stand-ins: a blocked ad script "loads" as a harmless one, so the page carries on
  {
    await msg({ type: 'setGlobal', patch: { customFilters: '||ads.example^$script,redirect=noop.js\n||ads.example^$xmlhttprequest,redirect=noop.txt\n||ads.example^$image,redirect=1x1.gif\n' } })
    await until(async () => (await msg({ type: 'getOptions' })).engine.state === 'ready'); await sleep(500)
    for (const [name, path_] of [['', '/standin'], [' under a strict CSP', '/standin?csp']]) {
      p = await open('https://news.example' + path_)
      const got = await until(async () => { const v = await p.run('window.result'); return v && Object.keys(v).length === 4 && v }, 5000) || await p.run('window.result')
// fetch and XHR show the page where an answer came from, so they only get what doesn't identify the installation
      const must = ['script', 'image', ...(!ff && !name ? ['fetch', 'xhr'] : [])]
      check('stand-ins are accepted' + name, got && must.every((k) => got[k]?.startsWith('ok')) && !hit('ads.example').length, got)
      check('... without naming the extension', !JSON.stringify(got).includes(id), got)
      await p.close()
    }
    p = await open('https://news.example/')
    const base = `${ff ? 'moz' : 'chrome'}-extension://${id}/`
    const probe = await p.run(`Promise.all(${JSON.stringify(['redirects/noop.js', 'pages/https.html', 'ui/common.css', 'manifest.json'].map((f) => base + f))}.map((u) => fetch(u).then(() => u, () => ''))).then((l) => l.filter(Boolean))`)
    // Firefox doesn't report these requests, but its extension addresses are random and never shown to sites
    if (!ff) check('a site that knows the address finds no file of the extension', !probe.length, probe)
    check('... and no trace in the page', await p.run('!Object.getOwnPropertyNames(window).some((n) => /shields/i.test(n)) && !Object.getOwnPropertySymbols(window).some((s) => /shields/i.test(String(s)))'))
    await p.close()
    await reset()
  }

  // ---- attacks: each of these worked once
  {
    p = await open('https://tracker.example/verify?fake')
    check('attack: a site posing as a Cloudflare check stays protected', await until(async () => { const v = await p.run(`({ farbled: (${FARBLED})(window), gpc: navigator.globalPrivacyControl === true })`); return v.farbled && v.gpc }, 4000))
    await p.close()
    await msg({ type: 'setGlobal', patch: { customFilters: 'news.example##p:style(background:url(https://evil.example/leak1))\nnews.example##x{}p{background:url(https://evil.example/leak2)}y\nnews.example###keep:style(opacity: .5)\n' } })
    await until(async () => (await msg({ type: 'getOptions' })).engine.state === 'ready'); await sleep(500)
    p = await open('https://news.example/pick')
    check('attack: filter rules cannot send anything through CSS', await until(() => p.run('getComputedStyle(document.querySelector("#keep")).opacity === "0.5"'), 5000) && !hit('evil.example').length, hit('evil.example'))
    await p.close()
    await msg({ type: 'setGlobal', patch: { customFilters: "||news.example^$csp=img-src 'none'; report-uri https://evil.example/leak\n" } })
    await until(async () => (await msg({ type: 'getOptions' })).engine.state === 'ready'); await sleep(500)
    p = await open('https://news.example/unsafe'); await sleep(500)
    check('attack: a $csp rule works but cannot report the visit', !hit('ref.png').length && !hit('evil.example').length, seen.map((r) => r.url))
    await p.close(); await reset()
    if (!ff) {
      const warning = `chrome-extension://${id}/pages/https.html?url=${encodeURIComponent('http://victim.example/')}`
      p = await open('https://evil.example/jack?src=' + encodeURIComponent(warning)); await sleep(1500)
      const framed = (await targets()).find((t) => t.url === warning)
      const q = framed && await attach(framed.targetId)
      check('attack: the warning page has no button inside another page', q ? await q.run('!document.getElementById("go")') : !framed)
      await p.close(); p = await open(warning)
      await p.run('document.getElementById("go").click()'); await sleep(300)
      check('... and ignores scripts, but works for a person', await p.run('location.href') === warning && await until(() => p.run('!document.getElementById("go").disabled'), 5000))
      await p.close()
    }
  }

  // ---- promoted posts on X
  {
    const shown = (q) => q.run(`['post', 'video', 'ad', 'ad-from'].filter((id) => document.getElementById(id)?.getClientRects().length).join()`)
    const entries = async (q) => { await until(() => q.run('!!(window.viaFetch && window.viaXhr)'), 5000); return q.run('[window.viaFetch, window.viaXhr].join()') }
    p = await open('https://x.com/home')
    check("X: promoted posts cut out of the timeline data (Brave's lists)", await entries(p) === '1,1', await entries(p))
    if (plus) {
      check('... a drawn one is hidden, ordinary posts stay', await until(async () => await shown(p) === 'post,video', 4000), await shown(p))
      await p.close(); await msg({ type: 'setGlobal', patch: { xAds: false } }); p = await open('https://x.com/home')
      check('... and they are back when the option is off', await entries(p) === '2,2' && await shown(p) === 'post,video,ad,ad-from', [await entries(p), await shown(p)])
    }
    await p.close(); await reset()
  }

  // ---- page scripts under a strict CSP
  await msg({ type: 'setGlobal', patch: { customFilters: 'news.example##+js(set-constant, shieldsTest, true)\n||news.example^$removeparam=junk\n' } })
  p = await open('https://news.example/csp')
  check('scriptlet runs despite a strict CSP', await p.run('window.shieldsTest') === true, await p.run('String(window.shieldsTest)'))
  check('farbling and GPC run despite a strict CSP', await p.run(`navigator.globalPrivacyControl === true && (${FARBLED})(window)`))
  await p.close()
  // the protections race the page's parser: none may lose
  const many = await Promise.all(Array.from({ length: 12 }, () => open('https://news.example/csp')))
  const results = await Promise.all(many.map(async (q) => await until(() => q.run('navigator.globalPrivacyControl === true && window.shieldsTest === true'), 8000) || await q.run('({ gpc: navigator.globalPrivacyControl, scriptlet: String(window.shieldsTest), url: location.href, state: document.readyState, trace: window.__trace, sheets: document.adoptedStyleSheets.length })')))
  check('protections land on every one of 12 parallel page loads', results.every((r) => r === true), results)
  await Promise.all(many.map((q) => q.close()))
  p = await open('https://news.example/?a=1&junk=2')
  check('$removeparam cleans the page address', await p.run('location.search') === '?a=1', await p.run('location.search'))
  await p.close(); await reset()

  // ---- navigation
  p = await open('https://news.example/?a=1&fbclid=x'); check('tracking parameter removed', await p.run('location.search') === '?a=1'); await p.close()
  p = await open('https://go.skimresources.com/?url=https%3A%2F%2Fshop.example%2F'); check('tracking redirect skipped', await until(() => p.run('location.href === "https://shop.example/"'))); await p.close()
  p = await open('http://news.example/'); check('HTTP upgraded to HTTPS', await p.run('location.protocol') === 'https:'); await p.close()
  if (!ff) { p = await open('http://noshttps.example/'); check('falls back to HTTP when the site has no HTTPS', await until(() => p.run('location.href === "http://noshttps.example/"'))); await p.close() }
  for (const u of ['http://nas/', ...(ff ? [] : ['http://192.168.1.1/'])]) { p = await open(u); check(`local address not upgraded: ${u}`, await p.run('location.href') === u, await p.run('location.href')); await p.close() }

  // ---- referrer
  p = await open('https://news.example/unsafe'); check('referrer capped to the origin', hit('ref.png')[0]?.headers.referer === 'https://news.example/', hit('ref.png')[0]?.headers.referer); await p.close()
  p = await open('https://news.example/noref'); check('a site’s no-referrer policy is kept', hit('ref.png')[0] && !hit('ref.png')[0].headers.referer, hit('ref.png')[0]?.headers.referer); await p.close()

  // ---- forget me when I close this site
  {
    const data = (q) => q.run('[/plain=1/.test(document.cookie), localStorage.getItem("me")].join()')
    const leave = async (host) => { const q = await open(`https://${host}/setcookie`); await q.run('localStorage.setItem("me", "here")'); return q }
    await msg({ type: 'setForget', site: 'www.shop.example', on: true })
    check('forget: listed by site', (await msg({ type: 'getOptions' })).forgetSites.join() === 'shop.example')
    const other = await leave('blog.example')
    let q = await leave('shop.example')
    await q.run('setTimeout(() => location.reload(), 50) && 1'); await sleep(800)
    check('forget: reloading keeps you signed in', await until(async () => await data(q) === 'true,here'), await data(q))
    await q.close(); await other.close(); await sleep(1500)
    q = await open('https://shop.example/'); check('forget: closing the site clears it', await data(q) === 'false,', await data(q)); await q.close()
    q = await open('https://blog.example/'); check('... and nothing else', await data(q) === 'true,here', await data(q)); await q.close()
    await msg({ type: 'setForget', site: 'shop.example', on: false })
    check('forget: removed from the list', !(await msg({ type: 'getOptions' })).forgetSites.length)
    await (await leave('shop.example')).close(); await sleep(1500)
    q = await open('https://shop.example/'); check('... and remembered again', await data(q) === 'true,here', await data(q)); await q.close()
    await reset()
  }

  // ---- cookies
  const cookieSent = async () => { const q = await open('https://news.example/cookies'); await q.close(); const q2 = await open('https://news.example/cookies'); await q2.close(); return hit('embed.example/setcookie')[0]?.headers.cookie || '' }
  let cookie
  if (ff) {
    // Firefox keeps a separate cookie jar per visited site instead of blocking
    await cookieSent()
    p = await open('https://blog.example/cookies'); cookie = hit('embed.example/setcookie')[0]?.headers.cookie || ''; await p.close()
    check('cross-site cookie not shared between sites', !cookie.includes('plain='), cookie)
    await site('news.example', { cookies: 'all' }); cookie = await cookieSent()
    check('all cookies blocked for one site', !cookie, cookie)
  } else {
    cookie = await cookieSent()
    check('cross-site cookie blocked', !cookie.includes('plain='), cookie)
    check('partitioned cookie still works', cookie.includes('chips='), cookie)
    await site('news.example', { cookies: 'off' }); cookie = await cookieSent()
    check('cross-site cookies allowed for one site', cookie.includes('plain='), cookie)
  }
  await reset()

  // ---- popunders
  const count = async () => (await pages()).length
  p = await open('https://news.example/pop'); let before = await count()
  await click(p, 100, 100); await sleep(1500)
  if (plus) {
    check('popunder from a click on empty space closed', await count() === before, await count() - before)
    await click(p, 100, 330); await sleep(1500)
    check('popunder from a link click closed, link followed', await count() === before && await p.run('location.pathname') === '/next', [await count() - before, await p.run('location.pathname')])
    for (const [what, to] of [['Google sign-in', 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1'], ['another sign-in service', 'https://sso.example/authorize?client_id=1&redirect_uri=2'], ['search results', 'https://www.google.com/search?q=selected']]) {
      const q = await open('https://news.example/signin?to=' + encodeURIComponent(to))
      const n = await count()
      await click(q, 100, 100); await sleep(1500)
      check(`${what} window is not closed`, await count() === n + 1, await count() - n)
      for (const t of await pages()) if (t.url.startsWith(new URL(to).origin)) await (ff ? drv.closeContext(t.context) : cdp('Target.closeTarget', { targetId: t.targetId }))
      await q.close()
    }
  } else {
    check('popups are left to the browser, as in Brave', await count() === before + 1, await count() - before)
    for (const t of await pages()) if (/\/ad$/.test(t.url)) await (ff ? drv.closeContext?.(t.context) : cdp('Target.closeTarget', { targetId: t.targetId }))
  }
  await p.close()

  // ---- element picker
  if (!ff) {
    // the outline has to sit on the element, whatever the site does to its page
    for (const css of ['', 'zoom:1.2', 'zoom:.8', 'transform-origin:top;transform:scale(1.1) translateX(-30px)']) {
      const address = 'https://news.example/zoomed?css=' + encodeURIComponent(css)
      p = await open(address)
      await msg({ type: 'startPicker', tabId: await ui.run(`chrome.tabs.query({}).then((l) => l.find((t) => t.url === ${JSON.stringify(address)}).id)`), mode: 'block' })
      const rect = () => p.run('(({ left, top, width, height }) => [left, top, width, height])(document.querySelector(".promo-box").getBoundingClientRect())')
      const box = async () => {
        const { root: dom } = await p.send('DOM.getDocument', { depth: -1, pierce: true })
        const find = (node) => { if (node.attributes?.includes('box')) return node; for (const k of [...(node.children || []), ...(node.shadowRoots || [])]) { const r = find(k); if (r) return r } }
        const { object } = await p.send('DOM.resolveNode', { nodeId: find(dom).nodeId })
        return (await p.send('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true, functionDeclaration: 'function () { const r = this.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }' })).result.value
      }
      const same = async () => { const [a, b] = [await rect(), await box()]; return a.every((v, i) => Math.abs(v - b[i]) < 1.5) }
      const r = await rect()
      await sleep(300); await click(p, r[0] + r[2] / 2, r[1] + r[3] / 2)
      const placed = await until(same, 3000)
      await p.run('scrollTo(0, 35)')
      check(`picker outline on the element, also after scrolling (${css || 'plain page'})`, placed && await until(same, 3000), [placed, await rect(), await box().catch(String)])
      await p.close()
    }
  }
  p = await open('https://news.example/pick')
  const tabId = ff ? await msg({ type: '__tab', url: 'https://news.example/pick' }) : await ui.run('chrome.tabs.query({url: "https://news.example/pick"}).then((t) => t[0].id)')
  check('picker starts', await msg({ type: 'startPicker', tabId, mode: 'block' }) === true)
  await sleep(300); await click(p, 50, 50); await sleep(300)
  // the UI is in a closed shadow root: find the Block button through the DOM
  // domain, or by its place in the bottom corner
  if (ff) await click(p, await p.run('innerWidth') - 50, await p.run('innerHeight') - 44)
  else {
    const { root: dom } = await p.send('DOM.getDocument', { depth: -1, pierce: true })
    const find = (node, f) => { if (f(node)) return node; for (const k of [...(node.children || []), ...(node.shadowRoots || [])]) { const r = find(k, f); if (r) return r } }
    const btn = find(dom, (x) => x.nodeName === 'BUTTON' && x.attributes?.includes('go'))
    const { model } = await p.send('DOM.getBoxModel', { nodeId: btn.nodeId })
    await click(p, (model.content[0] + model.content[2]) / 2, (model.content[1] + model.content[5]) / 2)
  }
  const hidden = 'getComputedStyle(document.querySelector(".promo-box")).display === "none"'
  check('picked element disappears', await until(() => p.run(hidden), 3000))
  check('picker saves a custom filter', await until(async () => (await msg({ type: 'getOptions' })).global.customFilters.trim() === 'news.example##div.promo-box', 15000), (await msg({ type: 'getOptions' })).global.customFilters)
  await p.close(); await until(async () => (await msg({ type: 'getOptions' })).engine.state === 'ready'); p = await open('https://news.example/pick')
  check('... and it stays hidden after a reload', await until(() => p.run(hidden), 5000) && await p.run('getComputedStyle(document.querySelector("#keep")).display !== "none"'))
  await p.close()

  // ---- a language the page asks for itself (sign-in codes on mudad.com.sa)
  p = await open('https://news.example/')
  await p.run(`fetch('https://api.example/lang-fetch', { headers: { 'Accept-Language': 'ar' } }).catch(() => {}).then(() => new Promise((resolve) => { const x = new XMLHttpRequest(); x.onloadend = () => resolve(1); x.open('POST', 'https://api.example/lang-xhr'); x.setRequestHeader('Accept-Language', 'ar'); x.send('a') }))`)
  const asked = ['/lang-fetch', '/lang-xhr'].map((u) => hit(u)[0]?.headers['accept-language'])
  check('a language the page chooses for its own requests is kept', asked.join() === 'ar,ar', asked)
  await p.close()

  // ---- backup
  if (plus) {
  const backup = await msg({ type: 'exportSettings' })
  await reset()
  check('backup restores settings', (await msg({ type: 'importSettings', data: backup })).ok && (await msg({ type: 'getOptions' })).global.customFilters.includes('promo-box'))
  await reset()
  }

  // ---- updates and reports
  const before99 = await msg({ type: 'getUpdate' }) // it also looks by itself, two minutes after the start
  const found = await msg({ type: 'checkUpdate' })
  if (store) check('the store package never asks GitHub for updates', !found.release && !hit('api.github.com').length && !githubAsked, found)
  else check('new release found on GitHub, for this package', (!before99.release || before99.checkedAt > 0) && found.release?.version === '99.0.0' && found.release.name.includes(`${edition}-${pkg}`), found)
  if (!store) {
    githubLimit = true
    const limited = await msg({ type: 'checkUpdate' })
    check('GitHub refusing for an hour is no error', !limited.error && limited.release?.version === '99.0.0', limited)
    if (!ff) await ui.run('new Promise((r) => { const o = indexedDB.open("updater", 1); o.onsuccess = () => { const t = o.result.transaction("kv", "readwrite"); t.objectStore("kv").delete("check"); t.oncomplete = () => { o.result.close(); r() } } })')
    if (!ff) { const fresh = await msg({ type: 'checkUpdate' }); check('... even the first time, for a download', !fresh.error && fresh.release?.version === '99.0.0', fresh) }
    githubLimit = false
    await msg({ type: 'checkUpdate' })
  }
  if (!ff) {
    const o = await open(`chrome-extension://${id}/options/options.html#updates`)
    check('lists update every 24 hours by default', await until(() => o.run('document.getElementById("listUpdateHours").value === "24"')))
    await o.run('(() => { const s = document.getElementById("listUpdateHours"); s.value = "6"; s.dispatchEvent(new Event("change")) })()')
    check('... and another interval is kept', await until(async () => (await msg({ type: 'getOptions' })).global.listUpdateHours === 6))
    if (store) check('settings page has nothing about updates from GitHub', await o.run('!document.getElementById("downloadUpdate")'))
    else {
      check('settings page offers the update', await until(() => o.run('!document.getElementById("downloadUpdate").hidden && /chrome:/.test(document.getElementById("updateHelp").textContent) && !document.getElementById("updateHelp").hidden')))
      check('... as a direct download from GitHub', await o.run('document.getElementById("downloadUpdate").href') === found.release.url, found)
    }
    await o.close()
    const q = await open('https://news.example/ads?secret=1')
    const tid = await ui.run('chrome.tabs.query({}).then((t) => t.find((x) => x.url.includes("secret=1")).id)')
    const pop = await open(`chrome-extension://${id}/popup/popup.html?tab=${tid}`)
    if (store) check('panel shows no update from GitHub', await pop.run('document.getElementById("updateBanner").hidden'))
    else {
      check('panel shows the update', await until(() => pop.run('!document.getElementById("updateBanner").hidden')))
      check('... and leads to GitHub', await pop.run('document.getElementById("updateBanner").href') === found.release.page, found)
    }
    await pop.run('document.getElementById("report").click(); document.getElementById("reportKind").value = "ad"; document.getElementById("reportForm").requestSubmit(); 1')
    check('report is sent from the panel', await until(() => pop.run('/Sent/.test(document.getElementById("reportResult").textContent)')), await pop.run('document.getElementById("reportResult").textContent'))
    const report = JSON.parse(reports[0] || '{}')
    check('... with the address but not the query string', reports.length === 1 && report.address === 'https://news.example/ads' && report.package.startsWith(`${edition}-${pkg}`) && !reports[0].includes('secret'), reports)
    await pop.run('document.getElementById("reportGithub").click(); 1')
    const issue = await until(() => hit('/issues/new')[0]?.url)
    const iu = issue && new URL(issue)
    check('the GitHub link opens a filled-in issue without the query string', iu?.hostname === 'github.com' && iu.searchParams.get('url') === 'https://news.example/ads' && iu.searchParams.get('package').startsWith(`${edition}-${pkg}`) && !issue.includes('secret'), issue)
    await pop.close()
    const low = await open(`chrome-extension://${id}/popup/popup.html?tab=${tid}`)
    await low.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 400, deviceScaleFactor: 1, mobile: false })
    check('the panel opens with its sections closed', await low.run('document.getElementById("advanced").open === false && !document.querySelector("details[open]")'))
    await low.run('for (const d of document.querySelectorAll("details")) d.open = true')
    const fit = await low.run('(() => { const d = document.documentElement; scrollTo(0, 50); return { client: d.clientWidth, content: d.scrollWidth, scrolled: scrollY } })()')
    check('a panel taller than its window scrolls without scrollbars', fit.client === 340 && fit.content === 340 && fit.scrolled === 50, fit)
    await low.close()

    // Every language: the right one shows, nothing is cut off or sticks out
    const langs = fs.readdirSync(path.join(extDir, 'ui', 'locales')).map((f) => f.replace('.json', ''))
    const wrong = []
    const misfits = `(() => {
      const w = document.documentElement.clientWidth
      const out = [...document.querySelectorAll('body *')].filter((e) => {
        const r = e.getBoundingClientRect()
        if (!r.width || e.closest('#blockedList, #lists, .switch')) return false
        return r.left < -1 || r.right > w + 1 || (e.scrollWidth > e.clientWidth + 1 && /^(BUTTON|SPAN|SUMMARY|LABEL|H1|H2|P|A|DIV)$/.test(e.tagName) && e.clientWidth)
      }).map((e) => e.tagName + '.' + (e.dataset.i18n || e.id || e.className) + ': ' + e.textContent.trim().slice(0, 40))
      const empty = [...document.querySelectorAll('[data-i18n]')].filter((e) => !e.textContent.trim()).map((e) => 'empty ' + e.dataset.i18n)
      return [...new Set([...out, ...empty])].slice(0, 5)
    })()`
    for (const lang of langs) {
      await msg({ type: 'setGlobal', patch: { language: lang } })
      const text = JSON.parse(fs.readFileSync(path.join(extDir, 'ui', 'locales', `${lang}.json`), 'utf8'))
      for (const [page, w, h, key] of [[`popup/popup.html?tab=${tid}`, 340, 1600, 'report'], ['options/options.html', 420, 5200, 'listsTitle'], ...(plus ? [['log/log.html', 900, 600, 'log']] : [])]) {
        const t = await open(`chrome-extension://${id}/${page}`)
        await t.send('Emulation.setScrollbarsHidden', { hidden: true })
        await t.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
        const there = await until(() => t.run(`document.documentElement.lang === '${lang}' && document.querySelector('[data-i18n=${key}]')?.textContent === ${JSON.stringify(text[key])} && !!(document.getElementById('engine') || document.getElementById('engineStatus') || document.body).textContent`))
        // a wide font, as some systems have
        await t.run(`document.body.style.fontFamily = 'Verdana, "DejaVu Sans", sans-serif'; 1`)
        await t.run(`for (const d of document.querySelectorAll('details')) d.open = true; document.getElementById('reportForm')?.removeAttribute('hidden')`)
        const bad = await t.run(misfits)
        const dir = await t.run('document.documentElement.dir')
        if (!there || bad.length || dir !== (['ar', 'fa', 'he'].includes(lang) ? 'rtl' : 'ltr')) wrong.push([lang, page.split('/')[0], there, dir, bad])
        if (process.env.LANGSHOTS) fs.writeFileSync(path.join(process.env.LANGSHOTS, `${page.split('/')[0]}-${lang}.png`), Buffer.from((await t.send('Page.captureScreenshot', {})).data, 'base64'))
        await t.close()
      }
    }
    await msg({ type: 'setGlobal', patch: { language: 'auto' } })
    check(`panel and settings in ${langs.length} languages, with nothing cut off`, langs.length >= 30 && !wrong.length, JSON.stringify(wrong, null, 1))
    await q.close()
  }

  if (ff) {
    const shown = []
    for (const [lang, dir] of [['ar', 'rtl'], ['pt-BR', 'ltr'], ['zh-TW', 'ltr']]) {
      await msg({ type: 'setGlobal', patch: { language: lang } })
      const text = JSON.parse(fs.readFileSync(path.join(extDir, 'ui', 'locales', `${lang}.json`), 'utf8'))
      for (const [page, at, title] of [['options/options.html', 'h1', text.optionsTitle], ['popup/popup.html', '#openOptions', text.settings]]) {
        const seen = await msg({ type: '__page', page, at, title })
        shown.push(seen?.title === title && seen.dir === dir ? true : [lang, page, seen])
      }
    }
    await msg({ type: 'setGlobal', patch: { language: 'auto' } })
    check('panel and settings in other languages', shown.every((x) => x === true), shown)
  }

  if (process.env.SHOTS && !ff) {
    p = await open('https://news.example/ads')
    const tid = await ui.run('chrome.tabs.query({url: "https://news.example/ads"}).then((t) => t[0].id)')
    const shot = async (q, w, h, name) => { await q.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(600); fs.writeFileSync(path.join(process.env.SHOTS, name), Buffer.from((await q.send('Page.captureScreenshot', { captureBeyondViewport: true })).data, 'base64')) }
    const pop = await open(`${ff ? 'moz' : 'chrome'}-extension://${id}/popup/popup.html?tab=${tid}`)
    if (plus) await pop.run('document.getElementById("hosts").open = true')
    await shot(pop, 340, 760, `${edition}-${mode}-popup.png`)
    const o2 = await open(`${ff ? 'moz' : 'chrome'}-extension://${id}/options/options.html`)
    await shot(o2, 900, 2100, `${edition}-${mode}-options.png`)
  }
} catch (e) {
  failed++
  console.error('FAIL', e)
} finally {
  await Promise.race([drv.quit().catch(() => {}), sleep(3000)])
  drv.child.kill()
  plain.close(); secure.close(); plain.closeAllConnections(); secure.closeAllConnections()
  await sleep(500)
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) } catch {}
}
console.log(`\n${edition} ${pkg}: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
