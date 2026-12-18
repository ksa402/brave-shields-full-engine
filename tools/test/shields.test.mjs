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
const { addNonce } = await imp('background/csp.js')
const { pickerFilter, allowed } = await imp('background/messages.js')
const { settings } = await imp('background/settings.js')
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
assert.equal(by(rules, 50).length, 0)
const local = new RegExp(LOCAL_HTTP)
for (const u of ['http://192.168.1.1/', 'http://nas/', 'http://printer.local:8080/x', 'http://[fe80::1]/']) assert.ok(local.test(u), u)
for (const u of ['http://example.com/', 'http://localhost.evil.com/', 'http://a.com/192.168.1.1/']) assert.ok(!local.test(u), u)
ok('local addresses are never upgraded to HTTPS')
rules = await make({ sites: { 'news.com': { adblock: 'aggressive' } } })
assert.deepEqual(by(rules, 50)[0].condition, { domainType: 'firstParty', excludedInitiatorDomains: ['news.com'] })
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
ok('cookie and script rules per site')

// --- CSP nonce
const csp = (v) => addNonce([{ name: 'Content-Security-Policy', value: v }], 'N')?.[0].value ?? null
assert.equal(csp("script-src 'none'"), "script-src 'nonce-N'")
assert.equal(csp("default-src 'self'; img-src *"), "default-src 'self'; img-src *; script-src 'self' 'nonce-N'")
assert.equal(csp("script-src 'self' 'unsafe-inline'"), null)
assert.equal(csp("script-src 'nonce-x' 'unsafe-inline'"), "script-src 'nonce-x' 'unsafe-inline' 'nonce-N'")
assert.equal(csp('img-src *'), null)
ok('CSP nonce: only where needed, nothing else loosened')

// --- backup, picker, messages, clean links
await settings.importData({ app: 'brave-shields-full-engine', format: 1, global: { gpc: 'no', webrtc: true, evil: 1, subscriptions: [{ url: 'http://x/' }, { url: 'https://x.com/l.txt' }] }, defaults: { adblock: 'nope' }, sites: { 'a.com': { shields: false, x: 1 }, 'bad host': { shields: false } } })
assert.deepEqual([settings.global.gpc, settings.global.webrtc, settings.global.evil, settings.global.subscriptions.length, settings.defaults.adblock, settings.sites], [true, true, undefined, 1, 'standard', { 'a.com': { shields: false } }])
await assert.rejects(settings.importData({ hello: 1 }))
const copy = settings.exportData(); await settings.importData(copy); assert.deepEqual(settings.exportData(), copy)
ok('backup: round-trips, and bad values never get in')
assert.equal(pickerFilter('https://www.news.com/a', 'div.ad > a'), 'news.com##div.ad > a')
for (const s of ['+js(x)', 'a\nb', 'a{}', '', 5]) assert.equal(pickerFilter('https://news.com/', s), null)
assert.equal(allowed({ type: 'setGlobal' }, { url: 'https://evil.com/' }), false)
assert.equal(allowed({ type: 'setGlobal' }, { url: 'chrome-extension://id/options/options.html' }), true)
ok('web pages cannot change settings')
const clean = compileCleanRules(JSON.parse(fs.readFileSync(path.join(root, 'extension/data/clean-urls.json'), 'utf8')))
assert.equal(cleanUrl('https://www.facebook.com/x?a=1&__tn__=z', clean), 'https://www.facebook.com/x?a=1')
ok('copy clean link')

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

// --- packaged scriptlets cover what Brave's engine asks for
const wasm = await imp('engine/shields_engine.js')
wasm.initSync({ module: fs.readFileSync(path.join(mv3, 'engine/shields_engine_bg.wasm')) })
const d = new wasm.EngineBuilder()
const listText = fs.readFileSync(path.join(root, 'extension/data/lists/default.txt'), 'utf8')
d.add_list(listText, 1)
const s = wasm.Shields.deserialize(d.build(), new wasm.EngineBuilder().build())
s.use_resources(fs.readFileSync(path.join(root, 'extension/data/resources.json'), 'utf8'))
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
console.log(`\n${n} Shields tests passed`)
process.exit(0)
