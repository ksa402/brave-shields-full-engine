import { localize, send } from '../ui/i18n.js'
import { onConfirm } from './guard.js'
localize()
const raw = new URLSearchParams(location.search).get('url') || ''
const url = /^https?:\/\//i.test(raw) ? raw : 'about:blank'
document.getElementById('url').textContent = url
document.getElementById('back').onclick = () => history.length > 1 ? history.back() : window.close()
onConfirm(document.getElementById('go'), async () => { await send({ type: 'allowHttp', url }); location.replace(url) })
