// Unit tests for the JS ports (run: node tools/test/units.test.mjs)
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ext = path.join(root, 'extension')
const imp = (p) => import(pathToFileURL(path.join(ext, p)).href)
const m = await imp('engine/shields_engine.js')
m.initSync({ module: fs.readFileSync(path.join(ext, 'engine/shields_engine_bg.wasm')) })
const { Debouncer } = await imp('background/debounce.js')
const { QueryFilter } = await imp('background/queryfilter.js')
const data = (f) => JSON.parse(fs.readFileSync(path.join(ext, 'data', f), 'utf8'))
let n = 0
const ok = (name) => { n++; console.log('ok', name) }

const d = new Debouncer(data('debounce.json'), m.registrable_domain)
assert.equal(d.debounce('https://go.skimresources.com/?id=1&url=https%3A%2F%2Fwww.example.com%2Fpage'), 'https://www.example.com/page'); ok('debounce redirect param')
assert.equal(d.debounce('https://go.skimresources.com/?id=1&url=https%3A%2F%2Fskimresources.com%2Fx'), null); ok('debounce never same site')
assert.equal(d.debounce('https://www.example.com/?url=https://other.com/'), null); ok('debounce ignores unknown hosts')

const q = new QueryFilter(data('query-filter.json'), m.same_site)
assert.equal(q.maybeApply({ url: 'https://shop.com/item?id=5&fbclid=abc&gclid=x', method: 'GET', initiator: 'https://facebook.com' }), 'https://shop.com/item?id=5'); ok('query filter strips fbclid/gclid cross-site')
assert.equal(q.maybeApply({ url: 'https://shop.com/item?id=5&fbclid=abc', method: 'GET', initiator: 'https://www.shop.com' }), null); ok('query filter skips same-site')
assert.equal(q.maybeApply({ url: 'https://shop.com/item?fbclid=abc', method: 'GET' }), 'https://shop.com/item'); ok('query filter typed URL')
assert.equal(q.maybeApply({ url: 'https://shop.com/item?fbclid=abc', method: 'POST' }), null); ok('query filter GET only')

// SHA-256 / HMAC port in shared/farbling.js against Node crypto
const src = fs.readFileSync(path.join(ext, 'shared/farbling.js'), 'utf8')
const body = src.slice(src.indexOf('const K = new Uint32Array'), src.indexOf('// ---- PerturbPixelsInternal'))
const token = '00112233445566778899aabbccddeeff'
const tokenBytes = Buffer.from(token, 'hex')
const hmacFn = new Function('tokenBytes', body + '; return { sha256, hmac }')(tokenBytes)
for (const len of [0, 1, 55, 56, 63, 64, 65, 1000, 123457]) {
  const buf = crypto.randomBytes(len)
  assert.equal(Buffer.from(hmacFn.sha256([buf])).toString('hex'), crypto.createHash('sha256').update(buf).digest('hex'))
  assert.equal(Buffer.from(hmacFn.hmac(buf)).toString('hex'), crypto.createHmac('sha256', tokenBytes).update(buf).digest('hex'))
}
ok('sha256 + hmac match node:crypto')

// CSP rules exposed
const b = new m.EngineBuilder(); b.add_list('||example.com^$csp=script-src \'none\'', 0)
const s = new m.Shields(new m.EngineBuilder(), b)
assert.equal(s.csp_directives('https://example.com/', 'document', 'https://example.com/'), "script-src 'none'"); ok('csp directives')
// standard vs aggressive on first-party requests (default engine)
const dflt = new m.EngineBuilder(); dflt.add_list('||ads.example.com^', 0)
const s2 = new m.Shields(dflt, new m.EngineBuilder())
assert.equal(JSON.parse(s2.should_start_request('https://ads.example.com/a.js', 'script', 'https://www.example.com/', 'GET', false)).matched, false)
assert.equal(JSON.parse(s2.should_start_request('https://ads.example.com/a.js', 'script', 'https://www.example.com/', 'GET', true)).matched, true)
assert.equal(JSON.parse(s2.should_start_request('https://ads.example.com/a.js', 'script', 'https://news.com/', 'GET', false)).matched, true)
ok('standard mode spares first-party, aggressive blocks it')
console.log(`\n${n} tests passed`)
