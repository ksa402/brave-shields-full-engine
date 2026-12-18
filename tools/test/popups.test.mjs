// Unit tests for the popup blocker (run: node tools/test/popups.test.mjs)
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../extension')
const removed = []; const updated = []
globalThis.chrome = { runtime: {}, tabs: { remove: (id, cb) => { removed.push(id); cb?.() }, update: (id, p, cb) => { updated.push([id, p]); cb?.() } } }
const { PopupBlocker, PopupFilters } = await import(pathToFileURL(path.join(ext, 'background/popups.js')).href)
let n = 0; const ok = (m) => { n++; console.log('ok', m) }

const f = new PopupFilters()
f.addList(fs.readFileSync(path.join(ext, 'data/lists/default.txt'), 'utf8'))
assert.ok(f.size > 1000); ok(`parsed ${f.size} $popup rules from Brave's default list`)
const g = new PopupFilters()
g.addList('||adnet.example^$popup\n@@||adnet.example/ok^$popup\n$popup,domain=site.com\n||x.com^$popup,~third-party\n*$popup')
assert.equal(g.matches('https://adnet.example/a', 'https://news.com/', true), true)
assert.equal(g.matches('https://adnet.example/ok/a', 'https://news.com/', true), false)
assert.equal(g.matches('https://anything.net/', 'https://www.site.com/', true), true)
assert.equal(g.matches('https://anything.net/', 'https://other.com/', true), false)
assert.equal(g.matches('https://x.com/', 'https://x.com/', false), true)
ok('$popup matching: anchors, exceptions, domain=, party, bare rules')

const site = (u) => new URL(u).hostname.split('.').slice(-2).join('.')
const blocked = []
const tabUrls = { 1: 'https://witanime.site/' }
const mk = (over = {}) => new PopupBlocker({
  etld1: site, sameSite: (a, b) => site(a) === site(b), settingsFor: () => ({ shields: true, popups: true }),
  tabUrl: (id) => tabUrls[id] || '', popupFilters: () => new PopupFilters(), isAdUrl: () => false,
  onBlocked: (tab, url, reason) => blocked.push(reason), ...over
})
const reset = () => { removed.length = updated.length = blocked.length = 0 }

let b = mk(); reset()
b.recordGesture(1, { href: 'https://witanime.site/anime/x', target: '', newTabIntent: false })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'about:blank' })
b.onNavigate(9, 'https://isatissalaam.cyou/abc')
assert.deepEqual([removed, blocked, updated[0]?.[0]], [[9], ['hijack'], 1]); ok('link hijack popunder closed, opener re-focused')

b = mk(); reset()
b.recordGesture(1, { href: 'https://shop.com/item', target: '_blank', newTabIntent: true })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://www.shop.com/item' })
assert.deepEqual([removed, blocked], [[], []]); ok('link opened in a new tab on purpose is allowed')

b = mk(); reset()
b.recordGesture(1, { href: null, interactive: true })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://accounts.google.com/o/oauth2' })
assert.deepEqual(blocked, []); ok('login popup from a button is allowed')

b = mk({ isAdUrl: () => true }); reset()
b.recordGesture(1, { href: null })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://adserver.net/x' })
assert.deepEqual(blocked, ['ad-domain']); ok('ad-domain popup from a button closed')

b = mk({ settingsFor: () => ({ shields: true, popups: false }) }); reset()
b.recordGesture(1, { href: 'https://witanime.site/a' })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://ads.net/' })
assert.deepEqual(blocked, []); ok('per-site "allow popups" respected')

b = mk(); reset()
b.recordGesture(1, { href: 'https://witanime.site/ep/1', target: '', newTabIntent: false })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://witanime.site/ep/1' })
const r = b.checkTabUnder(1, 'https://isatissalaam.cyou/x')
assert.deepEqual([r, removed, blocked], [{ redirectUrl: 'https://witanime.site/ep/1' }, [9], ['tab-under']]); ok('tab-under reverted')
b = mk(); reset()
b.recordGesture(1, { href: null, interactive: false })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://random-ad.cyou/' })
assert.deepEqual([removed, blocked], [[9], ['dead-click']]); ok('click on empty space opening another site is closed')

b = mk(); reset()
b.recordGesture(1, { href: null, interactive: true })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://mega.nz/file' })
b.onNavigate(9, 'https://mega.nz/file'); b.onNavigate(9, 'https://mega.nz/other')
assert.deepEqual(blocked, []); ok('download button opening an unlisted site is allowed')

