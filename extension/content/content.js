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
// Farbling (fingerprinting protection) lives in shared/farbling.js (bundled
// onto `self.__shieldsPageProtections` for MV2, or executed directly in MAIN
// world via chrome.scripting in MV3).
(() => {
  if (self.__shieldsContentLoaded) return
  self.__shieldsContentLoaded = true
  if (!/^(https?|about|blob|data):/.test(location.href)) return

  // After an update or reload, tabs that were already open keep this script but
  // lose the extension behind it: stay quiet there until the page is reloaded.
  const send = (msg, reply) => {
    if (!chrome.runtime?.id) return
    try { chrome.runtime.sendMessage(msg, reply) } catch {}
  }

  let cspNonce = null
  const XHTML = 'http://www.w3.org/1999/xhtml' // in an SVG document too

  // ------------------------------------------------ before the settings arrive
  // A new document in a frame or window of the same site: the page that holds it can
  // reach into it at once, and its own protection knows how to put itself in here too.
  // Tell our script there, which passes it on under a secret name. True: it's done.
  const NEWS = 'shields-new-document'
  const relatives = []
  const tell = (view) => {
    let done = false
    for (const w of [window.parent, window.opener]) {
      if (!w || w === window) continue
      try {
        if (!w.document.dispatchEvent(new UIEvent(NEWS, { view, cancelable: true }))) done = true
        if (!relatives.includes(w)) relatives.push(w)
      } catch {} // another site
    }
    return done
  }
  // First on the window: no listener of the page gets to see it
  let hook = null
  // Nothing is changed here: Cloudflare's checks, or a site with the protections off. The
  // blank frames inside must not start with made-up values either: a check compares them
  // with its own, and would start over.
  let off = location.hostname === 'challenges.cloudflare.com'
  const inside = (w) => { for (; w && w !== w.parent; w = w.parent) if (w.parent === window) return true; return false }
  window.addEventListener(NEWS, (e) => {
    e.stopImmediatePropagation()
    if ((off && inside(e.view)) || (hook && !document.dispatchEvent(new UIEvent(hook, { view: e.view, cancelable: true }))) || tell(e.view)) e.preventDefault()
  }, true)

  // Otherwise protection starts here, with made-up values (see shared/farbling.js):
  // nothing of the page has run yet, so nobody sees the secret it's given.
  let early = false
  if (!tell(window) && !off) {
    const secret = 's' + [...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join('')
    const offer = () => {
      if (early || window.dispatchEvent(new CustomEvent('shields-offer', { detail: secret, cancelable: true }))) return
      early = true
      hook = secret
    }
    window.addEventListener('shields-hello', (e) => { e.stopImmediatePropagation(); offer() }, { capture: true, once: true })
    // MV2: the page's CSP lets exactly this text in (the background adds its hash)
    if (self.__shieldsPageProtections && document.documentElement) runInPage(self.__shieldsPageProtections)
    offer()
  }
  // The token stays out when another page of the site might be listening in here
  const settle = (cfg) => {
    const farbling = cfg.shields && cfg.farbling ? { ...cfg.farbling, token: relatives.length ? null : cfg.farbling.token } : null
    const on = !!cfg.shields
    document.dispatchEvent(new CustomEvent(hook + 'settings', { detail: JSON.stringify({ farbling, gpc: on && !!cfg.gpc, forceEnglish: on && !!cfg.forceEnglish, word: cfg.word || null, open: cfg.open ?? null }) }))
  }

  let applied = false
  self.__shieldsDeliver = (cfg) => {
    if (applied || !cfg) return
    applied = true
    try { apply(cfg) } catch (e) { console.error('Shields:', e) }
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
    send({
      type: 'userGesture',
      // right click, menu key, dragging to the tab bar: what opens next was
      // chosen in the browser's own interface, not by the page
      browserUi: e.button === 2 || e.type === 'contextmenu' || e.type === 'dragstart',
      href,
      interactive: !overlay && isInteractive(e),
      target: a ? a.target || '' : '',
      newTabIntent: !!a && (a.target === '_blank' || e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey)
    }, () => void chrome.runtime.lastError)
  }
  if (/^https?:/.test(location.href)) {
    window.addEventListener('pointerdown', onGesture, true)
    window.addEventListener('mousedown', onGesture, true)
    window.addEventListener('contextmenu', onGesture, true)
    window.addEventListener('dragstart', onGesture, true)
    window.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') onGesture(e) }, true)
  }

  // ------------------------------------------------------------ main world
  function runInPage (code) {
    if (!document.documentElement) {
      // pushed at commit time, before the parser created <html>
      new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); runInPage(code) } }).observe(document, { childList: true })
      return
    }
    try {
      // In a closed shadow root: the page can watch its document for new elements, and
      // would read the token in the script
      const host = document.createElementNS(XHTML, 'div')
      const script = document.createElementNS(XHTML, 'script')
      // MV2: the background adds this one-time nonce to the page's CSP
      if (cspNonce) script.setAttribute('nonce', cspNonce)
      script.text = code
      host.attachShadow({ mode: 'closed' }).appendChild(script)
      ;(document.head || document.documentElement).appendChild(host)
      host.remove()
      script.text = ''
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
    off = !(cfg.shields && (cfg.farbling || cfg.gpc || cfg.forceEnglish))
    if (early) settle(cfg)
    if (!cfg.shields) return
    // A document without an address of its own has its creator's CSP
    const inherited = /^https?:/.test(location.href) ? null : relatives.map((w) => w.__shieldsNonce).find(Boolean)
    cspNonce = inherited || cfg.cspNonce || null
    self.__shieldsNonce = cspNonce // for frames without an address, see above
    if (!early) hook = cfg.hook
    const parts = []
    if (!early && !cfg.skipMainWorldProtections && (cfg.farbling || cfg.gpc || cfg.forceEnglish) && self.__shieldsPageProtections) {
      runInPage(`${self.__shieldsPageProtections.replace(/\(null\)$/, '')}(${JSON.stringify({ farbling: cfg.farbling, gpc: cfg.gpc, forceEnglish: cfg.forceEnglish, word: cfg.word, hook: cfg.hook, open: cfg.open })})`)
    }
    if (cfg.twitchAdblock && !cfg.skipTwitchVaft && self.__shieldsTwitchVaft) {
      parts.push(`(function(__shieldsTwitchText){\n${self.__shieldsTwitchVaft}\n})(${JSON.stringify(cfg.twitchOverlay || null)});`)
    }
    const c = cfg.cosmetic
    if (c && c.injectedScript) {
      // kScriptletInitScript
      parts.push(`(function() {\n${scriptletGlobals(cfg.deAmp)}\n${c.injectedScript}})()`)
    }
    if (parts.length) runInPage(parts.join('\n'))
    if (cfg.pageCss) {
      send({ type: 'injectStylesheet', css: cfg.pageCss }, () => void chrome.runtime.lastError)
    }
    if (c) setupCosmeticFiltering(c)
  }

  // ------------------------------------------------- cosmetic filtering
  function setupCosmeticFiltering (c) {
    let exceptions = []
    let bundleInjected = false
    // Firefox refuses adoptedStyleSheets through a content script's wrapper: use
    // the page's own constructor and list there
    const pageWindow = window.wrappedJSObject
    let sheetAdopted = false
    const injectStylesheet = (css) => {
      if (css) send({ type: 'injectStylesheet', css }, () => void chrome.runtime.lastError)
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
      if (pageWindow) {
        if (!sheetAdopted) { sheetAdopted = true; pageWindow.document.adoptedStyleSheets.push(CC.cosmeticStyleSheet) }
      } else if (!document.adoptedStyleSheets.includes(CC.cosmeticStyleSheet)) {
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
        send({ type: 'hiddenClassIdSelectors', classes: parsed.classes, ids: parsed.ids, exceptions }, (result) => {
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
    if (pageWindow) CC.cosmeticStyleSheet ||= new pageWindow.CSSStyleSheet()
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

  // ------------------------------------------------------------- start
  // Last on purpose: a config that is already waiting is applied right here, so
  // everything above must be initialised.
  if (self.__shieldsPending) {
    self.__shieldsDeliver(self.__shieldsPending)
  } else {
    send({ type: 'frameConfig' }, (cfg) => {
      if (chrome.runtime.lastError) return
      self.__shieldsDeliver(cfg)
    })
  }
})()
