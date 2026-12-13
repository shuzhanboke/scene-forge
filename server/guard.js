// 公网护栏：并发上限 / 单 IP 冷却 / 日配额 / 可选 Basic 鉴权。
// 挂到公网后任何人都能让本机跑 Blender，这里是唯一的准入闸门。
import { LIMITS, modeCost } from './config.js'
import { readQuota, bumpQuota } from './storage.js'

// IP → 最近一次生成时间。加上限保护，避免长期运行时被大量来源撑爆内存。
const ipLastSeen = new Map()
const IP_MAP_LIMIT = 5000

let runningCount = 0

/** 取真实客户端 IP：走 Cloudflare 隧道时是 cf-connecting-ip，直连时是 socket 地址。 */
export function clientIp (req) {
  const cf = req.headers['cf-connecting-ip']
  if (typeof cf === 'string' && cf) return cf
  const xff = req.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff) return xff.split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}

function rememberIp (ip, ts) {
  if (ipLastSeen.size >= IP_MAP_LIMIT) {
    // 淘汰最旧的一半，均摊 O(n) 且不会频繁触发
    const entries = [...ipLastSeen.entries()].sort((a, b) => a[1] - b[1])
    for (let i = 0; i < entries.length / 2; i += 1) ipLastSeen.delete(entries[i][0])
  }
  ipLastSeen.set(ip, ts)
}

/** 可选 Basic 鉴权；没配 SCENE_ACCESS_PASSWORD 就完全跳过。 */
export function basicAuth (req, res, next) {
  const password = LIMITS.accessPassword
  if (!password) return next()
  const header = req.headers.authorization || ''
  if (header.startsWith('Basic ')) {
    const [user, pass] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':')
    if (user === LIMITS.accessUser && pass === password) return next()
  }
  res.set('WWW-Authenticate', 'Basic realm="scene-forge", charset="UTF-8"')
  return res.status(401).send('需要访问口令')
}

/** 生成前的准入检查，返回 { code, error } 或 null。 */
export function guardGenerate (req) {
  if (runningCount >= LIMITS.maxConcurrent) {
    return { code: 429, error: `本机同时只跑 ${LIMITS.maxConcurrent} 个任务，稍后再试` }
  }
  const ip = clientIp(req)
  const wait = LIMITS.cooldownMs - (Date.now() - (ipLastSeen.get(ip) || 0))
  if (wait > 0) {
    return {
      code: 429,
      error: `同一来源每 ${Math.round(LIMITS.cooldownMs / 1000)} 秒只能生成一次，请等 ${Math.ceil(wait / 1000)} 秒`
    }
  }
  const quota = readQuota()
  if (quota.used >= LIMITS.dailyQuota) {
    return { code: 429, error: '今天的生成配额已用完，明天再来' }
  }
  return null
}

/** 准入通过后登记：占并发槽、记 IP、按模式成本扣配额。 */
export function noteAccepted (req, mode) {
  rememberIp(clientIp(req), Date.now())
  bumpQuota(modeCost(mode))
  runningCount += 1
}

export function releaseSlot () {
  runningCount = Math.max(0, runningCount - 1)
}

/** 健康检查用的护栏快照。 */
export function snapshot () {
  return {
    maxConcurrent: LIMITS.maxConcurrent,
    cooldownSeconds: Math.round(LIMITS.cooldownMs / 1000),
    dailyQuota: LIMITS.dailyQuota,
    usedToday: readQuota().used,
    running: runningCount
  }
}
