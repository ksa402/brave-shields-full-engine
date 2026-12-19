import { FIREFOX } from '../shared/firefox.js'
import { PLUS } from '../shared/edition.js'
import { loadText } from '../shared/lang.js'

const { global } = await chrome.storage.local.get('global')
export const { lang, dir, t } = await loadText(global?.language)

export function localize (root = document) {
  // controls for features the plain edition doesn't have
  if (!PLUS) for (const el of root.querySelectorAll('[data-plus]')) el.remove()
  if (FIREFOX) for (const el of root.querySelectorAll('[data-chromium]')) el.remove()
  document.documentElement.lang = lang
  document.documentElement.dir = dir
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n)
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder)
}

export const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve))
