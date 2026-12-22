// Looks for a new release on GitHub once a day (can be turned off).
// Installing it is up to the user: see options/updates.js.
import { settings } from './settings.js'
import { LATEST, newer, pickRelease, findRelease, savedCheck, saveCheck } from '../shared/updater.js'

const DAY = 24 * 60 * 60 * 1000
const current = () => chrome.runtime.getManifest().version

export async function updateState () {
  const s = await savedCheck()
  const release = s.release && newer(s.release.version, current()) ? s.release : null
  return { version: current(), release, checkedAt: s.checkedAt || 0, error: s.error || null }
}

export async function checkForUpdate () {
  const prev = await savedCheck()
  try {
    const r = await fetch(LATEST, { cache: 'no-cache', credentials: 'omit', headers: { accept: 'application/vnd.github+json' } })
    let release
    if (r.ok) release = pickRelease(await r.json())
    else release = await findRelease()
    await saveCheck({ release, checkedAt: Date.now() })
  } catch (e) {
    await saveCheck({ ...prev, error: e.message })
  }
  return updateState()
}

export async function dailyCheck () {
  if (settings.global.updateCheck && Date.now() - ((await savedCheck()).checkedAt || 0) > DAY) await checkForUpdate()
}
