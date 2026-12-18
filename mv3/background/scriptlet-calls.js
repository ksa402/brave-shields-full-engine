// Turns the script adblock-rust generates for a page back into
// Map(scriptlet key -> [argument lists]), to run the packaged scriptlets with
// chrome.scripting.
import { SCRIPTLETS, RAW_SOURCES } from './scriptlets.js'

export function scriptletCalls (script, known = SCRIPTLETS, raw = RAW_SOURCES) {
  const out = new Map()
  if (!script) return out
  for (const m of script.matchAll(/^try \{\n([\w$]+)\((.*)\)\n\} catch \( e \) \{ \}$/gm)) {
    if (!Object.hasOwn(known, m[1])) continue
    let args
    try { args = JSON.parse('[' + m[2] + ']') } catch { continue }
    if (!out.has(m[1])) out.set(m[1], [])
    out.get(m[1]).push(args)
  }
  for (const [src, key] of raw) if (script.includes(src)) out.set(key, [[]])
  return out
}
