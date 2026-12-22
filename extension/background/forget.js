// "Forget me when I close this site": cookies and stored data go away once no
// tab shows the site any more.
//
// - the last tab is closed: right away
// - the tab moves on to another site: after a short while, in case it comes
//   back, and never while that tab is on a sign-in or payment page
// - the whole browser is closed: when it starts again
//
// It's kept per site (example.com with all its subdomains). What still has to be
// cleared is stored, so it survives the MV3 worker and the browser shutting down.
import { FIREFOX } from '../shared/firefox.js'
import { settings } from './settings.js'
import { isSignIn, looksLikeSignIn } from './popups.js'

const KEY = 'forget'
const ALARM = 'forget'
export const GRACE = 30000
const MAX_ORIGINS = 5000 // a site can make up any number of subdomains
const BATCH = 500
const SIGN_IN_LIMIT = 30 * 60000 // any address can look like a sign-in page

const hostOf = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname : '' } catch { return '' } }
const signingIn = (url) => isSignIn(url) || looksLikeSignIn(url)

const browserEnv = {
  now: () => Date.now(),
  tabs: () => new Promise((resolve) => chrome.tabs.query({}, (l) => resolve((l || []).map((t) => ({ id: t.id, url: t.url || '', next: t.pendingUrl || '' }))))),
  load: async () => (await chrome.storage.local.get(KEY))[KEY] || {},
  save: (v) => chrome.storage.local.set({ [KEY]: v }),
  wake: () => chrome.alarms.create(ALARM, { delayInMinutes: GRACE / 60000 }),
  clear: (origins) => new Promise((resolve) => {
    const done = () => { if (chrome.runtime.lastError) console.warn('Shields:', chrome.runtime.lastError.message); resolve() }
    if (FIREFOX) {
      chrome.browsingData.remove({ hostnames: [...new Set(origins.map(hostOf))] }, { cookies: true, localStorage: true, indexedDB: true, serviceWorkers: true }, done)
    } else {
      chrome.browsingData.remove({ origins },
        { cookies: true, localStorage: true, indexedDB: true, cacheStorage: true, serviceWorkers: true, fileSystems: true }, done)
    }
  })
}

export class Forget {
  constructor (config = settings, env = browserEnv) {
    this.settings = config
    this.env = env
    this.etld1 = () => ''
    this.cleared = () => {} // called with each site that was
    this.pending = null // site -> { hosts: origins visited (older versions: host names), away: tabs signing in somewhere }
    this.left = new Map() // site -> when its last tab moved on
    this.queue = Promise.resolve()
  }

  // Top level of the background script; `ready` resolves once settings and engine are loaded
  listen (etld1, ready) {
    this.etld1 = etld1
    const go = (fn) => ready().then(fn).catch((e) => console.error('Shields:', e))
    chrome.webNavigation.onCommitted.addListener((d) => {
      if (d.frameId === 0) go(() => this.navigated(d.tabId, d.url))
      else if (/^https?:/.test(d.url)) go(() => this.visited(d.url))
    })
    chrome.tabs.onRemoved.addListener((tabId) => go(() => this.check({ closed: tabId })))
    chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) go(() => this.check()) })
  }

  siteOf (url) { return this.etld1(url) || hostOf(url) }
  sites () { return [...new Set(Object.entries(this.settings.sites).filter(([, s]) => s.forget).map(([h]) => this.siteOf(`https://${h}/`)))].sort() }
  has (url) { const site = this.siteOf(url); return !!site && this.sites().includes(site) }

  // What someone typed in the settings: a domain or a whole address
  parse (text) {
    const typed = String(text || '').trim()
    const url = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`
    const host = hostOf(url)
    if (!/^[a-z0-9.-]+$/i.test(host)) return ''
    return this.etld1(url) || (host === 'localhost' || /^\d+(\.\d+){3}$/.test(host) ? host : '')
  }

  async set (text, on) {
    const site = this.parse(text)
    if (!site) return { ok: false }
    for (const [h, s] of Object.entries(this.settings.sites)) {
      if (s.forget && h !== site && this.siteOf(`https://${h}/`) === site) await this.settings.setSite(h, { forget: false })
    }
    await this.settings.setSite(site, { forget: !!on })
    if (on) for (const t of await this.env.tabs()) await this.visited(t.url)
    else await this.run(() => { delete this.pending[site]; this.left.delete(site) })
    return { ok: true, site }
  }

  // One at a time: events overlap
  run (fn) {
    const job = this.queue.then(async () => {
      this.pending ||= await this.env.load()
      const before = JSON.stringify(this.pending)
      await fn()
      if (JSON.stringify(this.pending) !== before) await this.env.save(this.pending)
    })
    this.queue = job.catch(() => {})
    return job
  }

  note (url) {
    if (!this.has(url)) return
    const p = (this.pending[this.siteOf(url)] ||= { hosts: [], away: [] })
    // Browsers keep data per origin, and another port is another origin
    const { origin } = new URL(url)
    if (!p.hosts.includes(origin) && p.hosts.length < MAX_ORIGINS) p.hosts.push(origin)
  }

  visited (url) { return this.run(() => this.note(url)) }

  navigated (tabId, url) {
    return this.run(async () => {
      this.note(url)
      if (!Object.keys(this.pending).length) return
      const open = this.openSites((await this.env.tabs()).map((t) => t.id === tabId ? { id: tabId, url, next: '' } : t))
      for (const [site, p] of Object.entries(this.pending)) {
        if (open.has(site)) { this.left.delete(site); p.away = []; continue }
        const was = p.away.includes(tabId)
        const first = !this.left.has(site)
        if ((first || was) && signingIn(url)) { if (!was) { p.away.push(tabId); p.since = this.env.now() } } else p.away = p.away.filter((id) => id !== tabId)
        if (first || was) { this.left.set(site, this.env.now()); this.env.wake() }
      }
    })
  }

  openSites (tabs) { return new Set(tabs.flatMap((t) => [t.url, t.next]).filter(hostOf).map((u) => this.siteOf(u))) }

  // Clears every site that is due
  check ({ closed } = {}) {
    return this.run(async () => {
      if (!Object.keys(this.pending).length) return
      const tabs = (await this.env.tabs()).filter((t) => t.id !== closed)
      const open = this.openSites(tabs)
      const wanted = new Set(this.sites())
      for (const [site, p] of Object.entries(this.pending)) {
        if (!wanted.has(site)) { delete this.pending[site]; continue }
        if (open.has(site)) continue
        if (this.env.now() - (p.since || 0) < SIGN_IN_LIMIT && p.away.some((id) => tabs.some((t) => t.id === id && signingIn(t.url)))) continue
        if (this.env.now() - (this.left.get(site) || 0) < GRACE - 1000) { this.env.wake(); continue }
        const both = (host) => [`https://${host}`, `http://${host}`]
        const origins = [...new Set([site, `www.${site}`, ...p.hosts].flatMap((o) => {
          if (!o.includes('://')) return both(o)
          const { port, hostname } = new URL(o)
          return port ? [o] : both(hostname)
        }))]
        for (let i = 0; i < origins.length; i += BATCH) await this.env.clear(origins.slice(i, i + BATCH))
        await this.cleared(site)
        delete this.pending[site]
        this.left.delete(site)
      }
    })
  }

  // Tabs that are already open, then whatever the last session left behind
  async start () {
    for (const t of await this.env.tabs()) await this.visited(t.url)
    await this.check()
  }
}

export const forget = new Forget()
