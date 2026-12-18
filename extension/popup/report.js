// "Report a site": sent from the panel through Web3Forms when the project has a
// key for it, or as a filled-in GitHub issue the user reviews and submits there.
import { FIREFOX } from '../shared/firefox.js'
import { PACKAGE } from '../shared/package.js'
import { REPORT_KEY } from '../shared/report-key.js'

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

// Firefox 140+ has its own consent for data that leaves the browser. Older ones
// and Chromium: the note above the button says what is sent.
const CONSENT = { data_collection: ['browsingActivity', 'technicalAndInteraction'] }
export const needsConsent = async () => FIREFOX && 'data_collection' in await browser.permissions.getAll()
export const askConsent = () => browser.permissions.request(CONSENT) // straight from the click

export const canSend = (key = REPORT_KEY) => !!key

// Throws when the report didn't get through
export async function sendReport ({ address, kind, text, settings, version, ua }, key = REPORT_KEY) {
  const res = await fetch('https://api.web3forms.com/submit', {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      access_key: key,
      subject: `[Site] ${new URL(address).hostname}: ${KINDS[kind]}`,
      from_name: 'Shields report',
      address,
      problem: KINDS[kind],
      details: (text || '').trim().slice(0, 1000) || '-',
      settings: Object.entries(settings).map(([k, v]) => `${k}: ${v}`).join(', '),
      package: `${PACKAGE} v${version}`,
      browser: browserName(ua)
    })
  })
  const answer = await res.json().catch(() => null)
  if (!res.ok || !answer?.success) throw new Error(answer?.message || answer?.body?.message || `HTTP ${res.status}`)
}
