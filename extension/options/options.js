import { t, lang, localize, send } from '../ui/i18n.js'
import { LANGS } from '../shared/lang.js'
import { PLUS } from '../shared/edition.js'

localize()
const $ = (id) => document.getElementById(id)
let opts = null

function fmtTime (ts) { return ts ? new Date(ts).toLocaleString(lang) : t('never') }

async function load () {
  opts = await send({ type: 'getOptions' })
  const e = opts.engine
  const engineName = e.mode === 'mv3' ? 'brave/adblock-rust (WASM) + Chrome DNR' : 'brave/adblock-rust (WASM)'
  $('engineStatus').textContent = e.state === 'ready'
    ? `${engineName} · ${t('listsOn', e.lists)} · ${t('builtAt')}: ${fmtTime(e.builtAt)}`
    : e.state === 'error' ? `${t('engineError')}: ${e.error}` : t('engineLoading')
  const warn = []
  if (e.missing?.length) warn.push(`${t('missing')}: ${e.missing.join(', ')}`)
  if (e.droppedRules) warn.push(t('dropped', e.droppedRules))
  $('engineWarn').hidden = !warn.length
  $('engineWarn').textContent = warn.join(' · ')
  $('lastUpdate').textContent = fmtTime(opts.global.lastListUpdate)
  $('listUpdateHours').value = opts.global.listUpdateHours
  $('language').value = opts.global.language

  for (const el of document.querySelectorAll('[data-default]')) {
    const k = el.dataset.default
    if (el.type === 'checkbox') el.checked = k === 'fingerprinting' ? opts.defaults[k] !== 'off' : !!opts.defaults[k]
    else el.value = opts.defaults[k]
  }
  for (const el of document.querySelectorAll('[data-global]')) el.checked = !!opts.global[el.dataset.global]
  if (document.activeElement !== $('custom')) $('custom').value = opts.global.customFilters
  if (PLUS && document.activeElement !== $('hostRules')) $('hostRules').value = opts.global.hostRules
  renderLists()
  renderSites()
}

function renderLists () {
  const q = $('listSearch').value.trim().toLowerCase()
  const found = opts.lists.filter((l) => !q || (l.title + ' ' + (l.desc || '')).toLowerCase().includes(q))
  const byTitle = (a, b) => a.title.localeCompare(b.title)
  const groups = [['groupOn', found.filter((l) => l.enabled)]]
  for (const [g, key] of [['brave', 'groupBrave'], ['adguard', 'groupAdguard'], ['ublock', 'groupUblock'], ['security', 'groupSecurity'], ['other', 'groupOther'], ['regional', 'groupRegional'], ['custom', 'groupCustom']]) {
    groups.push([key, found.filter((l) => !l.enabled && l.group === g)])
  }
  $('lists').replaceChildren(...groups.filter(([, items]) => items.length).flatMap(([key, items]) => {
    const h = document.createElement('div')
    h.className = 'group'
    h.textContent = t(key)
    return [h, ...items.sort(byTitle).map(listRow)]
  }))
}

function listRow (l) {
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
    if (l.group === 'custom') {
      const del = document.createElement('button')
      del.className = 'btn'
      del.textContent = t('remove')
      del.addEventListener('click', async (ev) => { ev.preventDefault(); await send({ type: 'removeSubscription', uuid: l.uuid }); load() })
      row.append(del)
    }
    return row
}

function renderForget () {
  if (!opts.forgetSites.length) { $('forgetSites').textContent = t('forgetNone'); return }
  $('forgetSites').replaceChildren(...opts.forgetSites.map((site) => {
    const row = document.createElement('div')
    row.className = 'site-row'
    const name = document.createElement('div')
    name.textContent = site
    const btn = document.createElement('button')
    btn.className = 'btn'
    btn.textContent = t('remove')
    btn.addEventListener('click', async () => { await send({ type: 'setForget', site, on: false }); load() })
    row.append(name, btn)
    return row
  }))
}
$('forgetSite').setAttribute('aria-label', t('forgetTitle'))
$('forgetForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  const r = await send({ type: 'setForget', site: $('forgetSite').value, on: true })
  $('forgetResult').textContent = r.ok ? '' : t('forgetBad')
  if (r.ok) $('forgetSite').value = ''
  load()
})

function renderSites () {
  renderForget()
  // forgotten sites have their own list above
  const entries = Object.entries(opts.sites).map(([h, { forget, ...s }]) => [h, s]).filter(([, s]) => Object.keys(s).length)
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
for (const [code, name] of Object.entries(LANGS)) $('language').append(Object.assign(new Option(name, code), { lang: code }))
$('language').addEventListener('change', async (e) => { await send({ type: 'setGlobal', patch: { language: e.target.value } }); location.reload() })
$('listUpdateHours').addEventListener('change', (e) => send({ type: 'setGlobal', patch: { listUpdateHours: Number(e.target.value) } }))
$('listSearch').addEventListener('input', renderLists)
$('saveCustom').addEventListener('click', async () => {
  await send({ type: 'setGlobal', patch: { customFilters: $('custom').value } })
  $('customSaved').textContent = t('saved')
  setTimeout(() => { $('customSaved').textContent = ''; load() }, 1500)
})
$('addListForm').addEventListener('submit', async (ev) => {
  ev.preventDefault()
  const out = $('addListResult')
  out.textContent = t('updating')
  const r = await send({ type: 'addSubscription', url: $('addListUrl').value.trim() })
  out.textContent = r.ok ? `${t('listAdded')}: ${r.title}` : r.error === 'exists' ? t('listExists') : r.error === 'url' ? t('listBadUrl') : r.error
  if (r.ok) $('addListUrl').value = ''
  load()
})
if (PLUS) {
  $('saveHostRules').addEventListener('click', async () => {
    const { bad } = await send({ type: 'setHostRules', text: $('hostRules').value })
    $('hostRulesResult').textContent = bad.length ? t('hostRulesBad', bad.slice(0, 3).join(' · ')) : t('saved')
    if (!bad.length) setTimeout(() => { $('hostRulesResult').textContent = ''; load() }, 1500)
  })
  $('exportBtn').addEventListener('click', async () => {
    const data = await send({ type: 'exportSettings' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    a.download = `shields-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  })
  $('importBtn').addEventListener('click', () => $('importFile').click())
  $('importFile').addEventListener('change', async (ev) => {
    const file = ev.target.files[0]
    ev.target.value = ''
    if (!file) return
    let r = { ok: false }
    try { r = await send({ type: 'importSettings', data: JSON.parse(await file.text()) }) } catch {}
    $('backupResult').textContent = t(r.ok ? 'imported' : 'importFailed')
    load()
  })
  $('resetAll').addEventListener('click', async () => {
    if (!confirm(t('resetConfirm'))) return
    await send({ type: 'resetAll' })
    $('resetResult').textContent = t('resetDone')
    await load()
    setTimeout(() => { $('resetResult').textContent = '' }, 4000)
  })
}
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
