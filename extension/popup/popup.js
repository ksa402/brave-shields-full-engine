import { t, localize, send } from '../ui/i18n.js'
import { PLUS } from '../shared/edition.js'
import { cleanAddress, reportUrl, canSend, sendReport, needsConsent, askConsent } from './report.js'
import { isXHost } from '../shared/x.js'
import { canCheck, findBlockers, loadChoices, saveChoices, extensionsPage } from '../shared/blockers.js'

localize()
const $ = (id) => document.getElementById(id)
let tab = null
let state = null
let opened = false
let xAds = true
// popup.html?tab=<id> opens the panel for a given tab (handy for testing in a normal tab)
const forcedTab = Number(new URLSearchParams(location.search).get('tab'))
const OPTIONAL = PLUS ? ['scripts3p', 'frames3p', 'fonts'] : []

async function refresh () {
  state = await send({ type: 'getTabState', tabId: tab.id })
  if (PLUS && isXHost(state.host)) xAds = (await send({ type: 'getOptions' })).global.xAds
  render()
}

function render () {
  const s = state.settings
  const web = /^https?:/.test(state.url || tab.url || '')
  $('notWeb').hidden = web
  $('content').hidden = !web
  document.querySelector('.main-toggle').hidden = !web
  $('report').hidden = !web
  $('host').textContent = state.host || (tab.url ? new URL(tab.url).hostname || tab.url : '')
  $('shields').checked = s.shields
  document.body.classList.toggle('down', !s.shields)
  $('state').textContent = s.shields ? t('shieldsUp') : t('shieldsDown')
  $('stateHint').textContent = s.shields ? t('shieldsUpHint') : t('shieldsDownHint')
  $('count').textContent = state.stats.ads + (state.stats.popups || 0)
  $('adblock').value = s.adblock
  $('https').value = s.https
  $('scripts').checked = s.scripts
  $('fingerprinting').checked = s.fingerprinting !== 'off'
  if (PLUS) $('popups').checked = s.popups
  $('cookies').value = s.cookies
  for (const k of OPTIONAL) $(k).checked = s[k]
  if (!opened && OPTIONAL.some((k) => s[k])) $('optional').open = true
  opened = true
  $('forget').checked = s.forget
  $('xNote').hidden = !(isXHost(state.host) && s.shields && s.adblock !== 'off' && xAds)
  const list = $('blockedList')
  list.replaceChildren(...state.blocked.slice().reverse().map((b) => {
    const li = document.createElement('li')
    if (b.kind === 'popups') {
      const open = document.createElement('a')
      open.href = b.url
      open.textContent = `🗗 ${t('openAnyway')}`
      open.addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: b.url }) })
      li.append(open, ' ' + b.url)
    } else li.textContent = b.url
    li.title = b.url
    return li
  }))
  const e = state.engine
  const label = e.mode === 'mv3' ? 'adblock-rust + DNR' : 'adblock-rust'
  $('engine').textContent = e.state === 'ready' ? `${label} · ${e.lists} lists` : e.state === 'error' ? t('engineError') : t('engineLoading')
}

async function setSite (patch) {
  state.settings = await send({ type: 'setSite', host: state.host, patch })
  render()
  // Brave reloads the page when Shields settings change
  chrome.tabs.reload(tab.id)
  setTimeout(refresh, 800)
}

