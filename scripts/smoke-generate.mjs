// 端到端冒烟：提交一次生成任务并轮询到结束。
// 用法：node scripts/smoke-generate.mjs "提示词" [style] [density]
//   环境变量 SF_BASE 可指向别的服务实例（默认 http://127.0.0.1:8787）
const BASE = process.env.SF_BASE || 'http://127.0.0.1:8787'
const prompt = process.argv[2] || '一个钢铁小屋，金属外墙，人字屋顶，工业风，冷灰色调'
const style = process.argv[3] || 'cinematic'
const density = process.argv[4] || 'balanced'

const fd = new FormData()
fd.set('prompt', prompt)
fd.set('style', style)
fd.set('density', density)

const t0 = Date.now()
const r = await fetch(`${BASE}/api/generate`, { method: 'POST', body: fd })
const j = await r.json()
console.log('create ->', r.status, JSON.stringify(j))
if (!j.jobId) process.exit(1)

let last = ''
for (;;) {
  await new Promise((res) => setTimeout(res, 700))
  const s = await fetch(`${BASE}/api/jobs/${j.jobId}`).then((x) => x.json())
  const line = `${s.status} | ${s.stage}`
  if (line !== last) {
    console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${line}`)
    last = line
  }
  if (s.status !== 'running') {
    console.log('final status =', s.status, 'error =', s.error)
    if (s.result) console.log('result =', JSON.stringify(s.result).slice(0, 600))
    console.log('total =', ((Date.now() - t0) / 1000).toFixed(1) + 's')
    process.exit(s.status === 'done' ? 0 : 1)
  }
  if (Date.now() - t0 > 300000) {
    console.log('TIMEOUT')
    process.exit(1)
  }
}
