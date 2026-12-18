// Firefox only (added by tools/build.mjs). Loaded before everything else.
//
// The shared code is written against Chromium's MV2 `chrome.*`. Firefox's
// promise-based `browser.*` is the closest match, so `chrome` becomes a thin
// layer over it that also takes callbacks, and webRequest events are translated
// to what Chromium reports.
(() => {
  if (typeof browser === 'undefined') return
  let lastError = null

  // ------------------------------------------------------- webRequest ---
  const TYPES = { beacon: 'ping', imageset: 'image', xslt: 'other', xbl: 'other', xml_dtd: 'other', web_manifest: 'other', speculative: 'other', object_subrequest: 'object' }
  function details (d) {
    const from = d.originUrl || d.documentUrl
    let initiator
    if (from) initiator = /^[a-z-]+:\/\/[^/]*/i.exec(from)?.[0]
    return { ...d, initiator, type: TYPES[d.type] || d.type, ...(d.error === 'NS_BINDING_ABORTED' ? { error: 'net::ERR_ABORTED' } : {}) }
  }
  const requestEvent = (event) => ({
    addListener: (fn, filter, spec) => {
      const known = spec && spec.filter((s) => s !== 'extraHeaders')
      event.addListener((d) => fn(details(d)), filter, ...(known ? [known] : []))
    }
  })

  // ------------------------------------------------------- namespaces ---
  const cache = new WeakMap()
  function wrap (ns, name) {
    if (cache.has(ns)) return cache.get(ns)
    const proxy = new Proxy({}, {
      has: (_, key) => key in ns,
      get (_, key) {
        if (name === 'runtime' && key === 'lastError') return lastError
        const v = ns[key]
        if (v === null || v === undefined) return undefined
        if (typeof v === 'object') {
          if (typeof v.addListener === 'function') return name === 'webRequest' ? requestEvent(v) : v
          return wrap(v, key)
        }
        if (typeof v !== 'function') return v
        // create() returns an id synchronously and takes its own callback
        if (name === 'contextMenus' && key === 'create') return (...args) => v.apply(ns, args)
        return (...args) => {
          const callback = typeof args[args.length - 1] === 'function' ? args.pop() : null
          const result = v.apply(ns, args)
          if (!callback) return result
          Promise.resolve(result).then((r) => callback(r), (e) => {
            lastError = e
            try { callback() } finally { lastError = null }
          })
        }
      }
    })
    cache.set(ns, proxy)
    return proxy
  }
  Object.defineProperty(globalThis, 'chrome', { value: wrap(browser, 'browser'), configurable: true, writable: true })
})()
