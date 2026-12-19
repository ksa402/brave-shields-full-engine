// Right-click menu: element picker and Brave's "Copy clean link".
import { engine } from './engine.js'
import { PLUS } from '../shared/edition.js'
import { loadText } from '../shared/lang.js'
import { settings } from './settings.js'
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
  const { t, dir } = await loadText(settings.global.language)
  const setup = { mode, dir, text: Object.fromEntries(['pickHint', 'zapHint', 'match', 'block', 'cancel', 'wider', 'narrower', 'badSelector'].map((k) => [k, t(k, '{n}')])) }
  if (chrome.scripting) {
    const target = { tabId, frameIds: [frameId] }
    await chrome.scripting.executeScript({ target, func: (s) => { self.__shieldsPicker = s }, args: [setup] })
    await chrome.scripting.executeScript({ target, files: ['content/picker.js'] })
  } else {
    await v2((cb) => chrome.tabs.executeScript(tabId, { frameId, code: `self.__shieldsPicker=${JSON.stringify(setup)}` }, cb))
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

export async function createMenus () {
  const { t } = await loadText(settings.global.language)
  const anywhere = ['page', 'image', 'video', 'link', 'frame']
  const items = [
    ['block', t('pick') + '…', anywhere],
    ...(PLUS ? [['zap', t('menuZap'), anywhere]] : []),
    ['clean', t('menuClean'), ['link']]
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
