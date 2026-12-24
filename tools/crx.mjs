// Adds .crx files to a GitHub release, made from its own zips. For browsers that install
// those from outside a store, such as Helium: Chrome itself refuses them.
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
    const files = fs.readdirSync(tmp).filter((f) => f.endsWith('.zip')).map((f) => {
      const { file, id } = crx(fs.readFileSync(path.join(tmp, f)), keyFor(folder, f.split('-')[1]))
      const out = path.join(tmp, f.replace('.zip', '.crx'))
      fs.writeFileSync(out, file)
      return { out, id, name: path.basename(out), hash: 'sha256:' + crypto.createHash('sha256').update(file).digest('hex') }
    })
    if (files.length !== 4) throw new Error(`expected 4 Chromium packages, found ${files.length}`)
    gh('release', 'upload', 'v' + version, ...files.map((f) => f.out), '--clobber')
    const { assets } = JSON.parse(gh('release', 'view', 'v' + version, '--json', 'assets'))
    for (const f of files) {
      if (assets.find((a) => a.name === f.name)?.digest !== f.hash) throw new Error(`${f.name}: the upload doesn't match`)
      console.log(f.name, f.id)
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
