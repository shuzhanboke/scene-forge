// 能力二：AI 操纵 Blender。
// LLM 直接写 Blender Python 建模脚本 → 无头执行 → 导出 GLB。
// 与经典管线的区别：经典是「关键词 → JSON spec → 固定生成器」，本模式是「LLM → 任意建模代码」。
import fsp from 'node:fs/promises'
import { buildSpec } from '../sceneSpec.js'
import { buildBlenderScript } from '../blenderScript.js'
import { runBlender } from '../blenderRunner.js'
import { writeSpec } from '../storage.js'

export async function runBlenderMcp ({ params, job, blender, log, paths }) {
  job.stage = 'AI 编写 Blender 脚本'
  log('LLM 编写 Blender Python 建模脚本…', 'ok')

  const built = await buildBlenderScript(params)
  await fsp.writeFile(paths.scriptPath, built.code, 'utf8')

  // spec 在本模式下只用于标题与结构展示，不参与几何生成
  const spec = buildSpec(params)
  spec.title = built.title
  if (spec.image) spec.image.path = params.image?.path || null
  if (spec.model) spec.model.path = params.model?.path || null
  await writeSpec(job.id, spec)

  if (!blender.exe) {
    log('未找到 Blender，降级为浏览器程序化渲染', 'error')
    return { engine: 'procedural', spec, glbSize: 0, code: null, llm: built.llm }
  }

  job.stage = '执行 Blender 脚本'
  log(`用 Blender ${blender.version || ''} 执行建模脚本…`, 'ok')
  const run = await runBlender({
    exe: blender.exe,
    scriptPath: paths.scriptPath,
    glbPath: paths.glbPath,
    statusPath: paths.statusPath,
    onLog: (entry) => log(entry.msg.replace(/^\[blender:(out|err)\]\s*/, ''), entry.level)
  })

  if (run.ok) {
    log(`GLB 导出成功：${(run.glbSize / 1024).toFixed(0)} KB`, 'ok')
    return { engine: 'blender-script', spec, glbSize: run.glbSize, code: null, llm: built.llm }
  }

  log(`脚本执行失败，降级为程序化场景：${run.error}`, 'error')
  return { engine: 'procedural', spec, glbSize: 0, code: null, llm: built.llm }
}
