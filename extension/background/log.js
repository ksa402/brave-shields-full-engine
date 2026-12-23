// Plus: the request log. Nothing is kept: while a log page is open it is told what
// happens, and with none open add() isn't even given anything to do.
const ports = new Set()
let waiting = []
let timer = null

function flush () {
  timer = null
  const entries = waiting
  waiting = []
  for (const port of ports) { try { port.postMessage(entries) } catch {} }
}

export const log = {
  get on () { return ports.size > 0 },

  // { type, url, did: 'allow' | 'block' | 'replace' | 'redirect', ... }: see log/log.js
  add (entry) {
    if (!ports.size) return
    waiting.push({ time: Date.now(), ...entry })
    timer ??= setTimeout(flush, 150)
  },

  listen () {
    chrome.runtime.onConnect.addListener((port) => {
      // web pages run our content scripts: they don't get to see this
      if (port.name !== 'log' || !(port.sender?.url || '').startsWith(chrome.runtime.getURL('log/'))) return
      ports.add(port)
      port.onDisconnect.addListener(() => ports.delete(port))
    })
  }
}
