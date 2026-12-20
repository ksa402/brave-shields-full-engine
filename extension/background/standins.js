// Stand-ins: some lists answer a blocked request with a harmless file, so the
// page doesn't notice. The engine returns them as data: addresses, which strict
// sites and Firefox refuse. The same files are in the package (redirects/, made by
// tools/build.mjs), and the extension's own addresses are accepted.
//
// Two precautions, as in uBlock Origin. The files only open with a secret that
// changes on every start, so a site can't look for them to detect the extension.
// And fetch/XHR keep data:, because those show the page the final address, which
// would identify this installation.
export const standInFile = (name) => name.replace(/[^a-zA-Z0-9._-]/g, '_')
export const standInKey = (r) => `data:${r.kind.mime};base64,${r.content}`

export class StandIns {
  constructor () {
    this.files = new Map()
    this.secret = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  }

  load (resources, packaged) {
    const names = new Set(packaged)
    for (const r of resources) if (names.has(r.name)) this.files.set(standInKey(r), standInFile(r.name))
  }

  address (data, type) {
    const file = type === 'xmlhttprequest' ? null : this.files.get(data)
    return file ? chrome.runtime.getURL(`redirects/${file}?${this.secret}`) : data
  }

  // What a website may not open: stand-ins without the secret, and the warning
  // pages as anything but a page of their own
  refuses (d) {
    const u = new URL(d.url)
    if (u.pathname.startsWith('/redirects/')) return u.search !== '?' + this.secret
    if (d.type === 'main_frame') return false
    const own = `${u.protocol}//${u.host}`
    const from = d.initiator || d.originUrl || ''
    return from !== own && !from.startsWith(own + '/')
  }

  listen () {
    chrome.webRequest.onBeforeRequest.addListener((d) => this.refuses(d) ? { cancel: true } : undefined,
      { urls: [chrome.runtime.getURL('redirects/*'), chrome.runtime.getURL('pages/*')] }, ['blocking'])
  }
}
export const standIns = new StandIns()
