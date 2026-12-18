// Element picker ("Block element") and zapper ("Remove element once").
// Injected on demand. The UI sits in a closed shadow root with a transparent
// layer on top of the page, so the page neither sees the clicks nor the UI.
(() => {
  const mode = self.__shieldsPickerMode || 'block'
  self.__shieldsPickerClose?.()

  const ar = (navigator.language || '').toLowerCase().startsWith('ar')
  const T = ar
    ? { pick: 'اختر العنصر الذي تريد حجبه', zap: 'اضغط على العنصر لإزالته. Esc للخروج', match: 'عنصر مطابق', block: 'حجب', cancel: 'إلغاء', wider: 'توسيع', narrower: 'تضييق', bad: 'محدد غير صالح' }
    : { pick: 'Click the element you want to block', zap: 'Click an element to remove it. Esc to finish', match: 'matching', block: 'Block', cancel: 'Cancel', wider: 'Wider', narrower: 'Narrower', bad: 'Invalid selector' }

  // ------------------------------------------------------ selectors ---
  // Generated names (css-1a2b3c, sc-9f8e7d) change on every deploy
  const stable = (n) => n.length < 60 && !/\d{4,}/.test(n) && !/(?:^|[-_])(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{6,}$/i.test(n)
  const own = (el) => {
    const tag = CSS.escape(el.localName)
    if (el.id && stable(el.id)) return '#' + CSS.escape(el.id)
    const classes = [...el.classList].filter(stable).slice(0, 3)
    if (classes.length) return tag + classes.map((c) => '.' + CSS.escape(c)).join('')
    for (const a of ['data-testid', 'aria-label', 'name', 'src', 'href']) {
      const v = el.getAttribute(a)
      if (v && v.length < 80 && !/["\\\n\r{}]/.test(v)) return `${tag}[${a}="${v}"]`
    }
    return null
  }
  const nth = (el) => {
    const same = el.parentElement ? [...el.parentElement.children].filter((c) => c.localName === el.localName) : [el]
    return CSS.escape(el.localName) + (same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : '')
  }
  function selectorFor (el) {
    const direct = own(el)
    if (direct) return direct
    const parts = [nth(el)]
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const s = own(p)
      parts.unshift(s || nth(p))
      if (s) break
    }
    return parts.join(' > ')
  }

  // ------------------------------------------------------------- UI ---
  const host = document.createElement('div')
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important'
  const root = host.attachShadow({ mode: 'closed' })
  const make = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text || '' })
  // Built node by node: innerHTML is refused on pages that enforce Trusted Types
  const style = make('style', '', `
    .layer{position:fixed;inset:0;cursor:crosshair}
    .box{position:fixed;box-sizing:border-box;border:2px solid #fb542b;background:#fb542b33;pointer-events:none;border-radius:3px}
    .panel{position:fixed;bottom:16px;inset-inline-end:16px;width:min(380px,calc(100vw - 32px));box-sizing:border-box;background:#17181c;color:#eceef2;font:13px/1.5 system-ui,"Segoe UI",Tahoma,sans-serif;border-radius:10px;padding:12px;box-shadow:0 6px 24px #0008}
    input{width:100%;box-sizing:border-box;margin:8px 0 4px;padding:7px;font:12px ui-monospace,Consolas,monospace;direction:ltr;background:#212329;color:inherit;border:1px solid #3a3d45;border-radius:6px}
    .row{display:flex;gap:6px;align-items:center;margin-top:8px}.count{color:#9aa1ad;margin-inline-end:auto}.end{justify-content:flex-end}
    button{font:inherit;padding:5px 10px;border-radius:6px;border:1px solid #3a3d45;background:#212329;color:inherit;cursor:pointer}
    button.go{background:#fb542b;border-color:#fb542b;color:#fff}button:disabled{opacity:.5;cursor:default}
    [hidden]{display:none!important}`)
  const layer = make('div', 'layer')
  const boxes = make('div')
  const panel = make('div', 'panel')
  panel.dir = ar ? 'rtl' : 'ltr'
  const edit = make('div')
  edit.hidden = true
  const input = make('input')
  input.spellcheck = false
  input.setAttribute('aria-label', 'CSS selector')
  const count = make('span', 'count')
  const up = make('button', '', T.wider)
  const down = make('button', '', T.narrower)
  const cancel = make('button', '', T.cancel)
  const go = make('button', 'go', T.block)
  go.hidden = true
  const sizes = make('div', 'row')
  sizes.append(count, up, down)
  const actions = make('div', 'row end')
  actions.append(cancel, go)
  edit.append(input, sizes)
  panel.append(make('div', '', mode === 'zap' ? T.zap : T.pick), edit, actions)
  root.append(style, layer, boxes, panel)

  let path = [] // clicked element and its ancestors
  let level = 0

  const at = (x, y) => document.elementsFromPoint(x, y).find((e) => e !== host && e !== document.documentElement && e !== document.body)
  // Some sites zoom, scale or shift the whole page (html{zoom:1.2}), and our UI
  // with it. A probe of known size tells how to undo that for the boxes.
  let drawn = []
  function draw (els) {
    drawn = els.slice(0, 50)
    const probe = make('div')
    probe.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:100px;visibility:hidden'
    boxes.replaceChildren(probe)
    const o = probe.getBoundingClientRect()
    const sx = o.width / 100 || 1
    const sy = o.height / 100 || 1
    boxes.replaceChildren(...drawn.map((el) => {
      const r = el.getBoundingClientRect()
      const b = make('div', 'box')
      b.style.cssText = `left:${(r.left - o.left) / sx}px;top:${(r.top - o.top) / sy}px;width:${r.width / sx}px;height:${r.height / sy}px`
      return b
    }))
  }
  // keep the boxes on their elements while the page scrolls or changes size
  let redraw = 0
  const follow = () => { redraw ||= requestAnimationFrame(() => { redraw = 0; draw(drawn.filter((e) => e.isConnected)) }) }
  function refresh () {
    let els = null
    try { if (input.value.trim()) els = [...document.querySelectorAll(input.value)].filter((e) => e !== host) } catch {}
    count.textContent = els ? `${els.length} ${T.match}` : T.bad
    // never offer a rule that would blank the whole page
    go.disabled = !els?.length || els.some((e) => e === document.body || e === document.documentElement)
    up.disabled = level >= path.length - 1
    down.disabled = level === 0
    draw(els || [])
  }
  function choose (el) {
    path = []
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) path.push(e)
    level = 0
    edit.hidden = go.hidden = false
    input.value = selectorFor(el)
    refresh()
  }
  const step = (d) => { level += d; input.value = selectorFor(path[level]); refresh() }

  const onKey = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); close() } }
  function close () {
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('scroll', follow, true)
    window.removeEventListener('resize', follow)
    cancelAnimationFrame(redraw)
    host.remove()
    delete self.__shieldsPickerClose
  }
  self.__shieldsPickerClose = close

  layer.addEventListener('mousemove', (e) => { if (!path.length) { const el = at(e.clientX, e.clientY); draw(el ? [el] : []) } })
  layer.addEventListener('click', (e) => {
    const el = at(e.clientX, e.clientY)
    if (!el) return
    if (mode === 'zap') { el.remove(); draw([]) } else choose(el)
  })
  input.addEventListener('input', refresh)
  up.addEventListener('click', () => step(1))
  down.addEventListener('click', () => step(-1))
  cancel.addEventListener('click', close)
  go.addEventListener('click', () => {
    const selector = input.value.trim()
    chrome.runtime.sendMessage({ type: 'injectStylesheet', css: `${selector}{display:none !important}` }, () => void chrome.runtime.lastError)
    chrome.runtime.sendMessage({ type: 'pickerFilter', selector }, () => void chrome.runtime.lastError)
    close()
  })
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('scroll', follow, true)
  window.addEventListener('resize', follow)
  document.documentElement.append(host)
})()
