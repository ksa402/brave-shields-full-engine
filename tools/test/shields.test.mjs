// Unit tests for settings, browser controls, CSP, lists and the MV3 rule builder.
// Needs `npm run build` first (imports generated files from dist/plus-chromium-mv3).
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const mv3 = path.join(root, 'dist/plus-chromium-mv3')
const imp = (p) => import(pathToFileURL(path.join(mv3, p)).href)
const store = {}
globalThis.chrome = {
  runtime: { getManifest: () => ({ manifest_version: 3, version: '0' }), getURL: (p) => 'chrome-extension://id/' + p },
  storage: { local: { get: async () => structuredClone(store), set: async (o) => Object.assign(store, structuredClone(o)) } }
}
globalThis.indexedDB = { open: () => ({}) }

const { convertFilterLine, convertFilterList } = await imp('background/abp-to-dnr.js')
const { settingsRules, withinLimits, LOCAL_HTTP } = await imp('background/dnr.js')
const { cookieRules, scriptRules } = await imp('background/controls.js')
const { preprocess, evalCondition, looksLikeList, validSubscriptionUrl } = await imp('background/lists.js')
const { addNonce, letsBlobWorkersLoad } = await imp('background/csp.js')
const { withProtection, watchWorkerFiles } = await imp('background/workers.js')
const { pickerFilter, allowed } = await imp('background/messages.js')
const { settings, listsDue } = await imp('background/settings.js')
const { cleanUrl, compileCleanRules } = await imp('background/menus.js')
const { scriptletCalls } = await imp('background/scriptlet-calls.js')
const { SCRIPTLETS } = await imp('background/scriptlets.js')
const { mergeResources } = await imp('background/engine.js')
let n = 0
const ok = (m) => { n++; console.log('ok', m) }

// --- converter
assert.equal(convertFilterLine('*$script,redirect-rule=noopjs,domain=x.com', { redirectMap: { noopjs: '/r/noop.js' } }), null)
assert.ok(convertFilterLine('||ads.com/a.js$redirect-rule=noopjs', { redirectMap: { noopjs: '/r/noop.js' } }))
ok('site-wide redirect-rule is not turned into "replace every script"')
let r = convertFilterList('||a.com^\n||b.com^$script\n||b.com^$script,badfilter').rules
assert.deepEqual(r.map((x) => x.condition.requestDomains), [['a.com']])
ok('$badfilter cancels its rule')
r = convertFilterList('*$removeparam=aa\n$removeparam=bb\n||x.com^$removeparam=cc').rules
assert.deepEqual(r.map((x) => [x.condition.urlFilter, x.action.redirect.transform.queryTransform.removeParams.join()]), [['^aa=', 'aa,bb'], ['^bb=', 'aa,bb'], ['^cc=', 'cc']])
assert.ok(r.every((x) => x.condition.resourceTypes.includes('main_frame')))
ok('$removeparam: only matches addresses that contain the parameter, pages included')
assert.equal(convertFilterLine('/(?!x)ad/$script'), null)
assert.equal(convertFilterLine('/banner[0-9]+/$script').condition.regexFilter, 'banner[0-9]+')
ok('regex rules: kept when RE2 can run them')

// --- preprocessing
assert.equal(evalCondition('env_chromium && !env_firefox'), true)
assert.equal(evalCondition('(env_firefox || env_safari) && ext_ublock'), false)
assert.deepEqual([evalCondition('env_mv3'), evalCondition('env_mv2'), evalCondition('!env_mv3', false), evalCondition('env_mv2', false)], [true, false, true, true])
const p = preprocess('a\n!#if env_firefox\nff\n!#else\ncr\n!#endif\n!#include x.txt\nb')
assert.deepEqual([p.text, p.includes], ['a\ncr\nb', ['x.txt']])
assert.equal(looksLikeList('<!doctype html><title>404</title>'), false)
assert.equal(looksLikeList('! Title: x\n||a.com^'), true)
assert.equal(validSubscriptionUrl('javascript:alert(1)'), null)
ok('!#if / !#include directives, and error pages rejected as lists')

assert.deepEqual(mergeResources([{ name: 'a', content: '1' }, { name: 'b', content: '1' }], [{ name: 'b', content: '2' }]), [{ name: 'a', content: '1' }, { name: 'b', content: '2' }])
ok('Brave’s updated scriptlets are laid over the packaged ones')

// --- MV3 settings rules
const make = async (data) => { await settings.importData({ app: 'brave-shields-full-engine', format: 1, ...data }); return settingsRules({ settings }) }
const by = (rules, prio, type) => rules.filter((x) => x.priority === prio && (!type || x.action.type === type))
let rules = await make({})
assert.deepEqual(by(rules, 50)[0].condition, { domainType: 'firstParty', excludedInitiatorDomains: ['youtube.com'] })
ok('YouTube always gets the first-party rules, as in Brave')
const local = new RegExp(LOCAL_HTTP)
for (const u of ['http://192.168.1.1/', 'http://nas/', 'http://printer.local:8080/x', 'http://[fe80::1]/']) assert.ok(local.test(u), u)
for (const u of ['http://example.com/', 'http://localhost.evil.com/', 'http://a.com/192.168.1.1/']) assert.ok(!local.test(u), u)
ok('local addresses are never upgraded to HTTPS')
rules = await make({ sites: { 'news.com': { adblock: 'aggressive' } } })
assert.deepEqual(by(rules, 50)[0].condition, { domainType: 'firstParty', excludedInitiatorDomains: ['youtube.com', 'news.com'] })
rules = await make({ defaults: { adblock: 'off' }, sites: { 'news.com': { adblock: 'standard' } } })
assert.deepEqual(by(rules, 1000)[0].condition.excludedInitiatorDomains, ['news.com'])
ok('per-site Aggressive / Standard work whatever the default is')
rules = await make({ sites: { 'news.com': { adblock: 'off' }, 'bank.com': { shields: false } } })
assert.ok(by(rules, 1000).every((x) => x.priority < 5000) && by(rules, 1000).length === 2)
assert.ok(by(rules, 10000).length === 2 && new RegExp(by(rules, 10000)[0].condition.regexFilter).test('https://bank.com/x') === false)
ok('"Allow all" keeps privacy features on; Shields down turns everything off')
assert.deepEqual(by(rules, 5000, 'modifyHeaders').find((x) => x.action.responseHeaders).condition.responseHeaders[0].values, ['*unsafe-url*', '*no-referrer-when-downgrade*'])
ok('stricter referrer policies are left alone')
const lim = withinLimits([{ action: { type: 'redirect' }, condition: {} }, { action: { type: 'redirect' }, condition: {} }, { action: { type: 'block' }, condition: {} }], { total: 9, unsafe: 1, regex: 1 })
assert.deepEqual([lim.kept.length, lim.dropped], [2, 1])
ok('Chrome rule limits are respected')

// --- cookies and scripts
await make({ sites: { 'a.com': { cookies: 'off' }, 'b.com': { cookies: 'all' }, 'c.com': { shields: false } } })
let c = cookieRules(settings)
assert.equal(c.blockThirdParty, true)
assert.deepEqual(c.rules.map((x) => [x.primaryPattern, x.secondaryPattern, x.setting]), [
  ['<all_urls>', '*://a.com/*', 'allow'], ['<all_urls>', '*://b.com/*', 'block'], ['*://b.com/*', undefined, 'block'], ['<all_urls>', '*://c.com/*', 'allow']])
await make({ defaults: { scripts: true }, sites: { 'c.com': { shields: false } } })
assert.deepEqual(scriptRules(settings).map((x) => x.setting), ['block', 'allow'])
await make({ defaults: { cookies: 'all' }, sites: { 'www.shop.com': { cookies: 'cross-site' } } })
assert.deepEqual(cookieRules(settings, () => 'shop.com').rules[1], { primaryPattern: '*://*.shop.com/*', secondaryPattern: '*://www.shop.com/*', setting: 'allow' })
ok('cookie and script rules per site')
const { twitchMatches, isBlockingId } = await imp('background/dnr.js')
const tw = async (data) => { await make(data); return twitchMatches(settings, (h) => settings.forHost(h).shields) }
assert.deepEqual(await tw({ sites: { 'www.twitch.tv': { shields: false } } }), { matches: ['*://*.twitch.tv/*'], excludeMatches: ['*://www.twitch.tv/*'] })
assert.deepEqual(await tw({ defaults: { shields: false }, sites: { 'www.twitch.tv': { shields: true } } }), { matches: ['*://www.twitch.tv/*'], excludeMatches: [] })
rules = await make({ defaults: { scripts3p: true } })
assert.ok(rules.every((x) => isBlockingId(x.id) === (x.action.type === 'block')) && rules.some((x) => x.action.type === 'block'))
ok('Twitch script per host; the counter knows which settings rules block')

