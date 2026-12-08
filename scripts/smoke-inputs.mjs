// 端到端冒烟（素材版）：同时提交图片参考 + 3D 模型 + 提示词，验证三条输入链路。
// 用法：node scripts/smoke-inputs.mjs <图片路径> <模型路径> ["提示词"]
//   环境变量 SF_BASE 可指向别的服务实例（默认 http://127.0.0.1:8787）
import fs from 'node:fs/promises'
import path from 'node:path'

const BASE = process.env.SF_BASE || 'http://127.0.0.1:8787'
const [imagePath, modelPath] = process.argv.slice(2)
const prompt = process.argv[4] || '一个钢铁小屋，金属外墙，人字屋顶，工业风，冷灰色调，地面贴图'

if (!imagePath || !modelPath) {
  console.error('用法：node scripts/smoke-inputs.mjs <图片路径> <模型路径> ["提示词"]')
  process.exit(2)
}

const fd = new FormData()
fd.set('prompt', prompt)
fd.set('style', 'cinematic')
fd.set('density', 'balanced')
for (const [field, file] of [['image', imagePath], ['model', modelPath]]) {
  const buf = await fs.readFile(file)
  fd.set(field, new Blob([buf]), path.basename(file))
}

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
    if (s.result) {
      const { spec, ...rest } = s.result
      console.log('result =', JSON.stringify(rest))
      console.log('spec.image =', JSON.stringify(spec?.image))
      console.log('spec.model =', JSON.stringify(spec?.model))
      console.log('objects =', spec?.objects?.length)
    }
    console.log('total =', ((Date.now() - t0) / 1000).toFixed(1) + 's')
    process.exit(s.status === 'done' ? 0 : 1)
  }
  if (Date.now() - t0 > 300000) {
    console.log('TIMEOUT')
    process.exit(1)
  }
}
