// The "Other ad blockers" card on the settings page.
import { t } from '../ui/i18n.js'
import { canCheck, askToCheck, stopChecking, findBlockers, saveChoices, extensionsPage } from '../shared/blockers.js'

const $ = (id) => document.getElementById(id)

async function render () {
  const on = await canCheck()
  $('blockersStop').hidden = !on
  const result = $('blockersResult')
  result.replaceChildren()
  if (!on) return
  const found = await findBlockers()
  if (!found.length) { result.textContent = t('blockersNone'); return }
  result.append(`${t('blockersFound')} `)
  found.forEach((b, i) => {
    const page = extensionsPage(b.id)
    const name = document.createElement(page ? 'a' : 'b')
    name.textContent = b.name
    if (page) { name.href = '#blockers'; name.addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: page }) }) }
    result.append(i ? ', ' : '', name)
  })
  result.append(`. ${t('blockersAdvice')}${extensionsPage('') ? '' : ' ' + t('blockersFirefox')}`)
}

$('blockersCheck').addEventListener('click', async () => {
  // first thing after the click, or the browser refuses to ask
  if (!await askToCheck()) { $('blockersResult').textContent = t('blockersDenied'); return }
  await saveChoices({ tip: false, ignored: [] })
  await render()
})
$('blockersStop').addEventListener('click', async (e) => { e.preventDefault(); await stopChecking(); await render() })

render()
if (location.hash === '#blockers') $('blockers').scrollIntoView()
