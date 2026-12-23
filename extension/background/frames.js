// Which page a frame belongs to, for the MV2 background page and the MV3 worker.
//
// Everything here comes from the browser, not from the page's process. And a tab's page
// is the one it shows (webNavigation.onCommitted): an address that was only asked for
// may never arrive, and a page can ask for any.
import { contextOf } from './tokens.js'

export const isWeb = (url) => /^https?:\/\//.test(url || '')
export const originOf = (url) => { try { return new URL(url).origin } catch { return '' } }
export const hostOf = (url) => { try { return new URL(url).hostname } catch { return '' } }
export const pageOnly = (url) => (url || '').split('#')[0]

// { top, url }: the addresses that decide a frame's settings and its rules, or null.
// origin: known for blank, blob: and data: documents too, which have no address of
// their own ('null' when they belong to no site).
export function pageOf ({ frameId, url, origin, tabUrl }) {
  const from = isWeb(origin) ? origin + '/' : ''
  const top = frameId === 0 ? (isWeb(url) ? url : from) : [tabUrl, url, from].find(isWeb)
  if (!top) return null
  if (isWeb(url)) return { top, url }
  return { top, url: from && originOf(top) !== origin ? from : top }
}

// The address the panel is about: also for pages that couldn't load and our warnings
export function shownUrl (url) {
  if (url?.startsWith(chrome.runtime.getURL('pages/'))) url = new URL(url).searchParams.get('url')
  return isWeb(url) ? url : ''
}

export const newStats = () => ({ ads: 0, popups: 0, scripts: 0, fingerprinting: 0, httpsUpgrades: 0, redirects: 0, hosts: Object.create(null) }) // hosts: see countHost()

// tabId -> { url, host, site, stats, blocked: the page it shows; next: the one asked for }
export class Tabs extends Map {
  constructor (etld1) {
    super()
    this.etld1 = etld1
    this.contexts = new Map()
  }

  state (tabId) {
    let t = this.get(tabId)
    if (!t) this.set(tabId, t = { url: '', host: '', site: '', stats: newStats(), blocked: [], next: null })
    return t
  }

  // id: the same through all redirects of one navigation
  asked (tabId, url, id) {
    const t = this.state(tabId)
    if (t.next?.url !== url || t.next.id !== id) t.next = { id, url, stats: t.next && t.next.id === id ? t.next.stats : newStats() }
    return t.next
  }

  committed (tabId, url) {
    const t = this.state(tabId)
    const stats = t.next && pageOnly(t.next.url) === pageOnly(url) ? t.next.stats : newStats()
    const web = isWeb(url)
    return Object.assign(t, { url: web ? url : '', host: web ? hostOf(url) : '', site: web ? this.etld1(url) : '', stats, blocked: [], next: null })
  }

  // The page a request belongs to. A new page's first requests can come before it's
  // shown: only that page itself asks as frame 0 with its own origin.
  topOf (d) {
    const t = d.tabId >= 0 ? this.get(d.tabId) : null
    if (t?.next && d.frameId === 0 && isWeb(d.initiator) && d.initiator === originOf(t.next.url) && d.initiator !== originOf(t.url)) return t.next.url
    return t?.url || (isWeb(d.initiator) ? d.initiator + '/' : '')
  }

  statsFor (tabId, top) {
    const t = this.state(tabId)
    return t.next && t.next.url === top ? t.next.stats : t.stats
  }

  // Normal, private or container: see tokens.js
  async context (tabId, tab) {
    if (tab) this.contexts.set(tabId, contextOf(tab))
    if (!this.contexts.has(tabId)) {
      const found = await new Promise((resolve) => chrome.tabs.get(tabId, (t) => { void chrome.runtime.lastError; resolve(t) }))
      if (!found) return contextOf(null)
      this.contexts.set(tabId, contextOf(found))
    }
    return this.contexts.get(tabId)
  }

  forget (tabId) { this.delete(tabId); this.contexts.delete(tabId) }

  // The same without waiting, for a request. Only Firefox says it there
  contextNow (d) {
    return d.cookieStoreId ? contextOf(d) : this.contexts.get(d.tabId) || 'unknown'
  }

  // closed: (contexts that still have a tab) => {}
  watch (closedTab) {
    chrome.tabs.query({}, (all) => { for (const tab of all || []) this.contexts.set(tab.id, contextOf(tab)) })
    chrome.tabs.onCreated.addListener((tab) => { this.contexts.set(tab.id, contextOf(tab)) })
    chrome.tabs.onRemoved.addListener((closed) => {
      chrome.tabs.query({}, (all) => closedTab((all || []).filter((t) => t.id !== closed).map(contextOf)))
    })
  }
}

// Does the frame still show the document that sent this message? (MV2 can't aim at a
// document, only at a frame.)
export const stillThere = (tabId, sender) => new Promise((resolve) => {
  chrome.webNavigation.getFrame({ tabId, frameId: sender.frameId }, (f) => {
    void chrome.runtime.lastError
    resolve(!!f && (f.documentId && sender.documentId ? f.documentId === sender.documentId : originOf(f.url) === originOf(sender.url)))
  })
})

// Hosts that may use HTTP for now: host[:port] -> 'auto' (HTTPS didn't work) or 'user'.
// Strict mode only accepts the user's own choice.
export const mayUseHttp = (allowed, host, mode) => allowed.get(host) === 'user' || (allowed.has(host) && mode !== 'strict')
export const authority = (url) => { try { return new URL(url).host } catch { return '' } }
