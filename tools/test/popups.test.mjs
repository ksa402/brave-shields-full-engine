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
console.log(`\n${n} popup tests passed`)
