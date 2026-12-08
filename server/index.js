import express from 'express'
import multer from 'multer'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { buildSpec, llmRefine } from './sceneSpec.js'
import { findBlender, blenderVersion, runBlender } from './blenderRunner.js'
import { MODES, normalizeMode, threeVersion } from './config.js'
import { buildBlenderScript } from './blenderScript.js'
import { buildThreeCode } from './liveThree.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// 可选：项目根目录的 .env（Node 22+ 自带 loadEnvFile，不引第三方依赖）。
// 已存在的真实环境变量优先，.env 只做补充，方便把 SCENE_LLM_* 这类配置写在本地。
const envPath = path.join(root, '.env')
if (fs.existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath)
    console.log('[scene-forge] 已载入 .env')
  } catch (err) {
    console.warn('[scene-forge] .env 读取失败：', err.message)
  }
}

const dataDir = path.join(root, 'data')
const uploadDir = path.join(dataDir, 'uploads')
const outputDir = path.join(dataDir, 'outputs')
const historyDir = path.join(dataDir, 'history')
const distDir = path.join(root, 'dist')
const isProd = process.env.NODE_ENV === 'production'

for (const dir of [uploadDir, outputDir, historyDir, distDir]) fs.mkdirSync(dir, { recursive: true })

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const MODEL_EXT = new Set(['.glb', '.gltf', '.obj', '.fbx'])
const safeExt = (name) => {
  const ext = path.extname(name || '').toLowerCase()
  return /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : ''
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${randomUUID()}${safeExt(file.originalname)}`)
})
const upload = multer({
  storage,
  limits: { fileSize: 80 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const ext = safeExt(file.originalname)
    const ok = file.fieldname === 'image' ? IMAGE_EXT.has(ext) : MODEL_EXT.has(ext)
    cb(ok ? null : new Error(`不支持的文件类型: ${file.originalname}`), ok)
  }
})

const jobs = new Map()
const SILENT_TIMER = 30 * 60 * 1000

// ── 公网护栏 ──
// 挂到公网后（scene.shuzhan.one），任何人都能让本机跑 Blender。
// 不做限制的话，一次脚本请求就能把机器排满。这里做三件事：
//   1. 并发上限：同时最多 SCENE_MAX_CONCURRENT 个任务，超出直接 429；
//   2. 单 IP 冷却：同一 IP 两次生成至少间隔 SCENE_COOLDOWN 秒；
//   3. 每日配额：全站每天最多 SCENE_DAILY_QUOTA 次，跨重启用文件计数。
// 另可选开启 HTTP Basic 鉴权（SCENE_ACCESS_PASSWORD），不配则公开可访问。
const MAX_CONCURRENT = Number(process.env.SCENE_MAX_CONCURRENT || 2)
const COOLDOWN_MS = Number(process.env.SCENE_COOLDOWN || 30) * 1000
const DAILY_QUOTA = Number(process.env.SCENE_DAILY_QUOTA || 80)
const quotaPath = path.join(dataDir, 'quota.json')

const ipLastSeen = new Map()
let runningCount = 0

function todayKey () {
  return new Date().toISOString().slice(0, 10)
}

function readQuota () {
  try {
    const raw = JSON.parse(fs.readFileSync(quotaPath, 'utf8'))
    if (raw.day === todayKey()) return raw
  } catch { /* 文件不存在或损坏，按新的一天算 */ }
  return { day: todayKey(), used: 0 }
}

function bumpQuota () {
  const q = readQuota()
  q.used += 1
  try { fs.writeFileSync(quotaPath, JSON.stringify(q), 'utf8') } catch { /* 写不进去也不阻塞任务 */ }
  return q
}

/** 取真实客户端 IP：走 Cloudflare 隧道时是 cf-connecting-ip，直连时是 socket 地址 */
function clientIp (req) {
  const cf = req.headers['cf-connecting-ip']
  if (typeof cf === 'string' && cf) return cf
  const xff = req.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff) return xff.split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}

/** 可选 Basic 鉴权；没配 SCENE_ACCESS_PASSWORD 就完全跳过 */
function basicAuth (req, res, next) {
  const password = process.env.SCENE_ACCESS_PASSWORD
  if (!password) return next()
  const user = process.env.SCENE_ACCESS_USER || 'scene'
  const header = req.headers.authorization || ''
  if (header.startsWith('Basic ')) {
    const [u, p] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':')
    if (u === user && p === password) return next()
  }
  res.set('WWW-Authenticate', 'Basic realm="scene-forge", charset="UTF-8"')
  return res.status(401).send('需要访问口令')
}

/** 生成前的准入检查，返回错误文案或 null */
function guardGenerate (req) {
  if (runningCount >= MAX_CONCURRENT) {
    return { code: 429, error: `本机同时只跑 ${MAX_CONCURRENT} 个任务，稍后再试` }
  }
  const ip = clientIp(req)
  const last = ipLastSeen.get(ip) || 0
  const wait = COOLDOWN_MS - (Date.now() - last)
  if (wait > 0) {
    return { code: 429, error: `同一来源每 ${Math.round(COOLDOWN_MS / 1000)} 秒只能生成一次，请等 ${Math.ceil(wait / 1000)} 秒` }
  }
  const quota = readQuota()
  if (quota.used >= DAILY_QUOTA) {
    return { code: 429, error: '今天的生成配额已用完，明天再来' }
  }
  return null
}

function jobLog (job, msg, level = '') {
  job.logs.push({ msg, level })
  if (job.logs.length > 400) job.logs.shift()
}

function assetMeta (file, prefix) {
  if (!file) return null
  return {
    filename: file.originalname,
    url: `/api/assets/${file.filename}`,
    path: path.join(uploadDir, file.filename),
    prefix
  }
}

async function processJob (job, params) {
  try {
    const jobDir = path.join(outputDir, job.id)
    await fsp.mkdir(jobDir, { recursive: true })
    const mode = normalizeMode(params.mode)
    const specPath = path.join(jobDir, 'spec.json')
    const glbPath = path.join(jobDir, 'scene.glb')
    const blendPath = path.join(jobDir, 'scene.blend')
    const statusPath = path.join(jobDir, 'status.json')
    const blenderExe = findBlender()
    const version = blenderVersion(blenderExe)

    // 三种能力共用的结果骨架
    let engine = 'procedural'
    let glbSize = 0
    let spec = null
    let codeAsset = null // mode=liveThree：交给浏览器的 three.js 代码
    const generatedBy = { llm: false }

    if (mode === 'liveThree') {
      // ── 能力三：AI 直写 three.js（无需模型文件，浏览器执行）──
      job.stage = '生成 three.js 代码'
      jobLog(job, 'LLM 直接编写 three.js 场景代码…', 'ok')
      const built = await buildThreeCode(params)
      codeAsset = built.code
      generatedBy.llm = built.llm
      engine = 'live-three'
      spec = buildSpec(params) // 仅用于元数据 / 标题展示，不参与几何生成
      spec.title = built.title
      jobLog(job, `场景代码已生成（${built.code.length} 字符${built.llm ? '，LLM 驱动' : '，内置模板'}）`, 'ok')
    } else {
      // ── 能力一 classic / 能力二 blenderMcp：都产出 GLB ──
      if (mode === 'blenderMcp') {
        job.stage = 'AI 编写 Blender 脚本'
        jobLog(job, 'LLM 编写 Blender Python 建模脚本…', 'ok')
        const built = await buildBlenderScript(params)
        generatedBy.llm = built.llm
        const scriptPath = path.join(jobDir, 'scene_script.py')
        await fsp.writeFile(scriptPath, built.code, 'utf8')
        spec = buildSpec(params)
        spec.title = built.title
        if (spec.image) spec.image.path = params.image?.path || null
        if (spec.model) spec.model.path = params.model?.path || null
        await fsp.writeFile(specPath, JSON.stringify(spec, null, 2), 'utf8')

        if (blenderExe) {
          job.stage = '执行 Blender 脚本'
          jobLog(job, `用 Blender ${version || ''} 执行建模脚本…`, 'ok')
          const run = await runBlender({
            exe: blenderExe, scriptPath, glbPath, statusPath,
            onLog: (entry) => jobLog(job, entry.msg.replace(/^\[blender:(out|err)\]\s*/, ''), entry.level)
          })
          if (run.ok) {
            engine = 'blender-script'
            glbSize = run.glbSize
            jobLog(job, `GLB 导出成功：${(glbSize / 1024).toFixed(0)} KB`, 'ok')
          } else {
            jobLog(job, `脚本执行失败，降级为程序化场景：${run.error}`, 'error')
            engine = 'procedural'
          }
        } else {
          jobLog(job, '未找到 Blender，降级为浏览器程序化渲染', 'error')
          engine = 'procedural'
        }
      } else {
        // 能力一：经典管线（关键词 → spec → 固定生成器）
        job.stage = '解析提示词'
        jobLog(job, '开始解析提示词并生成场景规格')
        spec = buildSpec(params)
        spec = await llmRefine(spec, {
          url: process.env.SCENE_LLM_URL,
          key: process.env.SCENE_LLM_KEY,
          model: process.env.SCENE_LLM_MODEL
        })
        generatedBy.llm = spec.__llmRefined === true
        delete spec.__llmRefined
        jobLog(job, `场景规格完成：${spec.objects.length} 个物体，风格 ${spec.style}`)
        if (spec.image) spec.image.path = params.image?.path || null
        if (spec.model) spec.model.path = params.model?.path || null
        await fsp.writeFile(specPath, JSON.stringify(spec, null, 2), 'utf8')

        if (blenderExe) {
          job.stage = 'Blender 建模'
          jobLog(job, `调用 Blender ${version || ''} 建模中…`, 'ok')
          const run = await runBlender({
            exe: blenderExe, specPath, glbPath, blendPath, statusPath,
            onLog: (entry) => jobLog(job, entry.msg.replace(/^\[blender:(out|err)\]\s*/, ''), entry.level)
          })
          if (run.ok) {
            engine = 'blender'
            glbSize = run.glbSize
            jobLog(job, `GLB 导出成功：${(glbSize / 1024).toFixed(0)} KB`, 'ok')
          } else {
            jobLog(job, `Blender 生成失败，降级为浏览器程序化渲染：${run.error}`, 'error')
            engine = 'procedural'
          }
        } else {
          jobLog(job, '未找到 Blender，使用浏览器程序化渲染', 'error')
          engine = 'procedural'
        }
      }

    }

    const cleanSpec = JSON.parse(JSON.stringify(spec || {}))
    delete cleanSpec.image?.path
    delete cleanSpec.model?.path
    await fsp.writeFile(path.join(jobDir, 'spec.public.json'), JSON.stringify(cleanSpec, null, 2), 'utf8')

    job.result = {
      id: job.id,
      prompt: params.prompt,
      title: cleanSpec.title || params.prompt.slice(0, 16),
      mode,
      engine,
      blenderVersion: engine.startsWith('blender') ? version : null,
      llmDriven: generatedBy.llm,
      spec: cleanSpec,
      specUrl: `/api/scenes/${job.id}/spec`,
      glbUrl: engine.startsWith('blender') ? `/api/scenes/${job.id}/glb` : null,
      blendUrl: engine === 'blender' && fs.existsSync(blendPath) ? `/api/scenes/${job.id}/blend` : null,
      codeUrl: codeAsset ? `/api/scenes/${job.id}/code` : null,
      glbSize
    }

    const record = {
      ...job.result,
      createdAt: new Date().toISOString(),
      style: params.style,
      density: params.density,
      imageName: params.image?.filename || null,
      modelName: params.model?.filename || null
    }
    await fsp.writeFile(path.join(historyDir, `${job.id}.json`), JSON.stringify(record, null, 2), 'utf8')
    if (codeAsset) await fsp.writeFile(path.join(jobDir, 'scene.js'), codeAsset, 'utf8')

    job.status = 'done'
    job.stage = '完成'
    jobLog(job, '任务完成', 'ok')

    setTimeout(() => jobs.delete(job.id), SILENT_TIMER).unref()
  } catch (err) {
    job.status = 'error'
    job.stage = '失败'
    job.error = err.message
    jobLog(job, `任务失败：${err.message}`, 'error')
    setTimeout(() => jobs.delete(job.id), SILENT_TIMER).unref()
  }
}

const app = express()
app.disable('x-powered-by')
app.use('/api/assets', express.static(uploadDir, { fallthrough: false, index: false }))

app.get('/api/health', (_req, res) => {
  const exe = findBlender()
  const quota = readQuota()
  res.json({
    ok: true,
    blenderAvailable: Boolean(exe),
    blenderPath: exe,
    blenderVersion: exe ? blenderVersion(exe) : null,
    blenderReason: exe ? null : '未找到 blender.exe，可按 README 将便携版放入 blender/ 目录',
    llmConfigured: Boolean(process.env.SCENE_LLM_URL && process.env.SCENE_LLM_KEY),
    modes: Object.values(MODES),
    threeVersion,
    guarded: Boolean(process.env.SCENE_ACCESS_PASSWORD),
    limits: {
      maxConcurrent: MAX_CONCURRENT,
      cooldownSeconds: Math.round(COOLDOWN_MS / 1000),
      dailyQuota: DAILY_QUOTA,
      usedToday: quota.used
    }
  })
})

app.post('/api/generate', basicAuth, (req, res) => {
  const blocked = guardGenerate(req)
  if (blocked) return res.status(blocked.code).json({ error: blocked.error })

  upload.fields([{ name: 'image', maxCount: 1 }, { name: 'model', maxCount: 1 }])(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message })
    const prompt = String(req.body?.prompt || '').trim()
    if (!prompt) return res.status(400).json({ error: '提示词不能为空' })
    if (prompt.length > 2000) return res.status(400).json({ error: '提示词不能超过 2000 字符' })

    const id = `${Date.now()}-${randomUUID().slice(0, 8)}`
    const job = {
      id,
      status: 'running',
      stage: '排队中',
      logs: [],
      result: null,
      error: null
    }
    jobs.set(id, job)

    // 计数只在真正开始跑时加，被上面挡掉的请求不占配额
    ipLastSeen.set(clientIp(req), Date.now())
    bumpQuota()
    runningCount += 1

    const params = {
      prompt,
      style: String(req.body?.style || 'cinematic'),
      density: String(req.body?.density || 'balanced'),
      mode: String(req.body?.mode || 'classic'),
      image: assetMeta(req.files?.image?.[0], 'image'),
      model: assetMeta(req.files?.model?.[0], 'model')
    }
    jobLog(job, `任务已创建 ${id}`)
    res.json({ jobId: id })

    setImmediate(() => {
      processJob(job, params).finally(() => {
        runningCount = Math.max(0, runningCount - 1)
      })
    })
  })
})

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id)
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

async function readHistoryRecord (id) {
  if (!/^[a-zA-Z0-9-]+$/.test(id)) return null
  try {
    return JSON.parse(await fsp.readFile(path.join(historyDir, `${id}.json`), 'utf8'))
  } catch {
    return null
  }
}

app.get('/api/scenes', async (_req, res) => {
  try {
    const files = await fsp.readdir(historyDir)
    const records = await Promise.all(files.filter((f) => f.endsWith('.json')).map((f) => readHistoryRecord(f.slice(0, -5))))
    const list = records.filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 30)
    res.json({ count: list.length, scenes: list.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      prompt: r.prompt,
      engine: r.engine,
      mode: r.mode,
      style: r.style,
      density: r.density,
      objectCount: r.spec?.objects?.length || 0,
      imageName: r.imageName,
      modelName: r.modelName
    })) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/scenes/:id/result', async (req, res) => {
  const record = await readHistoryRecord(req.params.id)
  if (!record) return res.status(404).json({ error: '场景不存在' })
  res.json(record)
})

app.get('/api/scenes/:id/:file', (req, res) => {
  const { id, file } = req.params
  if (!/^[a-zA-Z0-9-]+$/.test(id)) return res.status(400).send('bad id')
  const map = {
    glb: ['scene.glb', 'model/gltf-binary'],
    blend: ['scene.blend', 'application/octet-stream'],
    spec: ['spec.public.json', 'application/json'],
    code: ['scene.js', 'text/javascript; charset=utf-8']
  }
  const entry = map[file]
  if (!entry) return res.status(404).send('not found')
  const target = path.join(outputDir, id, entry[0])
  if (!fs.existsSync(target)) return res.status(404).send('not found')
  res.type(entry[1]).sendFile(target)
})

if (isProd) {
  app.use(express.static(distDir, { index: false }))
  app.use((req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'not found' })
    res.sendFile(path.join(distDir, 'index.html'))
  })
} else {
  const { createServer } = await import('vite')
  const vite = await createServer({
    root,
    server: { middlewareMode: true },
    appType: 'custom'
  })
  app.use(vite.middlewares)
  app.use(async (req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next()
    try {
      const htmlPath = path.join(root, 'index.html')
      let html = await fsp.readFile(htmlPath, 'utf8')
      html = await vite.transformIndexHtml(req.originalUrl, html)
      res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html)
    } catch (err) {
      vite.ssrFixStacktrace(err)
      next(err)
    }
  })
}

const port = Number(process.env.PORT || 8787)
app.listen(port, () => {
  console.log(`[scene-forge] http://localhost:${port}`)
  console.log(`[scene-forge] blender: ${findBlender() || 'not found (程序化降级)'}`)
})
