// Evaluate a JS expression in a Yukino window via WebView2 CDP.
// Usage: node scripts/cdp-eval.mjs pet "expression"
import WebSocket from 'ws'

const PORT = process.env.CDP_PORT || 9222
const kind = process.argv[2] || 'pet'
const expression = process.argv[3] || '1+1'

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
const pages = list.filter((p) => p.type === 'page')
const page = pages.find((p) => p.id) // fallback; we identify by evaluating kind below
let chosen = null
for (const p of pages) {
  const ws = new WebSocket(p.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.once('open', res)
    ws.once('error', rej)
  })
  const result = await new Promise((resolve) => {
    ws.once('message', (raw) => resolve(JSON.parse(raw.toString())))
    ws.send(
      JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression: "document.documentElement.dataset.window", returnByValue: true },
      }),
    )
  })
  if (result.result?.result?.value === kind) {
    chosen = { ws, p }
    break
  }
  ws.close()
}
if (!chosen) {
  console.error('window not found:', kind)
  process.exit(1)
}
const { ws } = chosen
const result = await new Promise((resolve, reject) => {
  ws.once('message', (raw) => {
    const msg = JSON.parse(raw.toString())
    if (msg.error) reject(new Error(msg.error.message))
    else resolve(msg.result)
  })
  ws.send(
    JSON.stringify({
      id: 2,
      method: 'Runtime.evaluate',
      params: { expression, returnByValue: true, awaitPromise: true },
    }),
  )
})
console.log(JSON.stringify(result.result?.value ?? result, null, 1))
ws.close()
void page
