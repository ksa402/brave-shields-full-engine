// Refreshes vendor/twitch-ad-solutions/vaft-ublock-origin.js and LICENSE
// from ryanbr/TwitchAdSolutions (MIT license, maintained fork of pixeltris/TwitchAdSolutions).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = path.join(root, 'vendor', 'twitch-ad-solutions')
const BASE = 'https://raw.githubusercontent.com/ryanbr/TwitchAdSolutions/master'

fs.mkdirSync(dir, { recursive: true })
for (const [remote, local] of [
  ['vaft/vaft-ublock-origin.js', 'vaft-ublock-origin.js'],
  ['LICENSE', 'LICENSE']
]) {
  const res = await fetch(`${BASE}/${remote}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`${remote}: HTTP ${res.status}`)
  const text = await res.text()
  fs.writeFileSync(path.join(dir, local), text, 'utf8')
  console.log(`updated ${local} (${text.length} bytes)`)
}
