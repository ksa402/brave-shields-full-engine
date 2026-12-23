// The request log (Plus). The background tells what happened (background/log.js); which
// rule of which list did it is found here, with engines that live only in this page.
import { t, lang, localize, send } from '../ui/i18n.js'
import { settings } from '../background/settings.js'
import { engine } from '../background/engine.js'
import { HostRules } from '../shared/hostrules.js'
import { ACTION_TEXT } from '../ui/hostcells.js'

localize()
document.title = t('log')
const $ = (id) => document.getElementById(id)
const MOST = 5000 // entries kept
const SHOWN = 1000 // rows on the page
const DID = { block: 'didBlock', replace: 'didReplace', redirect: 'didRedirect', allow: 'didAllow' }
const SWITCHES = { scripts3p: 'scripts3p', frames3p: 'frames3p', fonts: 'fonts' }
let entries = []
let explain = null

settings.load().then(() => engine.explainer()).then((fn) => {
  explain = fn
  for (const e of entries) name(e)
  render()
}, (e) => console.error('Shields:', e))

const hostOf = (url) => { try { return new URL(url).hostname } catch { return '' } }
const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el }

// Which rule decided? The user's own say comes first, but "noop" leaves it to the lists.
function name (e) {
  const own = e.by && !(e.by.endsWith(' noop') && e.did !== 'allow')
  if (own) { e.rule = SWITCHES[e.by] ? t(SWITCHES[e.by]) : e.by; return }
  if (!explain || !e.ask || e.rule) return
  const found = explain(...e.ask)
  // the engine's answer has to fit what the browser did
  if (!found || found.exception !== (e.did === 'allow')) return
  e.rule = found.rule
  e.list = found.list && (found.list.own ? t('customTitle') : found.list.title)
}

const wanted = () => {
  const tab = $('tab').value
  const text = $('filter').value.trim().toLowerCase()
  const blocked = $('blockedOnly').checked
  return (e) => (!tab || String(e.tab) === tab) && (!blocked || e.did === 'block' || e.did === 'replace') &&
    (!text || `${e.url} ${e.type} ${e.rule || ''} ${e.list || ''} ${e.cname || ''}`.toLowerCase().includes(text))
}

function row (e) {
  const tr = make('tr', { className: `entry ${e.did}`, tabIndex: 0 },
    make('td', { className: 'time', textContent: new Date(e.time).toLocaleTimeString(lang) }),
    make('td', { className: 'did', textContent: t(DID[e.did]) }),
    make('td', { className: 'type', textContent: e.type }),
    make('td', { className: 'url' }, make('div', { textContent: e.url })),
    make('td', { className: 'rule' }, ...(e.rule ? [make('code', { textContent: e.rule })] : []), ...(e.list ? [make('span', { textContent: e.list })] : [])))
  const toggle = () => {
    if (tr.nextSibling?.classList.contains('details')) tr.nextSibling.remove()
    else tr.after(make('tr', { className: 'details' }, make('td', { colSpan: 5 }, details(e), ...decide(e))))
  }
  tr.addEventListener('click', toggle)
  tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') toggle() })
  return tr
}

function details (e) {
  const dl = make('dl')
  for (const [label, value] of [['logAddress', e.url], ['logPage', e.top], ['logCname', e.cname], ['didRedirect', e.to], ['logRule', e.rule && e.rule + (e.list ? ` (${e.list})` : '')]]) {
    if (value) dl.append(make('dt', { textContent: t(label) }), make('dd', {}, make('code', { textContent: value })))
  }
  return dl
}

// A rule about this domain, without leaving the log
function decide (e) {
  const host = hostOf(e.url)
  const page = hostOf(e.top)
  if (!host || !page || ['main_frame', 'html', 'inline-script', 'popup'].includes(e.type)) return []
  const site = engine.etld1(e.top) || page
  const domain = engine.etld1(e.url) || host
  const names = [host]
  while (names.at(-1) !== domain && names.at(-1).endsWith('.' + domain)) names.push(names.at(-1).slice(names.at(-1).indexOf('.') + 1))
  const to = make('select', { dir: 'ltr' }, ...names.map((n) => new Option(n, n)))
  const from = make('select', {}, new Option(`${t('here')}: ${site}`, site), new Option(t('everywhere'), '*'))
  const action = make('select', {}, ...Object.entries(ACTION_TEXT).map(([value, key]) => new Option(t(key), value)))
  const show = async () => { await settings.load(); action.value = new HostRules(settings.global.hostRules).get(from.value, to.value, '*') || '' }
  for (const s of [to, from]) s.addEventListener('change', show)
  action.addEventListener('change', async () => {
    await send({ type: 'setHostRule', from: from.value, to: to.value, kind: '*', action: action.value || null })
    if (e.tab >= 0) { $('reload').hidden = false; $('reload').onclick = () => { chrome.tabs.reload(e.tab); $('reload').hidden = true } }
  })
  show()
  return [make('div', { className: 'decide' }, to, from, action)]
}

function render () {
  $('rows').replaceChildren(...entries.filter(wanted()).slice(-SHOWN).reverse().map(row))
  $('empty').hidden = entries.length > 0
}

function add (batch) {
  if ($('pause').checked) return
  for (const e of batch) name(e)
  entries.push(...batch)
  if (entries.length > MOST) entries = entries.slice(-MOST)
  $('rows').prepend(...batch.filter(wanted()).reverse().map(row))
  while ($('rows').children.length > SHOWN + 100) $('rows').lastChild.remove()
  $('empty').hidden = true
}

async function tabNames () {
  const now = $('tab').value
  const all = await new Promise((resolve) => chrome.tabs.query({}, resolve))
  const web = all.filter((x) => /^https?:/.test(x.url || ''))
  $('tab').replaceChildren(new Option(t('logAll'), ''), ...web.map((x) => new Option(x.title || x.url, x.id)))
  $('tab').value = web.some((x) => String(x.id) === now) ? now : ''
}

function connect () {
  const port = chrome.runtime.connect({ name: 'log' })
  port.onMessage.addListener(add)
  port.onDisconnect.addListener(() => setTimeout(connect, 500)) // the MV3 worker was restarted
}

connect()
tabNames().then(() => { $('tab').value = new URLSearchParams(location.search).get('tab') || ''; if ($('tab').selectedIndex < 0) $('tab').value = ''; render() })
chrome.tabs.onUpdated.addListener((id, change) => { if (change.title || change.url) tabNames() })
chrome.tabs.onRemoved.addListener(() => setTimeout(tabNames, 100))
for (const id of ['tab', 'blockedOnly']) $(id).addEventListener('change', render)
$('filter').addEventListener('input', render)
$('clear').addEventListener('click', () => { entries = []; render() })
