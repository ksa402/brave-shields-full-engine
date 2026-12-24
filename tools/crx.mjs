// Adds .crx files to a GitHub release, made from its own zips. For browsers that install
// those from outside a store, such as Helium: Chrome itself refuses them. Then tells
// installed copies about them (chromium/updates-*.xml, read by the browser itself).
// Commit and push what it changes.
//
//   node tools/crx.mjs <version> <folder with the keys>
//
// The folder holds plus.pem and brave.pem, which are made the first time. The key decides
// the extension's id: with another one, a new version would be another extension without
// the user's settings. Keep them safe and out of this repository.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const REPO = 'ksa402/brave-shields-full-engine'
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
const varint = (n) => { const out = []; for (; n > 127; n >>>= 7) out.push((n & 127) | 128); return Buffer.from([...out, n]) }
const field = (no, data) => Buffer.concat([varint(no << 3 | 2), varint(data.length), data]) // protobuf
const signedPart = (id, zip) => { const data = field(1, id); return [data, Buffer.concat([Buffer.from('CRX3 SignedData\0'), u32(data.length), data, zip])] }

// CRX3: "Cr24", version 3, header length, header (public key and signature), zip
export function crx (zip, pem) {
  const key = crypto.createPrivateKey(pem)
  const pub = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' })
  const id = crypto.createHash('sha256').update(pub).digest().subarray(0, 16)
  const [data, signed] = signedPart(id, zip)
  const header = Buffer.concat([field(2, Buffer.concat([field(1, pub), field(2, crypto.sign('sha256', signed, key))])), field(10000, data)])
  return { file: Buffer.concat([Buffer.from('Cr24'), u32(3), u32(header.length), header, zip]), id: [...id.toString('hex')].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('') }
}

// Where the browser looks for updates. One file per manifest version: both packages of an
// edition have the same id, and one must not turn into the other.
export const updateUrl = (name) => `https://raw.githubusercontent.com/${REPO}/main/chromium/updates-${/mv[23]/.exec(name)[0]}.xml`

// The same zip, with update_url in its manifest.json. Everything else is copied as it is.
export function withUpdateUrl (zip, url) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06'))
  const entries = []
  const files = []
  let at = zip.readUInt32LE(end + 16)
  let offset = 0
  let found = 0
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const [nameLength, extra, comment] = [28, 30, 32].map((x) => zip.readUInt16LE(at + x))
    let entry = Buffer.from(zip.subarray(at, at + 46 + nameLength + extra + comment))
    at += entry.length
    const start = entry.readUInt32LE(42)
    const size = entry.readUInt32LE(20)
    if (entry.readUInt32LE(0) !== 0x02014b50 || entry.readUInt16LE(8) & 8) throw new Error('unexpected kind of zip')
    const head = 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28)
    let file = zip.subarray(start, start + head + size)
    if (entry.toString('utf8', 46, 46 + nameLength) === 'manifest.json') {
      found++
      const packed = file.subarray(head)
      const manifest = JSON.parse(entry.readUInt16LE(10) ? zlib.inflateRawSync(packed) : packed)
      const text = Buffer.from(JSON.stringify({ ...manifest, update_url: url }, null, 2) + '\n')
      const data = zlib.deflateRawSync(text)
      const local = Buffer.from(file.subarray(0, head))
      for (const [b, x] of [[local, 0], [entry, 2]]) { // the same fields, two bytes further on
        b.writeUInt16LE(8, x + 8)
        b.writeUInt32LE(zlib.crc32(text), x + 14)
        b.writeUInt32LE(data.length, x + 18)
        b.writeUInt32LE(text.length, x + 22)
      }
      file = Buffer.concat([local, data])
    }
    entry.writeUInt32LE(offset, 42)
    offset += file.length
    files.push(file)
    entries.push(entry)
  }
  if (found !== 1) throw new Error('no manifest.json in the zip')
  const list = Buffer.concat(entries)
  const tail = Buffer.from(zip.subarray(end))
  tail.writeUInt32LE(list.length, 12)
  tail.writeUInt32LE(offset, 16)
  return Buffer.concat([...files, list, tail])
}

export const updatesXml = (version, files) => `<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
${files.map((f) => `  <app appid="${f.id}">
    <updatecheck codebase="https://github.com/${REPO}/releases/download/v${version}/${f.name}" version="${version}" hash_sha256="${f.hash}"/>
  </app>
`).join('')}</gupdate>
`

function keyFor (folder, edition) {
  const file = path.join(folder, `${edition}.pem`)
  if (!fs.existsSync(file)) {
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(file, crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' })
    console.log(`new key: ${file}`)
  }
  return fs.readFileSync(file)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, folder] = process.argv.slice(2)
  if (!/^\d+\.\d+\.\d+$/.test(version || '') || !folder) throw new Error('usage: crx.mjs <version> <folder with the keys>')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  if (!path.relative(root, path.resolve(folder)).startsWith('..') && !path.isAbsolute(path.relative(root, path.resolve(folder)))) throw new Error('the keys must not be inside the repository')
  const gh = (...args) => execFileSync('gh', [...args, '-R', REPO], { encoding: 'utf8' })
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shields-crx-'))
  try {
    gh('release', 'download', 'v' + version, '-p', 'shields-*-chromium-*.zip', '-D', tmp)
    const files = fs.readdirSync(tmp).sort().filter((f) => f.endsWith('.zip')).map((f) => {
      const { file, id } = crx(withUpdateUrl(fs.readFileSync(path.join(tmp, f)), updateUrl(f)), keyFor(folder, f.split('-')[1]))
      const out = path.join(tmp, f.replace('.zip', '.crx'))
      fs.writeFileSync(out, file)
      return { out, id, name: path.basename(out), hash: crypto.createHash('sha256').update(file).digest('hex') }
    })
    if (files.length !== 4) throw new Error(`expected 4 Chromium packages, found ${files.length}`)
    gh('release', 'upload', 'v' + version, ...files.map((f) => f.out), '--clobber')
    const { assets } = JSON.parse(gh('release', 'view', 'v' + version, '--json', 'assets'))
    for (const f of files) {
      if (assets.find((a) => a.name === f.name)?.digest !== 'sha256:' + f.hash) throw new Error(`${f.name}: the upload doesn't match`)
      console.log(f.name, f.id)
    }
    // Only now: an installed copy must never be sent to a file that isn't there
    fs.mkdirSync(path.join(root, 'chromium'), { recursive: true })
    for (const mv of ['mv2', 'mv3']) fs.writeFileSync(path.join(root, 'chromium', `updates-${mv}.xml`), updatesXml(version, files.filter((f) => f.name.includes(mv))))
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
