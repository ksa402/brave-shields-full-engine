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
    if (tag === 'canvas') el.getContext = () => ({ drawImage () {}, getImageData: () => ({ data: new Uint8ClampedArray(16 * 9 * 4).fill(brightness) }) })
    el.querySelector = (sel) => sel === '.tas-adblock-overlay' ? el.children.find((c) => c.className === 'tas-adblock-overlay') || null : null
    return el
  }
  let i18nHandler = null; let brightness = 0
  const pageHandlers = {}
  const video = { readyState: 4, videoWidth: 1920, currentTime: 1, paused: false, ended: false, play () { video.paused = false; return Promise.resolve() } }
  const player = makeEl('div')
  const ctx = {
    Date: { now: () => now },
    Math, String, Object,
    setInterval: (fn) => { tickFn = fn; return 42 },
    clearInterval: (id) => { if (id === 42) { tickFn = null; cleared++ } },
    document: { documentElement: { lang: 'ar' }, createElement: makeEl, querySelector: (s) => s === '.video-player' ? player : null },
    navigator: { language: 'ar-SA' },
    window: { addEventListener (ev, fn) { if (ev === 'shields-twitch-i18n') i18nHandler = fn; else pageHandlers[ev] = fn } },
    console: { log () {} },
    cachedPlayerRootDiv: null,
    isActivelyStrippingAds: false,
    playerBufferState: { isLive: true, contentType: 'live', loggedBannerNotLive: false, userPauseIntent: false },
    getPlayerVideoElement: () => video,
    getPlayerAndState: () => null,
    isDocumentHidden: () => false,
    isPlayerBufferingPause: () => false,
    playPlayer: (target) => target.play(),
    hideTwitchAdOverlays () {}
  }
  vm.runInNewContext(blockSrc + '\nthis._update = updateAdblockBanner;', ctx)
  // Malformed i18n event from page must be ignored safely
  assert.ok(typeof i18nHandler === 'function')
  i18nHandler({ detail: { dir: 'ltr', title: 'bad', reason: 'bad', countdown: null } })
  // 1. Blanked screen during ad break: centered card visible, countdown ticks down live
  ctx._update({ hasAds: true, isStrippingAdSegments: true, allBackupsAdLaden: true, activeBackupPlayerType: 'autoplay', adBlank: true, adRemainingMs: 12000 })
  const overlay = player.children[0]
  assert.equal(overlay.style.display, 'block')
  assert.equal(overlay._tasRefs.stage.style.display, 'flex')
  assert.equal(overlay._tasRefs.card.dir, 'rtl')
  assert.ok(overlay._tasRefs.count.textContent.includes('12'), overlay._tasRefs.count.textContent)
  assert.ok(typeof tickFn === 'function', '1s countdown interval started')
  now += 3000; tickFn()
  assert.ok(overlay._tasRefs.count.textContent.includes('9'), overlay._tasRefs.count.textContent)
  now += 10000; tickFn()
  assert.equal(overlay._tasRefs.count.textContent, localesJson.ar[2])
  // 2. Clean backup playing (or stream resumed while ad markers drain): overlay completely hidden, no corner text
  ctx._update({ hasAds: true, isStrippingAdSegments: false, allBackupsAdLaden: false, activeBackupPlayerType: 'site-IOS', adRemainingMs: 5000 })
  assert.equal(overlay.style.display, 'none')
  assert.equal(overlay._tasRefs.stage.style.display, 'none')
  // 3. Ad ended: everything hidden cleanly
  ctx._update({ hasAds: false, isStrippingAdSegments: false, allBackupsAdLaden: false })
  assert.equal(overlay.style.display, 'none')
  assert.equal(tickFn, null)
  assert.ok(cleared >= 1)

  const card = () => overlay._tasRefs.stage.style.display === 'flex'
  const tick = () => { now += 1000; if (!video.paused) video.currentTime++; tickFn() }
  const blanked = { hasAds: true, isStrippingAdSegments: true, adBlank: true }
  // 4. An ad is marked but the stream itself is still being served or shown: nothing may cover it
  brightness = 120
  ctx._update({ hasAds: true, isStrippingAdSegments: true, adBlank: false }); assert.equal(card(), false)
  ctx._update(blanked); assert.equal(card(), false, 'buffered stream still playing')
  now += 1000; tickFn(); assert.equal(card(), true, 'picture frozen')
  tick(); assert.equal(card(), false, 'stream moving again')
  brightness = 0; tick(); assert.equal(card(), true, 'black')
  // 5. While the card is up the stream can't be paused, by button, key or anything else
  const el = (hit) => ({ closest: (sel) => sel.includes(hit) ? {} : null })
  const press = (type, target, more = {}) => { let stopped = false; pageHandlers[type]({ type, target, isTrusted: true, preventDefault () {}, stopImmediatePropagation () { stopped = true }, ...more }); return stopped }
  const button = el('player-play-pause-button'); const body = el('nothing')
  const presses = () => [press('click', button), press('keydown', body, { code: 'Space' }), press('keydown', body, { code: 'KeyK' })]
  assert.deepEqual(presses(), [true, true, true])
  assert.deepEqual([press('click', body), press('keydown', el('textarea'), { code: 'KeyK' }), press('keydown', body, { code: 'KeyM' })], [false, false, false], 'chat and other controls still work')
  video.paused = true; ctx.playerBufferState.userPauseIntent = true
  assert.deepEqual(presses(), [false, false, false], 'play always works')
  tick(); assert.deepEqual([video.paused, ctx.playerBufferState.userPauseIntent, card()], [false, false, true])
  // paused by a media key right before the ad ended
  video.paused = true; ctx.playerBufferState.userPauseIntent = true
  ctx._update({ hasAds: false }); assert.deepEqual([video.paused, card()], [false, false])
  assert.deepEqual(presses(), [false, false, false], 'pausing works again after the ad')
  // 6. Paused before the ad, with the stream in view: left alone
  brightness = 120; video.paused = true
  ctx._update(blanked); tick(); tick(); assert.deepEqual([video.paused, card()], [true, false])
  ctx._update({ hasAds: false })
  // 7. All backups ad-laden on black video (even before ConsecutiveAllStrippedPolls > 0): card shows
  brightness = 0; video.paused = false
  ctx._update({ hasAds: true, isStrippingAdSegments: true, allBackupsAdLaden: true, activeBackupPlayerType: 'autoplay', adBlank: false, adRemainingMs: 15000 })
  assert.equal(card(), true, 'allBackupsAdLaden with black screen must show card')
  ctx._update({ hasAds: false })
}
// 8. Mobile Twitch (m.twitch.tv): no .video-player class, late-mounted [data-a-target="video-player"], compact 412x232 sizing
{
  let now = 1_700_000_000_000
  let tickFn = null
  const makeEl = (tag) => {
    const el = { tag, className: '', dir: '', textContent: '', clientWidth: 412, clientHeight: 232, style: { cssText: '', display: '' }, children: [], isConnected: true }
    el.appendChild = (c) => { el.children.push(c); return c }
    if (tag === 'canvas') el.getContext = () => ({ drawImage () {}, getImageData: () => ({ data: new Uint8ClampedArray(16 * 9 * 4).fill(0) }) })
    el.querySelector = (sel) => sel === '.tas-adblock-overlay' ? el.children.find((c) => c.className === 'tas-adblock-overlay') || null : null
    return el
  }
  let mountedPlayer = null
  const video = { readyState: 0, videoWidth: 0, currentTime: 0, paused: false, ended: false }
  const ctx = {
    Date: { now: () => now },
    Math, String, Object,
    setInterval: (fn) => { tickFn = fn; return 99 },
    clearInterval: (id) => { if (id === 99) tickFn = null },
    document: {
      documentElement: { lang: 'ar' },
      createElement: makeEl,
      querySelector: (s) => s === '[data-a-target="video-player"]' ? mountedPlayer : null
    },
    navigator: { language: 'ar-SA' },
    window: { addEventListener () {} },
    console: { log () {} },
    cachedPlayerRootDiv: null,
    isActivelyStrippingAds: false,
    playerBufferState: { isLive: true, contentType: 'live', loggedBannerNotLive: false, userPauseIntent: false },
    getPlayerVideoElement: () => video,
    getPlayerAndState: () => null,
    isDocumentHidden: () => false,
    isPlayerBufferingPause: () => false,
    playPlayer () {},
    hideTwitchAdOverlays () {}
  }
  vm.runInNewContext(blockSrc + '\nthis._update = updateAdblockBanner;', ctx)
  // First poll arrives BEFORE m.twitch.tv mounts [data-a-target="video-player"]
  ctx._update({ hasAds: true, isStrippingAdSegments: true, allBackupsAdLaden: true, activeBackupPlayerType: 'autoplay', adBlank: false, adRemainingMs: 20000 })
  assert.ok(typeof tickFn === 'function', 'ticking armed while waiting for mobile player mount')
  // Mobile player mounts on next tick
  mountedPlayer = makeEl('div')
  now += 1000; tickFn()
  const overlay = mountedPlayer.children[0]
  assert.ok(overlay, 'overlay attached to [data-a-target="video-player"] on m.twitch.tv')
  assert.ok(overlay.style.cssText.includes('transform:none'), 'neutralizes m.twitch.tv ScAspectRatio translateY(-50%)')
  assert.ok(overlay.style.cssText.includes('min-height:0'), 'resets ScAspectRatio min-height:100%')
  assert.equal(overlay.style.display, 'block')
  assert.equal(overlay._tasRefs.stage.style.display, 'flex')
  assert.equal(overlay._tasRefs.stage.style.inset, '0', 'compact mobile layout inset')
  assert.equal(overlay._tasRefs.title.style.fontSize, '13px', 'compact mobile font size')
  assert.ok(overlay._tasRefs.count.textContent.includes('19'), overlay._tasRefs.count.textContent)
}
ok('Twitch card never covers a running stream, and the stream cannot be paused behind it')
ok('Twitch blank-screen card works on desktop and mobile m.twitch.tv in 30 languages')

console.log(`\n${n} Twitch tests passed`)
