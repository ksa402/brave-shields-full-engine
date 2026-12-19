// Unit + schema validation tests for the ABP-to-DNR compiler and MV3 build.
// Run: node tools/test/dnr.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ext = path.join(root, 'extension')
const mv3 = path.join(root, 'dist', 'plus-chromium-mv3')
const { convertFilterLine, convertFilterList, isValidDnrDomain } = await import(
  pathToFileURL(path.join(ext, 'background/abp-to-dnr.js')).href
)

let n = 0
const ok = (m) => { n++; console.log('ok', m) }

// 1. Basic domain blocking -> requestDomains
const r1 = convertFilterLine('||ads.example.com^')
assert.deepEqual(r1.condition.requestDomains, ['ads.example.com'])
assert.equal(r1.condition.urlFilter, undefined)
assert.equal(r1.action.type, 'block')
assert.deepEqual(r1.condition.excludedResourceTypes, ['main_frame'])
ok('pure domain rule maps to requestDomains without blocking main_frame')

// 2. Standard vs Aggressive split for default lists
const rStd = convertFilterLine('||tracker.example.com^', { mode: 'standard-default' })
assert.equal(rStd.condition.domainType, 'thirdParty')
const rAgg = convertFilterLine('||tracker.example.com^', { mode: 'aggressive-1p' })
assert.equal(rAgg.condition.domainType, 'firstParty')
assert.equal(convertFilterLine('||tracker.example.com^$1p', { mode: 'standard-default' }), null)
assert.equal(convertFilterLine('||tracker.example.com^$3p', { mode: 'aggressive-1p' }), null)
assert.equal(convertFilterLine('@@||ok.example.com^', { mode: 'standard-default' }).action.type, 'allow')
assert.equal(convertFilterLine('@@||ok.example.com^', { mode: 'aggressive-1p' }), null)
ok('Brave Standard vs Aggressive first-party split')

// 3. Priorities: block < allow < important
const b = convertFilterLine('||ad.com/script.js$script')
const a = convertFilterLine('@@||ad.com/script.js$script')
const imp = convertFilterLine('||ad.com/script.js$script,important')
assert.ok(b.priority < a.priority && a.priority < imp.priority)
ok('priority ordering: block < allow < important')

// 4. $redirect, $removeparam, $csp
const redir = convertFilterLine('||gtm.com/gtm.js$script,redirect=noopjs', { redirectMap: { noopjs: '/redirects/noop.js' } })
assert.deepEqual(redir.action, { type: 'redirect', redirect: { extensionPath: '/redirects/noop.js' } })
// options with slashes of their own belong to the options
for (const l of ['/^https:\\/\\/a\\.com\\/x$/$script,3p,header=etag:/^W\\/"[0-9a-f]{32}"$/', '/a\\/b$/$script,1p,ipaddress=/^1\\.2\\.3$/', '@@/a\\/b/$script,replace=/x$/y/']) assert.equal(convertFilterLine(l), null, l)
for (const [l, re] of [['/^https:\\/\\/a\\.com\\/x$/$script,domain=b.com', '^https:\\/\\/a\\.com\\/x$'], ['@@/a\\/b$/$script', 'a\\/b$'], ['/ads\\/[0-9]+$/', 'ads\\/[0-9]+$']]) assert.equal(convertFilterLine(l).condition.regexFilter, re, l)
assert.equal(convertFilterList('/big[0-9]{9}/$script\n/ok[0-9]/$script', { tooBig: new Set(['big[0-9]{9}']) }).rules.length, 1)
{
  const of = (line) => convertFilterList(line, { redirectMap: { 'a.txt': '/redirects/a.txt', 'big.js': '/redirects/big.js' }, standInData: { '/redirects/a.txt': 'data:text/plain,x' } }).rules.map((r) => [r.action.redirect?.extensionPath || r.action.redirect?.url || r.action.type, r.condition.resourceTypes || r.condition.excludedResourceTypes])
  assert.deepEqual(of('||a.com^$xmlhttprequest,redirect=a.txt'), [['data:text/plain,x', ['xmlhttprequest']]])
  assert.deepEqual(of('||a.com^$script,redirect=big.js'), [['/redirects/big.js', ['script']]])
  assert.deepEqual(of('||a.com^$script,xmlhttprequest,redirect=big.js'), [['/redirects/big.js', ['script']], ['block', ['xmlhttprequest']]])
  const any = of('||a.com/x$redirect=a.txt'); assert.ok(any.length === 2 && any[0][1].includes('xmlhttprequest') && any[0][1].includes('main_frame') && any[1][0].startsWith('data:'))
}
assert.deepEqual(redir.condition.resourceTypes, ['script'])

const remp = convertFilterLine('||example.com^$removeparam=utm_source')
assert.deepEqual(remp.action, { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: ['utm_source'] } } } })
assert.equal(convertFilterLine('||example.com^$removeparam=utm_source', { mode: 'standard-default' }), null)

const csp = convertFilterLine('||bad.com^$csp=script-src \'self\'')
assert.equal(csp.action.type, 'modifyHeaders')
assert.deepEqual(csp.action.responseHeaders, [{ header: 'Content-Security-Policy', operation: 'append', value: "script-src 'self'" }])
assert.deepEqual(csp.condition.resourceTypes, ['main_frame', 'sub_frame'])
ok('$redirect, $removeparam (ignored in default engine) and $csp')

