// What fingerprint protection's changes are derived from. Brave keeps a token per
// session and site: HMAC(session key, eTLD+1). Here also per kind of window: with one
// token for all, a site would see the same made-up values in a private window as in a
// normal one, and could tell that it's the same person. For that reason also
//   * the key of private windows is thrown away with the last one of them
//   * "forget me" gives a site new values
import { FIREFOX } from '../shared/firefox.js'

export const NORMAL = 'normal'
// A tab's context: normal, private, or one of Firefox's containers
export const contextOf = (tab) => (FIREFOX && tab?.cookieStoreId) || (tab?.incognito ? 'private' : NORMAL)
const isPrivate = (context) => context === 'private' || context === 'firefox-private'

const random = () => [...crypto.getRandomValues(new Uint8Array(32))]

export class Tokens {
  // env: { load, save } keeps the state for as long as the browser runs
  constructor (env = { load: async () => null, save: async () => {} }) {
    this.env = env
    this.state = null // { keys: { context: 32 bytes }, renewed: { site: 32 bytes } }
    this.cache = new Map()
  }

  async ready () {
    this.loading ||= Promise.resolve(this.env.load()).catch(() => null).then((s) => { this.state = s?.keys ? s : { keys: {}, renewed: {} } })
    await this.loading
    return this.state
  }

  save () { return Promise.resolve(this.env.save(this.state)).catch(() => {}) }

  // { token: four 32-bit numbers, word, hook: secrets of our own scripts on this site }
  for (site, context = NORMAL) {
    const id = `${context} ${site}`
    if (!this.cache.has(id)) this.cache.set(id, this.make(site, context))
    return this.cache.get(id)
  }

  async make (site, context) {
    const state = await this.ready()
    if (!state.keys[context]) { state.keys[context] = random(); await this.save() }
    const salt = state.renewed[site]
    const key = await crypto.subtle.importKey('raw', new Uint8Array([...state.keys[context], ...(salt || [])]), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const sign = async (text) => new DataView(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))
    const hex = (view) => [0, 4, 8].map((at) => view.getUint32(at).toString(16).padStart(8, '0')).join('')
    const [token, word, hook] = await Promise.all([site, 'word ' + site, 'hook ' + site].map(sign))
    return { token: [0, 4, 8, 12].map((at) => token.getUint32(at)), word: 'w' + hex(word), hook: 'h' + hex(hook) }
  }

  async renew (site) {
    const state = await this.ready()
    state.renewed[site] = random()
    for (const id of [...this.cache.keys()]) if (id.endsWith(' ' + site)) this.cache.delete(id)
    await this.save()
  }

  // `open`: the contexts that still have a tab
  async closed (open) {
    const state = await this.ready()
    const gone = Object.keys(state.keys).filter((c) => isPrivate(c) && !open.includes(c))
    if (!gone.length) return
    for (const c of gone) {
      delete state.keys[c]
      for (const id of [...this.cache.keys()]) if (id.startsWith(c + ' ')) this.cache.delete(id)
    }
    await this.save()
  }
}
