// 任务注册表：进程内的短期状态。长期结果在 storage 的 history 里。
import { randomUUID } from 'node:crypto'
import { JOB_TTL_MS, JOB_LOG_LIMIT, JOB_MAP_LIMIT } from './config.js'

const jobs = new Map()

export function createJobId () {
  return `${Date.now()}-${randomUUID().slice(0, 8)}`
}

export function createJob (id) {
  const job = {
    id,
    status: 'running',
    stage: '排队中',
    logs: [],
    result: null,
    error: null,
    createdAt: Date.now()
  }
  jobs.set(id, job)
  evictFinished()
  return job
}

/** 超过上限时优先淘汰最旧的已结束任务，正在跑的一律不动。 */
function evictFinished () {
  if (jobs.size <= JOB_MAP_LIMIT) return
  const finished = [...jobs.values()]
    .filter((j) => j.status !== 'running')
    .sort((a, b) => a.createdAt - b.createdAt)
  for (const job of finished) {
    if (jobs.size <= JOB_MAP_LIMIT) break
    jobs.delete(job.id)
  }
}

export function getJob (id) {
  return jobs.get(id) || null
}

export function log (job, msg, level = '') {
  job.logs.push({ msg, level })
  if (job.logs.length > JOB_LOG_LIMIT) job.logs.shift()
}

/** 结束后保留一段时间供前端轮询，到期自动回收。 */
export function scheduleCleanup (job) {
  setTimeout(() => jobs.delete(job.id), JOB_TTL_MS).unref()
}