// --- trackers behind another name (Firefox)
const { Uncloaker } = await import('../../extension/background/cname.js')
let lookups = 0
let clock = 0
const aliases = { 'data.shop.com': 'shop.tracker.net.', 'www.shop.com': 'www.shop.com', 'n.shop.com': '127.0.0.1' }
const un = new Uncloaker({ resolve: async (host, flags) => { lookups++; assert.deepEqual(flags, ['canonical_name']); if (!aliases[host]) throw new Error('NS_ERROR_UNKNOWN_HOST'); return { canonicalName: aliases[host] } } }, true, () => clock)
assert.equal(await un.realUrl({ url: 'https://data.shop.com/a.js?b=1' }), 'https://shop.tracker.net/a.js?b=1')
await un.realUrl({ url: 'https://data.shop.com/other' }); assert.equal(lookups, 1)
clock = 11 * 60000; await un.realUrl({ url: 'https://data.shop.com/other' }); assert.equal(lookups, 2)
for (const u of ['https://www.shop.com/', 'https://gone.shop.com/', 'https://n.shop.com/', 'https://10.0.0.1/', 'http://nas/', 'http://[::1]/']) assert.equal(await un.realUrl({ url: u }), null, u)
assert.equal(lookups, 5)
assert.deepEqual([un.usable({}), un.usable({ proxyInfo: { type: 'direct' } }), un.usable({ proxyInfo: { type: 'socks' } }), new Uncloaker(undefined).usable({})], [true, true, false, false])
const slow = new Uncloaker({ resolve: () => new Promise((resolve) => setTimeout(resolve, 3000, { canonicalName: 'late.net' })) })
const began = Date.now()
assert.deepEqual(await Promise.all([slow.realUrl({ url: 'https://a.shop.com/' }), slow.realUrl({ url: 'https://a.shop.com/' })]), [null, null])
assert.ok(Date.now() - began < 2800, `${Date.now() - began} ms`)
await new Promise((resolve) => setTimeout(resolve, 2300)); assert.equal(await slow.realUrl({ url: 'https://a.shop.com/' }), 'https://late.net/')
{
  let now = 0; let name = 'one.tracker.net'; const asked = []
  const h = new Uncloaker({ resolve: async (...a) => { asked.push(a); return { addresses: [], canonicalName: name } } }, false, () => now)
  const d = { url: 'https://m.shop.com/a.js', requestId: '7' }
  assert.equal(h.knownUrl(d), null); await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(h.knownUrl(d), 'https://one.tracker.net/a.js')
  assert.deepEqual(asked, [['m.shop.com', ['canonical_name'], d.url, '7']])
  now = 11 * 60000; name = 'two.tracker.net'
  assert.equal(h.knownUrl(d), 'https://one.tracker.net/a.js'); await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(h.knownUrl(d), 'https://two.tracker.net/a.js')
  const refuses = new Uncloaker({ resolve: () => { throw new TypeError('No matching signature') } }, false)
  assert.equal(refuses.knownUrl(d), null); await new Promise((resolve) => setTimeout(resolve, 5)); assert.equal(refuses.knownUrl(d), null)
  ok('where a request can\'t wait for DNS, the real name counts from the next one on')
}
{
  let asked = 0; const d = { url: 'https://m.shop.com/a.js' }
  const u = new Uncloaker({ resolve: async () => { asked++; return { canonicalName: 'x.net' } } })
  for (const c of ['normal', 'private', 'normal', 'private']) assert.equal(await u.realUrl(d, c), 'https://x.net/a.js')
  assert.equal(asked, 2)
  u.closed(['normal']); await u.realUrl(d, 'normal'); assert.equal(asked, 2)
  await u.realUrl(d, 'private'); assert.equal(asked, 3)
  ok('names learnt in a private window stay there, and go with it')
}
ok('a slow DNS server holds a page up for a second at most')
ok('trackers hidden behind another name: asked once, and never past a proxy')

// --- CSP nonce
const csp = (v) => addNonce([{ name: 'Content-Security-Policy', value: v }], 'N')?.[0].value ?? null
assert.equal(csp("script-src 'none'"), "script-src 'nonce-N'")
assert.equal(csp("default-src 'self'; img-src *"), "default-src 'self'; img-src *; script-src 'self' 'nonce-N'")
assert.equal(csp("script-src 'self' 'unsafe-inline'"), null)
assert.equal(csp("script-src 'nonce-x' 'unsafe-inline'"), "script-src 'nonce-x' 'unsafe-inline' 'nonce-N'")
assert.equal(csp('img-src *'), null)
ok('CSP nonce: only where needed, nothing else loosened')

