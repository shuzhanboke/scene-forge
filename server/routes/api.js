// API 路由。只做协议转换与参数校验，业务逻辑全部下沉到 runner / pipelines / storage。
import express from 'express'
import multer from 'multer'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { UPLOAD_DIR, UPLOAD, LIMITS, MODES, threeVersion, llmEnabled } from '../config.js'
import { basicAuth, guardGenerate, noteAccepted, releaseSlot, snapshot } from '../guard.js'
import { createJob, createJobId, getJob, log } from '../jobs.js'
import { runJob } from '../runner.js'
import { listHistory, readHistory, jobFile, isValidId } from '../storage.js'
import { findBlender, blenderVersion } from '../blenderRunner.js'
import {
  listProjects, readProject, createProject, updateProject, deleteProject
} from '../projects.js'
import { buildInsights, normalizeFeedback, writeFeedback } from '../insights.js'

const safeExt = (name) => {
  const ext = path.extname(name || '').toLowerCase()
  return /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : ''
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${randomUUID()}${safeExt(file.originalname)}`)
})

const upload = multer({
  storage,
  limits: { fileSize: UPLOAD.maxFileSize, files: UPLOAD.maxFiles },
  fileFilter: (_req, file, cb) => {
    const ext = safeExt(file.originalname)
    const ok = file.fieldname === 'image' ? UPLOAD.imageExt.has(ext) : UPLOAD.modelExt.has(ext)
    cb(ok ? null : new Error(`不支持的文件类型: ${file.originalname}`), ok)
  }
})

function assetMeta (file, prefix) {
  if (!file) return null
  return {
    filename: file.originalname,
    url: `/api/assets/${file.filename}`,
    path: path.join(UPLOAD_DIR, file.filename),
    prefix
  }
}

/**
 * 把项目里保存的素材记录还原成可用的 asset meta。
 * 项目只存 url + 原名（不存本机绝对路径），因此这里按 url 里的文件名回查磁盘；
 * 文件已被清理时返回 null，由调用方回退到「无素材」。
 */
function assetFromRecord (record, prefix) {
  if (!record?.url) return null
  const name = path.basename(String(record.url))
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) return null
  const diskPath = path.join(UPLOAD_DIR, name)
  if (!fs.existsSync(diskPath)) return null
  return { filename: record.filename || name, url: `/api/assets/${name}`, path: diskPath, prefix }
}

// 可下载的产物：文件名 → [磁盘文件名, MIME]
const FILE_MAP = {
  glb: ['scene.glb', 'model/gltf-binary'],
  blend: ['scene.blend', 'application/octet-stream'],
  spec: ['spec.public.json', 'application/json'],
  code: ['scene.js', 'text/javascript; charset=utf-8']
}

export function createApiRouter () {
  const router = express.Router()

  router.use('/assets', express.static(UPLOAD_DIR, { fallthrough: false, index: false }))

  router.get('/health', (_req, res) => {
    const exe = findBlender()
    res.json({
      ok: true,
      blenderAvailable: Boolean(exe),
      blenderPath: exe,
      blenderVersion: exe ? blenderVersion(exe) : null,
      blenderReason: exe ? null : '未找到 blender.exe，可按 README 将便携版放入 blender/ 目录',
      llmConfigured: llmEnabled(),
      modes: Object.values(MODES),
      threeVersion,
      guarded: Boolean(LIMITS.accessPassword),
      limits: snapshot()
    })
  })

  router.post('/generate', basicAuth, (req, res) => {
    const blocked = guardGenerate(req)
    if (blocked) return res.status(blocked.code).json({ error: blocked.error })

    upload.fields([{ name: 'image', maxCount: 1 }, { name: 'model', maxCount: 1 }])(req, res, async (err) => {
      if (err) return res.status(400).json({ error: err.message })

      const prompt = String(req.body?.prompt || '').trim()
      if (!prompt) return res.status(400).json({ error: '提示词不能为空' })
      if (prompt.length > 2000) return res.status(400).json({ error: '提示词不能超过 2000 字符' })

      // 项目是可选的：带上则继承共享风格/密度/色板/参考素材，不带则完全按本次参数生成
      const projectId = String(req.body?.projectId || '').trim()
      let project = null
      if (projectId) {
        project = await readProject(projectId)
        if (!project) return res.status(400).json({ error: '项目不存在或已删除' })
      }

      const id = createJobId()
      const job = createJob(id)
      const params = {
        prompt,
        style: String(req.body?.style || project?.style || 'cinematic'),
        density: String(req.body?.density || project?.density || 'balanced'),
        mode: String(req.body?.mode || 'classic'),
        projectId: project?.id || null,
        palette: project?.palette?.length >= 3 ? project.palette : undefined,
        // 本次上传优先；没上传则复用项目里的共享素材
        image: assetMeta(req.files?.image?.[0], 'image') || assetFromRecord(project?.refImage, 'image'),
        model: assetMeta(req.files?.model?.[0], 'model') || assetFromRecord(project?.refModel, 'model')
      }

      // 计数只在真正开始跑时加，被上面挡掉的请求不占配额
      noteAccepted(req, params.mode)
      log(job, `任务已创建 ${id}`)
      if (project) log(job, `继承项目「${project.name}」的共享风格与素材`)
      res.json({ jobId: id })

      setImmediate(() => {
        runJob(job, params).finally(releaseSlot)
      })
    })
  })

  router.get('/jobs/:id', (req, res) => {
    const job = getJob(req.params.id)
    if (!job) return res.status(404).json({ error: '任务不存在或已过期' })
    res.json({
      id: job.id,
      status: job.status,
      stage: job.stage,
      logs: job.logs,
      error: job.error,
      result: job.result
    })
  })

  router.get('/scenes', async (req, res) => {
    try {
      const projectFilter = String(req.query.project || '').trim()
      // 带项目过滤时要多读一些，否则最近 30 条里可能一条都不属于该项目
      const records = await listHistory(projectFilter ? 200 : undefined)
      const scoped = projectFilter ? records.filter((r) => r.projectId === projectFilter) : records
      res.json({
        count: scoped.length,
        scenes: scoped.slice(0, 30).map((r) => ({
          id: r.id,
          createdAt: r.createdAt,
          prompt: r.prompt,
          engine: r.engine,
          mode: r.mode,
          style: r.style,
          density: r.density,
          projectId: r.projectId || null,
          rating: r.feedback?.rating || null,
          objectCount: r.spec?.objects?.length || 0,
          imageName: r.imageName,
          modelName: r.modelName
        }))
      })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })

  // ── 项目 ──
  router.get('/projects', async (_req, res) => {
    try {
      const projects = await listProjects()
      res.json({
        count: projects.length,
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          style: p.style,
          density: p.density,
          palette: p.palette || [],
          notes: p.notes || '',
          refImage: p.refImage || null,
          refModel: p.refModel || null,
          sceneCount: (p.sceneIds || []).length,
          updatedAt: p.updatedAt
        }))
      })
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })

  router.post('/projects', async (req, res) => {
    try {
      const project = await createProject(req.body || {})
      res.status(201).json(project)
    } catch (err) {
      res.status(400).json({ error: err.message })
    }
  })

  router.get('/projects/:id', async (req, res) => {
    const project = await readProject(req.params.id)
    if (!project) return res.status(404).json({ error: '项目不存在' })
    res.json(project)
  })

  router.patch('/projects/:id', async (req, res) => {
    try {
      const project = await updateProject(req.params.id, req.body || {})
      if (!project) return res.status(404).json({ error: '项目不存在' })
      res.json(project)
    } catch (err) {
      res.status(400).json({ error: err.message })
    }
  })

  router.delete('/projects/:id', async (req, res) => {
    const ok = await deleteProject(req.params.id)
    if (!ok) return res.status(404).json({ error: '项目不存在' })
    res.json({ ok: true })
  })

  // ── 反馈 ──
  router.post('/scenes/:id/feedback', async (req, res) => {
    const record = await writeFeedback(req.params.id, normalizeFeedback(req.body || {}))
    if (!record) return res.status(404).json({ error: '场景不存在' })
    res.json({ id: record.id, feedback: record.feedback })
  })

  // ── 洞察 ──
  router.get('/insights', async (_req, res) => {
    try {
      res.json(await buildInsights())
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })

  router.get('/scenes/:id/result', async (req, res) => {
    const record = await readHistory(req.params.id)
    if (!record) return res.status(404).json({ error: '场景不存在' })
    res.json(record)
  })

  router.get('/scenes/:id/:file', (req, res) => {
    const { id, file } = req.params
    if (!isValidId(id)) return res.status(400).send('bad id')
    const entry = FILE_MAP[file]
    if (!entry) return res.status(404).send('not found')
    const target = jobFile(id, entry[0])
    if (!fs.existsSync(target)) return res.status(404).send('not found')
    res.type(entry[1]).sendFile(target)
  })

  return router
}
