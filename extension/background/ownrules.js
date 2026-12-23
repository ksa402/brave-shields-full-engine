// Plus: what the user decided about a request, before any list is asked.
// Shared by the MV2 background page, which acts on it, and the MV3 worker, which turns
// the same settings into Chrome's rules (dnr.js) and only needs it for the request log.
import { hostOf } from './frames.js'

const SWITCHES = [['fonts', 'font', false], ['scripts3p', 'script', true], ['frames3p', 'sub_frame', true]]

// { action: 'block' | 'allow' | 'noop', by: the rule or the name of the switch }, or null.
// s: the site's settings, rules: HostRules, third: is it from another site?
export function ownRule ({ s, rules, url, type, top, third }) {
  const found = top ? rules.verdict({ from: hostOf(top), to: hostOf(url), type, third }) : null
  if (found) return { action: found.action, by: found.rule }
  const on = SWITCHES.find(([key, t, party]) => s[key] && type === t && (!party || (top && third)))
  return on ? { action: 'block', by: on[0] } : null
}

// The panel's list, sorted by domain
export function hostList (hosts, etld1) {
  return Object.entries(hosts || {}).map(([host, [ok, blocked]]) => ({ host, domain: etld1(`https://${host}/`) || host, ok, blocked }))
    .sort((a, b) => a.domain.localeCompare(b.domain) || a.host.length - b.host.length || a.host.localeCompare(b.host))
}

// How often each host was asked, for the panel. hosts: { name: [let through, blocked] }
const MOST = 300
export function countHost (hosts, host, blocked) {
  if (!host || (!hosts[host] && Object.keys(hosts).length >= MOST)) return
  const n = hosts[host] ||= [0, 0]
  n[blocked ? 1 : 0]++
}