$('shields').addEventListener('change', (e) => setSite({ shields: e.target.checked }))
$('adblock').addEventListener('change', (e) => setSite({ adblock: e.target.value }))
$('https').addEventListener('change', (e) => setSite({ https: e.target.value }))
$('scripts').addEventListener('change', (e) => setSite({ scripts: e.target.checked }))
$('fingerprinting').addEventListener('change', (e) => setSite({ fingerprinting: e.target.checked ? 'standard' : 'off' }))
if (PLUS) $('popups').addEventListener('change', (e) => setSite({ popups: e.target.checked }))
for (const k of OPTIONAL) $(k).addEventListener('change', (e) => setSite({ [k]: e.target.checked }))
for (const mode of PLUS ? ['pick', 'zap'] : ['pick']) {
  $(mode).addEventListener('click', async () => {
    await send({ type: 'startPicker', tabId: tab.id, mode: mode === 'zap' ? 'zap' : 'block' })
    if (!forcedTab) window.close()
  })
}
$('cookies').addEventListener('change', (e) => setSite({ cookies: e.target.value }))
$('forget').addEventListener('change', (e) => setSite({ forget: e.target.checked }))
$('countBtn').addEventListener('click', () => {
  const list = $('blockedList')
  list.hidden = !list.hidden
  $('countBtn').setAttribute('aria-expanded', String(!list.hidden))
})
$('report').addEventListener('click', (e) => {
  e.preventDefault()
  const form = $('reportForm')
  form.hidden = !form.hidden
  if (form.hidden) return
  $('reportAddress').value = cleanAddress(state.url || tab.url)
  form.scrollIntoView({ block: 'nearest' })
  $('reportKind').focus()
})
const reportData = () => ({ address: $('reportAddress').value, kind: $('reportKind').value, text: $('reportText').value, settings: state.settings, version: chrome.runtime.getManifest().version, ua: navigator.userAgent })
function reportOnGithub (e) {
  e.preventDefault()
  if (!$('reportForm').reportValidity()) return
  chrome.tabs.create({ url: reportUrl(reportData()) })
  if (!forcedTab) window.close()
}
$('reportTextRow').hidden = $('reportGithub').hidden = !canSend()
$('reportNote').textContent = t(canSend() ? 'reportSendNote' : 'reportNote')
$('reportSend').textContent = t(canSend() ? 'reportSend' : 'reportOpen')
$('reportGithub').addEventListener('click', reportOnGithub)
let consent = false
needsConsent().then((v) => { consent = v })
$('reportForm').addEventListener('submit', async (e) => {
  if (!canSend()) { reportOnGithub(e); return }
  e.preventDefault()
  if (consent && !await askConsent().catch(() => false)) {
    $('reportResult').hidden = false
    $('reportResult').textContent = t('reportDenied')
    return
  }
  const result = $('reportResult')
  $('reportSend').disabled = true
  result.hidden = false
  result.textContent = t('reportSending')
  try {
    await sendReport(reportData())
    result.textContent = t('reportSent')
    $('reportText').value = ''
  } catch {
    result.textContent = t('reportFailed')
    $('reportSend').disabled = false
  }
})
send({ type: 'getUpdate' }).then((u) => {
  if (!u?.release) return
  $('updateBanner').hidden = false
  $('updateBanner').textContent = `${t('updateAvailable')}: v${u.release.version}`
  $('updateBanner').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#updates') }) })
})
// Another ad blocker running too? A hint until it's answered once; after the
// user allowed the check, a warning that names it.
async function showBlockers () {
  const { tip, ignored } = await loadChoices()
  let go, hide
  if (await canCheck()) {
    const found = (await findBlockers()).filter((b) => !ignored.includes(b.id))
    if (!found.length) return
    const page = extensionsPage(found[0].id)
    $('blockersText').textContent = `${t('blockersFound')} ${found.map((b) => b.name).join(', ')}. ${t('blockersAdvice')}`
    $('blockersGo').textContent = t('blockersOpen')
    $('blockersGo').hidden = !page
    go = page
    hide = { ignored: [...ignored, ...found.map((b) => b.id)] }
  } else {
    if (!tip) return
    $('blockersText').textContent = t('blockersTip')
    $('blockersGo').textContent = t('blockersCheck')
    // the permission question would close this panel: ask from the settings page
    go = chrome.runtime.getURL('options/options.html#blockers')
    hide = { tip: false }
  }
  $('blockersGo').addEventListener('click', () => chrome.tabs.create({ url: go }))
  $('blockersHide').addEventListener('click', async () => { await saveChoices(hide); $('blockers').hidden = true })
  $('blockers').hidden = false
}
showBlockers()
$('openOptions').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage() })

const pickTab = (cb) => forcedTab ? chrome.tabs.get(forcedTab, cb) : chrome.tabs.query({ active: true, currentWindow: true }, ([t]) => cb(t))
pickTab(async (active) => {
  tab = active
  await refresh()
  setInterval(refresh, 1000)
})
