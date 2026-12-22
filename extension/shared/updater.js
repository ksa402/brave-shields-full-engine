// Finding and installing new releases from GitHub.
//
// An extension loaded by hand isn't updated by the browser. The user can download
// each version from GitHub. Or, because Chromium lets an extension page write to a
// folder the user picks, choose the extension's own folder once: then an update is: download, verify, replace the files
// that changed, reload. Nothing is written before all of these hold:
//   * the download matches the SHA-256 that GitHub publishes for it
//   * it is this edition and package, and the version that was announced
//   * the chosen folder really is the one this extension runs from
import { PACKAGE } from './package.js'

const REPO = 'ksa402/brave-shields-full-engine'
export const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`
export const RELEASES = `https://github.com/${REPO}/releases/latest`

const FILES = `https://github.com/${REPO}/releases/download/`
const fileName = (pkg) => `shields-${pkg}.${pkg.endsWith('firefox') ? 'xpi' : 'zip'}`

export function newer (a, b) {
  const parse = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number)
  const [x, y] = [parse(a), parse(b)]
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

// GitHub's release JSON -> what we need, or null when it has no file for us
// Firefox only installs signed packages, and those are added to a release later:
// until then there's nothing new for it.
export function pickRelease (release, pkg = PACKAGE) {
  if (!release || release.draft || release.prerelease) return null
  const version = String(release.tag_name || '').replace(/^v/, '')
  const asset = (release.assets || []).find((a) => a.name === fileName(pkg))
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || '')?.[1]
  if (!asset || !sha256 || !asset.browser_download_url.startsWith(FILES)) return null
  return { version, name: asset.name, url: asset.browser_download_url, sha256, page: `https://github.com/${REPO}/releases/tag/v${version}` }
}

// GitHub's API answers 60 times an hour per network, which a shared one uses up
// quickly. Its ordinary pages have no such limit: the address of the latest release
// ends in its version. They don't give the checksum, so what this finds can be
// downloaded, but not installed by the extension (sha256: null).
export async function findRelease (pkg = PACKAGE) {
  const look = (url) => fetch(url, { method: 'HEAD', cache: 'no-cache', credentials: 'omit' })
  const latest = await look(RELEASES)
  const prefix = `https://github.com/${REPO}/releases/`
  const version = latest.url.startsWith(prefix + 'tag/v') ? latest.url.slice((prefix + 'tag/v').length) : ''
  if (!latest.ok || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`GitHub: HTTP ${latest.status}`)
  const name = fileName(pkg)
  const url = `${prefix}download/v${version}/${name}`
  const file = await look(url)
  if (file.status === 404) return null // not there yet
  if (!file.ok) throw new Error(`GitHub: HTTP ${file.status}`)
  return { version, name, url, sha256: null, page: `${prefix}tag/v${version}` }
}

// ---------------------------------------------------------------- zip ---
// Just enough ZIP for our own release files: stored or deflated, no encryption.
export async function unzip (buffer) {
  const view = new DataView(buffer)
  let end = buffer.byteLength - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('not a zip file')
  const files = new Map()
  let p = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('damaged zip file')
    const method = view.getUint16(p + 10, true)
    const size = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen))
    const local = view.getUint32(p + 42, true)
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true)
    if (name.endsWith('/')) continue
    if (!/^[\w.-]+(\/[\w.-]+)*$/.test(name) || name.split('/').some((s) => /^\.+$/.test(s))) throw new Error('unexpected file name: ' + name)
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const data = new Uint8Array(buffer, start, size)
    if (method === 0) files.set(name, data)
    else if (method === 8) files.set(name, new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()))
    else throw new Error('unsupported compression')
  }
  return files
}

export async function download (release) {
  if (!release.sha256) throw new Error('no checksum to verify the download with')
  if (!release.url.startsWith(FILES)) throw new Error('the download isn’t from GitHub')
  const r = await fetch(release.url, { credentials: 'omit' })
  if (!r.ok) throw new Error(`download failed (HTTP ${r.status})`)
  const buffer = await r.arrayBuffer()
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (hash !== release.sha256) throw new Error('the download doesn’t match its checksum')
  const files = await unzip(buffer)
  const text = (name) => files.has(name) ? new TextDecoder().decode(files.get(name)) : ''
  if (JSON.parse(text('manifest.json') || '{}').version !== release.version) throw new Error('the download has the wrong version')
  if (!text('shared/package.js').includes(`'${PACKAGE}'`)) throw new Error('the download is for another package')
  return files
}

