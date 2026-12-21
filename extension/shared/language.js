// The Accept-Language header, after brave-core:
//   browser/net/brave_reduce_language_network_delegate_helper.cc
import { nativeAcceptLanguage } from './challenge.js'

// Sites whose header Brave never touches (kFarbleAcceptLanguageExceptions)
export const LANGUAGE_HOSTS = ['aeroplan.rewardops.com', 'login.live.com', 'ulta.com', 'www.ulta.com']

const tags = (value) => value.split(',').map((l) => l.split(';')[0].trim().toLowerCase()).join()

// Did a script put this header on its request? Many servers accept nothing but what
// their own page asked for, so then it must stay (brave-browser issue 28945). Brave
// sees that the header is already there. An extension sees it only after the browser
// has filled it in, so anything but the browser's own list came from the page.
export function setByPage (type, value, languages) {
  return type === 'xmlhttprequest' && tags(value) !== tags(languages.join()) && tags(value) !== tags(nativeAcceptLanguage(languages))
}
