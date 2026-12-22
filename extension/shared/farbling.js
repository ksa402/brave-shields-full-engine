// Page-world fingerprinting protection (farbling) and Global Privacy Control.
// JS port of brave-core:
//   third_party/blink/renderer/core/farbling/brave_session_cache.cc
//   third_party/blink/renderer/platform/brave_audio_farbling_helper.cc
//
// Must remain completely self-contained: executed in the page's MAIN world
// (as content/early.js in MV3, or serialized via toString() in MV2).
//
// It shares that world with the page, which can replace any built-in at any time to
// be handed a real value, an original function or the token. Hence the rules here:
//   * built-ins are taken once, at the start, and called through apply()
//   * no for...of, destructured or spread lists, and no methods of lists, strings or maps
//   * handlers and descriptors have no prototype: Object.prototype is the page's too
//   * the token only meets operators and lists written out here, never a function
//
// config: { farbling: { token: four 32-bit numbers, exceptions, reduceLanguage } | null,
//           gpc, forceEnglish, word, hook }. word and hook are secrets of this site:
// see installed() and arm(). (token: null keeps the made-up values of the start.)
//
// The site's settings take a moment to arrive, and a fast page would be done reading by
// then. So this runs without a config first: everything is on, with values made up for
// this one document. content.js offers a secret name, before any script of the page has
// run, and sends the settings under it: see settle().
//
// The same function protects workers, in front of their own code: see watchWorkers().
// There the config also has worker: { pending: a secret name | null, url, load, open, ff, ints }.
export function pageProtections (config) {
  'use strict'
  const inPage = typeof window !== 'undefined'
  const win = inPage ? window : self
  const worker = (config && config.worker) || null
  let pending = !config || !!(worker && worker.pending)
  let { farbling, gpc, forceEnglish, word: WORD, hook: HOOK } = config || { __proto__: null, farbling: { __proto__: null, token: win.crypto.getRandomValues(new win.Uint32Array(4)), exceptions: [], reduceLanguage: true } }
  const { Proxy, Map, WeakMap, WeakSet, BigInt, Number, String, Uint8Array, Float32Array, MutationObserver } = win
  const { apply, construct, getPrototypeOf, ownKeys, get: readProperty, has: hasProperty } = win.Reflect
  const { defineProperty, getOwnPropertyDescriptor: descriptorOf, freeze, create } = win.Object
  const { floor, log10 } = win.Math
  const { bind } = win.Function.prototype
  const { charCodeAt, toLowerCase, toUpperCase, indexOf, substring } = win.String.prototype
  const { then } = win.Promise.prototype
  const { addEventListener: listen } = win.EventTarget.prototype
  const { stopImmediatePropagation, preventDefault } = win.Event.prototype
  const { dispatchEvent: dispatch } = win.EventTarget.prototype
  const { parse } = win.JSON
  const arrayValues = win.Array.prototype.values
  const { iterator, toStringTag } = win.Symbol
  const { Blob, URL, XMLHttpRequest } = win
  const { createObjectURL, revokeObjectURL } = URL
  const { stringify } = win.JSON
  const { getRandomValues } = win.Crypto.prototype
  const { crypto } = win
  const { Uint32Array } = win
  const SOURCE = apply(win.Function.prototype.toString, pageProtections, [])

  const getterOf = (obj, prop) => {
    for (let o = obj; o; o = getPrototypeOf(o)) { const d = descriptorOf(o, prop); if (d) return d.get }
  }
  const read = (getter, self) => apply(getter, self, [])
  const TA = getPrototypeOf(Uint8Array.prototype)
  const lengthOf = getterOf(TA, 'length')
  const bufferOf = getterOf(TA, 'buffer')
  const offsetOf = getterOf(TA, 'byteOffset')
  const bytesOf = getterOf(TA, 'byteLength')
  const size = (typed) => apply(lengthOf, typed, [])

  // Collections whose methods the page can't reach
  const { get: mapGet, set: mapSet, has: mapHas } = Map.prototype
  const { get: weakGet, set: weakSet } = WeakMap.prototype
  const { has: setHas, add: setAdd, delete: setDelete } = WeakSet.prototype
  const newMap = () => { const m = new Map(); return { get: (k) => apply(mapGet, m, [k]), set: (k, v) => { apply(mapSet, m, [k, v]) }, has: (k) => apply(mapHas, m, [k]) } }
  const newWeakMap = () => { const m = new WeakMap(); return { get: (k) => apply(weakGet, m, [k]), set: (k, v) => { apply(weakSet, m, [k, v]) } } }
  const newWeakSet = () => { const s = new WeakSet(); return { has: (k) => apply(setHas, s, [k]), add: (k) => { apply(setAdd, s, [k]) }, delete: (k) => { apply(setDelete, s, [k]) } } }

  // Adds to a list without asking Array.prototype (it could have a setter for the place)
  const put = (list, value) => { defineProperty(list, list.length, { __proto__: null, value, writable: true, enumerable: true, configurable: true }) }
  const each = (list, fn) => { for (let i = 0; i < list.length; i++) fn(list[i], i) }
  const includes = (list, value) => { for (let i = 0; i < list.length; i++) if (list[i] === value) return true; return false }
  const copyOf = (list, from) => { const out = []; for (let i = from || 0; i < list.length; i++) put(out, list[i]); return out }

  // Until the settings are here: what was changed, to put back what they don't want
  let changes = []
  let part = ''
  const note = (obj, prop, key, desc) => { if (pending) put(changes, { __proto__: null, part, obj, prop, key, desc, ours: descriptorOf(obj, prop)[key] }) }
  const undo = (c) => {
    try {
      const now = descriptorOf(c.obj, c.prop)
      if (!now || now[c.key] !== c.ours) return // the page has put its own there
      if (c.desc) defineProperty(c.obj, c.prop, { __proto__: null, ...c.desc })
      else delete c.obj[c.prop]
    } catch (_) {}
  }

  // getter(real value, object)
  const define = (obj, prop, getter) => {
    try {
      const desc = descriptorOf(obj, prop)
      if (!desc || !desc.get) return
      const get = new Proxy(desc.get, { __proto__: null, apply: (t, self, args) => WORD && prop === 'contentWindow' && args[0] === WORD ? WORD : getter(apply(t, self, args), self) })
      defineProperty(obj, prop, { __proto__: null, get, set: desc.set, enumerable: desc.enumerable, configurable: desc.configurable })
      note(obj, prop, 'get', desc)
    } catch (_) {}
  }
  const wrap = (obj, name, fn) => {
    try {
      const orig = obj[name]
      if (typeof orig !== 'function') return
      const desc = descriptorOf(obj, name)
      defineProperty(obj, name, { __proto__: null, value: new Proxy(orig, { __proto__: null, apply: fn }), writable: true, enumerable: desc ? desc.enumerable : true, configurable: true })
      note(obj, name, 'value', desc)
    } catch (_) {}
  }
  const wrapSetter = (obj, prop, fn) => {
    try {
      const desc = descriptorOf(obj, prop)
      if (!desc || !desc.set) return
      defineProperty(obj, prop, { __proto__: null, get: desc.get, set: new Proxy(desc.set, { __proto__: null, apply: fn }), enumerable: desc.enumerable, configurable: desc.configurable })
      note(obj, prop, 'set', desc)
    } catch (_) {}
  }

  const navigatorOf = (w) => { const N = w.Navigator || w.WorkerNavigator; return N && N.prototype }
  // A constructor replaced everywhere the page can find it. make(original, arguments, new.target)
  const wrapClass = (w, name, make) => {
    try {
      const Real = w[name]
      if (typeof Real !== 'function') return
      const P = Real.prototype
      const desc = descriptorOf(w, name)
      const Ours = new Proxy(Real, { __proto__: null, construct: (t, args, target) => make(t, args, target === Ours ? t : target) })
      defineProperty(w, name, { __proto__: null, value: Ours, writable: true, enumerable: false, configurable: true })
      note(w, name, 'value', desc)
      const was = descriptorOf(P, 'constructor')
      defineProperty(P, 'constructor', { __proto__: null, value: Ours, writable: true, enumerable: false, configurable: true })
      note(P, 'constructor', 'value', was)
    } catch (_) {}
  }

  // Plus option: English (US) everywhere a page can read the language. Only the
  // default changes: a page that names a language, for a date or a request, gets it.
  function english (w) {
    const NP = navigatorOf(w)
    if (NP) {
      define(NP, 'language', () => 'en-US')
      define(NP, 'languages', () => freeze(['en-US', 'en']))
    }
    const canonical = w.Intl.getCanonicalLocales
    // Names no language the browser knows, like {} or 'xx': it would use its own
    const localized = (Real, args, at) => {
      let named = []
      // read once: a page's object could answer differently the second time
      if (args[at] !== undefined) named = apply(canonical, undefined, [args[at]])
      const known = named.length && Real ? apply(Real.supported, Real.ctor, [named]) : named
      const out = copyOf(args)
      while (out.length < at) put(out, undefined)
      const value = known.length ? named : 'en-US'
      if (out.length > at) out[at] = value
      else put(out, value)
      return out
    }
    const reals = { __proto__: null }
    each(['Collator', 'DateTimeFormat', 'DurationFormat', 'ListFormat', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat', 'Segmenter'], (name) => {
      try {
        const Real = w.Intl[name]
        if (typeof Real !== 'function') return
        const real = reals[name] = { ctor: Real, supported: Real.supportedLocalesOf }
        const Ours = new Proxy(Real, {
          __proto__: null,
          apply: (t, self, args) => apply(t, self, localized(real, args, 0)),
          construct: (t, args, target) => construct(t, localized(real, args, 0), target === Ours ? t : target)
        })
        w.Intl[name] = Ours
        defineProperty(Real.prototype, 'constructor', { __proto__: null, value: Ours, writable: true, enumerable: false, configurable: true })
      } catch (_) {}
    })
    const local = (obj, name, at, as) => { if (obj) wrap(obj.prototype, name, (t, self, args) => apply(t, self, localized(reals[as], args, at))) }
    each(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'], (name) => local(w.Date, name, 0, 'DateTimeFormat'))
    local(w.Number, 'toLocaleString', 0, 'NumberFormat')
    local(w.BigInt, 'toLocaleString', 0, 'NumberFormat')
    each(['toLocaleUpperCase', 'toLocaleLowerCase'], (name) => local(w.String, name, 0, 'Collator'))
    local(w.String, 'localeCompare', 1, 'Collator')

    // Requests made by scripts: Chrome's rules leave those alone (shared/language.js)
    const HEADER = 'Accept-Language'
    const VALUE = 'en-US,en;q=0.9'
    const XP = w.XMLHttpRequest && w.XMLHttpRequest.prototype
    if (XP) {
      const chosen = newWeakSet()
      const set = XP.setRequestHeader
      wrap(XP, 'open', (t, self, args) => { chosen.delete(self); return apply(t, self, args) })
      wrap(XP, 'setRequestHeader', (t, self, args) => {
        const name = args.length ? String(args[0]) : ''
        const r = apply(t, self, args.length > 1 ? [name, args[1]] : args)
        if (apply(toLowerCase, name, []) === 'accept-language') chosen.add(self)
        return r
      })
      wrap(XP, 'send', (t, self, args) => {
        if (!chosen.has(self)) try { apply(set, self, [HEADER, VALUE]) } catch (_) {}
        return apply(t, self, args)
      })
    }
    const { Headers, Request } = w
    const { has, set } = Headers.prototype
    const headersOf = getterOf(Request.prototype, 'headers')
    wrap(w, 'fetch', (t, self, args) => {
      let out = args
      try {
        const input = args[0]
        const init = args[1]
        const given = init && init.headers
        const headers = given ? new Headers(given) : input instanceof Request ? new Headers(read(headersOf, input)) : new Headers()
        if (!apply(has, headers, [HEADER])) { apply(set, headers, [HEADER, VALUE]); out = [input, { ...init, headers }] }
      } catch (_) {}
      return apply(t, self, out)
    })
  }

  // Is this kind of change wanted? Those that follow in the code are of that kind.
  const on = (name) => {
    part = name
    if (!farbling) return false
    return name === 'language' ? farbling.reduceLanguage : !includes(farbling.exceptions, name)
  }

  // ---- token (BraveSessionCache::farbling_token: 128 bits) ----
  const M64 = 0xFFFFFFFFFFFFFFFFn
  let TOKEN = farbling ? farbling.token : [0, 0, 0, 0]
  const big32 = (n) => { let v = 0n; for (let i = 31; i >= 0; i--) v = (v << 1n) | ((n >>> i) & 1 ? 1n : 0n); return v }
  let tokenHigh
  let tokenLow
  const halves = () => { tokenHigh = (big32(TOKEN[0]) << 32n) | big32(TOKEN[1]); tokenLow = (big32(TOKEN[2]) << 32n) | big32(TOKEN[3]) }
  halves()
  // Something made from the token, made again when that changes
  let age = 0
  const fromToken = (make) => { let made = -1; let v; return () => { if (made !== age) { made = age; v = make() } return v } }
  const u64le = (b) => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[i]); return v }

  // lfsr_next
  const lfsrNext = (v) => ((v >> 1n) | (((v << 62n) ^ (v << 61n)) & 0xC000000000000000n)) & M64

  // ---- synchronous SHA-256 / HMAC (crypto::hmac::SignSha256) ----
  const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]
  // Written out, so that filling it never goes through Array.prototype
  const W = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  // The next state after the block in W[0..15]
  function compress (S) {
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15]; const d = W[i - 2]
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)
      const s1 = ((d >>> 17) | (d << 15)) ^ ((d >>> 19) | (d << 13)) ^ (d >>> 10)
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0
    }
    let a = S[0]; let b = S[1]; let c = S[2]; let d = S[3]; let e = S[4]; let f = S[5]; let g = S[6]; let h = S[7]
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
    }
    return [(S[0] + a) | 0, (S[1] + b) | 0, (S[2] + c) | 0, (S[3] + d) | 0, (S[4] + e) | 0, (S[5] + f) | 0, (S[6] + g) | 0, (S[7] + h) | 0]
  }
  const keyed = (pad) => {
    for (let i = 0; i < 16; i++) W[i] = (i < 4 ? TOKEN[i] ^ pad : pad) | 0
    return compress([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  }
  let INNER = keyed(0x36363636)
  let OUTER = keyed(0x5c5c5c5c)
  // data: bytes by position. Returns 32 bytes.
  function hmac (data, length) {
    let S = INNER
    let at = 0
    for (; at + 64 <= length; at += 64) {
      for (let i = 0; i < 16; i++) { const o = at + i * 4; W[i] = (data[o] << 24) | (data[o + 1] << 16) | (data[o + 2] << 8) | data[o + 3] }
      S = compress(S)
    }
    const byte = (i) => i < length ? data[i] : i === length ? 0x80 : 0
    const bits = (length + 64) * 8
    for (const end = at + (length - at < 56 ? 64 : 128); at < end; at += 64) {
      for (let i = 0; i < 16; i++) { const o = at + i * 4; W[i] = (byte(o) << 24) | (byte(o + 1) << 16) | (byte(o + 2) << 8) | byte(o + 3) }
      if (at + 64 === end) { W[14] = ((bits - bits % 4294967296) / 4294967296) | 0; W[15] = (bits % 4294967296) | 0 }
      S = compress(S)
    }
    for (let i = 0; i < 16; i++) W[i] = i < 8 ? S[i] : i === 8 ? 0x80000000 | 0 : i === 15 ? 768 : 0
    S = compress(OUTER)
    const out = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    for (let i = 0; i < 32; i++) out[i] = (S[i >> 2] >>> (24 - (i & 3) * 8)) & 255
    return out
  }

  // ---- PerturbPixelsInternal ----
  function perturbPixels (data) {
    if (!data) return
    const bytes = new Uint8Array(read(bufferOf, data), read(offsetOf, data), read(bytesOf, data))
    const length = size(bytes)
    const pixelCount = BigInt(floor(length / 4))
    if (pixelCount === 0n) return
    const key = hmac(bytes, length)
    let v = u64le(key)
    for (let n = 0; n < 32; n++) {
      let bit = key[n]
      for (let j = 0; j < 16; j++) {
        if (j % 8 === 0) bit = key[n]
        const channel = v % 3n
        const idx = Number(4n * (v % pixelCount) + channel)
        bytes[idx] = bytes[idx] ^ (bit & 1)
        bit = bit >> 1
        v = lfsrNext(v)
      }
    }
  }

  // ---- GenerateRandomString ----
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  function randomString (seed, length) {
    const bytes = []
    for (let i = 0; i < seed.length; i++) { const c = apply(charCodeAt, seed, [i]); put(bytes, c & 255); put(bytes, c >> 8) }
    let v = u64le(hmac(bytes, bytes.length))
    let s = ''
    for (let i = 0; i < length; i++) { s += LETTERS[Number(v % 62n)]; v = lfsrNext(v) }
    return s
  }

  // ---- MakePseudoRandomGenerator / FarbledInteger (splitmix64 in place of randen) ----
  const prng = (key) => {
    let s = (tokenHigh ^ tokenLow ^ BigInt(key)) & M64
    return () => {
      s = (s + 0x9E3779B97F4A7C15n) & M64
      let z = s
      z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64
      z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64
      return z ^ (z >> 31n)
    }
  }
  let farbledIntCache = newMap()
  const useInts = (ints) => { if (ints) { farbledIntCache.set(1, ints[0]); farbledIntCache.set(7, ints[1]) } }
  if (worker) useInts(worker.ints)
  const farbleInteger = (key, spoof, min, max) => {
    if (!farbledIntCache.has(key)) farbledIntCache.set(key, Number(prng(key)() % BigInt(1 + max - min)) + min)
    return farbledIntCache.get(key) + spoof
  }

  const MEMORY = [2, 4, 8, 16, 32]
  const memoryTop = (real) => { for (let i = 0; i < MEMORY.length; i++) if (MEMORY[i] === real) return i; return MEMORY.length - 1 }
  const memoryStep = (real) => memoryTop(real) <= 1 ? 0 : farbleInteger(7, 0, 0, memoryTop(real) - 1)

  const shuffled = (list, random) => {
    const a = copyOf(list)
    for (let i = a.length - 1; i > 0; i--) { const j = Number(random() % BigInt(i + 1)); const x = a[i]; a[i] = a[j]; a[j] = x }
    return a
  }
  // allowed_desktop_screen_sizes in chrome_client_impl.cc
  const SCREENS = [[1280, 800], [1366, 768], [1440, 900], [1680, 1050], [1920, 1080], [2560, 1440], [3840, 2160]]
  // The WebGL2 limits Brave lowers by one or not (webgl2_rendering_context_base.cc)
  const WEBGL2_LIMITS = [0x8B4A, 0x8A2B, 0x9122, 0x8B4B, 0x8C8A, 0x8B49, 0x8A2D, 0x9125, 0x8A2F, 0x8A2E, 0x8A31, 0x8A33]

  const own = (t, key) => { const v = readProperty(t, key, t); return typeof v === 'function' && key !== 'constructor' ? apply(bind, v, [t]) : v }
  // A browser object with some of its values replaced (values: no prototype)
  const standIn = (real, values) => new Proxy(real, { __proto__: null, get: (t, key) => key in values ? values[key] : own(t, key) })
  const isIndex = (key) => { for (let i = 0; i < key.length; i++) if (!(key[i] >= '0' && key[i] <= '9')) return false; return key.length > 0 }
  // The same for the lists in navigator.plugins: entries by position and by name
  function listOf (real, items, names, values) {
    const named = newMap()
    each(items, (x, i) => { if (!named.has(names[i])) named.set(names[i], x) })
    const all = {
      __proto__: null,
      length: items.length,
      item: (i) => items[i >>> 0] || null,
      namedItem: (name) => named.get(String(name)) || null,
      [iterator]: () => apply(arrayValues, items, [])
    }
    each(ownKeys(values), (k) => { all[k] = values[k] })
    const entry = (key) => typeof key !== 'string' ? undefined : isIndex(key) ? (key < items.length ? items[key] : undefined) : named.get(key)
    return new Proxy(real, {
      __proto__: null,
      get: (t, key) => {
        if (key in all) return all[key]
        const x = entry(key)
        if (x) return x
        if (descriptorOf(t, key)) return undefined // an entry that isn't in our list
        return own(t, key)
      },
      has: (t, key) => !!entry(key) || (!descriptorOf(t, key) && hasProperty(t, key)),
      ownKeys: () => {
        const keys = []
        each(items, (_, i) => put(keys, '' + i))
        each(names, (n) => { if (n && !includes(keys, n)) put(keys, n) })
        return keys
      },
      getOwnPropertyDescriptor: (t, key) => { const x = entry(key); return x && { __proto__: null, value: x, writable: false, enumerable: isIndex(key), configurable: true } }
    })
  }
  // FarblePlugins (dom_plugin_array.cc). about: the native getters of a plugin
  function farblePlugins (real, about) {
    const random = prng(11)
    const pick = (list) => list[Number(random() % BigInt(list.length))]
    const plugin = (model, name, filename, description, types, text, suffix) => {
      const kinds = []
      each(types, (type) => put(kinds, standIn(model[0], { __proto__: null, type, description: text, suffixes: suffix, get enabledPlugin () { return p } })))
      const p = listOf(model, kinds, types, { __proto__: null, name, filename, description })
      return { name, p }
    }
    const list = []
    let model = null
    each(real, (p) => {
      const name = read(about.name, p)
      if (!model && p[0]) model = p
      if (!p[0] || (name !== 'Chrome PDF Plugin' && name !== 'Chrome PDF Viewer')) { put(list, { name, p }); return }
      const ours = pick(['Chrome ', 'Chromium ', 'Brave ', 'Web ', 'Browser ', 'OpenSource ', 'Online ', 'JavaScript ', '']) +
        pick(['PDF ', 'Portable Document Format ', 'portable-document-format ', 'document ', 'doc ', 'PDF and PS ', 'com.adobe.pdf ']) +
        pick(['Viewer', 'Renderer', 'Display', 'Plugin', 'plug-in', 'plug in', 'extension', ''])
      const text = read(about.description, p)
      put(list, plugin(p, ours, randomString(read(about.filename, p), 32), text, ['application/pdf', 'text/pdf'], text, 'pdf'))
    })
    const madeUp = (n, a, b, c) => put(list, plugin(model, randomString('PLUGIN_' + n + '_NAME', a), randomString('PLUGIN_' + n + '_FILENAME', b), randomString('PLUGIN_' + n + '_DESCRIPTION', c), ['', ''], randomString('MIME_' + n + '_DESCRIPTION', 32), randomString('PLUGIN_' + n + '_EXTENSION', 3)))
    if (model) { madeUp(1, 8, 16, 32); madeUp(2, 7, 15, 31) }
    const items = []
    const names = []
    each(shuffled(list, random), (x) => { put(items, x.p); put(names, x.name) })
    return listOf(real, items, names, { __proto__: null })
  }

  // Has this window been protected, maybe by another copy of this function? Nothing a
  // page could look for is left behind: our contentWindow getter answers to a word only
  // we know. In an SVG document createElement() would make something else.
  const XHTML = 'http://www.w3.org/1999/xhtml'
  const { createElementNS, querySelector } = inPage ? win.Document.prototype : { __proto__: null }
  const make = (doc, name) => apply(createElementNS, doc, [XHTML, name])
  function installed (w, doc) {
    if (!WORD) return false
    try {
      const { get } = descriptorOf(w.HTMLIFrameElement.prototype, 'contentWindow')
      return apply(get, make(doc, 'iframe'), [WORD]) === WORD
    } catch (_) { return false }
  }

  // ---------------- frames and windows ----------------
  // A page can reach a new same-origin frame before any content script runs in it: at
  // window[0] as soon as it's in the page. So every way to put one there is followed by
  // a look at the window's frames, as Brave does natively.
  const inPageGetter = (name, prop) => inPage ? getterOf(win[name].prototype, prop) : null
  const ownerOf = inPageGetter('Node', 'ownerDocument')
  const viewOf = inPageGetter('Document', 'defaultView')
  const stateOf = inPageGetter('Document', 'readyState')
  const startOf = inPageGetter('Range', 'startContainer')
  const eventView = inPageGetter('UIEvent', 'view')
  const countOf = inPage ? getterOf(win, 'length') : null
  const closedOf = inPage ? getterOf(win, 'closed') : null
  const { observe, disconnect } = inPage ? MutationObserver.prototype : { __proto__: null }
  const seen = newWeakSet() //    documents that are being watched
  const watchers = newWeakMap() // document -> puts its listeners (back) in place
  const known = newWeakMap() //   window -> its frames that have been looked at
  let opened = [] //              windows opened by script

  function sweep (w, again) {
    if (!w) return
    let frames = known.get(w)
    if (!frames) known.set(w, (frames = { __proto__: null }))
    const n = read(countOf, w)
    for (let i = 0; i < n; i++) {
      const f = w[i]
      if (!again && frames[i] === f) continue
      frames[i] = f
      try { install(f) } catch (_) {}
    }
  }
  const sweepAt = (node) => { try { sweep(read(viewOf, read(ownerOf, node) || node)) } catch (_) {} }

  // Frames nobody's script put there: the parser's, and those that go to a new page
  function arm (w, doc) {
    // Every frame again: Firefox gives a blank one a second document a little later
    const look = () => sweep(w, true)
    // From content.js in a frame or window of this site: its document is new, and no
    // script of the page has run in it yet. The event brings its window, which can be
    // in a shadow tree: those aren't in the list of frames.
    const arrived = (event) => {
      if (!idle) apply(preventDefault, event, []) // taken care of
      try { install(read(eventView, event)) } catch (_) {}
      sweep(w, true)
      const still = []
      each(opened, (o) => { try { if (!read(closedOf, o)) { put(still, o); install(o) } } catch (_) {} })
      opened = still
    }
    const parsing = new MutationObserver(look) // called before the parser runs the next script
    const parsed = () => { look(); apply(disconnect, parsing, []) }
    const start = () => {
      apply(listen, doc, ['load', look, true]) // a blank frame reports this while it's being inserted
      if (HOOK) apply(listen, doc, [HOOK, arrived, true])
      if (read(stateOf, doc) !== 'loading') return
      apply(listen, doc, ['DOMContentLoaded', parsed, true])
      apply(observe, parsing, [doc, { __proto__: null, childList: true, subtree: true }])
    }
    watchers.set(doc, start)
    start()
    sweep(w)
  }

  function watchInsertions (w) {
    const after = (nodeOf) => (t, self, args) => { try { return apply(t, self, args) } finally { sweepAt(nodeOf ? nodeOf(self) : self) } }
    const methods = (ctor, names, nodeOf) => { const C = w[ctor]; if (C) each(names, (name) => { if (descriptorOf(C.prototype, name)) wrap(C.prototype, name, after(nodeOf)) }) }
    const setters = (ctor, names) => { const C = w[ctor]; if (C) each(names, (name) => wrapSetter(C.prototype, name, after())) }
    methods('Node', ['appendChild', 'insertBefore', 'replaceChild'])
    const inside = ['append', 'prepend', 'replaceChildren', 'moveBefore', 'setHTML', 'setHTMLUnsafe', 'before', 'after', 'replaceWith', 'insertAdjacentElement', 'insertAdjacentHTML']
    each(['Element', 'Document', 'DocumentFragment', 'ShadowRoot', 'CharacterData', 'DocumentType'], (ctor) => methods(ctor, inside))
    each(['Element', 'ShadowRoot'], (ctor) => setters(ctor, ['innerHTML', 'outerHTML']))
    setters('Document', ['body'])
    setters('HTMLTableElement', ['caption', 'tHead', 'tFoot'])
    methods('HTMLSelectElement', ['add'])
    methods('Document', ['execCommand'])
    methods('Range', ['insertNode', 'surroundContents'], (range) => read(startOf, range))

    // A frame and the script that looks for it can come in one piece: write it in
    // parts, so that the frame is found first
    const DP = w.Document.prototype
    const has = (text, part, from) => apply(indexOf, text, [part, from])
    const parts = (args) => {
      let text = ''
      for (let i = 0; i < args.length; i++) { if (typeof args[i] !== 'string') return null; text += args[i] }
      const lower = apply(toLowerCase, text, [])
      if (lower.length !== text.length || (has(lower, '<iframe', 0) < 0 && has(lower, '<frame', 0) < 0 && has(lower, '<object', 0) < 0 && has(lower, '<embed', 0) < 0)) return null
      const out = []
      let from = 0
      for (let at = has(lower, '<script', 0); at >= 0; at = has(lower, '<script', at + 1)) { put(out, apply(substring, text, [from, at])); from = at }
      put(out, apply(substring, text, [from]))
      return out
    }
    // Opening a document again takes its listeners away
    const rewatch = (doc) => { try { const start = watchers.get(doc); if (start) start() } catch (_) {} sweepAt(doc) }
    const write = DP.write
    each(['write', 'writeln'], (name) => {
      wrap(DP, name, (t, self, args) => {
        const list = parts(args)
        try {
          if (!list) return apply(t, self, args)
          each(list, (part, i) => { try { apply(i === list.length - 1 ? t : write, self, [part]) } finally { rewatch(self) } })
        } finally { rewatch(self) }
      })
    })
    const openedBy = (r) => { try { if (r && typeof r === 'object' && r !== w) { install(r); put(opened, r) } } catch (_) {} return r }
    wrap(DP, 'open', (t, self, args) => { const r = apply(t, self, args); if (r === self) rewatch(self); else openedBy(r); return r })
    wrap(w, 'open', (t, self, args) => openedBy(apply(t, self, args)))

    each(['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement', 'HTMLEmbedElement'], (ctor) => {
      const P = w[ctor] && w[ctor].prototype
      if (!P) return
      const reached = (doc) => { try { if (doc) install(read(viewOf, doc)) } catch (_) {} return doc }
      define(P, 'contentWindow', (cw) => { try { install(cw) } catch (_) {} return cw })
      define(P, 'contentDocument', reached)
      wrap(P, 'getSVGDocument', (t, self, args) => reached(apply(t, self, args)))
    })
  }

  // ---------------- workers ----------------
  // They have a navigator, canvas and WebGL of their own, and no content script runs in
  // them. So a page's worker gets this function in front of its code.
  //   blob: and data:  the page made the code: put together with ours in a new blob
  //   http(s)          a blob that protects itself and then loads the address. It isn't at
  //                    that address then: see relocate(). A page's CSP can forbid it, so it
  //                    has to be known not to (`open`). In Firefox the background puts our
  //                    code into the file on its way here, and nothing changes for the page.
  // The token is in that code, so its address is gone before the worker can run anything.
  const ff = worker ? worker.ff : 'mozInnerScreenX' in win
  const hrefOf = getterOf(URL.prototype, 'href')
  const typeOf = getterOf(Blob.prototype, 'type')
  const baseOf = inPageGetter('Node', 'baseURI')
  const { postMessage: post } = win.Worker ? win.Worker.prototype : { __proto__: null }
  const { open: xhrOpen, send: xhrSend } = XMLHttpRequest ? XMLHttpRequest.prototype : { __proto__: null }
  const responseOf = XMLHttpRequest && getterOf(XMLHttpRequest.prototype, 'responseText')
  const attribute = inPage ? win.Element.prototype.getAttribute : null
  const types = win.trustedTypes
  const createPolicy = types && types.createPolicy
  const Compile = win.Function
  const blobs = newMap() // address -> the blob the page made it for
  const forgetBlob = (url) => { blobs.set(url, undefined) }
  const waiting = [] //    workers that started before the settings were here
  const { origin } = win //   page's or worker's own, read before anyone could change it
  let policy // may a blob: worker load a script here? undefined: not told

  const startsWith = (text, start) => apply(substring, text, [0, start.length]) === start
  const contains = (text, part) => apply(indexOf, text, [part, 0]) >= 0
  const secret = () => { const r = apply(getRandomValues, crypto, [new Uint32Array(4)]); return 's' + r[0] + '-' + r[1] + '-' + r[2] + '-' + r[3] }
  // A blob of these parts. Array.prototype has no say in reading the list.
  const join = (parts, type) => {
    let i = 0
    const next = () => i < parts.length ? { __proto__: null, done: false, value: parts[i++] } : { __proto__: null, done: true, value: undefined }
    return apply(createObjectURL, URL, [new Blob({ __proto__: null, [iterator]: () => ({ __proto__: null, next }) }, { __proto__: null, type })])
  }

  // Code that can show its own source (data:) or lives longer (shared) gets a token made
  // from the real one, and the numbers that would differ then
  const NAME = [119, 111, 114, 107, 101, 114]
  const NCores = navigatorOf(win) && getterOf(navigatorOf(win), 'hardwareConcurrency')
  const NMemory = navigatorOf(win) && getterOf(navigatorOf(win), 'deviceMemory')
  const realCores = NCores ? read(NCores, win.navigator) : 0
  const realMemory = NMemory ? read(NMemory, win.navigator) : 0
  const tokenFor = (apart) => {
    if (!apart) return TOKEN
    const h = hmac(NAME, NAME.length)
    const word = (o) => ((h[o] << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) >>> 0
    return [word(0), word(4), word(8), word(12)]
  }
  const intsFor = (apart) => apart && farbling ? [realCores < 4 ? 0 : farbleInteger(1, 0, 0, realCores - 4), realMemory ? memoryStep(realMemory) : 0] : null

  // Written out by hand: JSON.stringify() would ask Object.prototype.toJSON
  const list = (items, text) => { let s = '['; each(items, (x, i) => { s += (i ? ',' : '') + text(x) }); return s + ']' }
  const number = (n) => '' + n
  const quoted = (text) => stringify('' + text)
  const codeFor = ({ apart, name, url, load, open }) => {
    const ints = intsFor(apart)
    return '(' + SOURCE + ')({farbling:' +
      (farbling ? '{token:' + list(tokenFor(apart), number) + ',exceptions:' + list(farbling.exceptions, quoted) + ',reduceLanguage:' + !!farbling.reduceLanguage + '}' : 'null') +
      ',gpc:' + !!gpc + ',forceEnglish:' + !!forceEnglish + ',word:' + (WORD && !apart ? quoted(WORD) : 'null') + ',hook:null,worker:{pending:' + (name ? quoted(name) : 'null') +
      ',url:' + (url ? quoted(url) : 'null') + ',load:' + !!load + ',open:' + !!open + ',ff:' + !!ff + ',ints:' + (ints ? list(ints, number) : 'null') + '}});\n'
  }

  // Can a script from a blob: worker of this page load others? Its CSP decides.
  const compilers = newWeakMap()
  function mayLoad (w) {
    if (worker) return worker.open
    const doc = w.document
    try {
      const meta = apply(querySelector, doc, ['meta[http-equiv="content-security-policy" i]'])
      if (meta && /(script|default|worker|child)-src|trusted-types/i.test(apply(attribute, meta, ['content']) || '')) return false
    } catch (_) {}
    if (w === win && policy !== undefined) return policy
    // Not told yet: a page that restricts its scripts nearly always forbids this too
    try { construct(compilers.get(w) || Compile, ['']); return true } catch (_) { return false }
  }

  function workerCode (blob, url) {
    if (blob) return blob
    // Made somewhere else: in another worker or tab
    const x = new XMLHttpRequest()
    apply(xhrOpen, x, ['GET', url, false])
    apply(xhrSend, x, [])
    return read(responseOf, x)
  }

  // The address to give the browser instead, or null: leave it alone
  function dressed (w, asked, module, shared, name) {
    const base = worker ? worker.url || w.location.href : read(baseOf, w.document)
    const url = read(hrefOf, new URL(asked, base))
    const open = mayLoad(w)
    if (startsWith(url, 'blob:')) {
      const hash = apply(indexOf, url, ['#'])
      const plain = hash < 0 ? url : apply(substring, url, [0, hash])
      const blob = blobs.get(plain)
      const code = workerCode(blob, plain)
      const type = (blob && read(typeOf, blob)) || 'text/javascript'
      const ours = codeFor({ apart: shared, name, url, open })
      // Imports run before anything else in a module: ours has to be the first of them
      if (module && open) { const first = join([ours + 'URL.revokeObjectURL(import.meta.url);'], 'text/javascript'); return join(['import ' + quoted(first) + ';\n', code], type) }
      return join([ours, code], type)
    }
    if (startsWith(url, 'data:')) {
      const comma = apply(indexOf, url, [','])
      if (comma < 0) return null
      const head = apply(substring, url, [0, comma])
      const body = apply(substring, url, [comma + 1])
      const ours = codeFor({ apart: true, name, url, open: false })
      if (!contains(apply(toLowerCase, head, []), ';base64')) return head + ',' + escape(ours) + body
      let padded = ours
      while (padded.length % 3) padded += ' '
      return head + ',' + base64(padded) + body
    }
    if (shared || ff || !open || !startsWith(url, 'http')) return null
    if (!startsWith(url, origin + '/')) return null // the browser refuses it
    const ours = codeFor({ apart: false, name, url, load: true, open })
    if (module) { const first = join([ours + 'URL.revokeObjectURL(import.meta.url);'], 'text/javascript'); return join(['import ' + quoted(first) + ';\nimport ' + quoted(url) + ';'], 'text/javascript') }
    return join([ours, 'importScripts(' + quoted(url) + ');'], 'text/javascript')
  }

  const { encodeURIComponent: escape, btoa: encode } = win
  const base64 = (text) => apply(encode, win, [text])

  function watchWorkers (w) {
    if (!w.Worker && !w.SharedWorker) return
    if (inPage) compilers.set(w, w.Function)
    const isBlob = (x) => { try { read(typeOf, x); return true } catch (_) { return false } }
    wrap(w.URL, 'createObjectURL', (t, self, args) => { if (WORD && args[0] === WORD) return WORD; const url = apply(t, self, args); if (isBlob(args[0])) blobs.set(url, args[0]); return url })
    wrap(w.URL, 'revokeObjectURL', (t, self, args) => { const url = args.length ? '' + args[0] : ''; forgetBlob(url); return apply(t, self, args.length ? [url] : args) })

    const start = (shared) => (t, args, target) => {
      if (!args.length) return construct(t, args, target)
      let asked = args[0]
      let options = args[1]
      let ours = null
      let name = null
      try {
        asked = '' + asked
        // read once: a page's object could answer differently the second time
        if (options !== null && typeof options === 'object') {
          const o = { __proto__: null }
          each(['type', 'credentials', 'name', 'sameSiteCookies', 'extendedLifetime'], (k) => { const v = options[k]; if (v !== undefined) o[k] = v })
          if (o.type !== undefined) o.type = '' + o.type
          options = o
        }
        const module = !!options && options.type === 'module'
        name = pending && !shared ? secret() : null
        if (farbling || gpc || forceEnglish) {
          const key = shared ? 'shared ' + asked : ''
          ours = key && blobs.get(key)
          if (!ours) { ours = dressed(w, asked, module, shared, name); if (key && ours) blobs.set(key, ours) }
        }
      } catch (_) { ours = null }
      const make = (url) => construct(t, args.length > 1 ? [url, options] : [url], target)
      if (!ours) return make(args[0])
      let made
      try { made = make(ours) } catch (e) {
        // Trusted Types: the browser wants an address approved by one of the page's rules
        if (!types) throw e
        let rule
        try { rule = apply(createPolicy, types, ['w' + secret(), { __proto__: null, createScriptURL: (x) => x }]) } catch (_) { return make(args[0]) }
        made = make(rule.createScriptURL(ours))
      } finally { if (!shared) try { apply(revokeObjectURL, URL, [ours]) } catch (_) {} }
      if (name) put(waiting, { __proto__: null, made, name, apart: startsWith(ours, 'data:') })
      return made
    }
    wrapClass(w, 'Worker', start(false))
    wrapClass(w, 'SharedWorker', start(true))
  }

  // In a worker that should be at another address
  function relocate (w, url, load) {
    const at = new URL(url)
    const values = { __proto__: null, toString: () => url }
    each(['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash'], (k) => { values[k] = at[k] })
    let holder = w
    while (holder && !descriptorOf(holder, 'location')) holder = getPrototypeOf(holder)
    const there = standIn(w.location, values)
    define(holder, 'location', () => there)
    if (!load) return
    const full = (x) => { if (typeof x !== 'string') return x; try { return read(hrefOf, new URL(x, url)) } catch (_) { return x } }
    const nth = (n) => (args) => { const out = copyOf(args); if (n < out.length) out[n] = full(out[n]); return out }
    wrap(w, 'fetch', (t, self, args) => apply(t, self, nth(0)(args)))
    wrap(w, 'importScripts', (t, self, args) => { const out = []; each(args, (x) => put(out, full('' + x))); return apply(t, self, out) })
    if (w.XMLHttpRequest) wrap(w.XMLHttpRequest.prototype, 'open', (t, self, args) => apply(t, self, nth(1)(args)))
    each(['Request', 'EventSource', 'WebSocket'], (name) => wrapClass(w, name, (t, args, target) => construct(t, nth(0)(args), target)))
  }

  // ---------------- one window ----------------
  let idle = false // nothing wanted on this site
  let windows = [] // protected before the settings were here
  function install (w) {
    if (!w || idle) return
    let doc
    try { doc = w.document } catch (_) { return } // another site's window
    if (!doc || seen.has(doc)) return
    seen.add(doc)
    const done = installed(w, doc) // the same window can get a second document
    if (!done) protect(w)
    arm(w, doc)
  }

  function protect (w) {
    if (farbling) try { farble(w) } catch (_) {}
    part = 'frames'
    watchInsertions(w)
    watchWorkers(w)
    if (pending) put(windows, w)
    else finish(w)
  }

  // What can't be taken back, so it waits for the settings
  function finish (w) {
    const NP = navigatorOf(w)
    if (farbling && NP) try { delete NP.connection } catch (_) {} // Brave doesn't have it at all
    if (gpc && w.navigator.globalPrivacyControl !== true) {
      defineProperty(NP, 'globalPrivacyControl', { __proto__: null, get: () => true, configurable: true, enumerable: true })
    }
    if (forceEnglish) try { english(w) } catch (_) {}
  }

  function settle (c) {
    if (!pending) return
    pending = false
    const token = c.farbling && c.farbling.token
    farbling = c.farbling; gpc = c.gpc; forceEnglish = c.forceEnglish; WORD = c.word
    idle = !farbling && !gpc && !forceEnglish
    if (token) {
      TOKEN = token
      halves(); INNER = keyed(0x36363636); OUTER = keyed(0x5c5c5c5c)
      farbledIntCache = newMap(); age++
      useInts(c.ints)
    }
    if (c.open !== undefined && c.open !== null) policy = c.open
    // Workers from before: the same, under their secret names
    each(waiting, (x) => {
      try {
        apply(post, x.made, [{ __proto__: null, [x.name]: { __proto__: null, farbling: farbling && { __proto__: null, token: tokenFor(x.apart), exceptions: farbling.exceptions, reduceLanguage: farbling.reduceLanguage }, gpc, forceEnglish, word: null, ints: intsFor(x.apart) } }])
      } catch (_) {}
    })
    waiting.length = 0
    for (let i = changes.length - 1; i >= 0; i--) if (changes[i].part === 'frames' ? idle : !on(changes[i].part)) undo(changes[i])
    each(windows, (w) => { try { finish(w) } catch (_) {} })
    changes = windows = null
  }

  function farble (w) {
    // ---------------- canvas ----------------
    if (on('canvas')) {
      const dataOf = w.ImageData && getterOf(w.ImageData.prototype, 'data')
      const pixels = (img) => { const d = descriptorOf(img, 'data'); return d && !d.get ? d.value : read(dataOf, img) }
      const farbledRead = (P) => wrap(P, 'getImageData', (t, self, args) => {
        const img = apply(t, self, args)
        perturbPixels(pixels(img))
        return img
      })
      // The canvas to export instead of this one. null: let the browser refuse or
      // answer itself (nothing to show, or pixels of another site).
      const exporter = (P, contexts, create) => {
        const widthOf = getterOf(P, 'width')
        const heightOf = getterOf(P, 'height')
        const { getContext } = P
        const { drawImage, getImageData, putImageData } = contexts
        return (canvas) => {
          const width = read(widthOf, canvas); const height = read(heightOf, canvas)
          if (!width || !height) return null
          const copy = create(width, height)
          const ctx = apply(getContext, copy, ['2d'])
          try {
            apply(drawImage, ctx, [canvas, 0, 0])
            const img = apply(getImageData, ctx, [0, 0, width, height])
            perturbPixels(pixels(img))
            apply(putImageData, ctx, [img, 0, 0])
            return copy
          } catch (_) {
            try { apply(getImageData, ctx, [0, 0, 1, 1]) } catch (_) { return null }
            return create(width, height) // never the real one
          }
        }
      }
      const exports = (P, name, copyFor) => wrap(P, name, (t, self, args) => apply(t, copyFor(self) || self, args))
      const HCE = w.HTMLCanvasElement && w.HTMLCanvasElement.prototype
      const C2 = w.CanvasRenderingContext2D && w.CanvasRenderingContext2D.prototype
      if (HCE && C2) {
        const setWidth = descriptorOf(HCE, 'width').set
        const setHeight = descriptorOf(HCE, 'height').set
        const doc = w.document
        const copyFor = exporter(HCE, C2, (width, height) => { const c = make(doc, 'canvas'); apply(setWidth, c, [width]); apply(setHeight, c, [height]); return c })
        exports(HCE, 'toDataURL', copyFor)
        exports(HCE, 'toBlob', copyFor)
        farbledRead(C2)
      }
      const { OffscreenCanvas } = w
      const O2 = w.OffscreenCanvasRenderingContext2D && w.OffscreenCanvasRenderingContext2D.prototype
      if (OffscreenCanvas && O2) {
        exports(OffscreenCanvas.prototype, 'convertToBlob', exporter(OffscreenCanvas.prototype, O2, (width, height) => new OffscreenCanvas(width, height)))
        farbledRead(O2)
      }
    }

    // ---------------- WebGL ----------------
    // readPixels is left alone, as in Brave: sites use it to find what was clicked
    each([['WebGLRenderingContext', 'webgl'], ['WebGL2RenderingContext', 'webgl2']], (pair) => {
      const name = pair[1]
      const P = w[pair[0]] && w[pair[0]].prototype
      if (!P || !on(name)) return
      wrap(P, 'getParameter', (t, self, args) => {
        if (!args.length) return apply(t, self, args)
        const p = args[0] >>> 0 // what the browser makes of it, once
        const real = apply(t, self, [p])
        // null until the page has asked for WEBGL_debug_renderer_info
        if (p === 0x9245 || p === 0x9246) return typeof real === 'string' ? 'Brave' : real
        // Firefox names the graphics card here too; Chromium always says "WebKit WebGL"
        if (p === 0x1F01) return typeof real === 'string' && real !== 'WebKit WebGL' ? 'Mozilla' : real
        if (name === 'webgl2') for (let i = 0; i < WEBGL2_LIMITS.length; i++) if (WEBGL2_LIMITS[i] === p && real > 0) return real - Number(prng(100 + i)() % 2n)
        return real
      })
      const title = (x) => apply(toUpperCase, x[0], []) + apply(substring, x, [1])
      const extension = fromToken(() => {
        const n = Number(tokenLow % 21n)
        const words = [['texture', 'expanded', 'polygon', 'circle', 'triangle', 'blend', 'draw'][floor(n / 3)], ['sampler', 'compressor', 'blender'][n % 3]]
        const fake = 'EXT_' + words[0] + '_' + words[1]
        return { __proto__: null, fake, label: 'Ext' + title(words[0]) + title(words[1]), lower: apply(toLowerCase, fake, []) }
      })
      wrap(P, 'getSupportedExtensions', (t, self, args) => {
        const list = apply(t, self, args)
        if (list) put(list, extension().fake)
        return list
      })
      const plain = w.Object.prototype
      wrap(P, 'getExtension', (t, self, args) => {
        if (!args.length) return apply(t, self, args)
        const asked = String(args[0])
        if (apply(toLowerCase, asked, []) !== extension().lower) return apply(t, self, [asked])
        const proto = create(plain)
        defineProperty(proto, toStringTag, { __proto__: null, value: extension().label })
        return create(proto)
      })
    })

    // ---------------- Web Audio (BraveAudioFarblingHelper, balanced) ----------------
    if (on('audio')) {
      const quieter = fromToken(() => 0.999 + ((Number(tokenHigh) / 18446744073709551615) / 1000))
      const quieterDb = () => 20 * log10(quieter())
      const AB = w.AudioBuffer && w.AudioBuffer.prototype
      const farbled = newWeakMap() // buffer -> its channels that already are
      if (AB) {
        wrap(AB, 'getChannelData', (t, self, args) => {
          if (!args.length) return apply(t, self, args)
          const channel = args[0] >>> 0
          const data = apply(t, self, [channel])
          let done = farbled.get(self)
          if (!done) farbled.set(self, (done = { __proto__: null }))
          if (!done[channel]) { done[channel] = true; const fudge = quieter(); for (let i = 0, n = size(data); i < n; i++) data[i] *= fudge }
          return data
        })
        wrap(AB, 'copyFromChannel', (t, self, args) => {
          if (args.length < 2) return apply(t, self, args)
          const dst = args[0]
          const channel = args[1] >>> 0
          const start = args[2] === undefined ? 0 : args[2] >>> 0
          const r = apply(t, self, [dst, channel, start])
          const done = farbled.get(self)
          const fudge = quieter()
          if (!done || !done[channel]) for (let i = 0, n = size(dst); i < n; i++) dst[i] *= fudge
          return r
        })
      }
      const AN = w.AnalyserNode && w.AnalyserNode.prototype
      if (AN) {
        const { getFloatFrequencyData, getFloatTimeDomainData } = AN
        const binsOf = getterOf(AN, 'frequencyBinCount')
        const minOf = getterOf(AN, 'minDecibels')
        const maxOf = getterOf(AN, 'maxDecibels')
        const fftOf = getterOf(AN, 'fftSize')
        const clampByte = (x) => (x < 0 ? 0 : x > 255 ? 255 : x) | 0
        wrap(AN, 'getFloatFrequencyData', (t, self, args) => {
          const r = apply(t, self, args)
          const a = args[0]
          const dbFudge = quieterDb()
          for (let i = 0, n = size(a); i < n; i++) a[i] += dbFudge
          return r
        })
        wrap(AN, 'getByteFrequencyData', (t, self, args) => {
          const r = apply(t, self, args) // checks the arguments
          const dst = args[0]
          const count = read(binsOf, self)
          const tmp = new Float32Array(count)
          apply(getFloatFrequencyData, self, [tmp])
          const min = read(minOf, self)
          const range = 1 / (read(maxOf, self) - min)
          const dbFudge = quieterDb()
          for (let i = 0, n = size(dst); i < n && i < count; i++) dst[i] = clampByte(255 * (tmp[i] + dbFudge - min) * range)
          return r
        })
        wrap(AN, 'getFloatTimeDomainData', (t, self, args) => {
          const r = apply(t, self, args)
          const a = args[0]
          const fudge = quieter()
          for (let i = 0, n = size(a); i < n; i++) a[i] *= fudge
          return r
        })
        wrap(AN, 'getByteTimeDomainData', (t, self, args) => {
          const r = apply(t, self, args)
          const dst = args[0]
          const count = read(fftOf, self)
          const tmp = new Float32Array(count)
          apply(getFloatTimeDomainData, self, [tmp])
          const fudge = quieter()
          for (let i = 0, n = size(dst); i < n && i < count; i++) dst[i] = clampByte(128 * (tmp[i] * fudge + 1))
          return r
        })
      }
    }

    // ---------------- processor, memory, network, keyboard, battery ----------------
    const NP = navigatorOf(w)
    if (NP) {
      if (on('hardware-concurrency')) define(NP, 'hardwareConcurrency', (real) => (real < 4 ? real : farbleInteger(1, 4, 0, real - 4)))
      if (on('device-memory')) {
        define(NP, 'deviceMemory', (real) => memoryTop(real) <= 1 ? 4 : MEMORY[memoryStep(real) + 1])
      }
      if (on('keyboard')) define(NP, 'keyboard', () => null)
      if (on('') && pending) define(NP, 'connection', () => undefined) // finish() removes it
    }
    // Every battery is full and charging
    const BM = w.BatteryManager && w.BatteryManager.prototype
    if (BM && NP && on('')) {
      define(BM, 'charging', () => true)
      define(BM, 'chargingTime', () => 0)
      define(BM, 'dischargingTime', () => Infinity)
      define(BM, 'level', () => 1)
      const quiet = newWeakSet()
      wrap(NP, 'getBattery', (t, self, args) => apply(then, apply(t, self, args), [(b) => {
        if (!quiet.has(b)) {
          quiet.add(b)
          each(['chargingchange', 'chargingtimechange', 'dischargingtimechange', 'levelchange'], (e) => apply(listen, b, [e, (ev) => { apply(stopImmediatePropagation, ev, []) }]))
        }
        return b
      }]))
    }

    // ---------------- WebGPU and USB names ----------------
    if (on('webgpu') && w.GPUAdapterInfo) each(['vendor', 'architecture', 'device'], (prop) => define(w.GPUAdapterInfo.prototype, prop, () => ''))
    if (on('usb-device-serial-number') && w.USBDevice) define(w.USBDevice.prototype, 'serialNumber', (real) => (real ? randomString(real + 'WEBUSB_SERIAL_NUMBER', 16) : real))

    // ---------------- voices: the real ones and one that doesn't exist ----------------
    const SS = w.SpeechSynthesis && w.SpeechSynthesis.prototype
    if (SS && w.SpeechSynthesisVoice && on('speech-synthesis')) {
      const names = ['Hubert', 'Vernon', 'Rudolph', 'Clayton', 'Irving', 'Wilson', 'Alva', 'Harley', 'Beauregard', 'Cleveland', 'Cecil', 'Reuben', 'Sylvester', 'Jasper']
      const defaultOf = getterOf(w.SpeechSynthesisVoice.prototype, 'default')
      const behind = newWeakMap() // the made-up voice -> the voice that speaks
      const made = fromToken(newWeakMap)
      wrap(SS, 'getVoices', (t, self, args) => {
        const list = apply(t, self, args)
        let real = null
        each(list, (v) => { if (!real && read(defaultOf, v)) real = v })
        if (!real) return list
        const copies = made()
        if (!copies.get(real)) {
          const copy = standIn(real, { __proto__: null, name: names[farbleInteger(8, 0, 0, names.length - 1)], default: false })
          copies.set(real, copy); behind.set(copy, real)
        }
        put(list, copies.get(real))
        return list
      })
      const spoken = (v) => (v !== null && typeof v === 'object' && behind.get(v)) || v
      if (w.SpeechSynthesisUtterance) wrapSetter(w.SpeechSynthesisUtterance.prototype, 'voice', (t, self, args) => apply(t, self, [spoken(args[0])]))
    }

    // ---------------- plugins: a renamed one and two that don't exist ----------------
    if (NP && w.Plugin && on('plugins')) {
      const PP = w.Plugin.prototype
      const about = { name: getterOf(PP, 'name'), filename: getterOf(PP, 'filename'), description: getterOf(PP, 'description') }
      const made = fromToken(() => ({ __proto__: null, list: null }))
      define(NP, 'plugins', (real) => {
        if (!real || !real.length) return real // no PDF viewer
        return (made().list ||= farblePlugins(real, about))
      })
    }

    // ---------------- language (kBraveReduceLanguage) ----------------
    if (NP && on('language')) {
      const languageOf = getterOf(NP, 'language')
      define(NP, 'languages', (_, self) => freeze([read(languageOf, self)]))
    }

    // ---------------- media devices: all but the first shuffled ----------------
    if (on('media-devices')) {
      const MD = w.MediaDevices && w.MediaDevices.prototype
      if (MD) {
        wrap(MD, 'enumerateDevices', (t, self, args) => apply(then, apply(t, self, args), [(list) => {
          if (list.length <= 2) return list
          const out = [list[0]]
          each(shuffled(copyOf(list, 1), prng(2)), (x) => put(out, x))
          return out
        }]))
      }
    }

    // ---------------- screen (BlockScreenFingerprinting) ----------------
    if (inPage && on('screen')) {
      const WP = getPrototypeOf(w)
      // Read now: the getters are about to be replaced
      const realGet = { __proto__: null }
      each(['outerWidth', 'outerHeight', 'screenX', 'screenY'], (p) => { realGet[p] = (descriptorOf(descriptorOf(w, p) ? w : WP, p) || { get: undefined }).get })
      const realOf = (prop) => { try { return read(realGet[prop], w) } catch (_) { return 0 } }
      // The size of the tab, which another site's frame can't read
      const outer = (inner, prop, key) => {
        let size
        try { size = w.top[inner] } catch (_) {}
        return (size === undefined ? realOf(prop) : size) + farbleInteger(key, 0, 0, 8)
      }
      const outerWidth = () => outer('innerWidth', 'outerWidth', 5)
      const outerHeight = () => outer('innerHeight', 'outerHeight', 6)
      each([WP, w], (o) => {
        define(o, 'outerWidth', outerWidth)
        define(o, 'outerHeight', outerHeight)
        each([['screenX', 3], ['screenY', 4], ['screenLeft', 3], ['screenTop', 4]], (x) => define(o, x[0], () => farbleInteger(x[1], 0, 0, 8)))
      })
      // The smallest common screen the window fits on
      const screenSize = () => {
        for (let i = 0; i < SCREENS.length; i++) if (SCREENS[i][0] >= outerWidth() && SCREENS[i][1] >= outerHeight()) return SCREENS[i]
        return SCREENS[SCREENS.length - 1]
      }
      const SP = w.Screen && w.Screen.prototype
      if (SP) {
        each(['width', 'availWidth'], (prop) => define(SP, prop, () => screenSize()[0]))
        each(['height', 'availHeight'], (prop) => define(SP, prop, () => screenSize()[1]))
        each(['availLeft', 'availTop'], (prop) => define(SP, prop, () => 0))
        define(SP, 'isExtended', () => false)
      }
      // Where the pointer is on the screen has to agree with where the window claims to
      // be. An event the page made up, without a window, holds the page's own numbers.
      // isTrusted can't be replaced on an event, but the old init methods clear it and
      // the window, and leave the numbers.
      const viewed = w.UIEvent && getterOf(w.UIEvent.prototype, 'view')
      const once = newWeakSet() // real events that were made to look otherwise
      each([['Event', 'initEvent'], ['UIEvent', 'initUIEvent'], ['MouseEvent', 'initMouseEvent']], (x) => {
        if (w[x[0]]) wrap(w[x[0]].prototype, x[1], (t, self, args) => { try { if (self.isTrusted || read(viewed, self)) once.add(self) } catch (_) {} return apply(t, self, args) })
      })
      const own = (e) => !e.isTrusted && !read(viewed, e) && !once.has(e)
      const pointer = (P, events) => {
        if (!P) return
        const xOf = getterOf(P, 'clientX')
        const yOf = getterOf(P, 'clientY')
        define(P, 'screenX', (x, self) => events && own(self) ? x : read(xOf, self) + farbleInteger(9, 0, 0, 8))
        define(P, 'screenY', (y, self) => events && own(self) ? y : read(yOf, self) + farbleInteger(10, 0, 0, 8))
      }
      pointer(w.MouseEvent && w.MouseEvent.prototype, true)
      pointer(w.Touch && w.Touch.prototype, false)
      // Pages work out a popup's new place from the numbers above
      wrap(w, 'resizeTo', (t, self, args) => apply(t, self, args.length < 2 ? args : [+args[0] + realOf('outerWidth') - outerWidth(), +args[1] + realOf('outerHeight') - outerHeight()]))
      wrap(w, 'moveTo', (t, self, args) => apply(t, self, args.length < 2 ? args : [+args[0] + realOf('screenX') - farbleInteger(3, 0, 0, 8), +args[1] + realOf('screenY') - farbleInteger(4, 0, 0, 8)]))
    }
  }

  if (worker) {
    // In Firefox a module's imports come with our code too: once is enough
    try { if (WORD && win.URL.createObjectURL(WORD) === WORD) return } catch (_) {}
    const early = pending
    pending = false // this part is never taken back
    if (worker.url) try { relocate(win, worker.url, worker.load) } catch (_) {}
    pending = early
    if (farbling) try { farble(win) } catch (_) {}
    part = 'frames'
    watchWorkers(win)
    if (!pending) { finish(win); return }
    put(windows, win)
    const dataOf = getterOf(win.MessageEvent.prototype, 'data')
    apply(listen, win, ['message', function told (event) {
      const data = pending && read(dataOf, event)
      const c = data && typeof data === 'object' ? descriptorOf(data, worker.pending) : null
      if (!c) return
      apply(stopImmediatePropagation, event, [])
      settle(c.value)
    }, true])
    return
  }
  if (config) { policy = config.open; install(win); return }
  const detailOf = getterOf(win.CustomEvent.prototype, 'detail')
  const offered = (event) => {
    apply(stopImmediatePropagation, event, [])
    if (HOOK) return
    apply(preventDefault, event, []) // tells content.js that we're here
    HOOK = '' + read(detailOf, event)
    install(win)
    apply(listen, win.document, [HOOK + 'settings', (e) => settle(parse(read(detailOf, e))), true])
  }
  apply(listen, win, ['shields-offer', offered, true])
  apply(dispatch, win, [new win.Event('shields-hello')]) // content.js may have come first
}
