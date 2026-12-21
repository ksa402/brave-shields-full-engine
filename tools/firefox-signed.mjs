// After Mozilla signed a version: adds the .xpi files to its GitHub release,
// points the README's Firefox buttons at them, and tells installed copies about
// them (firefox/updates-*.json, read by Firefox itself). Commit what it changes.
//
//   node tools/firefox-signed.mjs <version> <folder>
//
// The folder holds shields-plus-firefox.xpi and shields-brave-firefox.xpi.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [version, folder] = process.argv.slice(2)
if (!/^\d+\.\d+\.\d+$/.test(version || '') || !folder) throw new Error('usage: firefox-signed.mjs <version> <folder>')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO = 'ksa402/brave-shields-full-engine'
const tag = 'v' + version
const gh = (...args) => execFileSync('gh', [...args, '-R', REPO], { encoding: 'utf8' })

const files = ['plus', 'brave'].map((edition) => {
  const name = `shields-${edition}-firefox.xpi`
  const file = path.resolve(folder, name)
  const data = fs.readFileSync(file)
  if (!data.includes('META-INF/mozilla.rsa')) throw new Error(`${name} isn't signed`)
  return { edition, name, file, hash: createHash('sha256').update(data).digest('hex') }
})

gh('release', 'upload', tag, ...files.map((f) => f.file), '--clobber')
const assets = JSON.parse(gh('release', 'view', tag, '--json', 'assets')).assets
for (const f of files) if (assets.find((a) => a.name === f.name)?.digest !== 'sha256:' + f.hash) throw new Error(`${f.name}: the upload doesn't match`)
const notes = gh('release', 'view', tag, '--json', 'body', '--jq', '.body')
  .replace(/releases\/download\/v[\d.]+\/(shields-(?:plus|brave)-firefox)\.(?:zip|xpi)/g, `releases/download/${tag}/$1.xpi`)
const tmp = path.join(folder, 'notes.md')
fs.writeFileSync(tmp, notes)
gh('release', 'edit', tag, '--notes-file', tmp)
fs.rmSync(tmp)

for (const f of files) {
  const file = path.join(root, 'firefox', `updates-${f.edition}.json`)
  const json = JSON.parse(fs.readFileSync(file, 'utf8'))
  const entry = Object.values(json.addons)[0]
  entry.updates = [...entry.updates.filter((u) => u.version !== version), {
    version,
    update_link: `https://github.com/${REPO}/releases/download/${tag}/${f.name}`,
    update_hash: 'sha256:' + f.hash,
    applications: { gecko: { strict_min_version: '128.0' } }
  }].slice(-3)
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n')
}

const readme = path.join(root, 'README.md')
const text = fs.readFileSync(readme, 'utf8')
const linked = text.replace(/releases\/(?:latest\/download|download\/v[\d.]+)\/(shields-(?:plus|brave)-firefox)\.(?:zip|xpi)/g, `releases/download/${tag}/$1.xpi`)
if (!linked.includes(`${tag}/shields-plus-firefox.xpi`)) throw new Error('README: no Firefox buttons found')
fs.writeFileSync(readme, linked)
console.log(`${tag}: signed Firefox packages published`)
