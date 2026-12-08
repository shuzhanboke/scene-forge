// 假 LLM 端点（可切换成功 / 失败），用于验证 llmRefine 的两条分支。
// 用法：node scripts/mock-llm.mjs [端口] [--fail]
//   --fail 时所有请求返回 500，用来验证「LLM 挂了自动回退规则引擎」。
// 成功模式：把第一个物体改成金色球体、背景改纯黑，便于肉眼确认精修确实生效。
import http from 'node:http'

const args = process.argv.slice(2)
const failMode = args.includes('--fail')
const port = Number(args.find((a) => /^\d+$/.test(a)) || 9911)

const server = http.createServer((req, res) => {
  if (req.method !== 'POST') {
    res.writeHead(404).end('not found')
    return
  }
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    if (failMode) {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'mock failure' }))
      console.log('[mock-llm] 返回 500（故意失败）')
      return
    }
    let body = {}
    try { body = JSON.parse(raw) } catch { /* ignore */ }
    const userMsg = body.messages?.find((m) => m.role === 'user')?.content || '{}'
    let payload = {}
    try { payload = JSON.parse(userMsg) } catch { /* ignore */ }
    const spec = payload.spec || {}
    const objects = Array.isArray(spec.objects) ? spec.objects.slice() : []
    if (objects[0]) objects[0] = { ...objects[0], type: 'sphere', color: '#ffd700', metallic: 0.9, roughness: 0.15 }
    const out = {
      ...spec,
      objects,
      environment: { ...(spec.environment || {}), background: '#000000' }
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }))
    console.log(`[mock-llm] 已精修：objects=${objects.length}，首个改为金色球`)
  })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[mock-llm] http://127.0.0.1:${port}/v1/chat/completions${failMode ? ' (fail mode)' : ''}`)
})