b = mk({ isAdUrl: (u) => u.includes('s8ey.com') }); reset()
b.recordGesture(1, { href: null, interactive: true })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://clean.cyou/' })
b.onNavigate(9, 'https://clean.cyou/'); assert.deepEqual(blocked, [])
b.onNavigate(9, 'https://s8ey.com/afu.php')
assert.deepEqual([removed, blocked], [[9], ['ad-domain']]); ok('ad network later in the redirect chain is caught')

b = mk({ settingsFor: () => ({ shields: true, popups: true, adblock: 'aggressive' }) }); reset()
b.recordGesture(1, { href: null, interactive: true })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://unknown.cyou/' })
b.onCreated({ sourceTabId: 1, tabId: 10, url: 'https://accounts.google.com/' })
assert.deepEqual([removed, blocked], [[9], ['aggressive']]); ok('aggressive mode blocks button popups, logins still allowed')
const { isSearch } = await import(pathToFileURL(path.join(ext, 'background/popups.js')).href)
b = mk({ isAdUrl: () => true }); reset()
b.recordGesture(1, { href: null, interactive: false, browserUi: true })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://www.google.com/search?q=selected+text' })
b.onCreated({ sourceTabId: 1, tabId: 10, url: 'https://anything.example/' })
assert.deepEqual(blocked, []); ok('tabs opened from the right-click menu are never blocked')
b.recordGesture(1, { href: null, interactive: false, browserUi: false })
b.onCreated({ sourceTabId: 1, tabId: 11, url: 'https://random-ad.cyou/' })
assert.deepEqual(blocked, ['ad-domain']); ok('... and the next ordinary click is checked again')
b = mk(); reset()
b.recordGesture(1, { href: null, interactive: false })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://www.google.com.sa/search?q=x' })
assert.deepEqual(blocked, [])
for (const u of ['https://www.google.com/search?q=x', 'https://duckduckgo.com/?q=x', 'https://www.bing.com/search?q=x', 'https://yandex.ru/search/?text=x']) assert.ok(isSearch(u), u)
for (const u of ['https://www.google.com/url?q=https://ad.example', 'https://google.evil.example/search?q=x', 'https://google.evil.co/search?q=x', 'https://notgoogle.com/search?q=x', 'https://ad.example/search?q=x']) assert.ok(!isSearch(u), u)
ok('search results opened for selected text are allowed')
const { isSignIn, looksLikeSignIn } = await import(pathToFileURL(path.join(ext, 'background/popups.js')).href)
const signIn = ['https://accounts.google.com/o/oauth2/v2/auth?client_id=1', 'https://appleid.apple.com/auth/authorize', 'https://login.microsoftonline.com/common/oauth2', 'https://www.facebook.com/v19.0/dialog/oauth?x=1', 'https://github.com/login/oauth/authorize', 'https://x.com/i/oauth2/authorize', 'https://discord.com/oauth2/authorize', 'https://www.paypal.com/checkoutnow?token=1', 'https://acme.okta.com/app/x', 'https://checkout.stripe.com/pay/x', 'https://sso.bank.example/authorize?client_id=a&redirect_uri=b', 'https://idp.school.example/sso?SAMLRequest=abc']
for (const gesture of [{ href: null, interactive: false }, { href: 'https://witanime.site/login', interactive: true }, { href: null, interactive: true }]) {
  for (const u of signIn) { b = mk(); reset(); b.recordGesture(1, gesture); b.onCreated({ sourceTabId: 1, tabId: 9, url: 'about:blank' }); b.onNavigate(9, u); assert.deepEqual(blocked, [], u) }
}
ok(`sign-in and payment windows are allowed from any kind of click (${signIn.length} services)`)
for (const u of ['https://accounts.google.com.evil.example/', 'https://accounts.google.evil.co/', 'https://www.amazon.evil.net/ap/signin', 'https://passport.yandex.evil.ru/', 'https://evilpaypal.com/', 'http://accounts.google.com/', 'https://www.facebook.com/ads', 'https://www.amazon.com/dp/x?tag=aff']) assert.ok(!isSignIn(u), u)
b = mk({ isAdUrl: () => true }); reset(); b.recordGesture(1, { href: null, interactive: false })
b.onCreated({ sourceTabId: 1, tabId: 9, url: 'https://ads.example/?client_id=1&redirect_uri=2' })
assert.ok(looksLikeSignIn('https://ads.example/?client_id=1&redirect_uri=2')); assert.deepEqual(blocked, ['ad-domain'])
ok('look-alike addresses and listed ad domains get no free pass')
console.log(`\n${n} popup tests passed`)
