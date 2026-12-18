// Renderer half of Brave Shields, in an extension content script.
//
// Port of brave-core
//   components/cosmetic_filters/renderer/cosmetic_filters_js_handler.cc
//   components/cosmetic_filters/browser/cosmetic_filters_resources.cc (procedural script)
//   components/cosmetic_filters/common/scriptlet_constants.cc
// The page-side observing script is Brave's own content_cosmetic.ts
// (cosmetic_bundle.js), which this file drives through the same `cf_worker`
// interface Brave's C++ exposes to it.
//
// Farbling (fingerprinting protection) is a JS port of
//   third_party/blink/renderer/core/farbling/brave_session_cache.cc
//   third_party/blink/renderer/platform/brave_audio_farbling_helper.cc
// and runs in the page's main world.
(() => {
  if (self.__shieldsContentLoaded) return
  self.__shieldsContentLoaded = true
  if (!/^https?:|^about:/.test(location.href)) return

  let applied = false
  self.__shieldsDeliver = (cfg) => {
    if (applied || !cfg) return
    applied = true
    try { apply(cfg) } catch (e) { console.error('Shields:', e) }
  }
  if (self.__shieldsPending) {
    self.__shieldsDeliver(self.__shieldsPending)
  } else {
    chrome.runtime.sendMessage({ type: 'frameConfig', url: location.href }, (cfg) => {
      if (chrome.runtime.lastError) return
      self.__shieldsDeliver(cfg)
    })
  }

  // ------------------------------------------------ gesture tracking
  // Tells the popup blocker which link (if any) the user actually clicked, so a
  // tab opened to somewhere else can be recognised as a popunder. Registered at
  // document_start in the capture phase: runs before any page handler.
  const isClickOverlay = (a) => {
    const r = a.getBoundingClientRect()
    const big = r.width * r.height > innerWidth * innerHeight * 0.4
    return big && !a.innerText.trim() && !a.querySelector('img,svg,video,canvas,picture')
  }
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,label,video,audio,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[onclick]'
  const isInteractive = (e) => {
    const el = e.composedPath().find((n) => n instanceof Element)
    if (!el) return false
    if (e.composedPath().some((n) => n instanceof Element && n !== document.body && n !== document.documentElement && n.matches(INTERACTIVE))) return true
    return getComputedStyle(el).cursor === 'pointer'
  }
  const onGesture = (e) => {
    if (!e.isTrusted) return
    let a = null
    for (const n of e.composedPath()) {
      if (n instanceof Element && (n.tagName === 'A' || n.tagName === 'AREA') && n.href) { a = n; break }
    }
    // An invisible link stretched over the page to steal the first click
    const overlay = !!a && isClickOverlay(a)
    const href = a && !overlay && /^https?:/.test(a.href) && a.getAttribute('href') !== '#' ? a.href : null
    chrome.runtime.sendMessage({
      type: 'userGesture',
      href,
      interactive: !overlay && isInteractive(e),
      target: a ? a.target || '' : '',
      newTabIntent: !!a && (a.target === '_blank' || e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey)
    })
  }
  if (/^https?:/.test(location.href)) {
    window.addEventListener('pointerdown', onGesture, true)
    window.addEventListener('mousedown', onGesture, true)
    window.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') onGesture(e) }, true)
  }

  // ------------------------------------------------------------ main world
  function runInPage (code) {
    try {
      const script = document.createElement('script')
      script.appendChild(document.createTextNode(code))
      ;(document.head || document.documentElement).appendChild(script)
      script.remove()
      script.textContent = ''
    } catch (_) { /* Unused catch, as in Brave */ }
  }

  // kScriptletGlobalsScript
  function scriptletGlobals (deAmp) {
    return `const scriptletGlobals = (() => {
      const forwardedMapMethods = ["has", "get", "set"];
      const handler = {
        get(target, prop) {
          if (forwardedMapMethods.includes(prop)) return Map.prototype[prop].bind(target);
          return target.get(prop);
        },
        set(target, prop, value) {
          if (!forwardedMapMethods.includes(prop)) target.set(prop, value);
        }
      };
      return new Proxy(new Map(), handler);
    })();
    let deAmpEnabled = ${deAmp ? 'true' : 'false'};`
  }

  function apply (cfg) {
    if (!cfg.shields) return
    const parts = []
    if (cfg.farbling || cfg.gpc) {
      parts.push(`(${pageProtections.toString()})(${JSON.stringify({ farbling: cfg.farbling, gpc: cfg.gpc })});`)
    }
    const c = cfg.cosmetic
    if (c && c.injectedScript) {
      // kScriptletInitScript
      parts.push(`(function() {\n${scriptletGlobals(cfg.deAmp)}\n${c.injectedScript}})()`)
    }
    if (parts.length) runInPage(parts.join('\n'))
    if (c) setupCosmeticFiltering(c)
  }

  // ------------------------------------------------- cosmetic filtering
  function setupCosmeticFiltering (c) {
    let exceptions = []
    let bundleInjected = false
    const injectStylesheet = (css) => {
      if (css) chrome.runtime.sendMessage({ type: 'injectStylesheet', css })
    }
    const selectorsToSheet = (list) => list.filter((s) => typeof s === 'string').map((s) => s + '{display:none !important}').join('')

    // kHideSelectorsInjectScript
    const hideSelectors = (selectors) => {
      const CC = window.content_cosmetic
      let nextIndex = CC.cosmeticStyleSheet.cssRules.length
      for (const selector of selectors) {
        if (typeof selector === 'string' && (CC.hide1pContent || !CC.allSelectorsToRules.has(selector))) {
          const rule = selector + '{display:none !important;}'
          try {
            CC.cosmeticStyleSheet.insertRule(rule, nextIndex)
            if (!CC.hide1pContent) {
              CC.allSelectorsToRules.set(selector, nextIndex)
              CC.firstRunQueue.add(selector)
            }
            nextIndex++
          } catch (e) {
            console.warn('Brave Shields ignored an invalid CSS injection: ' + rule)
          }
        }
      }
      if (!document.adoptedStyleSheets.includes(CC.cosmeticStyleSheet)) {
        document.adoptedStyleSheets = [CC.cosmeticStyleSheet, ...document.adoptedStyleSheets]
      }
    }

    // ExecuteObservingBundleEntryPoint
    const executeObservingBundleEntryPoint = () => {
      if (!bundleInjected) {
        bundleInjected = true
        self.__braveRunCosmeticBundle() // calls tryScheduleQueuePump itself
      } else {
        window.content_cosmetic.tryScheduleQueuePump()
      }
    }

    // The interface Brave's C++ binds as `cf_worker` (CreateWorkerObject)
    self.cf_worker = {
      hiddenClassIdSelectors (input) {
        let parsed
        try { parsed = JSON.parse(input) } catch { return }
        chrome.runtime.sendMessage({ type: 'hiddenClassIdSelectors', classes: parsed.classes, ids: parsed.ids, exceptions }, (result) => {
          if (chrome.runtime.lastError || !result) return
          onHiddenClassIdSelectors(result)
        })
      },
      // OnIsFirstParty: SameDomainOrHost(url, frame url)
      isFirstPartyUrl (url) {
        let host
        try { host = new URL(url, location.href).hostname } catch { return false }
        const site = c.siteDomain || c.siteHost
        return host === site || host.endsWith('.' + site)
      },
      injectStylesheet
    }

    // OnHiddenClassIdSelectors
    const onHiddenClassIdSelectors = (result) => {
      if (c.generichide) return
      const hide = result.hide_selectors || []
      const force = result.force_hide_selectors || []
      if (force.length) injectStylesheet(selectorsToSheet(force))
      if (!c.hide1pContent && c.vettedSearchEngine) return
      if (c.hide1pContent) {
        injectStylesheet(selectorsToSheet(hide))
      } else if (hide.length) {
        hideSelectors(hide)
        executeObservingBundleEntryPoint()
      }
    }

    // --- ApplyRules -------------------------------------------------------
    // kPreInitScript + kCosmeticFilteringInitScript
    const CC = (window.content_cosmetic ||= {})
    if (CC.hide1pContent === undefined) CC.hide1pContent = c.hide1pContent
    if (CC.generichide === undefined) CC.generichide = c.generichide
    if (CC.firstSelectorsPollingDelayMs === undefined) CC.firstSelectorsPollingDelayMs = c.isMainFrame ? undefined : 1000
    if (CC.switchToSelectorsPollingThreshold === undefined) CC.switchToSelectorsPollingThreshold = 1000
    if (CC.fetchNewClassIdRulesThrottlingMs === undefined) CC.fetchNewClassIdRulesThrottlingMs = 100

    // kProceduralActionsScript
    if (c.proceduralActions.length) {
      let stylesheet = ''
      const filters = []
      for (const s of c.proceduralActions) {
        try { filters.push(JSON.parse(s)) } catch {}
      }
      CC.proceduralActionFilters = filters.filter((f) => {
        if (f.selector.length === 1 && f.selector[0].type === 'css-selector' && f.action && f.action.type === 'style') {
          stylesheet += f.selector[0].arg + '{' + f.action.arg + '}\n'
          return false
        }
        return true // kBraveAdblockProceduralFiltering is enabled by default
      })
      CC.hasProceduralActions = CC.proceduralActionFilters.length > 0
      injectStylesheet(stylesheet)
    }

    executeObservingBundleEntryPoint()

    // CSSRulesRoutine
    exceptions = c.exceptions
    const hideList = (c.vettedSearchEngine && !c.hide1pContent) ? [] : c.hideSelectors
    let stylesheet = ''
    if (hideList.length) {
      if (c.hide1pContent) stylesheet += selectorsToSheet(hideList)
      else hideSelectors(hideList)
    }
    stylesheet += selectorsToSheet(c.forceHideSelectors)
    injectStylesheet(stylesheet)
    if (!c.hide1pContent) executeObservingBundleEntryPoint()
  }

  // ------------------------------------------------ page-world protections
  // Serialized with toString() and run in the page. Must be self-contained.
  function pageProtections ({ farbling, gpc }) {
    const win = window
    const define = (obj, prop, getter) => {
      try {
        const desc = Object.getOwnPropertyDescriptor(obj, prop)
        if (!desc || !desc.get) return
        Object.defineProperty(obj, prop, { ...desc, get: new Proxy(desc.get, { apply: (t, self, args) => getter.call(self, Reflect.apply(t, self, args)) }) })
      } catch (_) {}
    }
    const wrap = (obj, name, fn) => {
      try {
        const orig = obj[name]
        if (typeof orig !== 'function') return
        obj[name] = new Proxy(orig, { apply: (t, self, args) => fn(t, self, args) })
      } catch (_) {}
    }

    if (gpc && !('globalPrivacyControl' in Navigator.prototype)) {
      Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true, enumerable: true })
    }
    if (!farbling) return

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

    function install (w) {
      if (!w || w.__shieldsFarbled) return
      try { Object.defineProperty(w, '__shieldsFarbled', { value: true }) } catch (_) { return }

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
      if (on('webgl') || on('webgl2')) {
        for (const ctor of ['WebGLRenderingContext', 'WebGL2RenderingContext']) {
          const P = w[ctor] && w[ctor].prototype
          if (!P) continue
          if (on('canvas')) {
            wrap(P, 'readPixels', (t, self, args) => {
              const r = Reflect.apply(t, self, args)
              const px = args[6]
              if (px && ArrayBuffer.isView(px)) perturbPixels(px)
              return r
            })
          }
          wrap(P, 'getParameter', (t, self, args) => {
            if (args[0] === 0x9245) return randomString('UNMASKED_VENDOR_WEBGL', 8)
            if (args[0] === 0x9246) return randomString('UNMASKED_RENDERER_WEBGL', 8)
            return Reflect.apply(t, self, args)
          })
        }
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

      // ---------------- hardware concurrency: random value in [2, real] ----------------
      if (on('hardware')) {
        const NP = w.Navigator && w.Navigator.prototype
        if (NP) {
          define(NP, 'hardwareConcurrency', (real) => (real > 2 ? farbleInteger(1, 2, 0, real - 2) : real))
        }
      }

      // ---------------- language (kBraveReduceLanguage) ----------------
      if (farbling.reduceLanguage) {
        const NP = w.Navigator && w.Navigator.prototype
        if (NP) define(NP, 'languages', function () { return Object.freeze([this.language]) })
      }

      // ---------------- media devices: shuffled order ----------------
      if (on('media-devices')) {
        const MD = w.MediaDevices && w.MediaDevices.prototype
        if (MD) {
          wrap(MD, 'enumerateDevices', (t, self, args) => Reflect.apply(t, self, args).then((list) => {
            const a = Array.from(list)
            const r = prng(2)
            for (let i = a.length - 1; i > 0; i--) { const j = Number(r() % BigInt(i + 1)); [a[i], a[j]] = [a[j], a[i]] }
            return a
          }))
        }
      }

      // ---------------- screen (BlockScreenFingerprinting) ----------------
      if (on('screen')) {
        const SP = w.Screen && w.Screen.prototype
        if (SP) {
          define(SP, 'width', () => w.innerWidth)
          define(SP, 'availWidth', () => w.innerWidth)
          define(SP, 'height', () => w.innerHeight)
          define(SP, 'availHeight', () => w.innerHeight)
          define(SP, 'availLeft', () => 0)
          define(SP, 'availTop', () => 0)
        }
        const WP = Object.getPrototypeOf(w)
        for (const [prop, key] of [['screenX', 3], ['screenY', 4], ['screenLeft', 3], ['screenTop', 4]]) {
          define(WP, prop, () => farbleInteger(key, 0, 0, 8))
          define(w, prop, () => farbleInteger(key, 0, 0, 8))
        }
        define(WP, 'outerWidth', () => w.innerWidth + farbleInteger(5, 0, 0, 8))
        define(WP, 'outerHeight', () => w.innerHeight + farbleInteger(6, 0, 0, 8))
        define(w, 'outerWidth', () => w.innerWidth + farbleInteger(5, 0, 0, 8))
        define(w, 'outerHeight', () => w.innerHeight + farbleInteger(6, 0, 0, 8))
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
})()