// ------------------------------------------------------------- folder ---
export const canSelfUpdate = () => typeof showDirectoryPicker === 'function'

async function fileHandle (dir, name, create) {
  const parts = name.split('/')
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create })
  return dir.getFileHandle(parts.at(-1), { create })
}
async function write (dir, name, data) {
  const w = await (await fileHandle(dir, name, true)).createWritable()
  await w.write(data)
  await w.close()
}

// Unpacked extensions are served live from disk: a file we just wrote can only
// be read back through the extension's address if this is its folder.
export async function isOwnFolder (dir) {
  const name = 'update-check.txt'
  const token = crypto.randomUUID()
  try {
    // look before touching anything
    const manifest = JSON.parse(await (await (await dir.getFileHandle('manifest.json')).getFile()).text())
    if (manifest.name !== chrome.runtime.getManifest().name) return false
    await write(dir, name, token)
    try {
      const r = await fetch(chrome.runtime.getURL(name), { cache: 'no-store' })
      return r.ok && await r.text() === token
    } finally { await dir.removeEntry(name) }
  } catch { return false }
}

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

const read = async (dir, name) => new Uint8Array(await (await (await fileHandle(dir, name, false)).getFile()).arrayBuffer())

// Replaces the files that differ. A half-replaced extension doesn't start, so:
// 1. everything new is written next to the old files, which stay as they are.
//    Closing the page here changes nothing.
// 2. the new files take over all at once. manifest.json goes last: until then a
//    reload still finds the old version number and the update is offered again.
// 3. they are read back, since an antivirus can remove one. If anything failed,
//    the old files return.
export async function install (dir, files, onProgress = () => {}) {
  const old = new Map()
  const changed = []
  await Promise.all([...files].map(async ([name, data]) => {
    const before = await read(dir, name).catch(() => null)
    if (before && same(before, data)) return
    old.set(name, before)
    if (name !== 'manifest.json') changed.push(name)
  }))
  changed.push('manifest.json')
  const staged = new Map()
  try {
    let done = 0
    const queue = [...changed]
    const worker = async () => {
      for (let name; (name = queue.shift());) {
        const w = await (await fileHandle(dir, name, true)).createWritable()
        staged.set(name, w)
        await w.write(files.get(name))
        onProgress(++done, changed.length)
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
  } catch (e) {
    await Promise.allSettled([...staged.values()].map((w) => w.abort()))
    throw e
  }
  try {
    const closed = await Promise.allSettled(changed.slice(0, -1).map((name) => staged.get(name).close()))
    const failed = closed.find((r) => r.status === 'rejected')
    if (failed) throw failed.reason
    await staged.get('manifest.json').close()
    for (const name of changed) if (!same(await read(dir, name).catch(() => []), files.get(name))) throw new Error(`${name} was blocked or removed, maybe by an antivirus`)
  } catch (e) {
    await Promise.allSettled([...staged.values()].map((w) => w.abort()))
    await Promise.allSettled([...old].filter(([, data]) => data).map(([name, data]) => write(dir, name, data)))
    throw e
  }
  return changed.length
}

// The chosen folder is remembered (directory handles can live in IndexedDB)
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
// whoever chooses the address and the checksum chooses what gets installed.
export const savedCheck = () => store('readonly', (s) => s.get('check')).then((c) => c || {}, () => ({}))
export const saveCheck = (check) => store('readwrite', (s) => s.put(check, 'check'))
export const savedFolder = () => store('readonly', (s) => s.get('folder')).catch(() => undefined)
export const saveFolder = (dir) => store('readwrite', (s) => s.put(dir, 'folder'))
export const forgetFolder = () => store('readwrite', (s) => s.delete('folder'))
