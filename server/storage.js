// 仓储层：所有落盘读写都收敛在这里，路由与管线不直接碰 fs。
import fsp from 'node:fs/promises'
import fs from 'node:fs'
import path from 'node:path'
import {
  DATA_DIR, UPLOAD_DIR, OUTPUT_DIR, HISTORY_DIR, PROJECT_DIR, DIST_DIR, QUOTA_PATH,
  HISTORY_LIST_LIMIT
} from './config.js'

export async function ensureDirs () {
  for (const dir of [DATA_DIR, UPLOAD_DIR, OUTPUT_DIR, HISTORY_DIR, PROJECT_DIR, DIST_DIR]) {
    await fsp.mkdir(dir, { recursive: true })
  }
}

// ── 路径 ──
export const jobDir = (id) => path.join(OUTPUT_DIR, id)
export const jobFile = (id, name) => path.join(OUTPUT_DIR, id, name)
export const historyFile = (id) => path.join(HISTORY_DIR, `${id}.json`)
export const projectFile = (id) => path.join(PROJECT_DIR, `${id}.json`)

/** 只允许时间戳-uuid 形态的 id，挡住路径穿越。 */
export const isValidId = (id) => typeof id === 'string' && /^[a-zA-Z0-9-]+$/.test(id)

// ── JSON 读写 ──
export async function writeJSON (file, data) {
  await fsp.writeFile(file, JSON.stringify(data, null, 2), 'utf8')
}

export async function readJSON (file, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

// ── 场景规格 ──
/** 内部 spec 含本机绝对路径，仅给 Blender 用，绝不返回给前端。 */
export async function writeSpec (id, spec) {
  await writeJSON(jobFile(id, 'spec.json'), spec)
}

/** 脱敏副本：去掉 image.path / model.path，供前端与下载。 */
export async function writePublicSpec (id, spec) {
  const clean = JSON.parse(JSON.stringify(spec || {}))
  delete clean.image?.path
  delete clean.model?.path
  await writeJSON(jobFile(id, 'spec.public.json'), clean)
  return clean
}

// ── 历史 ──
export async function writeHistory (record) {
  await writeJSON(historyFile(record.id), record)
}

export function readHistory (id) {
  if (!isValidId(id)) return Promise.resolve(null)
  return readJSON(historyFile(id))
}

/**
 * 列表只取最近 N 条。
 * 文件名是 `<毫秒时间戳>-<uuid>.json`，字典序即时间序，因此先排序再读取，
 * 避免为了取 30 条而把上千个 JSON 全读进内存。
 */
export async function listHistory (limit = HISTORY_LIST_LIMIT) {
  let files
  try {
    files = await fsp.readdir(HISTORY_DIR)
  } catch {
    return []
  }
  const ids = files
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .sort()
    .reverse()
    .slice(0, limit)
  const records = await Promise.all(ids.map(readHistory))
  return records.filter(Boolean)
}

// ── 配额 ──
const todayKey = () => new Date().toISOString().slice(0, 10)

export function readQuota () {
  try {
    const raw = JSON.parse(fs.readFileSync(QUOTA_PATH, 'utf8'))
    if (raw.day === todayKey()) return raw
  } catch { /* 文件不存在或损坏，按新的一天算 */ }
  return { day: todayKey(), used: 0 }
}

/** 配额按模式成本加权：真跑 Blender 的模式消耗更多额度。 */
export function bumpQuota (weight = 1) {
  const q = readQuota()
  q.used += Math.max(1, weight)
  try {
    fs.writeFileSync(QUOTA_PATH, JSON.stringify(q), 'utf8')
  } catch { /* 写不进去也不阻塞任务 */ }
  return q
}
