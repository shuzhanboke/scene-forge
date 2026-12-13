// 任务执行器：与具体生成模式无关的公共流程。
// 建目录 → 探测 Blender → 交给管线 → 脱敏落盘 → 组装结果 → 写历史 → 清理调度。
import fsp from 'node:fs/promises'
import fs from 'node:fs'
import path from 'node:path'
import { findBlender, blenderVersion } from './blenderRunner.js'
import { getPipeline } from './pipelines/index.js'
import { jobDir, writePublicSpec, writeHistory } from './storage.js'
import { attachScene } from './projects.js'
import { log, scheduleCleanup } from './jobs.js'
import { normalizeMode } from './config.js'

export async function runJob (job, params) {
  try {
    const dir = jobDir(job.id)
    await fsp.mkdir(dir, { recursive: true })

    const paths = {
      dir,
      specPath: path.join(dir, 'spec.json'),
      glbPath: path.join(dir, 'scene.glb'),
      blendPath: path.join(dir, 'scene.blend'),
      statusPath: path.join(dir, 'status.json'),
      scriptPath: path.join(dir, 'scene_script.py'),
      codePath: path.join(dir, 'scene.js')
    }

    const exe = findBlender()
    const blender = { exe, version: exe ? blenderVersion(exe) : null }
    const mode = normalizeMode(params.mode)

    const out = await getPipeline(mode)({
      params,
      job,
      blender,
      paths,
      log: (msg, level) => log(job, msg, level)
    })

    const cleanSpec = await writePublicSpec(job.id, out.spec)
    if (out.code) await fsp.writeFile(paths.codePath, out.code, 'utf8')

    const engine = out.engine
    job.result = {
      id: job.id,
      prompt: params.prompt,
      title: cleanSpec.title || params.prompt.slice(0, 16),
      mode,
      engine,
      projectId: params.projectId || null,
      blenderVersion: engine.startsWith('blender') ? blender.version : null,
      llmDriven: Boolean(out.llm),
      spec: cleanSpec,
      specUrl: `/api/scenes/${job.id}/spec`,
      glbUrl: engine.startsWith('blender') ? `/api/scenes/${job.id}/glb` : null,
      blendUrl: engine === 'blender' && fs.existsSync(paths.blendPath) ? `/api/scenes/${job.id}/blend` : null,
      codeUrl: out.code ? `/api/scenes/${job.id}/code` : null,
      glbSize: out.glbSize || 0
    }

    await writeHistory({
      ...job.result,
      createdAt: new Date().toISOString(),
      style: params.style,
      density: params.density,
      imageName: params.image?.filename || null,
      modelName: params.model?.filename || null,
      // 新生成的场景默认未评价，前端据此显示「待评价」
      feedback: { rating: null, note: '', at: null }
    })

    if (params.projectId) {
      await attachScene(params.projectId, job.id)
      log(job, `已归入项目 ${params.projectId}`)
    }

    job.status = 'done'
    job.stage = '完成'
    log(job, '任务完成', 'ok')
  } catch (err) {
    job.status = 'error'
    job.stage = '失败'
    job.error = err.message
    log(job, `任务失败：${err.message}`, 'error')
  } finally {
    scheduleCleanup(job)
  }
}
