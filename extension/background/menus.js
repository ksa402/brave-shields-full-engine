// Right-click menu: element picker and Brave's "Copy clean link".
import { engine } from './engine.js'
import { PLUS } from '../shared/edition.js'
import { PatternSet, toURL } from './urlpattern.js'

// Brave's URL sanitizer: drops the parameters clean-urls.json lists for a site
export const compileCleanRules = (json) => json.map((r) => ({ include: new PatternSet(r.include), exclude: new PatternSet(r.exclude || []), params: r.params || [] }))
export function cleanUrl (url, rules) {
  const u = toURL(url)
  if (!u || !/^https?:$/.test(u.protocol) || !u.search) return url
  const drop = new Set()
  for (const r of rules) if (r.include.matches(u) && !r.exclude.matches(u)) r.params.forEach((p) => drop.add(p))
  const query = u.search.slice(1).split('&').filter((t) => !drop.has(t.split('=')[0])).join('&')
  u.search = query ? '?' + query : ''
  return u.href
}

const v2 = (fn) => new Promise((resolve, reject) => fn((r) => chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(r)))

export async function startPicker (tabId, mode, frameId = 0) {
  if (mode !== 'zap') mode = 'block'
  if (chrome.scripting) {
    const target = { tabId, frameIds: [frameId] }
    await chrome.scripting.executeScript({ target, func: (m) => { self.__shieldsPickerMode = m }, args: [mode] })
    await chrome.scripting.executeScript({ target, files: ['content/picker.js'] })
  } else {
    await v2((cb) => chrome.tabs.executeScript(tabId, { frameId, code: `self.__shieldsPickerMode=${JSON.stringify(mode)}` }, cb))
    await v2((cb) => chrome.tabs.executeScript(tabId, { frameId, file: 'content/picker.js' }, cb))
  }
}

// Runs in the page's isolated world
function copyText (text) {
  const el = document.createElement('textarea')
  el.value = text
  el.style.cssText = 'position:fixed;opacity:0'
  document.documentElement.append(el)
  el.select()
  document.execCommand('copy')
  el.remove()
}

export function createMenus () {
  const ar = (chrome.i18n.getUILanguage() || '').startsWith('ar')
  const anywhere = ['page', 'image', 'video', 'link', 'frame']
  const items = [
    ['block', ar ? 'حجب هذا العنصر…' : 'Block element…', anywhere],
    ...(PLUS ? [['zap', ar ? 'إزالة عنصر مؤقتاً' : 'Remove element once', anywhere]] : []),
    ['clean', ar ? 'نسخ رابط نظيف' : 'Copy clean link', ['link']]
  ]
  chrome.contextMenus.removeAll(() => {
    for (const [id, title, contexts] of items) {
      chrome.contextMenus.create({ id, title, contexts, documentUrlPatterns: ['http://*/*', 'https://*/*'] }, () => void chrome.runtime.lastError)
    }
  })
}

export async function onMenu (info, tab) {
  if (!tab || tab.id < 0) return
  const frameId = info.frameId || 0
  try {
    if (info.menuItemId !== 'clean') return await startPicker(tab.id, info.menuItemId, frameId)
    const text = cleanUrl(info.linkUrl, compileCleanRules(JSON.parse(await engine.dataText('clean-urls.json'))))
    if (chrome.scripting) await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, func: copyText, args: [text] })
    else await v2((cb) => chrome.tabs.executeScript(tab.id, { frameId, code: `(${copyText})(${JSON.stringify(text)})` }, cb))
  } catch (e) { console.warn('menu:', e.message) }
}
