// Verification helper: connects to WebView2's remote debugging port and
// reports DOM/layout/console state for each Yukino window. Not part of the
// shipped app; run with:
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 <exe>
//   node scripts/cdp-probe.mjs
import WebSocket from 'ws'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const PORT = process.env.CDP_PORT || 9222
const OUT_DIR = path.resolve(process.cwd(), 'docs', 'verification')

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const pages = list.filter((p) => p.type === 'page')
  await mkdir(OUT_DIR, { recursive: true })
  console.log(`pages: ${pages.length}`)
  let i = 0
  for (const page of pages) {
    const ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    })
    let seq = 0
    const pending = new Map()
    const logs = []
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString())
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        logs.push(`[console.${msg.params.type}] ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
      } else if (msg.method === 'Runtime.exceptionThrown') {
        logs.push('[exception] ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text))
      }
    })
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++seq
        pending.set(id, { resolve, reject })
        ws.send(JSON.stringify({ id, method, params }))
      })
    await send('Runtime.enable')
    await send('Page.enable')
    await new Promise((r) => setTimeout(r, 1200))
    const evalRes = await send('Runtime.evaluate', {
      expression: `(() => {
        const canvases = [...document.querySelectorAll('canvas')].map(c => ({ w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, style: c.getAttribute('style') || '' }));
        const imgs = [...document.querySelectorAll('img')].map(i => ({ src: i.currentSrc || i.src, nw: i.naturalWidth, nh: i.naturalHeight }));
        return {
          kind: document.documentElement.dataset.window || null,
          title: document.title,
          inner: [window.innerWidth, window.innerHeight],
          dpr: window.devicePixelRatio,
          bodyClass: document.body.className,
          canvases,
          imgs,
          text: (document.body.innerText || '').slice(0, 400),
          html: document.getElementById('root')?.innerHTML.slice(0, 500) || '',
          debug: window.__yukinoDebug || null,
        };
      })()`,
      returnByValue: true,
    })
    const info = evalRes.result.value
    const kind = info.kind || `page-${i}`
    console.log(`\n=== ${kind} (${page.id.slice(0, 8)}) ===`)
    console.log(JSON.stringify({ ...info, html: undefined }, null, 1))
    if (logs.length) console.log('logs:\n' + logs.join('\n'))
    try {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      await writeFile(path.join(OUT_DIR, `cdp-${kind}.png`), Buffer.from(shot.data, 'base64'))
    } catch (err) {
      console.log('screenshot failed:', err.message)
    }
    ws.close()
    i++
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
