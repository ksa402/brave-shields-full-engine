// Unit tests for Twitch ad blocking (vaft + Stream Display Ads).
// Run: node tools/test/twitch.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ext = path.join(root, 'extension')
const mv3 = path.join(root, 'dist', 'plus-chromium-mv3')
const { isTwitchHost, shouldBlockTwitchAds, TWITCH_SDA_CSS } = await import(
  pathToFileURL(path.join(ext, 'shared/twitch.js')).href
)

let n = 0
const ok = (m) => { n++; console.log('ok', m) }

assert.equal(isTwitchHost('twitch.tv'), true)
assert.equal(isTwitchHost('www.twitch.tv'), true)
assert.equal(isTwitchHost('player.twitch.tv'), true)
assert.equal(isTwitchHost('not-twitch.tv'), false)
assert.equal(isTwitchHost('twitch.tv.evil.com'), false)
ok('isTwitchHost matches twitch.tv and subdomains only')

assert.equal(shouldBlockTwitchAds('www.twitch.tv', { shields: true, adblock: 'standard' }, { twitchAdblock: true }), true)
assert.equal(shouldBlockTwitchAds('www.twitch.tv', { shields: false, adblock: 'standard' }, { twitchAdblock: true }), false)
assert.equal(shouldBlockTwitchAds('www.twitch.tv', { shields: true, adblock: 'off' }, { twitchAdblock: true }), false)
assert.equal(shouldBlockTwitchAds('www.twitch.tv', { shields: true, adblock: 'standard' }, { twitchAdblock: false }), false)
assert.equal(shouldBlockTwitchAds('example.com', { shields: true, adblock: 'standard' }, { twitchAdblock: true }), false)
ok('shouldBlockTwitchAds respects global toggle, Shields state and Adblock mode')

assert.ok(TWITCH_SDA_CSS.includes('.stream-display-ad__wrapper'))
assert.ok(TWITCH_SDA_CSS.includes('width: 100% !important'))
ok('TWITCH_SDA_CSS hides Stream Display Ads and pins player size')

// Verify generated vaft scripts parse cleanly as valid JS
const vaftMv3 = fs.readFileSync(path.join(mv3, 'twitch/vaft.js'), 'utf8')
assert.ok(!vaftMv3.includes('twitch-videoad.js text/javascript'), 'uBO header must be stripped')
assert.ok(vaftMv3.includes('ourTwitchAdSolutionsVersion'))
assert.ok(vaftMv3.includes('adRemainingMs') && vaftMv3.includes('shields-twitch-card') && vaftMv3.includes('_tasSetTicking'))
new vm.Script(vaftMv3, { filename: 'vaft.js' })
ok('MV3 twitch/vaft.js parses cleanly as valid JS')

const vaftMv2 = fs.readFileSync(path.join(ext, 'twitch/vaft_mv2.js'), 'utf8')
const sandbox = { self: {} }
vm.runInNewContext(vaftMv2, sandbox)
assert.equal(typeof sandbox.self.__shieldsTwitchVaft, 'string')
assert.ok(sandbox.self.__shieldsTwitchVaft.length > 100000)
new vm.Script(sandbox.self.__shieldsTwitchVaft, { filename: 'vaft_body.js' })
ok('MV2 twitch/vaft_mv2.js exposes valid vaft script string')

