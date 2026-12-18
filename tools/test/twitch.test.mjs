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
new vm.Script(vaftMv3, { filename: 'vaft.js' })
ok('MV3 twitch/vaft.js parses cleanly as valid JS')

const vaftMv2 = fs.readFileSync(path.join(ext, 'twitch/vaft_mv2.js'), 'utf8')
const sandbox = { self: {} }
vm.runInNewContext(vaftMv2, sandbox)
assert.equal(typeof sandbox.self.__shieldsTwitchVaft, 'string')
assert.ok(sandbox.self.__shieldsTwitchVaft.length > 100000)
new vm.Script(sandbox.self.__shieldsTwitchVaft, { filename: 'vaft_body.js' })
ok('MV2 twitch/vaft_mv2.js exposes valid vaft script string')

console.log(`\n${n} Twitch tests passed`)
