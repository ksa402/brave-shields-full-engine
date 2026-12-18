// Copies the data Brave Shields uses from a local Brave install into
// extension/data/, so the extension ships the exact same lists and rules.
//
//   node tools/import-brave-data.mjs ["<Brave User Data dir>"]
//
// Brave keeps every Shields data file in a "component" folder under User Data,
// named after the component id (see list_catalog.json `list_text_component`).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = process.argv[2] ||
  path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'User Data')
const out = path.join(root, 'extension', 'data')
const listsOut = path.join(out, 'lists')
fs.mkdirSync(listsOut, { recursive: true })

// Components with fixed ids (brave-core component installers)
const REGIONAL_CATALOG = 'gkboaolpopklhgplhaaiboijnklogmbc'
const RESOURCES = 'mfddibmblmbccpadfndgakiopmmhebop'
const LOCAL_DATA_FILES = 'afalakplffnnnlkncjhbmahjfjhmlkal'
const QUERY_FILTER = 'cemdlagocoimleflkfkjoihojfainiho'

// Newest version folder of a component, then search it for a file.
function findInComponent (id, fileName) {
  const dir = path.join(userData, id)
  if (!fs.existsSync(dir)) return null
  const stack = [dir]
  while (stack.length) {
    const d = stack.pop()
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) stack.push(p)
      else if (e.name === fileName) return p
    }
  }
  return null
}

function copy (id, file, dest) {
  const src = findInComponent(id, file)
  if (!src) { console.warn(`  missing ${file} (component ${id})`); return false }
  fs.copyFileSync(src, dest)
  return true
}

if (!fs.existsSync(userData)) {
  console.error(`Brave User Data not found at ${userData}`)
  process.exit(1)
}

console.log(`Reading Brave data from ${userData}`)
copy(REGIONAL_CATALOG, 'list_catalog.json', path.join(out, 'list_catalog.json'))
copy(RESOURCES, 'resources.json', path.join(out, 'resources.json'))
for (const f of ['debounce.json', 'clean-urls.json', 'https-upgrade-exceptions-list.txt',
  'webcompat-exceptions.json', 'request-otr.json', 'localhost-permission-allow-list.txt']) {
  copy(LOCAL_DATA_FILES, f, path.join(out, f))
}
copy(QUERY_FILTER, 'query-filter.json', path.join(out, 'query-filter.json'))

const catalog = JSON.parse(fs.readFileSync(path.join(out, 'list_catalog.json'), 'utf8'))
for (const f of fs.readdirSync(listsOut)) fs.rmSync(path.join(listsOut, f))
// Brave only downloads the lists that are enabled, so the lists found on disk
// are exactly the user's Brave configuration. index.json records them.
const present = []
for (const entry of catalog) {
  const id = entry.list_text_component?.component_id
  if (!id || !findInComponent(id, 'list.txt')) continue
  copy(id, 'list.txt', path.join(listsOut, `${entry.uuid}.txt`))
  present.push(entry.uuid)
  console.log(`  ${entry.title}`)
}
fs.writeFileSync(path.join(listsOut, 'index.json'), JSON.stringify(present, null, 2))
console.log(`Copied ${present.length} filter lists enabled in Brave. Others are downloaded`)
console.log('from their source URLs when enabled in the extension settings.')
