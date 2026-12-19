// The engine rejects filter styles that could load something (url(), image-set(),
// escapes). It lets braces through, which would end our rule and start another,
// and src(), a newer spelling of url().
const UNSAFE = /[{}<]|\bsrc\(/i
export const safeActions = (list) => (list || []).filter((json) => {
  try { const { action } = JSON.parse(json); return action?.type !== 'style' || !UNSAFE.test(action.arg) } catch { return false }
})