// --- workers: only started from a blob: where the page's CSP lets that work
const lets = (...values) => letsBlobWorkersLoad(values.map((value) => ({ name: 'content-security-policy', value })))
assert.deepEqual([lets(), lets("img-src 'self'; frame-ancestors 'none'"), lets("script-src 'self' blob:"), lets("script-src https: blob:; worker-src blob:")], [true, true, true, true])
assert.deepEqual([
  lets("script-src 'self'"), lets("default-src 'self' 'unsafe-eval'"), lets("worker-src 'self'"), lets("script-src 'self'; worker-src blob:"), lets("script-src 'self' blob: 'strict-dynamic'"),
  lets("require-trusted-types-for 'script'"), lets('sandbox allow-scripts'), lets("script-src 'self' blob:", "default-src 'self'"), lets("script-src 'self' blob:, worker-src 'none'"), lets("script-src 'self' blob:; script-src-elem 'self'")
], Array(10).fill(false))
assert.equal(withProtection('postMessage(1); import("./x.js")', 'ours;', false), 'ours;')
assert.match(withProtection("'use strict'; import { a } from './a.js'", 'ours;', false), /^import "data:text\/javascript,ours%3B";/)
assert.equal(withProtection("import './a.js'", 'ours;', true), 'ours;')
for (const x of ['import"a"', 'import a from "a"', 'import a,{b as c}from\'a\'', 'import * as a from "a"', '/* " */import {\n a,\n b\n} from "a"', 'x=/["\']/;import{a}from"a"', 'const a = 4 / 2\nimport b from "b"']) assert.match(withProtection(x, 'ours;', false), /^import "data:/, x)
for (const x of ['// please import data from "the page"', '/* import a from "a" */', 'self.x = "import a from \'a\'"', "x='import \"a\"'", '`\nimport a from "a"\n`', 'x=/["\']/;y="import a from \'a\'"', 'x = {import: "a"}', 'a.import("b")', 'import("a")', 'import.meta.url', 'const from = 1 // import\nx = "a"']) {
  const all = withProtection(x, 'ours;', false)
  assert.equal(all, 'ours;', x)
}
{
  // A worker's file as Firefox hands it over. gone: the tab is closed, so nothing can be written
  const play = async (events, { gone = false, later = [] } = {}) => {
    const on = {}; const calls = []; const old = chrome.webRequest
    const act = (name) => (x) => { calls.push(name); if (gone && name !== 'suspend') throw new Error('Invalid state') }
    const body = Object.fromEntries(['write', 'suspend', 'resume', 'close', 'disconnect'].map((n) => [n, act(n)]))
    const event = (name) => ({ addListener: (f) => { on[name] = f } })
    chrome.webRequest = { filterResponseData: () => body, onBeforeSendHeaders: event('send'), onHeadersReceived: event('got'), onCompleted: event('done'), onErrorOccurred: event('failed') }
    let settle; const cfg = new Promise((resolve) => { settle = resolve })
    watchWorkerFiles(() => cfg)
    on.send({ requestId: 1, requestHeaders: [{ name: 'Sec-Fetch-Dest', value: 'worker' }] })
    on.got({ requestId: 1, statusCode: 200, tabId: 1, frameId: 0, documentUrl: 'https://a.com/', responseHeaders: [] })
    chrome.webRequest = old
    const send = (list) => { for (const e of list) e === 'stop' ? body.onstop() : body.ondata({ data: new Uint8Array(e) }) }
    send(events)
    settle({ shields: true, gpc: true })
    await new Promise((resolve) => setTimeout(resolve, 60))
    send(later)
    return calls.join(' ')
  }
  const lost = []; const note = (e) => lost.push(e); process.on('unhandledRejection', note)
  const big = 3 * 1024 * 1024
  assert.equal(await play([10, 'stop']), 'write write close')
  // Never let go of right after suspend(): Firefox loses the rest of some files then
  assert.equal(await play([big], { later: [10] }), 'suspend write write resume write disconnect')
  assert.equal(await play([big], { later: ['stop'] }), 'suspend write write resume close')
  assert.equal(await play([big, 'stop']), 'suspend write write close')
  await play([10, 'stop'], { gone: true }); await play([big], { gone: true, later: [10, 'stop'] })
  process.off('unhandledRejection', note); assert.deepEqual(lost, [])
  ok('a worker file is ended the way Firefox wants, also when its tab closes early')
}
{
  const started = Date.now()
  for (const x of ['/*', '`', '"\\', 'import ', 'import a from ', '=/[', '=/a', ' ', 'import{', "'"]) withProtection(x.repeat(2 * 1024 * 1024 / x.length), 'ours;', false)
  const took = Date.now() - started
  assert.ok(took < 20000, `too slow: ${took}`)
  console.log('   2 MB files made to be slow, all ten:', took, 'ms')
}
ok('workers: a CSP that forbids ours leaves them to the page, and ours comes before imports')

// --- backup, picker, messages, clean links
await settings.importData({ app: 'brave-shields-full-engine', format: 1, global: { gpc: 'no', webrtc: true, evil: 1, subscriptions: [{ url: 'http://x/' }, { url: 'https://x.com/l.txt' }] }, defaults: { adblock: 'nope' }, sites: { 'a.com': { shields: false, x: 1 }, 'bad host': { shields: false } } })
assert.deepEqual([settings.global.gpc, settings.global.webrtc, settings.global.evil, settings.global.subscriptions.length, settings.defaults.adblock, settings.sites], [true, true, undefined, 1, 'standard', { 'a.com': { shields: false } }])
await assert.rejects(settings.importData({ hello: 1 }))
const copy = settings.exportData(); await settings.importData(copy); assert.deepEqual(settings.exportData(), copy)
const hour = 3600000; const due = (listUpdateHours, ago) => listsDue({ listUpdateHours, lastListUpdate: 1e12 - ago }, 1e12)
assert.deepEqual([due(1, hour - 5000), due(1, hour / 2), due(6, 5 * hour), due(6, 6 * hour), due(24, 23 * hour), due(24, 24 * hour), due('junk', 23 * hour), due(0, hour)], [true, false, false, true, false, true, false, false])
const backup = (listUpdateHours) => settings.importData({ app: 'brave-shields-full-engine', format: 1, global: { listUpdateHours } }).then(() => settings.global.listUpdateHours)
assert.deepEqual([await backup(6), await backup(0.001), await backup('6')], [6, 24, 24])
await settings.importData(copy)
ok('list updates: on time for every choice, 24 hours otherwise')
ok('backup: round-trips, and bad values never get in')
assert.equal(pickerFilter('https://www.news.com/a', 'div.ad > a'), 'news.com##div.ad > a')
for (const s of ['+js(x)', '^script', ' ^responseheader(set-cookie)', '.a:style(color: red)', '.a:remove()', '.a/**/', '.a, .b)', 'a\nb', 'a{}', '', 5]) assert.equal(pickerFilter('https://news.com/', s), null)
assert.equal(allowed({ type: 'setGlobal' }, { url: 'https://evil.com/' }), false)
assert.equal(allowed({ type: 'setGlobal' }, { url: 'chrome-extension://id/options/options.html' }), true)
ok('web pages cannot change settings')
const clean = compileCleanRules(JSON.parse(fs.readFileSync(path.join(root, 'extension/data/clean-urls.json'), 'utf8')))
assert.equal(cleanUrl('https://www.facebook.com/x?a=1&__tn__=z', clean), 'https://www.facebook.com/x?a=1')
ok('copy clean link')
{
  const { LANGS, pickLang } = await imp('shared/lang.js')
  const dir = path.join(root, 'extension', 'ui', 'locales')
  const read = (c) => JSON.parse(fs.readFileSync(path.join(dir, `${c}.json`), 'utf8'))
  const en = read('en')
  assert.deepEqual(fs.readdirSync(dir).map((f) => f.replace('.json', '')).sort(), Object.keys(LANGS).sort())
  for (const c of Object.keys(LANGS)) {
    const text = read(c)
    assert.deepEqual(Object.keys(text), Object.keys(en), c)
    for (const [k, v] of Object.entries(text)) {
      assert.ok(v && v === v.trim() && v.includes('{n}') === en[k].includes('{n}'), `${c} ${k}`)
      for (const name of ['GitHub', 'Web3Forms', 'manifest.json', 'https://', 'uBlock Origin', 'example.com##.banner']) assert.equal(v.includes(name), en[k].includes(name), `${c} ${k} ${name}`)
      if (k.startsWith('desc')) assert.ok(v.length <= 132, `${c} ${k}: Chrome refuses longer ones`)
    }
  }
  // every text the pages and scripts ask for exists, and none is left over
  const code = ['popup', 'options', 'log', 'pages', 'background', 'ui', 'content'].flatMap((d) => fs.readdirSync(path.join(root, 'extension', d)).filter((f) => /\.(js|html)$/.test(f)).map((f) => fs.readFileSync(path.join(root, 'extension', d, f), 'utf8'))).join('\n')
  for (const [, k] of code.matchAll(/(?:data-i18n(?:-placeholder)?="|\bt\(')(\w+)/g)) assert.ok(en[k], `no text for ${k}`)
  for (const k of Object.keys(en)) assert.ok(new RegExp(`['".]${k}\\b`).test(code) || /^desc/.test(k), `unused text ${k}`)
  for (const [asked, browser, want] of [['auto', 'ar-SA', 'ar'], ['auto', 'pt-PT', 'pt-BR'], ['auto', 'zh-HK', 'zh-TW'], ['auto', 'zh', 'zh-CN'], ['auto', 'no', 'nb'], ['auto', 'sw', 'en'], ['ja', 'ar', 'ja'], ['constructor', 'de-AT', 'de'], [undefined, '', 'en']]) assert.equal(pickLang(asked, browser), want)
}
ok('every language is complete')
{
  // the background can be asked before it has loaded the settings
  const { loadText } = await imp('shared/lang.js')
  const { storage, i18n, runtime } = chrome
  const realFetch = globalThis.fetch
  chrome.storage = { local: { get: async () => ({ global: { language: 'ja' } }) } }
  chrome.i18n = { getUILanguage: () => 'en-US' }
  chrome.runtime = { getURL: (p) => p }
  try {
    globalThis.fetch = async (p) => new Response(fs.readFileSync(path.join(root, 'extension', p)))
    const { lang, t } = await loadText()
    assert.equal(lang, 'ja'); assert.equal(t('block'), 'ブロック')
    globalThis.fetch = async (p) => p.endsWith('/ja.json') ? new Response('', { status: 404 }) : new Response(fs.readFileSync(path.join(root, 'extension', p)))
    const fallback = await loadText()
    assert.equal(fallback.lang, 'en'); assert.equal(fallback.dir, 'ltr'); assert.equal(fallback.t('block'), 'Block')
  } finally {
    Object.assign(chrome, { storage, i18n, runtime }); globalThis.fetch = realFetch
  }
  const events = []
  settings.onChange((e) => { events.push(e.type) })
  await settings.importData(copy)
  assert.equal(events.at(-1), 'all')
  ok('chosen language is used right after the background wakes up, falling back to English')
}
{
  const dir = path.join(root, 'dist', 'plus-firefox-store'); const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); const self = JSON.parse(fs.readFileSync(path.join(root, 'dist', 'plus-firefox', 'manifest.json'), 'utf8'))
  assert.equal(m.browser_specific_settings.gecko.update_url, undefined); assert.equal(m.name, 'Shields Plus'); assert.equal(m.version, self.version + '.1')
  assert.deepEqual([m.permissions, m.content_security_policy, m.browser_specific_settings.gecko.id], [self.permissions, self.content_security_policy, self.browser_specific_settings.gecko.id])
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.(js|html)$/.test(f.name)).map((f) => path.join(f.parentPath, f.name))
  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8')
    assert.ok(!/api\.github\.com|releases\/(latest|download)/.test(code), f)
    for (const [, to] of code.matchAll(/(?:^|\n)\s*import[^'"\n]*['"](\.[^'"]+)['"]/g)) assert.ok(fs.existsSync(path.join(path.dirname(f), to)), `${f}: ${to}`)
  }
  assert.ok(!/id="updates"|updates\.js/.test(fs.readFileSync(path.join(dir, 'options/options.html'), 'utf8')))
  ok('store package: nothing left that updates from GitHub, same permissions')
}
{
  const dir = path.join(root, 'dist', 'plus-chromium-store'); const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8')
  const m = JSON.parse(read('manifest.json')); const self = JSON.parse(fs.readFileSync(path.join(root, 'dist', 'plus-chromium-mv3', 'manifest.json'), 'utf8'))
  assert.deepEqual([m.name, m.version, m.update_url, m.key], ['Shields Plus', self.version + '.1', undefined, undefined])
  assert.ok(m.description.length <= 132, 'the store cuts a longer description')
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter((f) => path.basename(f).toLowerCase() === 'manifest.json'), ['manifest.json'], 'the store refuses a second one')
  assert.deepEqual(m.permissions, self.permissions.filter((p) => p !== 'declarativeNetRequestFeedback'))
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.(js|html)$/.test(f.name)).map((f) => path.join(f.parentPath, f.name))
  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8')
    assert.ok(!/api\.github\.com|releases\/(latest|download)|\beval\s*\(|new Function/.test(code), f)
    assert.ok(!/<script[^>]+src="(https?:)?\/\//.test(code), f)
    for (const [, to] of code.matchAll(/(?:^|\n)\s*import[^'"\n]*['"](\.[^'"]+)['"]/g)) assert.ok(fs.existsSync(path.join(path.dirname(f), to)), `${f}: ${to}`)
  }
  for (const r of JSON.parse(read('data/resources.json'))) assert.ok(!/\beval\s*\(|new Function/.test(Buffer.from(r.content || '', 'base64').toString()), r.name)
  assert.ok(!/twitchAdblock/.test(read('options/options.html')) && !fs.existsSync(path.join(dir, 'twitch')))
  const { withPackagedScripts } = await imp('background/lists.js')
  assert.equal(withPackagedScripts('||a.com^\nb.com##+js(new, x)\nb.com#?#+js(new, x)\nb.com##.ad\nb.com#@#+js(old)', '||old.com^\r\nb.com##+js(old)'), '||a.com^\nb.com##.ad\nb.com#@#+js(old)\nb.com##+js(old)')
  ok('Chrome Web Store package: all code is in it and readable, and downloaded lists bring no scripts')
}
{
  const { crx } = await import('../crx.mjs'); const crypto = await import('node:crypto')
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); const zip = Buffer.from('PK stands for the package')
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }); const { file, id } = crx(zip, pem)
  const size = file.readUInt32LE(8); const header = file.subarray(12, 12 + size); const der = publicKey.export({ type: 'spki', format: 'der' })
  assert.equal(file.subarray(0, 4).toString() + file.readUInt32LE(4), 'Cr243'); assert.ok(file.subarray(12 + size).equals(zip) && header.includes(der))
  const sig = header.subarray(header.indexOf(der) + der.length + 3).subarray(0, 256); const data = header.subarray(-18); const len = Buffer.alloc(4); len.writeUInt32LE(18)
  assert.ok(crypto.verify('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), len, data, zip]), publicKey, sig))
  assert.match(id, /^[a-p]{32}$/); assert.equal(crx(Buffer.from('next version'), pem).id, id)
  ok('.crx files: signed, and the same key keeps the extension\'s id')
  // an update must only ever lead to the same package
  const { withUpdateUrl, updateUrl, updatesXml } = await import('../crx.mjs')
  const zlib = await import('node:zlib')
  const parts = [['a.js', 'one'.repeat(50), 8], ['manifest.json', '{"name":"x"}', 0], ['b/manifest.json', '{}', 0]].map(([name, text, method]) => {
    const raw = Buffer.from(text); const data = method ? zlib.deflateRawSync(raw) : raw; const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50); head.writeUInt16LE(method, 8)
    head.writeUInt32LE(zlib.crc32(raw), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26)
    return { name, head, file: Buffer.concat([head, Buffer.from(name), data]) }
  })
  let at = 0
  const list = Buffer.concat(parts.map(({ name, head, file }) => { const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); head.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42); at += file.length; return Buffer.concat([c, Buffer.from(name)]) }))
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(3, 8); end.writeUInt16LE(3, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16)
  const unzip = (z) => { // through its central directory, as a browser reads it
    const e = z.length - 22; const out = {}; let p = z.readUInt32LE(e + 16)
    for (let i = 0; i < z.readUInt16LE(e + 10); i++) {
      const n = z.readUInt16LE(p + 28); const o = z.readUInt32LE(p + 42); const from = o + 30 + z.readUInt16LE(o + 26); const data = z.subarray(from, from + z.readUInt32LE(p + 20))
      const text = z.readUInt16LE(p + 10) ? zlib.inflateRawSync(data) : data
      assert.deepEqual([zlib.crc32(text), text.length, ...[14, 18, 22].map((x) => z.readUInt32LE(o + x))], [z.readUInt32LE(p + 16), z.readUInt32LE(p + 24), ...[16, 20, 24].map((x) => z.readUInt32LE(p + x))])
      out[z.toString('utf8', p + 46, p + 46 + n)] = text.toString(); p += 46 + n
    }
    assert.equal(p, e); return out
  }
  const made = unzip(withUpdateUrl(Buffer.concat([...parts.map((x) => x.file), list, end]), 'https://x.example/u.xml'))
  assert.deepEqual([made['a.js'], JSON.parse(made['manifest.json']), made['b/manifest.json']], ['one'.repeat(50), { name: 'x', update_url: 'https://x.example/u.xml' }, '{}'])
  assert.ok(updateUrl('shields-plus-chromium-mv2.zip').endsWith('/main/chromium/updates-mv2.xml') && updateUrl('shields-plus-chromium-mv3.zip').endsWith('/main/chromium/updates-mv3.xml'))
  assert.match(updatesXml('9.0.0', [{ id: 'a'.repeat(32), name: 'shields-plus-chromium-mv2.crx', hash: 'f' }]), /appid="a{32}">\s+<updatecheck codebase="https:[^"]+\/v9\.0\.0\/shields-plus-chromium-mv2\.crx" version="9\.0\.0" hash_sha256="f"/)
  for (const mv of ['mv2', 'mv3']) {
    const file = path.join(root, 'chromium', `updates-${mv}.xml`)
    if (!fs.existsSync(file)) continue // written with the first release that has them
    const apps = [...fs.readFileSync(file, 'utf8').matchAll(/appid="([a-p]{32})">\s+<updatecheck codebase="([^"]+)" version="([\d.]+)"/g)]
    assert.deepEqual(apps.map(([, id, url, v]) => [id, url.endsWith(`/v${v}/shields-${id.startsWith('l') ? 'plus' : 'brave'}-chromium-${mv}.crx`)]), [['dfiiieckakffdbbfmpekpkogebcjpenn', true], ['lcjhpmhnaaneikngndeeebihehiihbmc', true]])
  }
  for (const d of fs.readdirSync(path.join(root, 'dist'))) if (/chromium/.test(d)) assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'dist', d, 'manifest.json'), 'utf8')).update_url, undefined)
  ok('.crx files: the browser finds updates, each package only its own')
}

