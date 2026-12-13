// 项目（Project）：场景的容器，承载「同一套角色与画风」的共享资产。
// 为什么需要它：每次生成都是孤立产物时，用户无法把统一色板/风格/参考模型复用到多个场景，
// 于是每生成一次就要重新描述一遍画风，结果必然漂移。项目把这些约束固化在一处。
import fsp from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PROJECT_DIR, PROJECT_LIST_LIMIT, PROJECT_SCENE_LIMIT } from './config.js'
import { readJSON, writeJSON, projectFile, isValidId } from './storage.js'

const isColor = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v)
const text = (v, max) => String(v ?? '').trim().slice(0, max)

const DEFAULT_STYLE = 'cinematic'
const DEFAULT_DENSITY = 'balanced'
const STYLE_SET = new Set(['cinematic', 'lowpoly', 'neon', 'clay', 'wireframe'])
const DENSITY_SET = new Set(['sparse', 'balanced', 'dense'])

function normalize (raw) {
  const palette = Array.isArray(raw?.palette)
    ? [...new Set(raw.palette.filter(isColor))].slice(0, 6)
    : []
  return {
    style: STYLE_SET.has(raw?.style) ? raw.style : DEFAULT_STYLE,
    density: DENSITY_SET.has(raw?.density) ? raw.density : DEFAULT_DENSITY,
    palette,
    notes: text(raw?.notes, 300),
    name: text(raw?.name, 40)
  }
}

/** 只取允许客户端修改的字段，避免 body 里塞入 id/createdAt/sceneIds 被覆盖。 */
function pickPatch (body) {
  const out = {}
  if (body?.name !== undefined) out.name = text(body.name, 40)
  if (body?.style !== undefined) out.style = STYLE_SET.has(body.style) ? body.style : DEFAULT_STYLE
  if (body?.density !== undefined) out.density = DENSITY_SET.has(body.density) ? body.density : DEFAULT_DENSITY
  if (body?.notes !== undefined) out.notes = text(body.notes, 300)
  if (body?.palette !== undefined) {
    out.palette = Array.isArray(body.palette)
      ? [...new Set(body.palette.filter(isColor))].slice(0, 6)
      : []
  }
  if (body?.refImage !== undefined) out.refImage = normalizeAsset(body.refImage)
  if (body?.refModel !== undefined) out.refModel = normalizeAsset(body.refModel)
  return out
}

function normalizeAsset (asset) {
  if (!asset || typeof asset !== 'object') return null
  const url = text(asset.url, 300)
  const filename = text(asset.filename, 200)
  if (!url || !filename) return null
  return { filename, url }
}

export function readProject (id) {
  if (!isValidId(id)) return Promise.resolve(null)
  return readJSON(projectFile(id))
}

export async function listProjects () {
  let files
  try {
    files = await fsp.readdir(PROJECT_DIR)
  } catch {
    return []
  }
  const ids = files.filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  const all = await Promise.all(ids.map(readProject))
  return all
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, PROJECT_LIST_LIMIT)
}

export async function createProject (body) {
  const base = normalize(body)
  const now = new Date().toISOString()
  const project = {
    id: `p-${Date.now()}-${randomUUID().slice(0, 8)}`,
    name: base.name || '未命名项目',
    createdAt: now,
    updatedAt: now,
    style: base.style,
    density: base.density,
    palette: base.palette,
    notes: base.notes,
    refImage: normalizeAsset(body?.refImage),
    refModel: normalizeAsset(body?.refModel),
    sceneIds: []
  }
  await writeJSON(projectFile(project.id), project)
  return project
}

export async function updateProject (id, body) {
  const project = await readProject(id)
  if (!project) return null
  const patch = pickPatch(body)
  const next = { ...project, ...patch, updatedAt: new Date().toISOString() }
  // 名称不允许被清空成空串
  if (!next.name) next.name = project.name
  await writeJSON(projectFile(id), next)
  return next
}

export async function deleteProject (id) {
  if (!isValidId(id)) return false
  try {
    await fsp.unlink(projectFile(id))
    return true
  } catch {
    return false
  }
}

/**
 * 场景完成后回挂到项目。sceneIds 只增不重复，并设上限，
 * 防止单个项目无限增长把 JSON 撑大（历史文件本身另有上限）。
 */
export async function attachScene (projectId, sceneId) {
  if (!projectId || !isValidId(projectId)) return null
  const project = await readProject(projectId)
  if (!project) return null
  const sceneIds = Array.isArray(project.sceneIds) ? project.sceneIds.filter((x) => x !== sceneId) : []
  sceneIds.unshift(sceneId)
  const next = {
    ...project,
    sceneIds: sceneIds.slice(0, PROJECT_SCENE_LIMIT),
    updatedAt: new Date().toISOString()
  }
  await writeJSON(projectFile(projectId), next)
  return next
}
