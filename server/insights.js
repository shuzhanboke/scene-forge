// 质量反馈闭环：把「生成完就结束」补成「生成 → 评价 → 沉淀 → 复用」。
// 数据来源是历史 JSON 里的 feedback 字段，因此不需要额外数据库，评分与场景同生命周期。
import fsp from 'node:fs/promises'
import { HISTORY_DIR, INSIGHT_SCAN_LIMIT } from './config.js'
import { readJSON, writeJSON, historyFile, isValidId } from './storage.js'

export const RATINGS = new Set(['good', 'bad'])

/** 只允许评分与备注可写，防止客户端改动场景本身的数据。 */
export function normalizeFeedback (body) {
  const rating = RATINGS.has(body?.rating) ? body.rating : null
  return {
    rating,
    note: String(body?.note ?? '').trim().slice(0, 200),
    at: new Date().toISOString()
  }
}

export async function writeFeedback (sceneId, feedback) {
  if (!isValidId(sceneId)) return null
  const record = await readJSON(historyFile(sceneId))
  if (!record) return null
  const next = { ...record, feedback }
  await writeJSON(historyFile(sceneId), next)
  return next
}

/** 按时间倒序取最近的若干条历史，用于聚合。 */
async function recentRecords (limit = INSIGHT_SCAN_LIMIT) {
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
  const records = await Promise.all(ids.map((id) => readJSON(historyFile(id))))
  return records.filter(Boolean)
}

function tally (bucket, key, rating) {
  if (!key) return
  const item = bucket[key] || (bucket[key] = { total: 0, good: 0, bad: 0 })
  item.total += 1
  if (rating === 'good') item.good += 1
  if (rating === 'bad') item.bad += 1
}

const sampleOf = (r) => ({
  id: r.id,
  prompt: r.prompt,
  mode: r.mode,
  style: r.style,
  density: r.density,
  engine: r.engine,
  projectId: r.projectId || null,
  objectCount: r.spec?.objects?.length || 0,
  palette: r.spec?.palette || [],
  rating: r.feedback?.rating || null,
  note: r.feedback?.note || '',
  createdAt: r.createdAt
})

/**
 * 聚合洞察。输出刻意做成「可直接指导下一次生成」的形状：
 * 好评率、按模式/风格的分组表现，以及可一键套用的优质样本参数。
 */
export async function buildInsights () {
  const records = await recentRecords()
  const byMode = {}
  const byStyle = {}
  const byProject = {}

  let rated = 0
  let good = 0
  let bad = 0

  for (const r of records) {
    const rating = r.feedback?.rating || null
    tally(byMode, r.mode || 'classic', rating)
    tally(byStyle, r.style || 'cinematic', rating)
    if (r.projectId) tally(byProject, r.projectId, rating)
    if (rating) {
      rated += 1
      if (rating === 'good') good += 1
      if (rating === 'bad') bad += 1
    }
  }

  // 优质样本：好评优先，其次按时间倒序；最多 6 条，避免面板过长
  const best = records
    .filter((r) => r.feedback?.rating === 'good')
    .slice(0, 6)
    .map(sampleOf)

  // 失败样本：差评只保留最近 3 条，用于「避开这些提示词/参数」
  const worst = records
    .filter((r) => r.feedback?.rating === 'bad')
    .slice(0, 3)
    .map(sampleOf)

  return {
    scanned: records.length,
    total: records.length,
    rated,
    good,
    bad,
    goodRate: rated ? Math.round((good / rated) * 100) : null,
    byMode,
    byStyle,
    byProject,
    best,
    worst
  }
}
