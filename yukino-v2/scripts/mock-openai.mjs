// Local OpenAI-compatible mock server for end-to-end verification.
// Usage: node scripts/mock-openai.mjs [port]
import http from 'node:http'

const port = Number(process.argv[2] || 18080)

function readBody(req) {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (c) => (data += c))
    req.on('end', () => resolve(data))
  })
}

function sse(res, chunks, finish = 'stop', done = true) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'close' })
  for (const chunk of chunks) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk }, finish_reason: null }] })}\n\n`)
  }
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`)
  if (done) res.write('data: [DONE]\n\n')
  res.end()
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"ok":true}')
    return
  }
  if (req.method !== 'POST' || !req.url?.includes('/chat/completions')) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  const body = JSON.parse((await readBody(req)) || '{}')
  const messages = body.messages || []
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || ''
  const system = messages.find((m) => m.role === 'system')?.content || ''
  const auth = req.headers.authorization || ''

  if (lastUser.includes('ERR401') || auth !== 'Bearer sk-mock-key') {
    res.writeHead(401, { 'Content-Type': 'text/plain' })
    res.end('unauthorized secret-body-should-not-leak')
    return
  }
  if (lastUser.includes('TRUNC')) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' })
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '途中まで' }, finish_reason: null }] })}\n\n`)
    res.end()
    return
  }
  const isTranslate = system.includes('把用户输入翻译') || system.includes('只输出日语译文')
  const reply = isTranslate
    ? ['今日はお疲れさまでした、', '早めに休息してください。']
    : ['こんにちは。', '今日はいい天気ね！', '何か用？']
  if (body.stream === false) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        choices: [{ message: { content: reply.join('') }, finish_reason: 'stop' }],
      }),
    )
    return
  }
  if (lastUser.includes('SLOW')) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'close' })
    const chunks = ['ゆっくり', '話す', 'わ。', 'まだ', '続く', 'のよ。']
    let i = 0
    const timer = setInterval(() => {
      if (i < chunks.length) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i++] }, finish_reason: null }] })}\n\n`)
      } else {
        clearInterval(timer)
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`)
        res.write('data: [DONE]\n\n')
        res.end()
      }
    }, 350)
    req.on('close', () => clearInterval(timer))
    return
  }
  sse(res, reply)
})

server.listen(port, '127.0.0.1', () => {
  console.log(`mock-openai listening on http://127.0.0.1:${port}`)
})
