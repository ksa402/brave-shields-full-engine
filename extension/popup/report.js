// "Report a site": opens a filled-in GitHub issue. Nothing is sent from here;
// the user reviews the issue on GitHub and submits it (or doesn't).
import { PACKAGE } from '../shared/package.js'

const NEW_ISSUE = 'https://github.com/ksa402/brave-shields-full-engine/issues/new'

// Always English: these end up in the issue
export const KINDS = {
  ad: 'Ad or tracker not blocked',
  broken: 'Site is broken',
  popup: 'Popup or popunder got through',
  cookie: 'Cookie notice not hidden',
  other: 'Something else'
}

// Query strings and fragments often hold searches, tokens or account ids
export function cleanAddress (url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin + u.pathname : '' } catch { return '' }
}

export function browserName (ua) {
  const m = /(Firefox|Edg|OPR|Vivaldi)\/([\d.]+)/.exec(ua) || /(Chrome)\/([\d.]+)/.exec(ua)
  return m ? `${{ Edg: 'Edge', OPR: 'Opera', Chrome: 'Chromium' }[m[1]] || m[1]} ${m[2]}` : ''
}

export function reportUrl ({ address, kind, settings, version, ua }) {
  const host = new URL(address).hostname
  const q = new URLSearchParams({
    template: 'site_breakage.yml',
    title: `[Site] ${host}: ${KINDS[kind]}`,
    url: address,
    kind: KINDS[kind],
    settings: Object.entries(settings).map(([k, v]) => `${k}: ${v}`).join('\n'),
    package: `${PACKAGE} v${version}`,
    browser: browserName(ua)
  })
  return `${NEW_ISSUE}?${q}`
}
