// Chromium has a `browser` object too these days, so its name alone says nothing.
// Only Firefox can describe itself.
export const FIREFOX = typeof browser !== 'undefined' && typeof browser.runtime?.getBrowserInfo === 'function'