// --- Google Search clean-up
const { googleCss } = await imp('shared/google.js')
const G = { googleAi: true, googlePaa: true, googleAiTab: true }
for (const u of ['https://www.google.com/search?q=x', 'https://www.google.co.jp/search?q=x', 'https://google.com.sa/search?q=x']) assert.ok(googleCss(u, G).includes('udm=50'), u)
for (const u of ['https://www.google.com/maps', 'https://mail.google.com/search', 'https://www.google.evil.com/search', 'https://notgoogle.com/search']) assert.equal(googleCss(u, G), '', u)
assert.equal(googleCss('https://www.google.com/search?q=x', {}), '')
assert.ok(!googleCss('https://www.google.com/search?udm=50&q=x', { googleAi: true }))
// eslint-disable-next-line no-control-regex
assert.ok(/^[\x00-\x7f]*$/.test(googleCss('https://www.google.com/search', G)) && !/overview|:contains|has-text/i.test(googleCss('https://www.google.com/search', G)))
ok('Google clean-up: only on Google Search, never based on text')

// --- promoted posts on X
const { xCss, xResources, isXHost } = await imp('shared/x.js')
for (const h of ['x.com', 'twitter.com', 'mobile.twitter.com']) assert.ok(isXHost(h), h)
for (const h of ['netflix.com', 'x.com.evil.example', 'platform.twitter.com', 'ax.com']) assert.ok(!isXHost(h), h)
assert.ok(xCss('https://x.com/home', { adblock: 'standard' }, { xAds: true }).includes('impression-pixel'))
for (const a of [['https://x.com/', { adblock: 'off' }, { xAds: true }], ['https://x.com/', { adblock: 'standard' }, { xAds: false }], ['https://a.com/', { adblock: 'standard' }, { xAds: true }]]) assert.equal(xCss(...a), '')
const call = (arg) => `try {\nprune("${arg}")\n} catch ( e ) { }`
const xr = { hide_selectors: ['.promotion', '.other'], procedural_actions: [], injected_script: call('a.promotedMetadata') + '\n' + call('keep') }
assert.equal(xResources(xr, 'https://x.com/', {}), xr)
const xoff = xResources(xr, 'https://x.com/', { xAds: false })
assert.deepEqual(xoff.hide_selectors, ['.other'])
assert.ok(!xoff.injected_script.includes('promoted') && xoff.injected_script.includes(call('keep')))
ok('X: promoted posts, and the switch lets them back')

// --- Cloudflare checks
const CF = await imp('shared/challenge.js')
const answer = (tabId, url, more) => ({ tabId, url, ip: '104.18.1.2', type: 'main_frame', statusCode: 403, responseHeaders: [{ name: 'CF-Mitigated', value: 'challenge' }, { name: 'Server', value: 'cloudflare' }], ...more })
let told = ''
const cf = new CF.Challenges((h) => { told = h })
const shown = (tabId, url, more) => { cf.onResponse(answer(tabId, url, more)); cf.onCommitted(tabId, url) }
shown(1, 'https://a.com/login'); assert.equal(told, 'a.com')
assert.ok(cf.covers(1, 0, 'https://a.com/login') && cf.covers(1, 5, 'about:blank', 'https://a.com') && cf.covers(1, 6, 'https://a.com/cdn-cgi/x') && !cf.covers(2, 0, 'https://a.com/'))
assert.ok(!cf.covers(1, 7, 'https://tracker.com/') && !cf.covers(1, 8, 'about:blank', 'https://tracker.com'), 'other sites inside the check')
shown(1, 'https://a.com/home', { statusCode: 200, responseHeaders: [] }); assert.ok(!cf.covers(1, 0, 'https://a.com/home') && cf.keepsLanguage('https://a.com/x', 'https://a.com/'))
for (const fake of [{ statusCode: 200 }, { type: 'sub_frame' }, { responseHeaders: [{ name: 'cf-mitigated', value: 'challenge' }] }, { responseHeaders: [{ name: 'server', value: 'cloudflare' }] }, { ip: '203.0.113.5' }, { ip: undefined }]) { shown(4, 'https://tracker.com/', fake); assert.ok(!cf.covers(4, 0, 'https://tracker.com/'), JSON.stringify(fake)) }
// answered, but the tab still shows the page before it
cf.onCommitted(5, 'https://news.com/'); cf.onResponse(answer(5, 'https://tracker.com/'))
assert.ok(!cf.covers(5, 3, 'https://tracker.com/ad') && !cf.covers(5, 0, 'https://news.com/'))
cf.onCommitted(5, 'https://shop.com/'); assert.ok(!cf.covers(5, 0, 'https://shop.com/') && !cf.covers(5, 3, 'https://tracker.com/ad'), 'a page without an answer of its own')
cf.onResponse(answer(7, 'https://new.com/')); cf.onCommitted(7, 'about:blank'); assert.ok(!cf.covers(7, 3, 'https://new.com/')); cf.onCommitted(7, 'https://new.com/'); assert.ok(cf.covers(7, 0, 'https://new.com/') && cf.covers(7, 3, 'about:blank', 'https://new.com'), 'in a new tab')
assert.deepEqual(['173.245.48.1', '104.16.0.0', '104.27.255.255', '104.28.0.0', '172.71.255.255', '172.72.0.0', '2606:4700::1', '2606:4701::1', '2a06:98c7::1', '2a06:98c8::1', '::ffff:104.18.1.2', '127.0.0.1', '::1', '192.168.1.1', '8.8.8.8', '11.0.0.1', '', undefined].map(CF.fromCloudflare),
  [true, true, true, false, true, false, true, false, true, false, true, true, true, true, false, false, false, false])
// VPNs with made-up addresses, and networks with only IPv6
assert.deepEqual(['198.18.0.5', '198.20.0.1', '100.64.1.1', '100.128.0.1', '64:ff9b::6810:101', '64:ff9b::104.16.1.1', '64:ff9b::808:808', '172.32.0.1'].map(CF.fromCloudflare),
  [true, false, true, false, true, true, false, false])
assert.ok(cf.covers(3, 4, 'https://challenges.cloudflare.com/x') && cf.covers(3, 5, 'about:blank', 'https://challenges.cloudflare.com') && !cf.covers(3, 0, 'https://b.com/'))
for (const u of ['https://challenges.cloudflare.com.evil.example/', 'https://cloudflare.com/', 'https://xchallenges.cloudflare.com/', '']) assert.ok(!CF.isChallengeHost(u), u)
assert.deepEqual([['en-US', 'en'], ['ar-SA', 'ar', 'en-US', 'en'], ['en-US'], ['ar']].map(CF.nativeAcceptLanguage), ['en-US,en;q=0.9', 'ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7', 'en-US,en;q=0.9', 'ar'])
ok('Cloudflare checks see the real browser, nothing else does')

// --- telling Firefox from a Chromium that has `browser` too
for (const f of fs.readdirSync(path.join(root, 'extension'), { recursive: true }).filter((f) => /^(background|content|options|popup|shared|ui)[\\/].*\.js$/.test(f) && !/firefox\.js$/.test(f))) assert.ok(!fs.readFileSync(path.join(root, 'extension', f), 'utf8').includes('typeof browser'), `${f}: use shared/firefox.js`)
const isFirefox = async (b, n) => { globalThis.browser = b; try { return (await import(pathToFileURL(path.join(root, 'extension/shared/firefox.js')).href + '?' + n)).FIREFOX } finally { delete globalThis.browser } }
assert.deepEqual([await isFirefox({ runtime: {} }, 1), await isFirefox({ runtime: { getBrowserInfo () {} } }, 2)], [false, true])
ok('Chromium with a `browser` object is not taken for Firefox')

