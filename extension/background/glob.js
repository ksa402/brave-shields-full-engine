// Patterns with * in time that grows with the address, not with its square or cube as
// JavaScript's regular expressions can. A page chooses its own address, so a slow
// pattern would let it hold up every request of the browser.

// find: where the first match at or after `from` ends, or null. fits: where the match
// at `at` ends, or -1. last: does a match end the text?
const plain = (part) => ({
  find (text, from) { const at = text.indexOf(part, from); return at < 0 ? null : at + part.length },
  fits: (text, at) => text.startsWith(part, at) ? at + part.length : -1,
  // must be the very end
  last (text, from) { const at = text.length - part.length; return at >= from && text.endsWith(part) }
})

// ABP's ^ : one character that separates parts of an address, or its end
const SEPARATOR = /[^a-z0-9_.%-]/i
const separated = (part) => {
  const pieces = part.split('^')
  const fits = (text, at) => {
    for (let i = 0; i < pieces.length; i++) {
      if (i) {
        if (at < text.length) { if (!SEPARATOR.test(text[at])) return -1; at++ }
      }
      if (!text.startsWith(pieces[i], at)) return -1
      at += pieces[i].length
    }
    return at
  }
  return {
    fits,
    find (text, from) {
      for (let at = from; at <= text.length; at++) {
        if (pieces[0]) { at = text.indexOf(pieces[0], at); if (at < 0) return null }
        const end = fits(text, at)
        if (end >= 0) return end
      }
      return null
    },
    last (text, from) {
      // each ^ takes one character, or none at the end
      for (let at = text.length; at >= from && at >= text.length - part.length; at--) if (fits(text, at) === text.length) return true
      return false
    }
  }
}

// parts: the pattern split at *. start / end: does it have to begin / finish there?
export function globMatcher (pattern, { start = false, end = false, separators = false } = {}) {
  const parts = pattern.split('*').map((p) => separators && p.includes('^') ? separated(p) : plain(p))
  const [first, ...rest] = parts
  // `from`: where the pattern has to begin when it's anchored
  return (text, from = 0) => {
    if (!rest.length && end) return start ? first.fits(text, from) === text.length : first.last(text, from)
    let at = start ? first.fits(text, from) : first.find(text, from)
    if (at === null || at < 0) return false
    for (let i = 0; i < rest.length; i++) {
      if (end && i === rest.length - 1) return rest[i].last(text, at)
      at = rest[i].find(text, at)
      if (at === null) return false
    }
    return true
  }
}