// 5. Skips unsupported / dangerous rules cleanly
assert.equal(convertFilterLine('||ad.com^$badfilter'), null)
assert.equal(convertFilterLine('example.com##.ad'), null)
assert.equal(convertFilterLine('||ad.com^$popup'), null)
assert.equal(convertFilterLine('/regex-ad-[0-9]+/').condition.regexFilter, 'regex-ad-[0-9]+')
assert.equal(convertFilterLine('||ad.com^$domain=site.*'), null)
assert.equal(convertFilterLine('@@||site.com^$elemhide'), null)
assert.equal(convertFilterLine('@@||site.com^$csp=script-src'), null)
assert.equal(convertFilterLine('||*.bad.com^'), null)
ok('skips cosmetic, badfilter, popup-only, regex, entity-domain and invalid urlFilters')

// 6. Domain merging compression
const list = ['||a.example^', '||b.example^', '||c.example^', '||d.example/path.js'].join('\n')
const merged = convertFilterList(list, { startId: 1, allowStartId: 500000 })
assert.equal(merged.rawCount, 4)
assert.equal(merged.rules.length, 2)
const domRule = merged.rules.find((r) => r.condition.requestDomains)
assert.deepEqual(domRule.condition.requestDomains, ['a.example', 'b.example', 'c.example'])
ok('merges pure requestDomains rules with identical conditions')

// 7. Strict Chrome DNR schema validation on EVERY built MV3 ruleset!
const manifest = JSON.parse(fs.readFileSync(path.join(mv3, 'manifest.json'), 'utf8'))
assert.equal(manifest.manifest_version, 3)
assert.ok(manifest.declarative_net_request.rule_resources.length >= 10)

const VALID_TYPES = new Set([
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
  'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket',
  'webtransport', 'webbundle', 'other'
])
const VALID_ACTIONS = new Set(['block', 'redirect', 'allow', 'upgradeScheme', 'modifyHeaders', 'allowAllRequests'])
const ASCII_RE = /^[\x20-\x7e]+$/

let totalEnabled = 0
let totalAll = 0
for (const rs of manifest.declarative_net_request.rule_resources) {
  const file = path.join(mv3, rs.path)
  assert.ok(fs.existsSync(file), `missing ruleset ${rs.path}`)
  const rules = JSON.parse(fs.readFileSync(file, 'utf8'))
  const ids = new Set()
  for (const r of rules) {
    assert.ok(Number.isInteger(r.id) && r.id >= 1, `bad id in ${rs.id}`)
    assert.ok(!ids.has(r.id), `duplicate id ${r.id} in ${rs.id}`)
    ids.add(r.id)
    assert.ok(Number.isInteger(r.priority) && r.priority >= 1, `bad priority ${r.id}`)
    assert.ok(VALID_ACTIONS.has(r.action?.type), `bad action ${r.action?.type}`)
    if (r.action.type === 'redirect' && r.action.redirect?.extensionPath) {
      const p = r.action.redirect.extensionPath
      assert.ok(p.startsWith('/'), `extensionPath must start with /: ${p}`)
      assert.ok(fs.existsSync(path.join(mv3, p.slice(1))), `missing redirect file ${p}`)
    }
    const c = r.condition
    assert.ok(c && typeof c === 'object')
    assert.ok(!(c.resourceTypes && c.excludedResourceTypes), `both resourceTypes and excludedResourceTypes on ${r.id}`)
    for (const t of c.resourceTypes || []) assert.ok(VALID_TYPES.has(t), `invalid type ${t}`)
    for (const t of c.excludedResourceTypes || []) assert.ok(VALID_TYPES.has(t), `invalid excluded type ${t}`)
    if (c.urlFilter !== undefined) {
      assert.ok(c.urlFilter.length > 0 && ASCII_RE.test(c.urlFilter) && !/\s/.test(c.urlFilter), `bad urlFilter: ${c.urlFilter}`)
      assert.ok(!c.urlFilter.startsWith('||*'), `urlFilter starts with ||*: ${c.urlFilter}`)
    }
    for (const field of ['requestDomains', 'excludedRequestDomains', 'initiatorDomains', 'excludedInitiatorDomains']) {
      if (c[field] !== undefined) {
        assert.ok(Array.isArray(c[field]) && c[field].length > 0, `empty ${field} on ${r.id}`)
        for (const d of c[field]) assert.ok(isValidDnrDomain(d), `invalid domain ${d} in ${field}`)
      }
    }
  }
  totalAll += rules.length
  if (rs.enabled) totalEnabled += rules.length
}
assert.ok(totalEnabled > 15000 && totalEnabled <= 30000, `expected 15k..30k enabled std rules (fits guaranteed quota), got ${totalEnabled}`)
assert.ok(totalAll <= 330000, `total static rules ${totalAll} exceeds Chrome 330k pool`)
ok(`validated all ${manifest.declarative_net_request.rule_resources.length} MV3 rulesets (${totalEnabled} default-enabled, ${totalAll} total rules, 0 schema errors)`)

console.log(`\n${n} DNR tests passed`)
