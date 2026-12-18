// Is another ad blocker on as well? Two at once can break pages and make it
// hard to tell which one did.
//
// Seeing other extensions needs the "management" permission, so it's optional:
// asked for only when the user presses the button, and only the names are read,
// on this device. Nothing is ever switched off from here.

const PERMISSION = { permissions: ['management'] }
const BLOCKER = /\bu\s?block|\bad\s?-?block|\badguard|ad\s?nauseam|\bghostery|\bshields\b/i
const NOT_BLOCKER = /\bvpn\b|password|\bmail\b/i

export const isBlocker = (e, ownId) => e.id !== ownId && e.type === 'extension' && e.enabled && BLOCKER.test(e.name) && !NOT_BLOCKER.test(e.name)

const call = (fn, ...args) => new Promise((resolve) => fn(...args, (r) => { resolve(chrome.runtime.lastError ? undefined : r) }))

export const canCheck = async () => !!await call(chrome.permissions.contains, PERMISSION)
// must be called straight from a click
export const askToCheck = async () => !!await call(chrome.permissions.request, PERMISSION)
export const stopChecking = () => call(chrome.permissions.remove, PERMISSION)

export async function findBlockers () {
  const all = await call(chrome.management.getAll)
  return (all || []).filter((e) => isBlocker(e, chrome.runtime.id)).map(({ id, name }) => ({ id, name }))
}

// { tip: false once the hint was answered, ignored: ids the user doesn't want to hear about }
export const loadChoices = async () => ({ tip: true, ignored: [], ...(await chrome.storage.local.get('blockers')).blockers })
export const saveChoices = (patch) => loadChoices().then((c) => chrome.storage.local.set({ blockers: { ...c, ...patch } }))

// Firefox doesn't let extensions open about:addons
export const extensionsPage = (id) => typeof browser === 'undefined' ? `chrome://extensions/?id=${id}` : null
