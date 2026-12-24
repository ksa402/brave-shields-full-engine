// Finding new releases on GitHub.
//
// An extension loaded from a folder isn't updated by the browser, so the user downloads
// each version. It used to install them itself, but Microsoft Defender removed files while the
// browser was writing them, which left the extension half updated.
import { PACKAGE } from './package.js'

const REPO = 'ksa402/brave-shields-full-engine'
export const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`
export const RELEASES = `https://github.com/${REPO}/releases/latest`

const FILES = `https://github.com/${REPO}/releases/download/`
// Only the .crx files have an address for updates in their manifest (tools/crx.mjs)
export const isCrx = () => !!globalThis.chrome?.runtime?.getManifest?.().update_url
const fileName = (pkg, crx) => `shields-${pkg}.${pkg.endsWith('firefox') ? 'xpi' : crx ? 'crx' : 'zip'}`

export function newer (a, b) {
  const parse = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number)
  const [x, y] = [parse(a), parse(b)]
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

// GitHub's release JSON -> what we need, or null when it has no file for us
// Firefox only installs signed packages, and those are added to a release later, as
// are the .crx files: until then there's nothing new for it.
export function pickRelease (release, pkg = PACKAGE, crx = isCrx()) {
  if (!release || release.draft || release.prerelease) return null
  const version = String(release.tag_name || '').replace(/^v/, '')
  const asset = (release.assets || []).find((a) => a.name === fileName(pkg, crx))
  if (!asset || !asset.browser_download_url.startsWith(FILES)) return null
  return { version, name: asset.name, url: asset.browser_download_url, page: `https://github.com/${REPO}/releases/tag/v${version}` }
}

// GitHub's API answers 60 times an hour per network, which a shared one uses up
// quickly. Its ordinary pages have no such limit: the address of the latest release
// ends in its version.
export async function findRelease (pkg = PACKAGE, crx = isCrx()) {
  const look = (url) => fetch(url, { method: 'HEAD', cache: 'no-cache', credentials: 'omit' })
  const latest = await look(RELEASES)
  const prefix = `https://github.com/${REPO}/releases/`
  const version = latest.url.startsWith(prefix + 'tag/v') ? latest.url.slice((prefix + 'tag/v').length) : ''
  if (!latest.ok || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`GitHub: HTTP ${latest.status}`)
  const name = fileName(pkg, crx)
  const url = `${prefix}download/v${version}/${name}`
  const file = await look(url)
  if (file.status === 404) return null // not there yet
  if (!file.ok) throw new Error(`GitHub: HTTP ${file.status}`)
  return { version, name, url, page: `${prefix}tag/v${version}` }
}

function store (mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('updater', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('kv')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode)
      const r = fn(tx.objectStore('kv'))
      tx.oncomplete = () => { open.result.close(); resolve(r.result) }
      tx.onerror = () => { open.result.close(); reject(tx.error) }
    }
  })
}
// What the last check found. Not in chrome.storage, which content scripts can write:
// whoever chooses the address chooses what gets downloaded.
export const savedCheck = () => store('readonly', (s) => s.get('check')).then((c) => c || {}, () => ({}))
// Older versions could install updates, and kept the extension's folder here.
export const saveCheck = (check) => store('readwrite', (s) => { s.delete('folder'); return s.put(check, 'check') })
