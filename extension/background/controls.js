// Everything the browser can enforce natively: cookies, scripts, notifications
// and privacy switches. Shared by the MV2 and MV3 builds.
//
// Cookies use the browser's own cookie rules rather than header stripping, so
// partitioned (CHIPS) cookies keep working, document.cookie and storage are
// covered too, and everything is undone when the extension is removed.

import { engine } from './engine.js'

const ALL = '<all_urls>'
const pat = (host) => `*://${host}/*`
const call = (fn) => new Promise((resolve) => fn((r) => {
  const e = chrome.runtime.lastError
  if (e) console.warn('browser setting not applied:', e.message)
  resolve(r)
}))

// [{ primaryPattern, secondaryPattern?, setting }]. Pure, for the tests.
// For cookies the primary pattern is the cookie's site, the secondary the page.
export function cookieRules (settings, siteOf = (host) => host) {
  const mode = (s) => s.shields ? s.cookies : 'off'
  const base = mode(settings.defaults)
  const rules = []
  if (base === 'all') rules.push({ primaryPattern: ALL, setting: 'block' })
  for (const host of Object.keys(settings.sites)) {
    const m = mode(settings.forHost(host))
    if (m === base) continue
    const p = pat(host)
    if (m === 'off') rules.push({ primaryPattern: ALL, secondaryPattern: p, setting: 'allow' })
    if (m === 'cross-site') {
      if (base === 'off') rules.push({ primaryPattern: ALL, secondaryPattern: p, setting: 'block' })
      rules.push({ primaryPattern: `*://*.${siteOf(host)}/*`, secondaryPattern: p, setting: 'allow' })
    }
    if (m === 'all') rules.push({ primaryPattern: ALL, secondaryPattern: p, setting: 'block' }, { primaryPattern: p, setting: 'block' })
  }
  return { rules, blockThirdParty: base === 'cross-site' }
}

export function scriptRules (settings) {
  const on = (s) => s.shields && s.scripts
  const base = on(settings.defaults)
  const rules = base ? [{ primaryPattern: ALL, setting: 'block' }] : []
  for (const host of Object.keys(settings.sites)) {
    const v = on(settings.forHost(host))
    if (v !== base) rules.push({ primaryPattern: pat(host), setting: v ? 'block' : 'allow' })
  }
  return rules
}

async function contentSetting (api, rules) {
  await call((cb) => api.clear({}, cb))
  for (const r of rules) await call((cb) => api.set(r, cb))
}

// Only ever pushes a switch towards more privacy; otherwise hands it back to the user
async function privacy (setting, on, value) {
  if (!setting) return
  if (on) await call((cb) => setting.set({ value }, cb))
  else await call((cb) => setting.clear({}, cb))
}

async function apply (settings) {
  const g = settings.global
  const cs = chrome.contentSettings
  const { network = {}, websites = {} } = chrome.privacy || {}
  if (cs) {
    const cookies = cookieRules(settings, (host) => /^[\d.]+$/.test(host) ? host : engine.etld1(`https://${host}/`) || host)
    await contentSetting(cs.cookies, cookies.rules)
    await privacy(websites.thirdPartyCookiesAllowed, cookies.blockThirdParty, false)
    await contentSetting(cs.javascript, scriptRules(settings))
    await contentSetting(cs.notifications, g.noNotifications ? [{ primaryPattern: ALL, setting: 'block' }] : [])
  } else {
    // Firefox: cookies from other sites are kept in a separate jar per site.
    // Per-site choices are applied in main.js, on the headers.
    const d = settings.defaults
    const mode = d.shields ? d.cookies : 'off'
    await privacy(websites.cookieConfig, mode !== 'off', { behavior: mode === 'all' ? 'reject_all' : 'reject_trackers_and_partition_foreign' })
  }
  await privacy(network.webRTCIPHandlingPolicy, g.webrtc, 'default_public_interface_only')
  await privacy(network.networkPredictionEnabled, g.noPrefetch, false)
  await privacy(websites.hyperlinkAuditingEnabled, g.noPings, false)
  for (const k of ['topicsEnabled', 'fledgeEnabled', 'adMeasurementEnabled', 'relatedWebsiteSetsEnabled']) await privacy(websites[k], g.noPings, false)
}

let queue = Promise.resolve()
export function applyControls (settings) {
  queue = queue.then(() => apply(settings)).catch((e) => console.error('browser settings:', e))
  return queue
}
