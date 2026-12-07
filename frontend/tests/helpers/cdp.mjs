// 轻量 CDP 浏览器驱动：Node 内置 WebSocket，无外部依赖。
// 供页面全流程 E2E 测试使用；连接已运行的 Chrome/Edge --remote-debugging-port。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function connectCDP(endpoint = '127.0.0.1:9222') {
  const targets = await (await fetch(`http://${endpoint}/json/list`)).json()
  const page = targets.find((t) => t.type === 'page') || await (await fetch(`http://${endpoint}/json/new?about:blank`)).json()
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  let seq = 0
  const pending = new Map()
  const events = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id)
      pending.delete(m.id)
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result)
    } else if (m.method) events.push(m)
  })
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true })
    ws.addEventListener('error', rej, { once: true })
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''))
    return r.result.value
  }
  const goto = async (url, wait = 4000) => {
    await send('Page.navigate', { url })
    await sleep(wait)
  }
  const click = async (text, { exact = false, nth = 0 } = {}) => {
    const r = await ev(`(() => {
      const q = ${JSON.stringify(text)};
      const els = Array.from(document.querySelectorAll('button,a,[role=button],[tabindex]'))
        .filter(e => e.offsetParent !== null && (${exact ? `(e.innerText||'').trim()===q` : `(e.innerText||'').includes(q)`}));
      const el = els[${nth}];
      if (!el) return { ok:false, found:els.length };
      el.scrollIntoView({ block:'center' });
      const b = el.getBoundingClientRect();
      return { ok:true, x:b.left+b.width/2, y:b.top+b.height/2, text:(el.innerText||'').slice(0,60) };
    })()`)
    if (r?.ok) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 })
    }
    return r
  }
  const shot = async (dir, name) => {
    mkdirSync(dir, { recursive: true })
    const r = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(dir, `${name}.png`), Buffer.from(r.data, 'base64'))
  }
  const bodyText = () => ev('document.body.innerText')
  const url = () => ev('location.href')
  const exceptions = () => events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.text)
  return { send, ev, goto, click, shot, bodyText, url, exceptions, close: () => ws.close() }
}

export function shouldRunE2E() {
  return process.env.HUOBAO_E2E === '1'
}