// Verify in-player blank-screen overlay & live 1s countdown in all 30 locales
const localesJson = JSON.parse(vaftMv3.match(/const _tasLocales = (\{[\s\S]*?\});\n/)[1])
assert.equal(Object.keys(localesJson).length, 30, 'all 30 locales embedded in vaft')
for (const [code, arr] of Object.entries(localesJson)) {
  assert.equal(arr.length, 4, code)
  assert.ok(arr.every((s) => typeof s === 'string' && s.length > 0) && arr[1].includes('{n}'), code)
}
// Run the generated updateAdblockBanner block directly with a fake clock and DOM
const blockSrc = vaftMv3.slice(vaftMv3.indexOf('    const _tasLocales = '), vaftMv3.indexOf('    // Traverse React\'s fiber tree'))
assert.ok(!blockSrc.includes('innerHTML'), 'overlay must not use innerHTML')
{
  let now = 1_700_000_000_000
  let tickFn = null; let cleared = 0
  const makeEl = (tag) => {
    const el = { tag, className: '', dir: '', textContent: '', style: { cssText: '', display: '' }, children: [], isConnected: true }
    el.appendChild = (c) => { el.children.push(c); return c }
    el.querySelector = (sel) => sel === '.tas-adblock-overlay' ? el.children.find((c) => c.className === 'tas-adblock-overlay') || null : null
    return el
  }
  let i18nHandler = null
  const player = makeEl('div')
  const ctx = {
    Date: { now: () => now },
    Math, String, Object,
    setInterval: (fn) => { tickFn = fn; return 42 },
    clearInterval: (id) => { if (id === 42) { tickFn = null; cleared++ } },
    document: { documentElement: { lang: 'ar' }, createElement: makeEl, querySelector: (s) => s === '.video-player' ? player : null },
    navigator: { language: 'ar-SA' },
    window: { addEventListener (ev, fn) { if (ev === 'shields-twitch-i18n') i18nHandler = fn } },
    console: { log () {} },
    cachedPlayerRootDiv: null,
    isActivelyStrippingAds: false,
    playerBufferState: { isLive: true, contentType: 'live', loggedBannerNotLive: false },
    getPlayerVideoElement: () => ({ readyState: 0, videoWidth: 0 }),
    hideTwitchAdOverlays () {}
  }
  vm.runInNewContext(blockSrc + '\nthis._update = updateAdblockBanner;', ctx)
  // Malformed i18n event from page must be ignored safely
  assert.ok(typeof i18nHandler === 'function')
  i18nHandler({ detail: { dir: 'ltr', title: 'bad', reason: 'bad', countdown: null } })
  // 1. Blanked screen during ad break: centered card visible, countdown ticks down live
  ctx._update({ hasAds: true, isStrippingAdSegments: true, allBackupsAdLaden: true, activeBackupPlayerType: 'autoplay', adRemainingMs: 12000 })
  const overlay = player.children[0]
  assert.equal(overlay.style.display, 'block')
  assert.equal(overlay._tasRefs.stage.style.display, 'flex')
  assert.equal(overlay._tasRefs.notice.style.display, 'none')
  assert.equal(overlay._tasRefs.card.dir, 'rtl')
  assert.ok(overlay._tasRefs.count.textContent.includes('12'), overlay._tasRefs.count.textContent)
  assert.ok(typeof tickFn === 'function', '1s countdown interval started')
  now += 3000; tickFn()
  assert.ok(overlay._tasRefs.count.textContent.includes('9'), overlay._tasRefs.count.textContent)
  now += 10000; tickFn()
  assert.equal(overlay._tasRefs.count.textContent, localesJson.ar[2])
  // 2. Clean backup playing: center card hidden, only small corner badge visible, timer stopped
  ctx._update({ hasAds: true, isStrippingAdSegments: false, allBackupsAdLaden: false, activeBackupPlayerType: 'site-IOS', adRemainingMs: 5000 })
  assert.equal(overlay._tasRefs.stage.style.display, 'none')
  assert.equal(overlay._tasRefs.notice.style.display, 'block')
  assert.equal(tickFn, null)
  // 3. Ad ended: everything hidden cleanly
  ctx._update({ hasAds: false, isStrippingAdSegments: false, allBackupsAdLaden: false })
  assert.equal(overlay.style.display, 'none')
  assert.ok(cleared >= 1)
}
ok('Twitch blank-screen card localizes in 30 languages and ticks countdown live')

console.log(`\n${n} Twitch tests passed`)
