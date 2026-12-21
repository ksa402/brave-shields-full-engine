// Looks for a new release on GitHub once a day (can be turned off).
// Installing it is up to the user: see options/updates.js and shared/updater.js.
import { settings } from './settings.js'
import { LATEST, newer, pickRelease, findRelease, savedFolder } from '../shared/updater.js'

const DAY = 24 * 60 * 60 * 1000
const current = () => chrome.runtime.getManifest().version
const read = async () => (await chrome.storage.local.get('update')).update || {}

// oneClick: the user has chosen the folder, so the settings page can install it
export async function updateState () {
  const s = await read()
  const release = s.release && newer(s.release.version, current()) ? s.release : null
  return { version: current(), release, oneClick: !!release?.sha256 && !!await savedFolder(), checkedAt: s.checkedAt || 0, error: s.error || null }
}

export async function checkForUpdate () {
  const prev = await read()
  try {
    const r = await fetch(LATEST, { cache: 'no-cache', credentials: 'omit', headers: { accept: 'application/vnd.github+json' } })
    let release
    if (r.ok) release = pickRelease(await r.json())
    else {
      release = await findRelease()
      if (release && release.version === prev.release?.version) release = prev.release // that one may have the checksum
    }
    await chrome.storage.local.set({ update: { release, checkedAt: Date.now() } })
  } catch (e) {
    await chrome.storage.local.set({ update: { ...prev, error: e.message } })
  }
  return updateState()
}

export async function dailyCheck () {
  if (settings.global.updateCheck && Date.now() - ((await read()).checkedAt || 0) > DAY) await checkForUpdate()
}

// The settings page closes when the extension reloads: bring it back to say so
export async function afterUpdate () {
  const { updatedTo } = await chrome.storage.local.get('updatedTo')
  if (!updatedTo) return
  await chrome.storage.local.remove('updatedTo')
  if (updatedTo === current()) chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#updated') })
}
