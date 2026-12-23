// The panel's table of rules per site and domain (Plus)
import { t, send } from './i18n.js'
import { HostRules } from '../shared/hostrules.js'

export const ACTION_TEXT = { '': 'noRule', block: 'block', noop: 'noop', allow: 'allow' }
const NEXT = { '': 'block', block: 'noop', noop: 'allow', allow: '' }
const SIGN = { '': '', block: '✕', noop: '–', allow: '✓' }
const TYPES = [['*', 'typeAll'], ['3p', 'type3p'], ['image', 'typeImage'], ['inline-script', 'typeInline'], ['1p-script', 'type1pScript'], ['3p-script', 'type3pScript'], ['3p-frame', 'type3pFrame']]

// state: what getTabState answers. changed() is called after a rule was set.
export function hostTable (state, changed) {
  const rules = new HostRules(state.rules)
  const site = state.site || state.host
  const cell = (from, to, type, label) => {
    const own = rules.get(from, to, type) || ''
    const inherited = own ? '' : (to === '*' ? rules.find(from, '*', type) : rules.forDomain(from, to))?.action || ''
    const b = document.createElement('button')
    b.className = `cell ${own || (inherited && inherited + ' inherited')}`
    b.textContent = SIGN[own || inherited]
    b.title = `${label} · ${from === '*' ? t('everywhere') : t('here')}: ${t(ACTION_TEXT[own])}`
    b.setAttribute('aria-label', b.title)
    b.dataset.rule = `${from} ${to} ${type}`
    b.addEventListener('click', async () => {
      const r = await send({ type: 'setHostRule', from, to, kind: type, action: NEXT[own] || null })
      changed(r.rules)
    })
    return b
  }
  const row = (label, to, type, counts, sub) => {
    const tr = document.createElement('tr')
    if (sub) tr.className = 'sub'
    const name = document.createElement('td')
    name.textContent = label
    if (to !== '*') { name.dir = 'ltr'; name.className = 'host' }
    const n = document.createElement('td')
    n.className = 'n'
    if (counts) {
      const [ok, blocked] = counts
      if (ok) n.append(Object.assign(document.createElement('span'), { className: 'ok', textContent: `+${ok}` }))
      if (blocked) n.append(Object.assign(document.createElement('span'), { className: 'bad', textContent: `−${blocked}` }))
    }
    tr.append(name, n)
    for (const from of ['*', site]) { const td = document.createElement('td'); td.append(cell(from, to, type, label)); tr.append(td) }
    return tr
  }
  const rows = TYPES.map(([type, key]) => row(t(key), '*', type))
  const byDomain = new Map()
  for (const h of state.hosts || []) { if (!byDomain.has(h.domain)) byDomain.set(h.domain, []); byDomain.get(h.domain).push(h) }
  for (const [domain, hosts] of byDomain) {
    const sum = hosts.reduce(([a, b], h) => [a + h.ok, b + h.blocked], [0, 0])
    rows.push(row(domain, domain, '*', sum))
    for (const h of hosts) if (h.host !== domain) rows.push(row(h.host, h.host, '*', [h.ok, h.blocked], true))
  }
  return rows
}
