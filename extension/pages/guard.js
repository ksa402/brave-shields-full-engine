// The warning pages can be opened by any site. Their "go on" button must only
// answer someone who sees the page: not inside a frame, not in the first moment
// (a click meant for what was there before), not from a script.
export function onConfirm (button, go) {
  if (window.top !== window) { button.remove(); return }
  button.disabled = true
  let timer
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(() => { button.disabled = document.visibilityState !== 'visible' }, 1000)
  }
  document.addEventListener('visibilitychange', () => { button.disabled = true; arm() })
  window.addEventListener('focus', () => { button.disabled = true; arm() })
  arm()
  button.addEventListener('click', (e) => { if (e.isTrusted && !button.disabled) go() })
}
