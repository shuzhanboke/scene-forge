// 能力一：经典 GLB 管线。
// 关键词 → 场景规格 JSON → Blender 无头建模 → 导出 GLB。
import { buildSpec, llmRefine } from '../sceneSpec.js'
import { runBlender } from '../blenderRunner.js'
import { LLM } from '../config.js'
import { writeSpec } from '../storage.js'

export async function runClassic ({ params, job, blender, log, paths }) {
  job.stage = '解析提示词'
  log('开始解析提示词并生成场景规格')

  let spec = buildSpec(params)
  spec = await llmRefine(spec, LLM)
  const llm = spec.__llmRefined === true
  delete spec.__llmRefined

  log(`场景规格完成：${spec.objects.length} 个物体，风格 ${spec.style}`)
  if (spec.image) spec.image.path = params.image?.path || null
  if (spec.model) spec.model.path = params.model?.path || null
  await writeSpec(job.id, spec)

  if (!blender.exe) {
    log('未找到 Blender，使用浏览器程序化渲染', 'error')
    return { engine: 'procedural', spec, glbSize: 0, code: null, llm }
  }

  job.stage = 'Blender 建模'
  log(`调用 Blender ${blender.version || ''} 建模中…`, 'ok')
  const run = await runBlender({
    exe: blender.exe,
    specPath: paths.specPath,
    glbPath: paths.glbPath,
    blendPath: paths.blendPath,
    statusPath: paths.statusPath,
    onLog: (entry) => log(entry.msg.replace(/^\[blender:(out|err)\]\s*/, ''), entry.level)
  })

  if (run.ok) {
    log(`GLB 导出成功：${(run.glbSize / 1024).toFixed(0)} KB`, 'ok')
    return { engine: 'blender', spec, glbSize: run.glbSize, code: null, llm }
  }

  log(`Blender 生成失败，降级为浏览器程序化渲染：${run.error}`, 'error')
  return { engine: 'procedural', spec, glbSize: 0, code: null, llm }
}
