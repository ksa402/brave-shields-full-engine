// Message handling shared by the MV2 background page and the MV3 service worker.
import { engine } from './engine.js'
import { settings, SITE_DEFAULTS, GLOBAL_DEFAULTS } from './settings.js'
import { validSubscriptionUrl } from './lists.js'
import { checkForUpdate, updateState } from './updates.js'
import { forget } from './forget.js'
import { PLUS } from '../shared/edition.js'
import { HostRules } from '../shared/hostrules.js'
import { safeSelector } from '../shared/safe-css.js'

// Web pages run our content scripts; a compromised one must not be able to
// change settings. Only these messages are accepted from content scripts.
const FROM_PAGES = new Set(['frameConfig', 'hiddenClassIdSelectors', 'injectStylesheet', 'userGesture', 'pickerFilter'])
export const allowed = (msg, sender) => FROM_PAGES.has(msg?.type) || (sender.url || '').startsWith(chrome.runtime.getURL(''))

const known = (patch, defaults) => Object.fromEntries(Object.entries(patch || {}).filter(([k]) => Object.hasOwn(defaults, k)))

// `host##selector` from the element picker, or null if it doesn't look sane
export function pickerFilter (pageUrl, selector) {
  let host
  try { host = new URL(pageUrl).hostname.replace(/^www\./, '') } catch { return null }
  // `,` and `~` mean something in a rule, and a host name can have them
  if (!/^([a-z0-9_-]+(\.[a-z0-9_-]+)*|\[[0-9a-f:.]+\])$/.test(host) || typeof selector !== 'string' || !selector.trim() || selector.length > 1000 || !safeSelector(selector) || /[\r\n]|^\s*(\+js|\^)|:(style|remove|remove-attr|remove-class)\(/.test(selector)) return null
  return `${host}##${selector.trim()}`
}

async function addCustomFilter (line) {
  const cur = settings.global.customFilters
  if (cur.split(/\r?\n/).includes(line)) return
  await settings.setGlobal({ customFilters: (cur.trimEnd() ? cur.trimEnd() + '\n' : '') + line + '\n' })
}

// Rules per site and domain. One: { from, to, kind, action or null }. All: { text }
const hostRuleHandlers = {
  setHostRule: async (m) => {
    const rules = new HostRules(settings.global.hostRules)
    const ok = rules.set(m.from, m.to, m.kind, m.action)
    if (ok) await settings.setGlobal({ hostRules: rules.toString() })
    return { ok, rules: settings.global.hostRules }
  },
  setHostRules: async (m) => {
    const rules = new HostRules(m.text)
    if (!rules.bad.length) await settings.setGlobal({ hostRules: rules.toString() })
    return { bad: rules.bad }
  }
}

const handlers = {
  ...(PLUS ? hostRuleHandlers : {}),
  setSite: async (m) => { await settings.setSite(m.host, known(m.patch, SITE_DEFAULTS)); return settings.forHost(m.host) },
  setDefaults: async (m) => { await settings.setDefaults(known(m.patch, SITE_DEFAULTS)); return true },
  setForget: (m) => forget.set(m.site, m.on),
  setGlobal: async (m) => { await settings.setGlobal(known(m.patch, GLOBAL_DEFAULTS)); return true },
  setList: async (m) => { await settings.setGlobal({ lists: { ...settings.global.lists, [m.uuid]: !!m.enabled } }); return true },
  resetAll: async () => { await settings.resetAll(); return true },
  exportSettings: async () => settings.exportData(),
  importSettings: async (m) => {
    try { await settings.importData(m.data); return { ok: true } } catch (e) { return { ok: false, error: e.message } }
  },
  addSubscription: async (m) => {
    const url = validSubscriptionUrl(m.url)
    if (!url) return { ok: false, error: 'url' }
    const subs = settings.global.subscriptions
    if (subs.some((s) => s.url === url)) return { ok: false, error: 'exists' }
    try {
      const text = await engine.download({ title: url, sources: [{ url }] })
      const title = /^! *title: *(.+)$/im.exec(text.slice(0, 4000))?.[1]?.trim().slice(0, 200) || url
      await settings.setGlobal({ subscriptions: [...subs, { url, title }], lists: { ...settings.global.lists, ['sub:' + url]: true } })
      return { ok: true, title }
    } catch (e) { return { ok: false, error: e.message } }
  },
  removeSubscription: async (m) => {
    const { [m.uuid]: _, ...lists } = settings.global.lists
    await settings.setGlobal({ subscriptions: settings.global.subscriptions.filter((s) => 'sub:' + s.url !== m.uuid), lists })
    return true
  },
  pickerFilter: async (m, sender) => {
    const line = pickerFilter(sender.url, m.selector)
    if (!line) return { ok: false }
    await addCustomFilter(line)
    return { ok: true, line }
  },
  getUpdate: updateState,
  checkUpdate: checkForUpdate,
  getOptions: async () => ({
    global: settings.global,
    defaults: settings.defaults,
    sites: settings.sites,
    forgetSites: forget.sites(),
    engine: engine.status,
    lists: engine.catalog.map((e) => ({ uuid: e.uuid, group: e.group, title: e.title, desc: e.desc, langs: e.langs, hidden: !!e.hidden, enabled: engine.isEnabled(e), firstParty: !!e.first_party_protections }))
  })
}

// Returns a promise, or null when the message isn't one of these
export function handleShared (msg, sender) {
  return Object.hasOwn(handlers, msg.type) ? handlers[msg.type](msg, sender) : null
}
