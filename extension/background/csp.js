// Adds a one-time nonce to a page's Content-Security-Policy headers so our own
// inline script (scriptlets, farbling) can run. Nothing else is loosened: the
// nonce is random per page load. Returns new headers, or null if none needed it.

// Would a blob: worker of this page work, and could it load the site's own scripts?
// true or false. See watchWorkers() in shared/farbling.js.
export function letsBlobWorkersLoad (headers) {
  const policies = (headers || []).filter((h) => h.name.toLowerCase() === 'content-security-policy').flatMap((h) => (h.value || '').split(','))
  return policies.every((policy) => {
    const dirs = new Map()
    for (const d of policy.split(';')) {
      const [name, ...values] = d.trim().toLowerCase().split(/\s+/)
      if (name && !dirs.has(name)) dirs.set(name, values)
    }
    if (dirs.has('require-trusted-types-for') || dirs.has('sandbox')) return false
    const first = (...names) => dirs.get(names.find((n) => dirs.has(n)))
    const workers = first('worker-src', 'child-src', 'script-src', 'default-src')
    const scripts = first('script-src-elem', 'script-src', 'default-src')
    const main = first('script-src', 'default-src')
    const allows = (list) => !list || (list.includes('blob:') && ["'self'", '*', 'https:'].some((v) => list.includes(v)) && !list.includes("'strict-dynamic'"))
    return (!workers || workers.includes('blob:')) && allows(scripts) && allows(main)
  })
}

function patchPolicy (policy, nonce, hash) {
  const dirs = policy.split(';').map((d) => d.trim()).filter(Boolean)
  const find = (n) => dirs.findIndex((d) => d.split(/\s+/)[0].toLowerCase() === n)
  let i = find('script-src-elem')
  if (i < 0) i = find('script-src')
  const inherited = i < 0
  if (inherited) i = find('default-src')
  if (i < 0) return policy // scripts aren't restricted
  const values = dirs[i].split(/\s+/).slice(1)
  const hashed = values.some((v) => /^'(nonce-|sha\d+-|strict-dynamic)/i.test(v))
  // 'unsafe-inline' already lets us in, and a nonce would switch it off
  if (!hashed && values.some((v) => v.toLowerCase() === "'unsafe-inline'")) return policy
  const next = [...values.filter((v) => v.toLowerCase() !== "'none'"), `'nonce-${nonce}'`, ...(hash ? [`'${hash}'`] : [])].join(' ')
  // don't touch default-src itself: it also governs styles, images, ...
  if (inherited) dirs.push('script-src ' + next)
  else dirs[i] = dirs[i].split(/\s+/)[0] + ' ' + next
  return dirs.join('; ')
}

// hash: of a script of ours that can't wait to be told the nonce
export function addNonce (headers, nonce, hash) {
  let changed = false
  const out = headers.map((h) => {
    if (h.name.toLowerCase() !== 'content-security-policy' || !h.value) return h
    // one header can hold several comma-separated policies; all of them apply
    const value = h.value.split(',').map((p) => patchPolicy(p, nonce, hash)).join(', ')
    if (!value.includes(nonce)) return h
    changed = true
    return { ...h, value }
  })
  return changed ? out : null
}
