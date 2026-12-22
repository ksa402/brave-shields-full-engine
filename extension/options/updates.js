// The "Updates" card on the settings page.
import { t, lang, send } from '../ui/i18n.js'
import { RELEASES, canSelfUpdate, download, install, isOwnFolder, savedFolder, saveFolder, forgetFolder } from '../shared/updater.js'

const $ = (id) => document.getElementById(id)
let state = null
let folder

function render () {
  const { release } = state
  $('updateVersion').textContent = release
    ? `${t('updateAvailable')}: v${release.version} (${t('updateYours')}: v${state.version})`
    : `v${state.version}` + (state.checkedAt ? ` · ${t('updateLatest')}` : '')
  $('updateChecked').textContent = state.checkedAt ? `${t('updateChecked')}: ${new Date(state.checkedAt).toLocaleString(lang)}` : ''
  const self = canSelfUpdate()
  const verified = self && !!release?.sha256 // without a checksum it's a download only
  // One click once the folder is known. Before that, the download, and setting it up is optional.
  $('installUpdate').hidden = !verified || !folder
  $('downloadUpdate').hidden = !release || (verified && !!folder)
  $('setupUpdate').hidden = !verified || !!folder
  $('updateNotes').hidden = !release
  if (release) { $('updateNotes').href = release.page; $('downloadUpdate').href = release.url }
  $('updateHelp').hidden = !release || (self && !verified)
  $('updateHelp').textContent = !self ? t('updateManual') : folder ? '' : `${t('setupUpdate')}: ${t('updatePick')}`
}

const say = (text) => { $('appUpdateResult').textContent = text }

async function chooseFolder () {
  const dir = await showDirectoryPicker({ mode: 'readwrite', id: 'shields' })
  if (!await isOwnFolder(dir)) throw new Error(t('updateWrongFolder'))
  await saveFolder(dir)
  return dir
}

// The update runs in this page: leaving it would stop the update half way
const stay = (e) => e.preventDefault()
function busy (on) {
  for (const id of ['installUpdate', 'setupUpdate', 'checkUpdate', 'language']) $(id).disabled = on
  if (on) addEventListener('beforeunload', stay)
  else removeEventListener('beforeunload', stay)
}

async function update () {
  busy(true)
  try {
    // Permission first: it needs the click, which a download would outlive
    let dir = folder
    if (dir) {
      const ok = await dir.requestPermission({ mode: 'readwrite' }) === 'granted'
      if (!ok) { say(t('updateDenied')); return }
      // moved or deleted since last time
      if (!await isOwnFolder(dir)) { await forgetFolder(); folder = undefined; render(); say(t('updateWrongFolder')); return }
    } else { dir = folder = await chooseFolder(); render() }
    say(t('updateDownloading'))
    const files = await download(state.release)
    await install(dir, files, (n, all) => say(`${t('updateInstalling')} ${n}/${all}`))
    await chrome.storage.local.set({ updatedTo: state.release.version })
    say(t('updateReloading'))
    removeEventListener('beforeunload', stay)
    chrome.runtime.reload()
  } catch (e) {
    say(e.name === 'AbortError' ? '' : `${t('updateFailed')}: ${e.message}`)
  } finally { busy(false) }
}

$('checkUpdate').addEventListener('click', async () => {
  say(t('updateChecking'))
  state = await send({ type: 'checkUpdate' })
  say(state.error ? `${t('updateCheckFailed')}: ${state.error}` : '')
  render()
})
$('installUpdate').addEventListener('click', update)
$('setupUpdate').addEventListener('click', update)
$('allReleases').href = RELEASES

;(async () => {
  folder = await savedFolder()
  state = await send({ type: 'getUpdate' })
  render()
  if (location.hash === '#updated') say(`${t('updateDone')} v${state.version}`)
  if (location.hash === '#updated' || location.hash === '#updates') $('updates').scrollIntoView()
})()
