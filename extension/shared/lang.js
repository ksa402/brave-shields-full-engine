// Interface languages: one file each in ui/locales, English is the reference.
export const LANGS = {
  en: 'English',
  ar: 'العربية',
  cs: 'Čeština',
  da: 'Dansk',
  de: 'Deutsch',
  el: 'Ελληνικά',
  es: 'Español',
  fa: 'فارسی',
  fi: 'Suomi',
  fr: 'Français',
  he: 'עברית',
  hi: 'हिन्दी',
  hu: 'Magyar',
  id: 'Bahasa Indonesia',
  it: 'Italiano',
  ja: '日本語',
  ko: '한국어',
  nb: 'Norsk bokmål',
  nl: 'Nederlands',
  pl: 'Polski',
  'pt-BR': 'Português (Brasil)',
  ro: 'Română',
  ru: 'Русский',
  sv: 'Svenska',
  th: 'ไทย',
  tr: 'Türkçe',
  uk: 'Українська',
  vi: 'Tiếng Việt',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文'
}
export const RTL = ['ar', 'fa', 'he']

// Browsers spell some languages their own way
const SAME = { no: 'nb', nn: 'nb', iw: 'he', in: 'id', pt: 'pt-BR', zh: 'zh-CN' }
export function pickLang (choice, browserLang) {
  if (Object.hasOwn(LANGS, choice)) return choice
  const tag = (browserLang || 'en').replaceAll('_', '-')
  const base = tag.split('-')[0].toLowerCase()
  if (base === 'zh' && /-(tw|hk|mo|hant)/i.test(tag)) return 'zh-TW'
  const lang = SAME[base] || base
  return Object.hasOwn(LANGS, lang) ? lang : 'en'
}

// Straight from storage: the background may have just woken up, with nothing loaded yet
export async function loadText () {
  const { global } = await chrome.storage.local.get('global')
  const lang = pickLang(global?.language, chrome.i18n.getUILanguage())
  const text = await (await fetch(chrome.runtime.getURL(`ui/locales/${lang}.json`))).json()
  return { lang, dir: RTL.includes(lang) ? 'rtl' : 'ltr', t: (k, n) => (text[k] ?? k).replace('{n}', n) }
}
