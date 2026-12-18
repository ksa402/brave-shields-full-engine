import { t, localize, send } from '../ui/i18n.js'

localize()
const $ = (id) => document.getElementById(id)
let opts = null

function fmtTime (ts) { return ts ? new Date(ts).toLocaleString() : t('never') }

async function load () {
  opts = await send({ type: 'getOptions' })
  const e = opts.engine
  const engineName = e.mode === 'mv3' ? 'brave/adblock-rust (WASM) + Chrome DNR' : 'brave/adblock-rust (WASM)'
  $('engineStatus').textContent = e.state === 'ready'
    ? `${engineName} · ${e.lists} ${t('listsEnabled')} · ${t('builtAt')}: ${fmtTime(e.builtAt)}`
    : e.state === 'error' ? `${t('engineError')}: ${e.error}` : t('engineLoading')
  $('lastUpdate').textContent = fmtTime(opts.global.lastListUpdate)

  for (const el of document.querySelectorAll('[data-default]')) {
    const k = el.dataset.default
    if (el.type === 'checkbox') el.checked = k === 'fingerprinting' ? opts.defaults[k] !== 'off' : !!opts.defaults[k]
    else el.value = opts.defaults[k]
  }
  for (const el of document.querySelectorAll('[data-global]')) el.checked = !!opts.global[el.dataset.global]
  if (document.activeElement !== $('custom')) $('custom').value = opts.global.customFilters
  renderLists()
  renderSites()
}

function renderLists () {
  const q = $('listSearch').value.trim().toLowerCase()
  const items = opts.lists
    .filter((l) => !q || (l.title + ' ' + (l.desc || '')).toLowerCase().includes(q))
    .sort((a, b) => (b.enabled - a.enabled) || a.title.localeCompare(b.title))
  $('lists').replaceChildren(...items.map((l) => {
    const row = document.createElement('label')
    row.className = 'list'
    const sw = document.createElement('span')
    sw.className = 'switch'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = l.enabled
    input.addEventListener('change', async () => {
      await send({ type: 'setList', uuid: l.uuid, enabled: input.checked })
      setTimeout(load, 300)
    })
    sw.append(input, document.createElement('span'))
    const text = document.createElement('div')
    const title = document.createElement('div')
    title.className = 'title'
    title.textContent = l.title
    if (l.firstParty) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = t('defaultEngine'); title.append(tag) }
    for (const lang of l.langs || []) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = lang; title.append(tag) }
    const desc = document.createElement('div')
    desc.className = 'desc'
    desc.textContent = l.desc || ''
    text.append(title, desc)
    row.append(sw, text)
    return row
  }))
}

function renderSites () {
  const entries = Object.entries(opts.sites)
  if (!entries.length) { $('sites').textContent = t('noSites'); return }
  $('sites').replaceChildren(...entries.map(([host, s]) => {
    const row = document.createElement('div')
    row.className = 'site-row'
    const info = document.createElement('div')
    const h = document.createElement('div')
    h.textContent = host
    const c = document.createElement('code')
    c.textContent = Object.entries(s).map(([k, v]) => `${k}=${v}`).join(' · ')
    info.append(h, c)
    const btn = document.createElement('button')
    btn.className = 'btn'
    btn.textContent = t('reset')
    btn.addEventListener('click', async () => {
      const patch = {}
      for (const k of Object.keys(s)) patch[k] = opts.defaults[k]
      await send({ type: 'setSite', host, patch })
      load()
    })
    row.append(info, btn)
    return row
  }))
}

for (const el of document.querySelectorAll('[data-default]')) {
  el.addEventListener('change', async () => {
    const k = el.dataset.default
    const v = el.type === 'checkbox' ? (k === 'fingerprinting' ? (el.checked ? 'standard' : 'off') : el.checked) : el.value
    await send({ type: 'setDefaults', patch: { [k]: v } })
  })
}
for (const el of document.querySelectorAll('[data-global]')) {
  el.addEventListener('change', async () => {
    await send({ type: 'setGlobal', patch: { [el.dataset.global]: el.checked } })
    setTimeout(load, 300)
  })
}
$('listSearch').addEventListener('input', renderLists)
$('saveCustom').addEventListener('click', async () => {
  await send({ type: 'setGlobal', patch: { customFilters: $('custom').value } })
  $('customSaved').textContent = t('saved')
  setTimeout(() => { $('customSaved').textContent = ''; load() }, 1500)
})
$('resetAll').addEventListener('click', async () => {
  if (!confirm(t('resetConfirm'))) return
  await send({ type: 'resetAll' })
  $('resetResult').textContent = t('resetDone')
  await load()
  setTimeout(() => { $('resetResult').textContent = '' }, 4000)
})
$('updateNow').addEventListener('click', async () => {
  $('updateNow').disabled = true
  $('updateResult').textContent = t('updating')
  const r = await send({ type: 'updateLists' })
  $('updateNow').disabled = false
  $('updateResult').textContent = `${t('updated')}: ${r.changed}` + (r.errors.length ? ` · ${t('errors')}: ${r.errors.length}` : '')
  if (r.errors.length) console.warn(r.errors)
  load()
})

load()
setInterval(() => { if (opts && opts.engine.state !== 'ready') load() }, 1500)
