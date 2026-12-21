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
const un = new Uncloaker({ resolve: async (host, flags) => { lookups++; assert.deepEqual(flags, ['canonical_name']); if (!aliases[host]) throw new Error('NS_ERROR_UNKNOWN_HOST'); return { canonicalName: aliases[host] } } }, () => clock)
assert.equal(await un.realUrl('https://data.shop.com/a.js?b=1'), 'https://shop.tracker.net/a.js?b=1')
await un.realUrl('https://data.shop.com/other'); assert.equal(lookups, 1)
clock = 11 * 60000; await un.realUrl('https://data.shop.com/other'); assert.equal(lookups, 2)
for (const u of ['https://www.shop.com/', 'https://gone.shop.com/', 'https://n.shop.com/', 'https://10.0.0.1/', 'http://nas/', 'http://[::1]/']) assert.equal(await un.realUrl(u), null, u)
assert.equal(lookups, 5)
assert.deepEqual([un.usable({}), un.usable({ proxyInfo: { type: 'direct' } }), un.usable({ proxyInfo: { type: 'socks' } }), new Uncloaker(undefined).usable({})], [true, true, false, false])
const slow = new Uncloaker({ resolve: () => new Promise((resolve) => setTimeout(resolve, 1300, { canonicalName: 'late.net' })) })
const began = Date.now()
assert.deepEqual(await Promise.all([slow.realUrl('https://a.shop.com/'), slow.realUrl('https://a.shop.com/')]), [null, null])
assert.ok(Date.now() - began < 1250)
await new Promise((resolve) => setTimeout(resolve, 500)); assert.equal(await slow.realUrl('https://a.shop.com/'), 'https://late.net/')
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
for (const s of ['+js(x)', 'a\nb', 'a{}', '', 5]) assert.equal(pickerFilter('https://news.com/', s), null)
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
  const code = ['popup', 'options', 'pages', 'background', 'ui', 'content'].flatMap((d) => fs.readdirSync(path.join(root, 'extension', d)).filter((f) => /\.(js|html)$/.test(f)).map((f) => fs.readFileSync(path.join(root, 'extension', d, f), 'utf8'))).join('\n')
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
const answer = (tabId, url, more) => ({ tabId, url, type: 'main_frame', statusCode: 403, responseHeaders: [{ name: 'CF-Mitigated', value: 'challenge' }, { name: 'Server', value: 'cloudflare' }], ...more })
let told = ''
const cf = new CF.Challenges((h) => { told = h })
assert.ok(cf.onResponse(answer(1, 'https://a.com/login')) && told === 'a.com')
assert.ok(cf.covers(1, 0, 'https://a.com/login') && cf.covers(1, 5, 'about:blank', 'https://a.com') && cf.covers(1, 6, 'https://a.com/cdn-cgi/x') && !cf.covers(2, 0, 'https://a.com/'))
assert.ok(!cf.covers(1, 7, 'https://tracker.com/') && !cf.covers(1, 8, 'about:blank', 'https://tracker.com'), 'other sites inside the check')
assert.ok(!cf.onResponse(answer(1, 'https://a.com/home', { statusCode: 200, responseHeaders: [] })) && !cf.covers(1, 0, 'https://a.com/home') && cf.keepsLanguage('https://a.com/x', 'https://a.com/'))
for (const fake of [{ statusCode: 200 }, { type: 'sub_frame' }, { responseHeaders: [{ name: 'cf-mitigated', value: 'challenge' }] }, { responseHeaders: [{ name: 'server', value: 'cloudflare' }] }]) assert.ok(!cf.onResponse(answer(4, 'https://tracker.com/', fake)) && !cf.covers(4, 0, 'https://tracker.com/'), JSON.stringify(fake))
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
  const env = { now: () => clock, tabs: async () => tabs.map((t) => ({ next: '', ...t })), load: async () => JSON.parse(JSON.stringify(stored)), save: async (v) => { stored = JSON.parse(JSON.stringify(v)) }, wake () {}, clear: async (h) => { cleared.push(h) } }
  const config = { sites: { ...choices }, async setSite (h, p) { if (p.forget) config.sites[h] = p; else delete config.sites[h] } }
  const make = () => { const f = new Forget(config, env); f.etld1 = (u) => { const p = new URL(u).hostname.split('.'); return p.length > 1 ? p.slice(-2).join('.') : '' }; return f }
  const w = { f: make(), cleared, config, wait: (ms) => { clock += ms }, restart () { w.f = make() },
    async go (id, url) { tabs = [...tabs.filter((t) => t.id !== id), { id, url }]; await w.f.navigated(id, url) },
    async close (id) { tabs = tabs.filter((t) => t.id !== id); await w.f.check({ closed: id }) }, quit () { tabs = []; w.restart() } }
  return w
}
let fw = await forgetful({ 'a.com': { forget: true } })
await fw.go(1, 'https://www.a.com/'); await fw.go(1, 'https://www.a.com/'); await fw.go(1, 'https://app.a.com/x'); fw.wait(1e6); await fw.f.check()
assert.equal(fw.cleared.length, 0, 'reloads and other pages of the site keep it')
await fw.go(2, 'https://a.com/'); await fw.close(1); assert.equal(fw.cleared.length, 0, 'another tab is still there')
await fw.close(2); assert.deepEqual(fw.cleared, [['a.com', 'www.a.com', 'app.a.com']])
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
const zlib = await import('node:zlib'); const { createHash } = await import('node:crypto')
function zip (files) { // [name, text, stored?]
  const parts = []; const central = []; let at = 0
  for (const [name, text, stored] of files) {
    const n = Buffer.from(name); const raw = Buffer.from(text); const data = stored ? raw : zlib.deflateRawSync(raw)
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(stored ? 0 : 8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26)
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(stored ? 0 : 8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42)
    parts.push(h, n, data); central.push(c, n); at += 30 + n.length + data.length
  }
  const cd = Buffer.concat(central); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16)
  return new Uint8Array(Buffer.concat([...parts, cd, e])).buffer
}
const good = [['manifest.json', '{"version":"9.0.0"}'], ['shared/package.js', "export const PACKAGE = 'plus-chromium-mv3'"], ['a/b.txt', 'hi', true]]
assert.deepEqual([...(await U.unzip(zip(good))).keys()], ['manifest.json', 'shared/package.js', 'a/b.txt'])
for (const bad of ['../x.js', '/etc/x', 'a/../../x', 'C:/x', 'a\\\\b']) await assert.rejects(U.unzip(zip([[bad, 'x']])), undefined, bad)
const sha = (b) => createHash('sha256').update(Buffer.from(b)).digest('hex')
const base = 'https://github.com/ksa402/brave-shields-full-engine/releases/download/v9.0.0/'
const rel = (o = {}) => ({ tag_name: 'v9.0.0', assets: [{ name: 'shields-plus-chromium-mv3.zip', digest: 'sha256:' + sha(zip(good)), browser_download_url: base + 'x.zip', ...o }] })
assert.equal(U.pickRelease(rel()).version, '9.0.0')
for (const o of [{ digest: null }, { name: 'shields-brave-chromium-mv3.zip' }, { browser_download_url: 'https://evil.example/x.zip' }]) assert.equal(U.pickRelease(rel(o)), null)
assert.equal(U.pickRelease({ ...rel(), prerelease: true }), null)
assert.equal(U.pickRelease(rel({ name: 'shields-plus-firefox.zip' }), 'plus-firefox'), null)
assert.equal(U.pickRelease(rel({ name: 'shields-plus-firefox.xpi' }), 'plus-firefox').name, 'shields-plus-firefox.xpi')
for (const e of ['plus', 'brave']) for (const { updates } of Object.values(JSON.parse(fs.readFileSync(path.join(root, `firefox/updates-${e}.json`), 'utf8')).addons)) for (const u of updates) assert.ok(u.update_link.endsWith(`/v${u.version}/shields-${e}-firefox.xpi`) && /^sha256:[0-9a-f]{64}$/.test(u.update_hash))
const realFetch = globalThis.fetch
const serve = (buf) => { globalThis.fetch = async () => new Response(buf) }
serve(zip(good)); assert.equal((await U.download(U.pickRelease(rel()))).size, 3)
serve(zip([['manifest.json', '{"version":"9.0.0"}'], ['evil.js', 'x']])); await assert.rejects(U.download(U.pickRelease(rel())), /checksum/)
for (const [files, why] of [[[['manifest.json', '{"version":"8.0.0"}'], good[1]], /wrong version/], [[good[0], ['shared/package.js', "'brave-firefox'"]], /another package/]]) {
  serve(zip(files)); await assert.rejects(U.download(U.pickRelease(rel({ digest: 'sha256:' + sha(zip(files)) }))), why)
}
// without GitHub's API
const gh = 'https://github.com/ksa402/brave-shields-full-engine/releases/'
const pages = (at, file) => { globalThis.fetch = async (url) => url.endsWith('/latest') ? { ok: true, status: 200, url: at } : { ok: file === 200, status: file, url } }
pages(gh + 'tag/v9.0.0', 200); const plain = await U.findRelease('plus-chromium-mv2')
assert.deepEqual([plain.version, plain.url, plain.sha256, plain.page], ['9.0.0', gh + 'download/v9.0.0/shields-plus-chromium-mv2.zip', null, gh + 'tag/v9.0.0'])
await assert.rejects(U.download(plain), /checksum/)
pages(gh + 'tag/v9.0.0', 404); assert.equal(await U.findRelease('plus-firefox'), null)
for (const at of ['https://evil.example/releases/tag/v9.0.0', gh + 'tag/v9.0.0/x', gh]) { pages(at, 200); await assert.rejects(U.findRelease()) }
globalThis.fetch = realFetch
// a folder in memory, with the File System Access methods the updater uses
const writes = []
const folderOf = (tree, at = '') => ({
  getDirectoryHandle: async (n, o) => { if (!tree[n]) { if (!o?.create) throw new Error('no dir'); tree[n] = {} } return folderOf(tree[n], at + n + '/') },
  getFileHandle: async (n, o) => { if (!(n in tree)) { if (!o?.create) throw new Error('no file'); tree[n] = new Uint8Array() } return { getFile: async () => new Blob([tree[n]]), createWritable: async () => { let d; return { write: async (x) => { d = x }, close: async () => { tree[n] = d; writes.push(at + n) } } } } }
})
const enc = (x) => new TextEncoder().encode(x)
const disk = { 'manifest.json': enc('{"version":"0.5.0"}'), a: { 'b.txt': enc('hi') }, 'old.js': enc('1') }
await U.install(folderOf(disk), await U.unzip(zip(good)))
assert.deepEqual(writes, ['shared/package.js', 'manifest.json'])
ok('updates: verified by checksum, right package, only changed files, manifest last')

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
const { markTrusted } = await imp('background/engine.js')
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
// --- hostile filter lists
{
  const { safeActions } = await imp('shared/safe-css.js')
  const page = (rules, mask) => {
    const list = new wasm.EngineBuilder(); list.add_list(rules, mask)
    const shields = new wasm.Shields(new wasm.EngineBuilder(), list); shields.use_resources(marked)
    return JSON.parse(shields.url_cosmetic_resources('https://bank.example/', true))
  }
  for (const rule of ['##x{}input{background:url(https://evil.example/1)}y', '##.a{color:red}/*', '##input:style(background:url(https://evil.example/1))', '##input:style(background:\\75rl(https://evil.example/1))', '##.a:style(color:red} input{background:red)', '##.a:style(background:image-set("https://evil.example/1" 1x))', '##.a:style(background:src("https://evil.example/1"))']) {
    const r = page('bank.example' + rule, 1)
    assert.ok(!/evil|\{color|\} input/.test(JSON.stringify([r.hide_selectors, r.force_hide_selectors, safeActions(r.procedural_actions)])), rule)
  }
  const ok1 = page('bank.example##.ad\nbank.example##.b:style(color: red)\nbank.example##.c:has-text(Ad)', 0)
  assert.ok(JSON.stringify(ok1).includes('.ad') && safeActions(ok1.procedural_actions).length === 2, 'ordinary rules still work')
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
  assert.ok(fetched.length > 10 && fetched.length <= 51 && new Set(fetched).size === fetched.length && fetched.every((u) => u.startsWith('https://lists.example/')), String(fetched.length))
  const { safeCsp } = await imp('shared/safe-csp.js')
  assert.deepEqual(["default-src 'self'; Report-URI https://evil.example/x", "img-src 'none', script-src 'self'; report-to x", 'report-uri https://evil.example/x', ''].map(safeCsp), ["default-src 'self'", "img-src 'none', script-src 'self'", '', ''])
  const { convertFilterList } = await import(pathToFileURL(path.join(root, 'extension/background/abp-to-dnr.js')).href)
  assert.ok(!JSON.stringify(convertFilterList("||bank.example^$csp=default-src 'self'; report-uri https://evil.example/x\n||b.example^$csp=report-uri https://evil.example/x\n")).includes('evil'))
  const { slowPattern, withoutSlowRules, PopupBlocker } = await imp('background/popups.js')
  for (const p of ['(a|a){25}x', '(?:a|a){30}$', '((a|a){9}){9}', '(a|a)'.repeat(20), '(a+)+$', '(a*)*', '(?:a|aa)+$', '([a-z]+)*x', '((a+)b?)+', '(a{1,})+', 'a*'.repeat(13)]) assert.ok(slowPattern(p), p)
  for (const p of ['^https?:\\/\\/[a-z]{8,15}\\.com\\/', '\\/(ads|pop)\\/', '^(www|m)\\.(ads|pop|click)[0-9]{1,3}\\.(com|net)\\/', '([0-9]{1,3}\\.){3}', '[(a+)+]x', '(abc)+', 'a.*b.*c']) assert.ok(!slowPattern(p), p)
  const ordinary = '||ads.example^$popup\n/^https?:\\/\\/[a-z]{8,15}\\.com\\//$popup,third-party\n@@||good.example^$popup'
  assert.equal(withoutSlowRules(ordinary + '\n/^(a+)+$/$popup\n@@/(a|aa)+$/$popup,domain=x.com\n' + 'a*'.repeat(12) + '$popup'), ordinary)
  const pb = new PopupBlocker({}); pb.recordGesture(1, { href: 'javascript:alert(1)' }); assert.equal(pb.recentGesture(1).href, null)
  ok('$csp cannot report, slow popup patterns are refused')
  ok('a list can neither load anything through CSS nor use privileged scriptlets')
}

console.log(`\n${n} Shields tests passed`)
process.exit(0)
