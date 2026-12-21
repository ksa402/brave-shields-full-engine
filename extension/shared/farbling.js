// Page-world fingerprinting protection (farbling) and Global Privacy Control.
// JS port of brave-core:
//   third_party/blink/renderer/core/farbling/brave_session_cache.cc
//   third_party/blink/renderer/platform/brave_audio_farbling_helper.cc
//
// Must remain completely self-contained: executed in the page's MAIN world
// (via chrome.scripting.executeScript in MV3 or serialized via toString() in MV2).
export function pageProtections ({ farbling, gpc, forceEnglish }) {
  const win = window
  const define = (obj, prop, getter) => {
    try {
      const desc = Object.getOwnPropertyDescriptor(obj, prop)
      if (!desc || !desc.get) return
      Object.defineProperty(obj, prop, { ...desc, get: new Proxy(desc.get, { apply: (t, self, args) => prop === 'contentWindow' && args[0] === WORD ? WORD : getter.call(self, Reflect.apply(t, self, args)) }) })
    } catch (_) {}
  }
  const wrap = (obj, name, fn) => {
    try {
      const orig = obj[name]
      if (typeof orig !== 'function') return
      obj[name] = new Proxy(orig, { apply: (t, self, args) => fn(t, self, args) })
    } catch (_) {}
  }

  if (gpc && navigator.globalPrivacyControl !== true) {
    Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true, enumerable: true })
  }
  // Plus option: English (US) everywhere a page can read the language. Only the
  // default changes: a page that names a language, for a date or a request, gets it.
  function english (w) {
    const NP = w.Navigator && w.Navigator.prototype
    if (NP) {
      define(NP, 'language', () => 'en-US')
      define(NP, 'languages', () => Object.freeze(['en-US', 'en']))
    }
    const localized = (args, at) => {
      const l = args[at]
      if (l !== undefined && !(Array.isArray(l) && !l.length)) return args
      const out = Array.from(args)
      while (out.length < at) out.push(undefined)
      out[at] = 'en-US'
      return out
    }
    for (const name of ['Collator', 'DateTimeFormat', 'DurationFormat', 'ListFormat', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat', 'Segmenter']) {
      try {
        const Real = w.Intl[name]
        if (typeof Real !== 'function') continue
        const Ours = new Proxy(Real, {
          apply: (t, self, args) => Reflect.apply(t, self, localized(args, 0)),
          construct: (t, args, target) => Reflect.construct(t, localized(args, 0), target === Ours ? t : target)
        })
        w.Intl[name] = Ours
        Object.defineProperty(Real.prototype, 'constructor', { value: Ours, writable: true, enumerable: false, configurable: true })
      } catch (_) {}
    }
    for (const [ctor, at, names] of [
      ['Date', 0, ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']],
      ['Number', 0, ['toLocaleString']], ['BigInt', 0, ['toLocaleString']],
      ['String', 0, ['toLocaleUpperCase', 'toLocaleLowerCase']], ['String', 1, ['localeCompare']]
    ]) for (const name of names) if (w[ctor]) wrap(w[ctor].prototype, name, (t, self, args) => Reflect.apply(t, self, localized(args, at)))

    // Requests made by scripts: Chrome's rules leave those alone (shared/language.js)
    const HEADER = 'Accept-Language'
    const VALUE = 'en-US,en;q=0.9'
    const XP = w.XMLHttpRequest && w.XMLHttpRequest.prototype
    if (XP) {
      const chosen = new WeakSet()
      const set = XP.setRequestHeader
      wrap(XP, 'open', (t, self, args) => { chosen.delete(self); return Reflect.apply(t, self, args) })
      wrap(XP, 'setRequestHeader', (t, self, args) => {
        if (String(args[0]).toLowerCase() === 'accept-language') chosen.add(self)
        return Reflect.apply(t, self, args)
      })
      wrap(XP, 'send', (t, self, args) => {
        if (!chosen.has(self)) try { Reflect.apply(set, self, [HEADER, VALUE]) } catch (_) {}
        return Reflect.apply(t, self, args)
      })
    }
    const { Headers, Request } = w
    wrap(w, 'fetch', (t, self, args) => {
      let out = args
      try {
        const [input, init] = args
        const headers = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined))
        if (!headers.has(HEADER)) { headers.set(HEADER, VALUE); out = [input, { ...init, headers }] }
      } catch (_) {}
      return Reflect.apply(t, self, out)
    })
  }
  if (!farbling) {
    if (forceEnglish) english(win)
    return
  }

  const exceptions = new Set(farbling.exceptions || [])
  const on = (name) => !exceptions.has(name)

  // ---- token (BraveSessionCache::farbling_token: 128 bits) ----
  const M64 = (1n << 64n) - 1n
  const tokenBytes = new Uint8Array(16)
  for (let i = 0; i < 16; i++) tokenBytes[i] = parseInt(farbling.token.substr(i * 2, 2), 16)
  const u64le = (b, off) => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[off + i]); return v }
  const tokenHigh = u64le(tokenBytes, 0)
  const tokenLow = u64le(tokenBytes, 8)

  // lfsr_next
  const lfsrNext = (v) => ((v >> 1n) | (((v << 62n) ^ (v << 61n)) & 0xC000000000000000n)) & M64

  // ---- synchronous SHA-256 / HMAC (crypto::hmac::SignSha256) ----
  const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2])
  function sha256 (chunks) {
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
    const W = new Uint32Array(64)
    const block = new Uint8Array(64)
    let fill = 0
    let total = 0
    const compress = (b, o) => {
      for (let i = 0; i < 16; i++) W[i] = (b[o + i * 4] << 24) | (b[o + i * 4 + 1] << 16) | (b[o + i * 4 + 2] << 8) | b[o + i * 4 + 3]
      for (let i = 16; i < 64; i++) {
        const a = W[i - 15]; const d = W[i - 2]
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)
        const s1 = ((d >>> 17) | (d << 15)) ^ ((d >>> 19) | (d << 13)) ^ (d >>> 10)
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0
      }
      let [a, bb, c, d, e, f, g, h] = H
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
        const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
        const t2 = (S0 + ((a & bb) ^ (a & c) ^ (bb & c))) | 0
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0
      }
      H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h
    }
    const update = (data) => {
      let i = 0
      total += data.length
      if (fill) {
        while (fill < 64 && i < data.length) block[fill++] = data[i++]
        if (fill < 64) return
        compress(block, 0); fill = 0
      }
      for (; i + 64 <= data.length; i += 64) compress(data, i)
      while (i < data.length) block[fill++] = data[i++]
    }
    for (const c of chunks) update(c)
    const bits = total * 8
    const pad = new Uint8Array(((fill < 56) ? 56 : 120) - fill + 8)
    pad[0] = 0x80
    const dv = new DataView(pad.buffer)
    dv.setUint32(pad.length - 8, Math.floor(bits / 2 ** 32))
    dv.setUint32(pad.length - 4, bits >>> 0)
    update(pad)
    const out = new Uint8Array(32)
    for (let i = 0; i < 8; i++) { out[i * 4] = H[i] >>> 24; out[i * 4 + 1] = H[i] >>> 16; out[i * 4 + 2] = H[i] >>> 8; out[i * 4 + 3] = H[i] }
    return out
  }
  const ipad = new Uint8Array(64).fill(0x36); const opad = new Uint8Array(64).fill(0x5c)
  for (let i = 0; i < 16; i++) { ipad[i] ^= tokenBytes[i]; opad[i] ^= tokenBytes[i] }
  const hmac = (data) => sha256([opad, sha256([ipad, data])])

  // ---- PerturbPixelsInternal ----
  const busy = new WeakSet()
  function perturbPixels (data) {
    if (!data || !data.length) return
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    const pixelCount = BigInt(Math.floor(bytes.length / 4))
    if (pixelCount === 0n) return
    const key = hmac(bytes)
    let v = u64le(key, 0)
    for (const k of key) {
      let bit = k
      for (let j = 0; j < 16; j++) {
        if (j % 8 === 0) bit = k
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
    let v = u64le(hmac(new TextEncoder().encode(seed)), 0)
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
  const farbledIntCache = new Map()
  const farbleInteger = (key, spoof, min, max) => {
    if (!farbledIntCache.has(key)) farbledIntCache.set(key, Number(prng(key)() % BigInt(1 + max - min)) + min)
    return farbledIntCache.get(key) + spoof
  }

  const shuffled = (list, random) => {
    const a = Array.from(list)
    for (let i = a.length - 1; i > 0; i--) { const j = Number(random() % BigInt(i + 1)); [a[i], a[j]] = [a[j], a[i]] }
    return a
  }
  // allowed_desktop_screen_sizes in chrome_client_impl.cc
  const SCREENS = [[1280, 800], [1366, 768], [1440, 900], [1680, 1050], [1920, 1080], [2560, 1440], [3840, 2160]]
  // The WebGL2 limits Brave lowers by one or not (webgl2_rendering_context_base.cc)
  const WEBGL2_LIMITS = [0x8B4A, 0x8A2B, 0x9122, 0x8B4B, 0x8C8A, 0x8B49, 0x8A2D, 0x9125, 0x8A2F, 0x8A2E, 0x8A31, 0x8A33]

  // A browser object with some of its values replaced
  const standIn = (real, values) => new Proxy(real, {
    get (t, key) {
      if (Object.prototype.hasOwnProperty.call(values, key)) return values[key]
      const v = Reflect.get(t, key, t)
      return typeof v === 'function' && key !== 'constructor' ? v.bind(t) : v
    }
  })
  // The same for the lists in navigator.plugins: entries by position and by name
  function listOf (real, items, nameOf, values) {
    const named = new Map()
    for (const x of items) if (!named.has(nameOf(x))) named.set(nameOf(x), x)
    const all = {
      length: items.length,
      item: (i) => items[i >>> 0] || null,
      namedItem: (name) => named.get(String(name)) || null,
      [Symbol.iterator]: () => items[Symbol.iterator](),
      ...values
    }
    const entry = (key) => typeof key !== 'string' ? undefined : /^\d+$/.test(key) ? items[key] : named.get(key)
    return new Proxy(real, {
      get: (t, key) => {
        if (Object.prototype.hasOwnProperty.call(all, key)) return all[key]
        const x = entry(key)
        if (x) return x
        if (Reflect.getOwnPropertyDescriptor(t, key)) return undefined // an entry that isn't in our list
        const v = Reflect.get(t, key, t)
        return typeof v === 'function' && key !== 'constructor' ? v.bind(t) : v
      },
      has: (t, key) => !!entry(key) || (!Reflect.getOwnPropertyDescriptor(t, key) && Reflect.has(t, key)),
      ownKeys: () => [...new Set([...items.keys()].map(String).concat([...named.keys()].filter(Boolean)))],
      getOwnPropertyDescriptor: (t, key) => { const x = entry(key); return x && { value: x, writable: false, enumerable: /^\d+$/.test(key), configurable: true } }
    })
  }
  // FarblePlugins (dom_plugin_array.cc)
  function farblePlugins (real) {
    const random = prng(11)
    const pick = (list) => list[Number(random() % BigInt(list.length))]
    const nameOf = (x) => x.name
    const plugin = (model, name, filename, description, types, about, suffix) => {
      const p = listOf(model, types.map((type) => standIn(model[0], { type, description: about, suffixes: suffix, get enabledPlugin () { return p } })), (x) => x.type, { name, filename, description })
      return p
    }
    const list = Array.from(real, (p) => {
      if (!p[0] || (p.name !== 'Chrome PDF Plugin' && p.name !== 'Chrome PDF Viewer')) return p
      const name = pick(['Chrome ', 'Chromium ', 'Brave ', 'Web ', 'Browser ', 'OpenSource ', 'Online ', 'JavaScript ', '']) +
        pick(['PDF ', 'Portable Document Format ', 'portable-document-format ', 'document ', 'doc ', 'PDF and PS ', 'com.adobe.pdf ']) +
        pick(['Viewer', 'Renderer', 'Display', 'Plugin', 'plug-in', 'plug in', 'extension', ''])
      return plugin(p, name, randomString(p.filename, 32), p.description, ['application/pdf', 'text/pdf'], p.description, 'pdf')
    })
    const model = Array.from(real).find((p) => p[0])
    if (model) for (const [n, a, b, c] of [[1, 8, 16, 32], [2, 7, 15, 31]]) list.push(plugin(model, randomString(`PLUGIN_${n}_NAME`, a), randomString(`PLUGIN_${n}_FILENAME`, b), randomString(`PLUGIN_${n}_DESCRIPTION`, c), ['', ''], randomString(`MIME_${n}_DESCRIPTION`, 32), randomString(`PLUGIN_${n}_EXTENSION`, 3)))
    return listOf(real, shuffled(list, random), nameOf, {})
  }

  // Has this window been farbled, maybe by another copy of this function? Nothing
  // a page could look for is left behind: our contentWindow getter answers to a
  // word only we know. Not the token itself, in case a page replaced the getter.
  const WORD = randomString('shields-installed', 24)
  function installed (w) {
    try {
      const { get } = Object.getOwnPropertyDescriptor(w.HTMLIFrameElement.prototype, 'contentWindow')
      return Reflect.apply(get, w.document.createElement('iframe'), [WORD]) === WORD
    } catch (_) { return true } // another site's window
  }

  function install (w) {
    if (!w || installed(w)) return
    if (forceEnglish) english(w)

    // ---------------- canvas ----------------
    if (on('canvas')) {
      for (const ctor of ['CanvasRenderingContext2D', 'OffscreenCanvasRenderingContext2D']) {
        const P = w[ctor] && w[ctor].prototype
        if (!P) continue
        wrap(P, 'getImageData', (t, self, args) => {
          const img = Reflect.apply(t, self, args)
          if (!busy.has(self)) perturbPixels(img.data)
          return img
        })
      }
      const farbledCopy = (canvas, doc) => {
        const width = canvas.width; const height = canvas.height
        if (!width || !height) return null
        const copy = doc ? doc.createElement('canvas') : new w.OffscreenCanvas(width, height)
        copy.width = width; copy.height = height
        const ctx = copy.getContext('2d')
        busy.add(ctx)
        ctx.drawImage(canvas, 0, 0)
        const img = ctx.getImageData(0, 0, width, height) // busy: not farbled twice
        perturbPixels(img.data)
        ctx.putImageData(img, 0, 0)
        return copy
      }
      const HCE = w.HTMLCanvasElement && w.HTMLCanvasElement.prototype
      if (HCE) {
        for (const name of ['toDataURL', 'toBlob']) {
          wrap(HCE, name, (t, self, args) => {
            let copy = null
            try { copy = farbledCopy(self, w.document) } catch (_) {}
            return Reflect.apply(t, copy || self, args)
          })
        }
      }
      const OC = w.OffscreenCanvas && w.OffscreenCanvas.prototype
      if (OC) {
        wrap(OC, 'convertToBlob', (t, self, args) => {
          let copy = null
          try { copy = farbledCopy(self, null) } catch (_) {}
          return Reflect.apply(t, copy || self, args)
        })
      }
    }

    // ---------------- WebGL ----------------
    // readPixels is left alone, as in Brave: sites use it to find what was clicked
    for (const [ctor, name] of [['WebGLRenderingContext', 'webgl'], ['WebGL2RenderingContext', 'webgl2']]) {
      const P = w[ctor] && w[ctor].prototype
      if (!P || !on(name)) continue
      wrap(P, 'getParameter', (t, self, args) => {
        const real = Reflect.apply(t, self, args)
        const p = args[0]
        // null until the page has asked for WEBGL_debug_renderer_info
        if (p === 0x9245 || p === 0x9246) return typeof real === 'string' ? 'Brave' : real
        // Firefox names the graphics card here too; Chromium always says "WebKit WebGL"
        if (p === 0x1F01) return typeof real === 'string' && !/^(WebKit WebGL|Mozilla)$/.test(real) ? 'Mozilla' : real
        const at = name === 'webgl2' ? WEBGL2_LIMITS.indexOf(p) : -1
        return at >= 0 && real > 0 ? real - Number(prng(100 + at)() % 2n) : real
      })
      const [part, kind] = [Math.floor(Number(tokenLow % 21n) / 3), Number(tokenLow % 21n) % 3]
      const words = [['texture', 'expanded', 'polygon', 'circle', 'triangle', 'blend', 'draw'][part], ['sampler', 'compressor', 'blender'][kind]]
      const fake = 'EXT_' + words.join('_')
      const label = 'Ext' + words.map((x) => x[0].toUpperCase() + x.slice(1)).join('')
      wrap(P, 'getSupportedExtensions', (t, self, args) => {
        const list = Reflect.apply(t, self, args)
        if (list) list.push(fake)
        return list
      })
      wrap(P, 'getExtension', (t, self, args) => {
        if (String(args[0]).toLowerCase() !== fake.toLowerCase()) return Reflect.apply(t, self, args)
        return w.Object.create(w.Object.create(w.Object.prototype, { [Symbol.toStringTag]: { value: label } }))
      })
    }

    // ---------------- Web Audio (BraveAudioFarblingHelper, balanced) ----------------
    if (on('audio')) {
      const fudge = 0.999 + ((Number(tokenHigh) / 18446744073709551615) / 1000)
      const dbFudge = 20 * Math.log10(fudge)
      const AB = w.AudioBuffer && w.AudioBuffer.prototype
      const farbled = new WeakMap()
      if (AB) {
        wrap(AB, 'getChannelData', (t, self, args) => {
          const data = Reflect.apply(t, self, args)
          let set = farbled.get(self)
          if (!set) farbled.set(self, (set = new Set()))
          if (!set.has(args[0])) { set.add(args[0]); for (let i = 0; i < data.length; i++) data[i] *= fudge }
          return data
        })
        wrap(AB, 'copyFromChannel', (t, self, args) => {
          const r = Reflect.apply(t, self, args)
          const dst = args[0]
          if (dst && !(farbled.get(self) || new Set()).has(args[1])) for (let i = 0; i < dst.length; i++) dst[i] *= fudge
          return r
        })
      }
      const AN = w.AnalyserNode && w.AnalyserNode.prototype
      if (AN) {
        const origFloatFreq = AN.getFloatFrequencyData
        const origFloatTime = AN.getFloatTimeDomainData
        const clampByte = (x) => (x < 0 ? 0 : x > 255 ? 255 : x) | 0
        wrap(AN, 'getFloatFrequencyData', (t, self, args) => {
          const r = Reflect.apply(t, self, args)
          const a = args[0]
          if (a) for (let i = 0; i < a.length; i++) a[i] += dbFudge
          return r
        })
        wrap(AN, 'getByteFrequencyData', (t, self, args) => {
          const dst = args[0]
          if (!dst) return Reflect.apply(t, self, args)
          const tmp = new Float32Array(self.frequencyBinCount)
          origFloatFreq.call(self, tmp)
          const range = 1 / (self.maxDecibels - self.minDecibels)
          for (let i = 0; i < dst.length && i < tmp.length; i++) dst[i] = clampByte(255 * (tmp[i] + dbFudge - self.minDecibels) * range)
        })
        wrap(AN, 'getFloatTimeDomainData', (t, self, args) => {
          const r = Reflect.apply(t, self, args)
          const a = args[0]
          if (a) for (let i = 0; i < a.length; i++) a[i] *= fudge
          return r
        })
        wrap(AN, 'getByteTimeDomainData', (t, self, args) => {
          const dst = args[0]
          if (!dst) return Reflect.apply(t, self, args)
          const tmp = new Float32Array(self.fftSize)
          origFloatTime.call(self, tmp)
          for (let i = 0; i < dst.length && i < tmp.length; i++) dst[i] = clampByte(128 * (tmp[i] * fudge + 1))
        })
      }
    }

    // ---------------- processor, memory, network, keyboard, battery ----------------
    const NP = w.Navigator && w.Navigator.prototype
    if (NP) {
      if (on('hardware-concurrency')) define(NP, 'hardwareConcurrency', (real) => (real < 4 ? real : farbleInteger(1, 4, 0, real - 4)))
      if (on('device-memory')) {
        define(NP, 'deviceMemory', (real) => {
          const sizes = [2, 4, 8, 16, 32]
          const top = sizes.includes(real) ? sizes.indexOf(real) : sizes.length - 1
          return top <= 1 ? 4 : sizes[farbleInteger(7, 1, 0, top - 1)]
        })
      }
      if (on('keyboard')) define(NP, 'keyboard', () => null)
      try { delete NP.connection } catch (_) {} // Brave doesn't have it at all
    }
    // Every battery is full and charging
    const BM = w.BatteryManager && w.BatteryManager.prototype
    if (BM && NP) {
      for (const [prop, value] of [['charging', true], ['chargingTime', 0], ['dischargingTime', Infinity], ['level', 1]]) define(BM, prop, () => value)
      const quiet = new WeakSet()
      wrap(NP, 'getBattery', (t, self, args) => Reflect.apply(t, self, args).then((b) => {
        if (!quiet.has(b)) {
          quiet.add(b)
          for (const e of ['chargingchange', 'chargingtimechange', 'dischargingtimechange', 'levelchange']) b.addEventListener(e, (ev) => ev.stopImmediatePropagation())
        }
        return b
      }))
    }

    // ---------------- WebGPU and USB names ----------------
    if (on('webgpu') && w.GPUAdapterInfo) for (const prop of ['vendor', 'architecture', 'device']) define(w.GPUAdapterInfo.prototype, prop, () => '')
    if (on('usb-device-serial-number') && w.USBDevice) define(w.USBDevice.prototype, 'serialNumber', (real) => (real ? randomString(real + 'WEBUSB_SERIAL_NUMBER', 16) : real))

    // ---------------- voices: the real ones and one that doesn't exist ----------------
    const SS = w.SpeechSynthesis && w.SpeechSynthesis.prototype
    if (SS && on('speech-synthesis')) {
      const names = ['Hubert', 'Vernon', 'Rudolph', 'Clayton', 'Irving', 'Wilson', 'Alva', 'Harley', 'Beauregard', 'Cleveland', 'Cecil', 'Reuben', 'Sylvester', 'Jasper']
      const behind = new WeakMap() // the made-up voice -> the voice that speaks
      const copies = new WeakMap()
      wrap(SS, 'getVoices', (t, self, args) => {
        const list = Reflect.apply(t, self, args)
        const real = list.find((v) => v.default)
        if (!real) return list
        if (!copies.has(real)) {
          const copy = standIn(real, { name: names[farbleInteger(8, 0, 0, names.length - 1)], default: false })
          copies.set(real, copy); behind.set(copy, real)
        }
        list.push(copies.get(real))
        return list
      })
      try {
        const UP = w.SpeechSynthesisUtterance.prototype
        const voice = Object.getOwnPropertyDescriptor(UP, 'voice')
        Object.defineProperty(UP, 'voice', { ...voice, set: new Proxy(voice.set, { apply: (t, self, args) => Reflect.apply(t, self, [behind.get(args[0]) || args[0]]) }) })
      } catch (_) {}
    }

    // ---------------- plugins: a renamed one and two that don't exist ----------------
    if (NP && on('plugins')) {
      let ours = null
      define(NP, 'plugins', (real) => {
        if (!real || !real.length) return real // no PDF viewer
        return (ours ||= farblePlugins(real))
      })
    }

    // ---------------- language (kBraveReduceLanguage) ----------------
    if (farbling.reduceLanguage && NP) define(NP, 'languages', function () { return Object.freeze([this.language]) })

    // ---------------- media devices: all but the first shuffled ----------------
    if (on('media-devices')) {
      const MD = w.MediaDevices && w.MediaDevices.prototype
      if (MD) wrap(MD, 'enumerateDevices', (t, self, args) => Reflect.apply(t, self, args).then((list) => (list.length > 2 ? [list[0], ...shuffled(list.slice(1), prng(2))] : list)))
    }

    // ---------------- screen (BlockScreenFingerprinting) ----------------
    if (on('screen')) {
      const WP = Object.getPrototypeOf(w)
      const owner = (prop) => (Object.getOwnPropertyDescriptor(w, prop) ? w : WP)
      // Read now: the getters are about to be replaced
      const realGet = Object.fromEntries(['outerWidth', 'outerHeight', 'screenX', 'screenY'].map((p) => [p, Object.getOwnPropertyDescriptor(owner(p), p)?.get]))
      const realOf = (prop) => { try { return Reflect.apply(realGet[prop], w, []) } catch (_) { return 0 } }
      // The size of the tab, which another site's frame can't read
      const outer = (inner, prop, key) => {
        let size
        try { size = w.top[inner] } catch (_) {}
        return (size === undefined ? realOf(prop) : size) + farbleInteger(key, 0, 0, 8)
      }
      const outerWidth = () => outer('innerWidth', 'outerWidth', 5)
      const outerHeight = () => outer('innerHeight', 'outerHeight', 6)
      for (const o of [WP, w]) {
        define(o, 'outerWidth', outerWidth)
        define(o, 'outerHeight', outerHeight)
        for (const [prop, key] of [['screenX', 3], ['screenY', 4], ['screenLeft', 3], ['screenTop', 4]]) define(o, prop, () => farbleInteger(key, 0, 0, 8))
      }
      // The smallest common screen the window fits on
      const size = () => SCREENS.find(([a, b]) => a >= outerWidth() && b >= outerHeight()) || SCREENS[SCREENS.length - 1]
      const SP = w.Screen && w.Screen.prototype
      if (SP) {
        for (const prop of ['width', 'availWidth']) define(SP, prop, () => size()[0])
        for (const prop of ['height', 'availHeight']) define(SP, prop, () => size()[1])
        for (const prop of ['availLeft', 'availTop']) define(SP, prop, () => 0)
        define(SP, 'isExtended', () => false)
      }
      // Where the pointer is on the screen has to agree with where the window claims to be
      const ME = w.MouseEvent && w.MouseEvent.prototype
      if (ME) {
        define(ME, 'screenX', function (x) { return this.view ? this.clientX + farbleInteger(9, 0, 0, 8) : x })
        define(ME, 'screenY', function (y) { return this.view ? this.clientY + farbleInteger(10, 0, 0, 8) : y })
      }
      const TP = w.Touch && w.Touch.prototype
      if (TP) {
        define(TP, 'screenX', function () { return this.clientX + farbleInteger(9, 0, 0, 8) })
        define(TP, 'screenY', function () { return this.clientY + farbleInteger(10, 0, 0, 8) })
      }
      // Pages work out a popup's new place from the numbers above
      wrap(w, 'resizeTo', (t, self, args) => Reflect.apply(t, self, args.length < 2 ? args : [+args[0] + realOf('outerWidth') - outerWidth(), +args[1] + realOf('outerHeight') - outerHeight()]))
      wrap(w, 'moveTo', (t, self, args) => Reflect.apply(t, self, args.length < 2 ? args : [+args[0] + realOf('screenX') - farbleInteger(3, 0, 0, 8), +args[1] + realOf('screenY') - farbleInteger(4, 0, 0, 8)]))
    }

    // Same-origin frames created by script can be reached before any content
    // script runs in them: farble them on first access, as Brave does natively.
    for (const ctor of ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement']) {
      const P = w[ctor] && w[ctor].prototype
      if (!P) continue
      define(P, 'contentWindow', (cw) => { try { install(cw) } catch (_) {} return cw })
      define(P, 'contentDocument', (cd) => { try { cd && install(cd.defaultView) } catch (_) {} return cd })
    }
  }

  install(win)
}
