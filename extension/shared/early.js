import { pageProtections } from './farbling.js'
// Protection as it starts in every document, before the site's settings are known.
// tools/build.mjs puts this very text in the packages: a page's CSP names its hash.
export const EARLY = `(${pageProtections})(null)`
