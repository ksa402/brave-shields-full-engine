// Node smoke test of the WASM engine with the imported Brave data.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ext = path.join(root, 'extension')
const m = await import(new URL('file:///' + path.join(ext, 'engine/shields_engine.js').replace(/\\/g, '/')))
m.initSync({ module: fs.readFileSync(path.join(ext, 'engine/shields_engine_bg.wasm')) })
const catalog = JSON.parse(fs.readFileSync(path.join(ext, 'data/list_catalog.json'), 'utf8'))
const d = new m.EngineBuilder(), a = new m.EngineBuilder()
let t = performance.now()
for (const e of catalog) {
  const f = path.join(ext, 'data/lists', e.uuid + '.txt')
  if (!fs.existsSync(f) || !e.default_enabled) continue
  ;(e.first_party_protections ? d : a).add_list(fs.readFileSync(f, 'utf8'), e.permission_mask || 0)
}
const s = new m.Shields(d, a)
console.log('build ms', Math.round(performance.now() - t))
console.log('resources', s.use_resources(fs.readFileSync(path.join(ext, 'data/resources.json'), 'utf8')))
const dd = s.serialize_default(), ad = s.serialize_additional()
console.log('serialized KB', Math.round(dd.length / 1024), Math.round(ad.length / 1024))
t = performance.now(); const s2 = m.Shields.deserialize(dd, ad); s2.use_resources(fs.readFileSync(path.join(ext, "data/resources.json"), "utf8")); console.log("deserialize+resources ms", Math.round(performance.now() - t))
const cases = [
  ['https://www.googletagmanager.com/gtm.js?id=X', 'script', 'https://example.com/'],
  ['https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'script', 'https://example.com/'],
  ['https://www.google-analytics.com/analytics.js', 'script', 'https://example.com/'],
  ['https://example.com/ads/banner.js', 'script', 'https://example.com/'],
  ['https://cdn.jsdelivr.net/npm/jquery', 'script', 'https://example.com/'],
  ['https://connect.facebook.net/en_US/fbevents.js', 'script', 'https://news.com/'],
]
for (const [u, ty, src] of cases) {
  for (const ag of [false, true]) console.log(ag ? 'AGG' : 'STD', ty, u.slice(0, 60), s2.should_start_request(u, ty, src, 'GET', ag))
}
const cr = JSON.parse(s2.url_cosmetic_resources('https://www.youtube.com/watch?v=x', false))
console.log('youtube cosmetic: hide', cr.hide_selectors.length, 'force', cr.force_hide_selectors.length, 'script bytes', cr.injected_script.length, 'proc', cr.procedural_actions.length, 'exc', cr.exceptions.length)
console.log('class/id', s2.hidden_class_id_selectors(['adsbygoogle', 'ad-banner', 'article'], ['ad_unit', 'content'], []))
console.log('etld1', m.registrable_domain('https://a.b.example.co.uk/x'), m.same_site('https://x.google.com', 'https://google.com/a'))
