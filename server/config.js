// 全站配置的唯一来源。
// 设计约束：任何模块 import 本文件即视为「配置已就绪」，因此 .env 的加载放在这里，
// 而不是入口文件——否则 ESM 静态提升会让其他模块在 .env 之前读到空值。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const envPath = path.join(ROOT, '.env')
if (fs.existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath)
  } catch (err) {
    console.warn('[config] .env 读取失败：', err.message)
  }
}

const num = (value, fallback) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

// ── 路径 ──
export const DATA_DIR = path.join(ROOT, 'data')
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads')
export const OUTPUT_DIR = path.join(DATA_DIR, 'outputs')
export const HISTORY_DIR = path.join(DATA_DIR, 'history')
export const PROJECT_DIR = path.join(DATA_DIR, 'projects')
export const DIST_DIR = path.join(ROOT, 'dist')
export const QUOTA_PATH = path.join(DATA_DIR, 'quota.json')

// ── 运行环境 ──
export const IS_PROD = process.env.NODE_ENV === 'production'
export const PORT = num(process.env.PORT, 8787)

// ── 上传约束 ──
export const UPLOAD = {
  maxFileSize: 80 * 1024 * 1024,
  maxFiles: 2,
  imageExt: new Set(['.png', '.jpg', '.jpeg', '.webp']),
  modelExt: new Set(['.glb', '.gltf', '.obj', '.fbx'])
}

// ── 公网护栏 ──
// 挂到公网后任何拿到链接的人都能让本机跑 Blender，三层限制缺一不可。
export const LIMITS = {
  maxConcurrent: num(process.env.SCENE_MAX_CONCURRENT, 2),
  cooldownMs: num(process.env.SCENE_COOLDOWN, 30) * 1000,
  dailyQuota: num(process.env.SCENE_DAILY_QUOTA, 80),
  accessPassword: process.env.SCENE_ACCESS_PASSWORD || '',
  accessUser: process.env.SCENE_ACCESS_USER || 'scene'
}

// ── LLM ──
export const LLM = {
  url: process.env.SCENE_LLM_URL || '',
  key: process.env.SCENE_LLM_KEY || '',
  model: process.env.SCENE_LLM_MODEL || 'gpt-4o-mini'
}
export const llmEnabled = () => Boolean(LLM.url && LLM.key)

// ── 任务生命周期 ──
export const BLENDER_TIMEOUT_MS = 180 * 1000
export const JOB_TTL_MS = 30 * 60 * 1000
export const JOB_LOG_LIMIT = 400
export const JOB_MAP_LIMIT = 200
export const HISTORY_LIST_LIMIT = 30
export const PROJECT_LIST_LIMIT = 40
export const PROJECT_SCENE_LIMIT = 200
// 洞察扫描的历史文件上限：避免历史累积到几千条后每次统计都全量读盘
export const INSIGHT_SCAN_LIMIT = 300

// ── 生成模式 ──
export const threeVersion = '0.187.0'

export const MODES = {
  classic: {
    id: 'classic',
    name: '经典 GLB 管线',
    tagline: 'Blender 导出 GLB → three.js 交互',
    detail: '画质上限最高：关键词解析成 spec，Blender 无头渲染导出 GLB，浏览器只负责展示与交互。',
    // 相对权重：经典管线要真跑 Blender，成本最高
    costWeight: 3
  },
  blenderMcp: {
    id: 'blenderMcp',
    name: 'AI 操纵 Blender',
    tagline: 'LLM 写 Blender Python 脚本',
    detail: '让 LLM 直接写 Blender Python 建模脚本，无头执行导出 GLB；没配置 LLM 时用内置模板脚本，仍能演示完整链路。',
    costWeight: 3
  },
  liveThree: {
    id: 'liveThree',
    name: 'AI 直写 three.js',
    tagline: 'LLM 生成自包含场景代码',
    detail: '无需模型文件：LLM 直接写一段 three.js 场景代码，浏览器执行，最适合快速原型与互动网站。',
    costWeight: 1
  }
}

export function normalizeMode (value) {
  return MODES[value] ? value : 'classic'
}

export function modeCost (value) {
  return MODES[normalizeMode(value)].costWeight
}