// --- forget me when I close this site
const { Forget, GRACE } = await imp('background/forget.js')
async function forgetful (choices) {
  let clock = 1e6; let tabs = []; let stored = {}; const cleared = []
  const env = { now: () => clock, tabs: async () => tabs.map((t) => ({ next: '', ...t })), load: async () => JSON.parse(JSON.stringify(stored)), save: async (v) => { stored = JSON.parse(JSON.stringify(v)) }, wake () {}, clear: async (h) => { cleared.push(h) } }; const renewed = []
  const config = { sites: { ...choices }, async setSite (h, p) { if (p.forget) config.sites[h] = p; else delete config.sites[h] } }
  const make = () => { const f = new Forget(config, env); f.etld1 = (u) => { const p = new URL(u).hostname.split('.'); return p.length > 1 ? p.slice(-2).join('.') : '' }; f.cleared = (x) => { renewed.push(x) }; return f }
  const w = { f: make(), cleared, renewed, stored: () => stored, config, wait: (ms) => { clock += ms }, restart () { w.f = make() },
    async go (id, url) { tabs = [...tabs.filter((t) => t.id !== id), { id, url }]; await w.f.navigated(id, url) },
    async close (id) { tabs = tabs.filter((t) => t.id !== id); await w.f.check({ closed: id }) }, quit () { tabs = []; w.restart() } }
  return w
}
let fw = await forgetful({ 'a.com': { forget: true } })
await fw.go(1, 'https://www.a.com/'); await fw.go(1, 'https://www.a.com/'); await fw.go(1, 'https://app.a.com/x'); fw.wait(1e6); await fw.f.check()
assert.equal(fw.cleared.length, 0, 'reloads and other pages of the site keep it')
await fw.go(2, 'https://a.com/'); await fw.close(1); assert.equal(fw.cleared.length, 0, 'another tab is still there')
await fw.close(2); assert.deepEqual([fw.cleared, fw.renewed], [[['a.com', 'www.a.com', 'app.a.com'].flatMap((h) => ['https://' + h, 'http://' + h])], ['a.com']])
fw = await forgetful({ 'a.com': { forget: true } })
await fw.go(1, 'https://a.com:8443/x'); for (let i = 0; i < 600; i++) await fw.f.visited(`https://s${i}.a.com/`)
fw.stored()['a.com'].hosts.push('old.a.com'); fw.restart(); await fw.close(1)
assert.ok(fw.cleared.length === 3 && ['https://a.com:8443', 'https://s599.a.com', 'http://old.a.com'].every((o) => fw.cleared.flat().includes(o)), 'other ports, many subdomains, and what an older version noted')
fw = await forgetful({ 'a.com': { forget: true } })
await fw.go(1, 'https://a.com/'); await fw.go(1, 'chrome://newtab/'); await fw.f.check(); assert.equal(fw.cleared.length, 0, 'not at once')
fw.wait(GRACE); await fw.f.check(); assert.equal(fw.cleared.length, 1, 'left for good')
fw = await forgetful({ 'a.com': { forget: true } })
await fw.go(1, 'https://a.com/login'); await fw.go(1, 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1'); await fw.go(5, 'https://z.com/'); fw.wait(1e6); fw.restart(); await fw.close(5)
assert.equal(fw.cleared.length, 0, 'signing in, even after the worker restarted')
await fw.go(1, 'https://a.com/done'); fw.wait(1e6); await fw.f.check(); assert.equal(fw.cleared.length, 0, 'signed in')
await fw.go(1, 'https://accounts.google.com/'); fw.wait(1e6); await fw.close(1); assert.equal(fw.cleared.length, 1, 'gave up on signing in')
fw = await forgetful({ 'a.com': { forget: true } })
await fw.go(1, 'https://a.com/'); await fw.go(1, 'https://b.com/?openid.mode=1'); fw.wait(31 * 60000); await fw.f.check(); assert.equal(fw.cleared.length, 1, 'a page that only looks like signing in cannot hold it forever')
fw = await forgetful({ 'a.com': { forget: true } })
await fw.go(1, 'https://a.com/'); fw.quit(); await fw.f.start(); assert.equal(fw.cleared.length, 1, 'browser closed')
fw = await forgetful({ 'www.a.com': { forget: true } })
assert.deepEqual([fw.f.sites(), fw.f.has('https://shop.a.com/'), fw.f.has('https://b.com/')], [['a.com'], true, false])
await fw.f.set('https://www.a.com/page', false); assert.deepEqual(fw.f.sites(), [])
assert.deepEqual([(await fw.f.set('shop.b.com', true)).site, (await fw.f.set('not a site', true)).ok, (await fw.f.set('', true)).ok], ['b.com', false, false])
await fw.go(1, 'https://c.com/'); await fw.close(1); assert.equal(fw.cleared.length, 0, 'sites that were not chosen are left alone')
ok('forget me: only chosen sites, only once closed, never halfway through signing in')

// --- updates
const { setByPage } = await imp('shared/language.js')
assert.deepEqual([['xmlhttprequest', 'ar'], ['xmlhttprequest', 'ar-SA'], ['xmlhttprequest', 'ar-SA,ar;q=0.9,en;q=0.8'], ['xmlhttprequest', 'ar-SA,en;q=0.5'], ['image', 'ar']].map(([t, v]) => setByPage(t, v, ['ar-SA', 'en'])), [true, true, false, false, false])
ok('a language the page chose for its own request is recognized')
const U = await imp('shared/updater.js')
const { PACKAGE } = await imp('shared/package.js')
assert.equal(PACKAGE, 'plus-chromium-mv3')
assert.deepEqual([['0.6.0', '0.5.9'], ['v1.0.0', '0.9.9'], ['0.10.0', '0.9.0'], ['0.5.0', '0.5.0'], ['0.4.0', '0.5.0'], ['junk', '0.1.0']].map((x) => U.newer(...x)), [true, true, true, false, false, false])
const base = 'https://github.com/ksa402/brave-shields-full-engine/releases/download/v9.0.0/'
const rel = (o = {}) => ({ tag_name: 'v9.0.0', assets: [{ name: 'shields-plus-chromium-mv3.zip', browser_download_url: base + 'x.zip', ...o }] })
assert.equal(U.pickRelease(rel()).version, '9.0.0')
for (const o of [{ name: 'shields-brave-chromium-mv3.zip' }, { browser_download_url: 'https://evil.example/x.zip' }]) assert.equal(U.pickRelease(rel(o)), null)
assert.equal(U.pickRelease({ ...rel(), prerelease: true }), null)
assert.equal(U.pickRelease(rel({ name: 'shields-plus-firefox.zip' }), 'plus-firefox'), null)
assert.equal(U.pickRelease(rel({ name: 'shields-plus-firefox.xpi' }), 'plus-firefox').name, 'shields-plus-firefox.xpi')
for (const e of ['plus', 'brave']) for (const { updates } of Object.values(JSON.parse(fs.readFileSync(path.join(root, `firefox/updates-${e}.json`), 'utf8')).addons)) for (const u of updates) assert.ok(u.update_link.endsWith(`/v${u.version}/shields-${e}-firefox.xpi`) && /^sha256:[0-9a-f]{64}$/.test(u.update_hash))
assert.equal(U.pickRelease(rel(), undefined, true), null, 'no .crx file yet')
assert.equal(U.pickRelease(rel({ name: 'shields-plus-chromium-mv3.crx' }), undefined, true).name, 'shields-plus-chromium-mv3.crx')
const realFetch = globalThis.fetch
// without GitHub's API
const gh = 'https://github.com/ksa402/brave-shields-full-engine/releases/'
const pages = (at, file) => { globalThis.fetch = async (url) => url.endsWith('/latest') ? { ok: true, status: 200, url: at } : { ok: file === 200, status: file, url } }
pages(gh + 'tag/v9.0.0', 200); const plain = await U.findRelease('plus-chromium-mv2')
assert.deepEqual([plain.version, plain.url, plain.page], ['9.0.0', gh + 'download/v9.0.0/shields-plus-chromium-mv2.zip', gh + 'tag/v9.0.0'])
pages(gh + 'tag/v9.0.0', 404); assert.equal(await U.findRelease('plus-firefox'), null)
for (const at of ['https://evil.example/releases/tag/v9.0.0', gh + 'tag/v9.0.0/x', gh]) { pages(at, 200); await assert.rejects(U.findRelease()) }
globalThis.fetch = realFetch
ok('updates: only from our releases, right package, never a prerelease')

// --- reports
const { cleanAddress, reportUrl, browserName } = await imp('popup/report.js')
assert.equal(cleanAddress('https://user:pw@a.com/p/x?token=SECRET#me'), 'https://a.com/p/x')
assert.equal(cleanAddress('chrome://settings/'), '')
const ru = new URL(reportUrl({ address: 'https://a.com/p', kind: 'popup', settings: { shields: true, adblock: 'standard' }, version: '0.6.0', ua: 'Mozilla/5.0 Chrome/158.0.0.0 Safari/537.36 Edg/159.0.1' }))
assert.equal(ru.origin + ru.pathname, 'https://github.com/ksa402/brave-shields-full-engine/issues/new')
assert.deepEqual(['template', 'title', 'url', 'kind', 'package', 'browser'].map((k) => ru.searchParams.get(k)), ['site_breakage.yml', '[Site] a.com: Popup or popunder got through', 'https://a.com/p', 'Popup or popunder got through', 'plus-chromium-mv3 v0.6.0', 'Edge 159.0.1'])
const form = fs.readFileSync(path.join(root, '.github/ISSUE_TEMPLATE/site_breakage.yml'), 'utf8')
for (const k of ['url', 'kind', 'settings', 'package', 'browser']) assert.ok(form.includes('id: ' + k), k)
assert.equal(browserName('Mozilla/5.0 (X11) Gecko/20100101 Firefox/162.0'), 'Firefox 162.0')
const { sendReport, canSend } = await imp('popup/report.js')
assert.equal(canSend(''), false)
let sent
globalThis.fetch = async (url, o) => { sent = { url, body: JSON.parse(o.body) }; return new Response('{"success":true}') }
await sendReport({ address: 'https://a.com/p', kind: 'ad', text: ' hi ', settings: { shields: true }, version: '1', ua: '' }, 'KEY')
assert.equal(sent.url, 'https://api.web3forms.com/submit')
assert.deepEqual([sent.body.access_key, sent.body.address, sent.body.details], ['KEY', 'https://a.com/p', 'hi'])
globalThis.fetch = async () => new Response('{"success":false,"message":"no"}', { status: 429 })
await assert.rejects(sendReport({ address: 'https://a.com/p', kind: 'ad', settings: {}, version: '1', ua: '' }, 'KEY'), /no/)
globalThis.fetch = realFetch
for (const f of ['options/options.html', 'popup/popup.html']) {
  const ids = [...fs.readFileSync(path.join(root, 'extension', f), 'utf8').matchAll(/ id="([^"]+)"/g)].map((m) => m[1])
  assert.equal(new Set(ids).size, ids.length, f + ' has a repeated id')
}
ok('reports: query strings left out, every field exists in the issue form')

// --- packaged scriptlets cover what Brave's engine asks for
const wasm = await imp('engine/shields_engine.js')
wasm.initSync({ module: fs.readFileSync(path.join(mv3, 'engine/shields_engine_bg.wasm')) })
const d = new wasm.EngineBuilder()
const listText = fs.readFileSync(path.join(root, 'extension/data/lists/default.txt'), 'utf8')
d.add_list(listText, 1)
const s = wasm.Shields.deserialize(d.build(), new wasm.EngineBuilder().build())
const { markTrusted, PLUS_RULES } = await imp('background/engine.js')
const marked = markTrusted(fs.readFileSync(path.join(root, 'extension/data/resources.json'), 'utf8'))
s.use_resources(marked)
const hosts = new Set([...listText.matchAll(/^([a-z0-9.-]+\.[a-z]+)(?:,[^#]*)?##\+js\(/gm)].map((m) => m[1]))
let asked = 0; let covered = 0; const lost = new Set()
for (const h of hosts) {
  const script = JSON.parse(s.url_cosmetic_resources(`https://${h}/`, false)).injected_script
  const want = (script.match(/^\} catch \( e \) \{ \}$/gm) || []).length
  const got = [...scriptletCalls(script).values()].reduce((a, x) => a + x.length, 0)
  asked += want; covered += Math.min(got, want)
  if (got < want) lost.add(h)
}
console.log(`   scriptlet calls on ${hosts.size} sites: ${covered}/${asked} covered, incomplete: ${[...lost].slice(0, 8).join(' ')}`)
assert.ok(asked > 1000 && covered / asked > 0.98)
assert.ok(Object.values(SCRIPTLETS).every((f) => typeof f === 'function'))
ok('scriptlets packaged for Chrome')
{
  // YouTube's message to ad blockers: hidden in standard mode, on YouTube only
  const { safeActions } = await imp('shared/safe-css.js'); const { slowPattern } = await imp('background/popups.js')
  const list = new wasm.EngineBuilder(); list.add_list(PLUS_RULES, 0)
  const shields = new wasm.Shields(new wasm.EngineBuilder(), list)
  const rules = (url) => safeActions(JSON.parse(shields.url_cosmetic_resources(url, false)).procedural_actions, slowPattern)
  assert.equal(rules('https://www.youtube.com/watch?v=x').length, 1)
  assert.equal(rules('https://example.com/').length, 0)
  const hidden = (url) => JSON.parse(shields.url_cosmetic_resources(url, false)).force_hide_selectors
  assert.deepEqual(hidden('https://www.youtube.com/'), ['ytd-rich-item-renderer:has(ytd-ad-slot-renderer)'])
  assert.deepEqual(hidden('https://m.youtube.com/'), ['ytm-rich-item-renderer:has(ad-slot-renderer)'])
  assert.deepEqual(hidden('https://example.com/'), [])
  ok("YouTube's interruptions message and home page ads")
}
// --- hostile filter lists
{
  const { safeActions: actions, safeSelector, safeSelectors, loadsSomething } = await imp('shared/safe-css.js')
  const { slowPattern: slow } = await imp('background/popups.js')
  const safeActions = (l) => actions(l, slow)
  const page = (rules, mask) => {
    const list = new wasm.EngineBuilder(); list.add_list(rules, mask)
    const shields = new wasm.Shields(new wasm.EngineBuilder(), list); shields.use_resources(marked)
    return JSON.parse(shields.url_cosmetic_resources('https://bank.example/', true))
  }
  for (const rule of ['##x{}input{background:url(https://evil.example/1)}y', '##.a{color:red}/*', '##.a:is(/* (*/ ) x{} input[value^="a"]{background:url(https://evil.example/1)} y', '##input:style(background:url(https://evil.example/1))', '##input:style(background:\\75rl(https://evil.example/1))', '##.a:style(color:red} input{background:red)', '##.a:style(background:image-set("https://evil.example/1" 1x))', '##.a:style(background:src("https://evil.example/1"))', '##.a:style(background:image("https://evil.example/1"))', '##.a:style(background:cross-fade("https://evil.example/1", red, 50%))']) {
    const r = page('bank.example' + rule, 1)
    assert.ok(!/evil|\{color|\} input/.test(JSON.stringify([safeSelectors(r.hide_selectors), safeSelectors(r.force_hide_selectors), safeActions(r.procedural_actions)])), rule)
  }
  const ok1 = page('bank.example##.ad\nbank.example##.b:style(color: red)\nbank.example##.c:has-text(Ad)', 0)
  assert.ok(JSON.stringify(ok1).includes('.ad') && safeActions(ok1.procedural_actions).length === 2, 'ordinary rules still work')
  assert.equal(safeActions(page('bank.example##.c:has-text(/^(a+)+$/)\nbank.example##.d:has-text(/^Ad[0-9]+$/)', 0).procedural_actions).length, 1, 'a slow expression')
  for (const x of ['.a', '#a > b:has(> i[title="}{/*"])', 'a[href^="https://x.y/url("]', '.w-1\\/2', ':is(.a, .b):not([x])']) assert.ok(safeSelector(x), x)
  for (const x of ['a{}', 'a/**/b', 'a[x', 'a)', 'a"b', "a'", 'a\\', 'a<b', 'a[x="1\n"]', 'a;b', ':foo(url(x))', ':foo(\\75 rl(x))', null]) assert.ok(!safeSelector(x), String(x))
  assert.deepEqual(['a{b:url(x)}', 'a{b:\\75 rl(x)}', '@import "x"', 'a{b:image-set("x" 1x)}', 'a{content:"url(x)"}', '.a{display:none !important}', 'a{b:u\\rl(x)}', 'a{b:u\\72\r\nl(x)}', 'a{b:u\\72\nl(x)}', 'a{b:\\src("x")}', '/* " */a{b:url(x)}/* " */', 'a{content:"'].map(loadsSomething), [true, true, true, true, false, false, true, true, true, true, true, true])
  const { TWITCH_SDA_CSS } = await imp('shared/twitch.js')
  const { googleCss, GOOGLE_OPTIONS } = await imp('shared/google.js'); const { xCss } = await imp('shared/x.js')
  const sheets = [TWITCH_SDA_CSS, googleCss('https://www.google.com/search?q=a', Object.fromEntries(GOOGLE_OPTIONS.map((k) => [k, true]))), xCss('https://x.com/', { adblock: 'standard' }, { xAds: true })]
  assert.deepEqual(sheets.map((x) => x.length > 0 && !loadsSomething(x)), [true, true, true])
  const template = { name: 'x.js', aliases: [], kind: { mime: 'application/javascript' }, content: btoa('f("{{1}}")') }
  assert.deepEqual(JSON.parse(markTrusted(JSON.stringify([template, { ...template, content: btoa('f()') }]))).map((x) => x.permission), [1, undefined])
  const trusted = 'bank.example##+js(trusted-set-cookie, a, b)'
  assert.ok(!page(trusted, 0).injected_script.includes('trustedSetCookie("a"') && page(trusted, 1).injected_script.includes('trustedSetCookie("a"'))
  for (const [rule, call] of [['trusted-create-html, body, <img src=x onerror=alert(1)>', 'trustedCreateHTML("body"'], ['trusted_types', 'setTrustedTypes('], ['rpnt, script, a, b', 'trustedReplaceNodeText("script"'], ['replace-node-text, script, a, b', 'trustedReplaceNodeText("script"']]) {
    assert.ok(!page(`bank.example##+js(${rule})`, 0).injected_script.includes(call), rule)
    assert.ok(page(`bank.example##+js(${rule})`, 1).injected_script.includes(call.split('(')[1]), rule + ' (control)')
  }
  const { StandIns, standInKey } = await imp('background/standins.js')
  const st = new StandIns(); const noop = { name: 'a b.js', kind: { mime: 'application/javascript' }, content: 'eA==' }; st.load([noop, { name: 'x', kind: { mime: 'text/plain' }, content: 'eQ==' }], ['a b.js'])
  const getURL = chrome.runtime.getURL; chrome.runtime.getURL = (p) => 'chrome-extension://me/' + p
  const own = st.address(standInKey(noop), 'script')
  assert.deepEqual([own, st.address(standInKey(noop), 'xmlhttprequest'), st.address('data:text/plain,other', 'script')], ['chrome-extension://me/redirects/a_b.js?' + st.secret, standInKey(noop), 'data:text/plain,other'])
  assert.deepEqual([own, own.slice(0, -1), 'chrome-extension://me/redirects/a_b.js'].map((url) => st.refuses({ url, type: 'script', initiator: 'https://x.com' })), [false, true, true])
  assert.deepEqual([
    ['main_frame', 'https://x.com'],
    ['sub_frame', 'https://x.com'],
    ['sub_frame', 'null'],
    ['sub_frame', undefined],
    ['script', 'chrome-extension://me'],
    ['script', 'chrome-extension://me2']
  ].map(([type, initiator]) => st.refuses({ url: 'chrome-extension://me/pages/https.html', type, initiator })), [false, true, true, true, false, true])
  assert.equal(st.refuses({ url: 'moz-extension://me/pages/https.js', type: 'script', originUrl: 'moz-extension://me/pages/https.html' }), false)
  assert.equal(st.refuses({ url: 'moz-extension://me/pages/https.html', type: 'sub_frame', originUrl: 'https://x.com/frame' }), true)
  chrome.runtime.getURL = getURL
  for (const p of ['plus-chromium-mv2', 'brave-chromium-mv2', 'plus-firefox', 'brave-firefox']) {
    const dir = path.join(root, 'dist', p); const files = fs.readdirSync(path.join(dir, 'redirects'))
    assert.ok(files.length > 40 && files.length < 100 && files.length === JSON.parse(fs.readFileSync(path.join(dir, 'data/standins.json'), 'utf8')).length && files.includes('noop.js'), p)
    assert.ok(!files.some((f) => /^trusted|vaft/.test(f)), p)
    if (p.endsWith('firefox')) for (const f of files) assert.ok(!/\.(inner|outer)HTML\s*=|insertAdjacentHTML|\beval\s*\(/.test(fs.readFileSync(path.join(dir, 'redirects', f), 'utf8')), f)
  }
  ok('stand-ins open only with the secret, and only the needed ones are packaged')
  const { downloadList } = await imp('background/lists.js')
  const fetched = []; const keep = globalThis.fetch
  globalThis.fetch = async (u) => { fetched.push(String(u)); return new Response('[Adblock Plus 2.0]\n! Title: x\n!#include http://[bad\n!#include list.txt\n!#include https://other.example/a.txt\n' + Array.from({ length: 300 }, (_, i) => `!#include part${i}.txt`).join('\n') + '\n||ads.example^\n') }
  try { await downloadList('https://lists.example/list.txt') } finally { globalThis.fetch = keep }
  globalThis.fetch = async () => { const r = new Response('[Adblock Plus 2.0]\n||a.example^\n'); Object.defineProperty(r, 'url', { value: 'http://lists.example/list.txt' }); return r }
  try { await assert.rejects(downloadList('https://lists.example/list.txt'), /unencrypted/) } finally { globalThis.fetch = keep }
  // a body that never ends
  let sent = 0
  globalThis.fetch = async () => new Response(new ReadableStream({ pull (c) { sent++; c.enqueue(new Uint8Array(1 << 20).fill(33)) } }))
  try { await assert.rejects(downloadList('https://lists.example/list.txt'), /too large/) } finally { globalThis.fetch = keep }
  assert.ok(sent < 40, String(sent))
  assert.ok(fetched.length > 10 && fetched.length <= 51 && new Set(fetched).size === fetched.length && fetched.every((u) => u.startsWith('https://lists.example/')), String(fetched.length))
  const { safeCsp } = await imp('shared/safe-csp.js')
  assert.deepEqual(["default-src 'self'; Report-URI https://evil.example/x", "img-src 'none', script-src 'self'; report-to x", 'report-uri https://evil.example/x', ''].map(safeCsp), ["default-src 'self'", "img-src 'none', script-src 'self'", '', ''])
  const { convertFilterList } = await import(pathToFileURL(path.join(root, 'extension/background/abp-to-dnr.js')).href)
  assert.ok(!JSON.stringify(convertFilterList("||bank.example^$csp=default-src 'self'; report-uri https://evil.example/x\n||b.example^$csp=report-uri https://evil.example/x\n")).includes('evil'))
  const { slowPattern, withoutSlowRules, PopupBlocker } = await imp('background/popups.js')
  for (const p of ['(a|a){25}x', '(?:a|a){30}$', '((a|a){9}){9}', '(a|a)'.repeat(20), '(a+)+$', '(a*)*', '(?:a|aa)+$', '([a-z]+)*x', '((a+)b?)+', '(a{1,})+', 'a*'.repeat(13)]) assert.ok(slowPattern(p), p)
  for (const p of ['(a?){24}a{24}', 'a?'.repeat(24) + 'a{24}', '(a)\\1', '(x{1000}){1000}y?'.repeat(1) + '(a|b?){40}']) assert.ok(slowPattern(p), p)
  for (const p of ['^https?:\\/\\/[a-z]{8,15}\\.com\\/', '\\/(ads|pop)\\/', '^(www|m)\\.(ads|pop|click)[0-9]{1,3}\\.(com|net)\\/', '([0-9]{1,3}\\.){3}', '[(a+)+]x', '(abc)+', 'a.*b.*c']) assert.ok(!slowPattern(p), p)
  const ordinary = '||ads.example^$popup\n/^https?:\\/\\/[a-z]{8,15}\\.com\\//$popup,third-party\n@@||good.example^$popup'
  assert.equal(withoutSlowRules(ordinary + '\n/^(a+)+$/$popup\n@@/(a|aa)+$/$popup,domain=x.com\n' + 'a*'.repeat(12) + '$popup'), ordinary)
  // no single one is slow, all together are
  const many = Array.from({ length: 200 }, (_, i) => `/a.*b.*c${i}/$popup`).join('\n')
  assert.ok(withoutSlowRules(many).split('\n').filter(Boolean).length < 20)
  // whatever a page puts in its address, checking it is quick
  const { PopupFilters } = await imp('background/popups.js'); const { QueryFilter } = await imp('background/queryfilter.js'); const { Debouncer } = await imp('background/debounce.js')
  const pf = new PopupFilters(); pf.addList('||*a*a*a*a*b^$popup\n*/x*/x*/x*/y$popup\n||ads.example^$popup\n|https://a.example/*pop|$popup')
  assert.deepEqual(['https://ads.example/', 'https://x.ads.example:8/', 'https://xads.example/', 'https://z.example/?ads.example', 'https://a.example/1pop', 'https://a.example/pop1'].map((x) => pf.matches(x, 'https://b.example/', true)), [true, true, false, false, true, false])
  const qf = new QueryFilter([{ include: ['*://*.x.example/*a*a*a*a*b*'], exclude: [], params: ['t'] }], () => false)
  const deb = new Debouncer([{ include: ['*://*.x.example/*'], exclude: [], action: 'regex-path', param: '^/(.*)/(.*)/(.*)/z$', prepend_scheme: 'https' }], () => 'x')
  const began = Date.now()
  pf.matches('https://' + 'a'.repeat(1e6), 'https://b.example/', true); pf.matches('https://a.example/' + '/x'.repeat(5e5), 'https://b.example/', true)
  qf.maybeApply({ url: 'https://w.x.example/' + 'a'.repeat(1e6) + '?t=1', method: 'GET' }); deb.debounce('https://w.x.example/' + '/'.repeat(1e6))
  assert.ok(Date.now() - began < 5000, `${Date.now() - began} ms`)
  const pb = new PopupBlocker({}); pb.recordGesture(1, { href: 'javascript:alert(1)' }); assert.equal(pb.recentGesture(1).href, null)
  ok('$csp cannot report, slow popup patterns are refused')
  ok('a list can neither load anything through CSS nor use privileged scriptlets')
}

// --- which page a request or a frame belongs to
{
  const { Tabs, pageOf, mayUseHttp, authority, shownUrl } = await imp('background/frames.js')
  const t = new Tabs((u) => new URL(u).hostname.split('.').slice(-2).join('.'))
  t.asked(1, 'https://a.com/', 'r1'); t.committed(1, 'https://a.com/')
  const asks = (initiator, frameId = 0) => t.topOf({ tabId: 1, frameId, initiator })
  t.asked(1, 'https://off.example/204', 'r2').stats.redirects++
  assert.deepEqual([asks('https://a.com'), asks('https://off.example', 4), asks('https://off.example')], ['https://a.com/', 'https://a.com/', 'https://off.example/204'], 'asked for, not shown')
  t.committed(1, 'https://off.example/204'); assert.deepEqual([t.get(1).host, t.get(1).stats.redirects, asks('https://a.com')], ['off.example', 1, 'https://off.example/204'])
  t.committed(1, 'about:blank'); assert.equal(t.get(1).url, '')
  assert.deepEqual([
    { frameId: 0, url: 'https://a.com/x' }, { frameId: 0, url: 'about:blank', origin: 'https://a.com', tabUrl: '' }, { frameId: 0, url: 'about:blank', origin: 'null' },
    { frameId: 3, url: 'https://t.com/', origin: 'https://t.com', tabUrl: 'https://a.com/x' }, { frameId: 3, url: 'about:blank', origin: 'https://t.com', tabUrl: 'https://a.com/x' },
    { frameId: 3, url: 'blob:https://a.com/1', origin: 'https://a.com', tabUrl: 'https://a.com/x' }, { frameId: 3, url: 'data:text/html,x', origin: 'null', tabUrl: 'https://a.com/x' }
  ].map(pageOf), [{ top: 'https://a.com/x', url: 'https://a.com/x' }, { top: 'https://a.com/', url: 'https://a.com/' }, null, { top: 'https://a.com/x', url: 'https://t.com/' }, { top: 'https://a.com/x', url: 'https://t.com/' }, { top: 'https://a.com/x', url: 'https://a.com/x' }, { top: 'https://a.com/x', url: 'https://a.com/x' }])
  const m = new Map([['a.com', 'auto'], ['b.com', 'user'], ['c.com:81', 'auto']])
  assert.deepEqual([['a.com', 'standard'], ['a.com', 'strict'], ['b.com', 'strict'], [authority('http://c.com/'), 'standard'], [authority('http://c.com:81/'), 'standard']].map(([h, mode]) => mayUseHttp(m, h, mode)), [true, false, true, false, true])
  const getURL = chrome.runtime.getURL; chrome.runtime.getURL = (p) => 'chrome-extension://me/' + p
  assert.deepEqual(['chrome-extension://me/pages/https.html?url=http%3A%2F%2Fa.com%2F', 'https://a.com/', 'chrome://settings/', undefined].map(shownUrl), ['http://a.com/', 'https://a.com/', '', ''])
  chrome.runtime.getURL = getURL
  ok('a tab belongs to the page it shows, not to one it asked for')

  const { Tokens, contextOf } = await imp('background/tokens.js')
  let kept = null
  const env = { load: async () => kept && JSON.parse(JSON.stringify(kept)), save: async (x) => { kept = x } }
  const k = new Tokens(env); const of = async (tokens, ...x) => (await tokens.for(...x)).token.join()
  const a = await of(k, 'a.com'); const p = await of(k, 'a.com', 'private')
  assert.ok(a !== p && a !== await of(k, 'b.com') && a === await of(k, 'a.com') && a === await of(new Tokens(env), 'a.com'), 'per site and kind of window, also after the worker restarts')
  const secrets = await k.for('a.com'); assert.ok(secrets.token.length === 4 && new Set([secrets.word, secrets.hook]).size === 2)
  await k.closed(['normal', 'private']); assert.equal(await of(k, 'a.com', 'private'), p)
  await k.closed(['normal']); assert.notEqual(await of(k, 'a.com', 'private'), p); assert.equal(await of(k, 'a.com'), a)
  await k.renew('a.com'); assert.notEqual(await of(k, 'a.com'), a)
  assert.deepEqual([{ incognito: true }, { incognito: false }, undefined].map(contextOf), ['private', 'normal', 'normal'])
  const { pickerFilter } = await imp('background/messages.js')
  assert.deepEqual(['https://www.a.com/', 'https://my_x.a.com/', 'https://~x.evil.example/', 'https://bank.example,x.evil.example/', 'https://1.2.3.4/'].map((u) => pickerFilter(u, '.b')), ['a.com##.b', 'my_x.a.com##.b', null, null, '1.2.3.4##.b'])
  ok('fingerprint tokens: not shared with private windows, new after "forget me"')
}

{
  const { settingsRules } = await imp('background/dnr.js')
  const { convertFilterList: convert } = await imp('background/abp-to-dnr.js')
  const defaults = { shields: true, adblock: 'standard', https: 'standard', fingerprinting: 'standard' }
  const make = (sites, httpAllowed) => settingsRules({ settings: { global: {}, defaults, sites, forHost: (h) => ({ ...defaults, ...sites[h] }) }, httpsExceptions: ['old.example'], httpAllowed, ownId: 'me' })
  // the rule with the highest priority that fits a page
  const upgraded = (rules, url) => {
    const { hostname } = new URL(url); const inside = (l) => l.some((d) => hostname === d || hostname.endsWith('.' + d))
    const fits = rules.filter(({ condition: c }) => (!c.requestDomains || inside(c.requestDomains)) && !inside(c.excludedRequestDomains || []) && !c.initiatorDomains && (c.resourceTypes || []).includes('main_frame') &&
      (!c.regexFilter || new RegExp(c.regexFilter).test(url)) && (!c.urlFilter || url.startsWith(c.urlFilter.slice(1))))
    return fits.sort((x, y) => y.priority - x.priority)[0]?.action.type === 'upgradeScheme'
  }
  const rules = make({ 'off.example': { https: 'off' }, 'bank.a.example': { https: 'strict' } }, ['a.example', 'deep.a.example', 'p.example:8080'])
  assert.deepEqual(['a.example/', 'a.example/x.a.example/', 'bank.a.example/', 'deep.a.example/', 'x.deep.a.example/', 'a.example:81/', 'p.example/', 'p.example:8080/', 'p.example:81/', 'old.example/', 'www.old.example/', 'off.example/', 'off.example:81/', 'www.off.example/', 'b.example/', '192.168.1.1/'].map((u) => upgraded(rules, 'http://' + u)),
    [false, false, true, false, true, true, true, false, true, false, true, false, false, true, true, false])
  const mine = rules.filter((r) => r.condition.initiatorDomains?.includes('me')).sort((x, y) => y.priority - x.priority)
  assert.deepEqual([mine[0].action.type, mine[0].condition.urlFilter, mine[1].action.type], ['block', '|http://', 'allow'], 'own downloads never use HTTP')
  ok('an HTTP exception is for one host and port, not for its subdomains')

  const list = (t) => convert(t).rules
  assert.deepEqual(list('||t.example^\n@@||t.example^$script,redirect-rule=noopjs,domain=a.com\n@@||t.example^$redirect=noopjs').map((r) => r.action.type), ['block'], 'cancelling a stand-in unblocks nothing')
  const params = list('$removeparam=fbclid\n$removeparam=gclid\n@@||a.com^$removeparam=fbclid\n@@||b.com^$removeparam')
  assert.ok(params.every((r) => r.action.type === 'redirect'))
  assert.deepEqual(params.map((r) => [r.condition.urlFilter, r.condition.excludedRequestDomains.join()]).sort(), [['^fbclid=', 'a.com,b.com'], ['^gclid=', 'b.com']])
  ok('exceptions for stand-ins and parameters do only that')
}

{
  const { HostRules } = await imp('shared/hostrules.js')
  const { hostConditions } = await imp('background/dnr.js')
  const { ownRule, countHost } = await imp('background/ownrules.js')
  const rules = new HostRules('# mine\n* * 3p-script block\nnews.com * 3p-script noop\n* cdn.net * block\nnews.com cdn.net * noop\nnews.com img.cdn.net * allow\nno-csp-reports: * true\nnews.com cdn.net script block\nbad line\n* * inline-script block # note')
  assert.deepEqual(rules.bad, ['news.com cdn.net script block', 'bad line'])
  const say = (from, to, type, third) => rules.verdict({ from, to, type, third })?.action
  assert.deepEqual([say('a.com', 'x.net', 'script', true), say('www.news.com', 'x.net', 'script', true), say('a.com', 'x.cdn.net', 'image', true), say('news.com', 'cdn.net', 'image', true), say('www.news.com', 'a.img.cdn.net', 'image', true), say('a.com', 'a.com', 'script', false), say('a.com', 'a.com', 'inline-script', false), say('a.com', 'notcdn.net', 'image', true)],
    ['block', 'noop', 'block', 'noop', 'allow', undefined, 'block', undefined])
  assert.equal(new HostRules(rules.toString()).toString(), rules.toString())
  for (const x of [['a b', '*', '*', 'block'], ['a.com/x', '*', '*', 'block'], ['*', 'b.com', 'image', 'block'], ['*', '*', '*', 'nope']]) assert.equal(rules.set(...x), false)
  assert.equal(new HostRules('* 10.0.0.1 * block').verdict({ from: 'a.com', to: '20.0.0.1', type: 'image', third: true }), null)
  ok('rules per site and domain rank as in uBlock Origin')

  // Chrome's rules have to come to the same decision as the ones above, for any mix
  let seed = 7
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n
  const one = (l) => l[rnd(l.length)]
  const HOSTS = ['news.com', 'www.news.com', 'a.org', 'cdn.net', 'img.cdn.net', 'x.img.cdn.net', 'other.io']
  const inside = (h, l) => l.some((d) => h === d || h.endsWith('.' + d))
  const base = (h) => h.split('.').slice(-2).join('.')
  const defaults = { shields: true }
  let compared = 0
  for (let round = 0; round < 400; round++) {
    const mix = new HostRules()
    for (let i = rnd(9) + 1; i > 0; i--) rnd(2) ? mix.set(one(['*', ...HOSTS]), one(HOSTS), '*', one(['block', 'allow', 'noop'])) : mix.set(one(['*', ...HOSTS]), '*', one(['*', '3p', 'image', '1p-script', '3p-script', '3p-frame']), one(['block', 'allow', 'noop']))
    const sites = rnd(2) ? { [one(HOSTS)]: { scripts3p: !!rnd(2), fonts: !!rnd(2) }, 'plain.org': { adblock: 'off' } } : {}
    const forHost = (h) => { const k = Object.keys(sites).filter((x) => inside(h, [x]) && 'fonts' in sites[x]).sort((x, y) => y.length - x.length)[0]; return { ...defaults, frames3p: round % 3 === 0, ...sites[k] } }
    const made = hostConditions({ hostRules: mix, sites, defaults: { ...defaults, frames3p: round % 3 === 0 }, forHost })
    for (const from of HOSTS) for (const to of HOSTS) for (const type of ['image', 'script', 'sub_frame', 'font', 'xmlhttprequest']) {
      const third = base(from) !== base(to)
      const want = ownRule({ s: forHost(from), rules: mix, url: `https://${to}/`, type, top: `https://${from}/`, third })?.action
      const fits = made.filter(({ action, condition: c }) => action !== 'inline' && c.resourceTypes.includes(type) && (!c.initiatorDomains || inside(from, c.initiatorDomains)) && !inside(from, c.excludedInitiatorDomains || []) && (!c.requestDomains || inside(to, c.requestDomains)) && !inside(to, c.excludedRequestDomains || []) && (!c.domainType || (c.domainType === 'thirdParty') === third)).map((r) => r.action)
      assert.deepEqual([...new Set(fits)], !want || want === 'noop' ? [] : [want], `${from} ${to} ${type}\n${mix}\n${JSON.stringify(sites)}`)
      compared++
    }
  }
  ok(`Chrome's rules decide the same (${compared} requests)`)

  const hosts = Object.create(null)
  for (let i = 0; i < 500; i++) countHost(hosts, `h${i}.com`, i % 2)
  countHost(hosts, 'h1.com', false); countHost(hosts, '__proto__', false)
  assert.deepEqual([Object.keys(hosts).length, hosts['h1.com']], [300, [1, 1]])
  await settings.importData({ app: 'brave-shields-full-engine', format: 1, global: { hostRules: 'a.com b.com * block\nnonsense' } })
  assert.equal(settings.global.hostRules, 'a.com b.com * block')
  assert.equal(settings.hostRules.size, 1)
  await settings.importData({ app: 'brave-shields-full-engine', format: 1, global: { hostRules: { a: 1 } } })
  assert.equal(settings.hostRules.size, 0)
  ok('rules per site come back from a backup, and only rules do')
}
{
  const { HtmlRules, htmlLines, parseSelector, findElements, tooSlow } = await imp('background/htmlfilter.js')
  const html = new HtmlRules(htmlLines('! c\nnews.com,~blog.news.com##^script:has-text(ads)\nshop.*##^script:has-text(/a(b|c)/i)\nnews.com##^responseheader(refresh)\nnews.com##^responseheader(content-security-policy)\nold.com##^script\nold.com#@#^script\n##^script\nnews.com##.x\n'))
  const got = (h, d) => { const r = html.for(h, d); return r && [r.headers, r.selectors.map((s) => s.text)] }
  assert.deepEqual(got('www.news.com', 'news.com'), [['refresh'], ['script:has-text(ads)']])
  assert.deepEqual(got('blog.news.com', 'news.com'), [['refresh'], []])
  assert.deepEqual(got('www.shop.co.uk', 'shop.co.uk'), [[], ['script:has-text(/a(b|c)/i)']])
  assert.deepEqual([got('old.com', 'old.com'), got('else.com', 'else.com'), got('myshop.com', 'myshop.com')], [null, null, null])
  const shape = (s) => parseSelector(s)?.map((x) => x.css ?? x.op) ?? null
  assert.deepEqual(shape('div:has(> a[href="x:has-text(y)"]) script:has-text(/\\)x/):upward(2) > style'), ['div:has(> a[href="x:has-text(y)"]) script', 'has-text', 'upward', ' > style'])
  for (const s of ['script:has-text(/(a+)+$/)', 'script:has-text(a', 'script:has-text(/[/)', 'script:has-text(a), style']) assert.equal(shape(s), null, s)
  let all = 0; let bad = 0
  for (const f of fs.readdirSync(path.join(root, 'extension/data/lists'))) for (const line of htmlLines(fs.readFileSync(path.join(root, 'extension/data/lists', f), 'utf8')).split('\n').filter((l) => l && !l.includes('responseheader('))) { all++; if (!parseSelector(line.split('#^')[1])) { bad++; console.log('   not understood:', line.slice(0, 160)) } }
  assert.ok(all > 50 && bad / all < 0.1, `${bad} of ${all}`)
  ok(`rules for the page's source: ${all - bad} of ${all} in the lists are understood`)

  const cut = (h, ...tags) => findElements(h, tags).map(({ from, to }) => to < 0 ? null : h.slice(from, to))
  assert.deepEqual(cut('<SCRIPT src="a>b">1</script ><!-- <script>2</script> --><scripty><meta x=\'>\'><script>3', 'script', 'meta'), ['<SCRIPT src="a>b">1</script >', "<meta x='>'>", null])
  assert.deepEqual(cut('<style>a</style><style a="b', 'style'), ['<style>a</style>'])
  // what the browser doesn't see as an element isn't one
  const s = '<script>x</script>'
  for (const [a, b] of [['<a title="', '">'], ["<a title='", "'>"], ['</a title="', '">'], ...['textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'style'].map((x) => [`<${x}>`, `</${x} >`]), ['<!--a', '-->'], ['<!--!>', '-->'], ['<!--', '--!>'], ['<script><!--<script>', '--></script>']]) assert.equal(cut(s + a + s + b + s, 'script').filter((x) => x === s).length, 2, a)
  assert.equal(cut('<!-->' + s + '<!--->' + s + '<! x>' + s + '<?x>' + s + '</ x>' + s + '</>' + s + '<svg><title/></svg>' + s + '< a="' + s, 'script').length, 8)
  assert.deepEqual(cut(s + '<plaintext>' + s, 'script'), [s])
  assert.deepEqual(cut(s + '<a title="' + s, 'script'), [s])
  const MB = 1024 * 1024
  const many = (x, size = 10 * MB) => x.repeat(size / x.length)
  let attributes = '<p '
  for (let i = 0; i < 6000; i++) attributes += `a${i}=">"`
  assert.deepEqual([many('<div>'), attributes, many('<a b="'), '<a '.repeat(4000) + 'b="' + many('x') + '"'].map(tooSlow), [true, true, true, true])
  assert.deepEqual([many('<p class="a">x</p>', MB / 3), `<img src="data:${many('A')}">`, many('a < b '), many('<!--')].map(tooSlow), [false, false, false, false])
  const heavy = new HtmlRules(htmlLines(Array.from({ length: 300 }, (_, i) => `x.com##^script:has-text(/a.*b.*${i}/)\n`).join('') + 'x.com##^script:has-text(ad)\n')).for('x.com', 'x.com').selectors
  assert.ok(heavy.length < 100 && heavy.at(-1).text === 'script:has-text(ad)', `patterns that take long together: ${heavy.length}`)
  // hours, before; the limit is generous for a busy computer
  const started = Date.now()
  for (const x of ['<!-->', '<script><!--', '<script></script', '<style></style', '<title>', '</a b="', '<svg/><style/>', '<!--', '<script ', '<script>', '<script a="', '<script   =   ']) findElements(many(x, 5 * MB), ['script', 'style'])
  assert.ok(Date.now() - started < 30000, 'too slow')
  ok("a page can't hold up the search in its source")
}

console.log(`\n${n} Shields tests passed`)
process.exit(0)
