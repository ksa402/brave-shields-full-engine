// The "Updates" card on the settings page.
import { t, lang, send } from '../ui/i18n.js'
import { RELEASES, isCrx } from '../shared/updater.js'
import { PACKAGE } from '../shared/package.js'

const $ = (id) => document.getElementById(id)
const say = (text) => { $('appUpdateResult').textContent = text }

function render (state) {
  const { release } = state
  $('updateVersion').textContent = release
    ? `${t('updateAvailable')}: v${release.version} (${t('updateYours')}: v${state.version})`
    : `v${state.version}` + (state.checkedAt ? ` · ${t('updateLatest')}` : '')
  $('updateChecked').textContent = state.checkedAt ? `${t('updateChecked')}: ${new Date(state.checkedAt).toLocaleString(lang)}` : ''
  $('downloadUpdate').hidden = $('updateNotes').hidden = !release
  if (release) { $('updateNotes').href = release.page; $('downloadUpdate').href = release.url }
  $('updateHelp').hidden = !release || PACKAGE.endsWith('firefox') || isCrx() // the browser installs these itself
  $('updateHelp').textContent = t('updateManual')
}

$('checkUpdate').addEventListener('click', async () => {
  say(t('updateChecking'))
  const state = await send({ type: 'checkUpdate' })
  say(state.error ? `${t('updateCheckFailed')}: ${state.error}` : '')
  render(state)
})
$('allReleases').href = RELEASES

;(async () => {
  render(await send({ type: 'getUpdate' }))
  if (location.hash === '#updates') $('updates').scrollIntoView()
})()
