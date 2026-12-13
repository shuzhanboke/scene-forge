// 项目：把「同一套角色与画风」约束在一处，让多次生成不再各写一遍描述。
// 选中项目后，风格/密度/共享色板会作为生成默认值下发到后端。
import { $, log, setStatus } from '../core/dom.js'
import { state } from '../core/state.js'
import { api } from '../core/api.js'
import { loadHistory } from './history.js'

const STYLE_LABEL = { cinematic: '电影感', lowpoly: '低多边形', neon: '霓虹', clay: '黏土', wireframe: '线框' }
const DENSITY_LABEL = { sparse: '稀疏', balanced: '均衡', dense: '密集' }
const MAX_PALETTE = 6

// 弹层里正在编辑的色板（独立于列表，取消即丢弃）
let draftPalette = []
let editingId = null

const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
))

export function activeProject () {
  return state.projects.find((p) => p.id === state.activeProjectId) || null
}

function renderSelect () {
  const sel = $('project-select')
  const options = ['<option value="">不归属项目</option>']
  for (const p of state.projects) {
    const count = p.sceneCount ? `（${p.sceneCount}）` : ''
    options.push(`<option value="${p.id}">${escapeHtml(p.name)}${count}</option>`)
  }
  sel.innerHTML = options.join('')
  const valid = state.projects.some((p) => p.id === state.activeProjectId)
  sel.value = valid ? state.activeProjectId : ''
  state.activeProjectId = sel.value || null
  $('project-edit').disabled = !state.activeProjectId
}

function renderAssets () {
  const box = $('project-assets')
  const project = activeProject()
  if (!project) {
    box.hidden = true
    box.innerHTML = ''
    return
  }
  box.hidden = false
  const chips = [
    `<span class="asset-chip">风格 ${STYLE_LABEL[project.style] || project.style}</span>`,
    `<span class="asset-chip">密度 ${DENSITY_LABEL[project.density] || project.density}</span>`
  ]
  if (project.palette?.length >= 3) {
    const dots = project.palette.map((c) => `<i class="dot" style="background:${c}"></i>`).join('')
    chips.push(`<span class="asset-chip">${dots}${project.palette.length} 色</span>`)
  } else {
    chips.push('<span class="asset-chip warn">无共享色板</span>')
  }
  if (project.refImage) chips.push('<span class="asset-chip">参考图</span>')
  if (project.refModel) chips.push('<span class="asset-chip">参考模型</span>')
  box.innerHTML = chips.join('')
}

/** 把项目默认值写进表单，并说明继承了哪些约束。 */
function applyProjectDefaults (project) {
  if (!project) return
  $('style').value = project.style
  $('density').value = project.density
  const paletteNote = project.palette?.length >= 3 ? ` · ${project.palette.length} 色共享色板` : ''
  log(`已切到项目「${project.name}」：${STYLE_LABEL[project.style] || project.style} · ${DENSITY_LABEL[project.density] || project.density}${paletteNote}`)
}

export async function loadProjects (keepSelection = true) {
  try {
    const data = await api.listProjects()
    state.projects = data.projects || []
    if (!keepSelection) state.activeProjectId = null
    renderSelect()
    renderAssets()
  } catch (err) {
    log(`项目列表读取失败：${err.message}`, 'error')
  }
}

/* ---------- 弹层 ---------- */

function renderDraftPalette () {
  const row = $('pm-palette')
  row.innerHTML = ''
  draftPalette.forEach((color, index) => {
    const wrap = document.createElement('div')
    wrap.className = 'swatch'
    const input = document.createElement('input')
    input.type = 'color'
    input.value = color
    input.addEventListener('input', () => { draftPalette[index] = input.value })
    const del = document.createElement('button')
    del.type = 'button'
    del.textContent = '×'
    del.title = '移除这个颜色'
    del.addEventListener('click', () => {
      draftPalette.splice(index, 1)
      renderDraftPalette()
    })
    wrap.append(input, del)
    row.appendChild(wrap)
  })
}

function openModal (project) {
  editingId = project?.id || null
  draftPalette = project?.palette ? [...project.palette] : []
  $('pm-title').textContent = project ? '编辑项目' : '新建项目'
  $('pm-name').value = project?.name || ''
  $('pm-style').value = project?.style || $('style').value
  $('pm-density').value = project?.density || $('density').value
  $('pm-notes').value = project?.notes || ''
  $('pm-delete').hidden = !project
  renderDraftPalette()
  $('project-modal').hidden = false
  $('pm-name').focus()
}

function closeModal () {
  $('project-modal').hidden = true
  editingId = null
  draftPalette = []
}

async function saveModal () {
  const name = $('pm-name').value.trim()
  if (!name) {
    log('项目名称不能为空', 'error')
    $('pm-name').focus()
    return
  }
  const body = {
    name,
    style: $('pm-style').value,
    density: $('pm-density').value,
    palette: draftPalette,
    notes: $('pm-notes').value.trim()
  }
  const isEdit = Boolean(editingId)
  try {
    const project = isEdit
      ? await api.updateProject(editingId, body)
      : await api.createProject(body)
    closeModal()
    state.activeProjectId = project.id
    await loadProjects(true)
    applyProjectDefaults(activeProject())
    await loadHistory()
    log(isEdit ? `项目已更新：${project.name}` : `项目已创建：${project.name}`, 'ok')
    setStatus('项目已保存')
  } catch (err) {
    log(`保存项目失败：${err.message}`, 'error')
  }
}

async function deleteCurrent () {
  if (!editingId) return
  const project = state.projects.find((p) => p.id === editingId)
  if (!window.confirm(`删除项目「${project?.name || ''}」？场景本身会保留，只是不再归属该项目。`)) return
  try {
    await api.deleteProject(editingId)
    closeModal()
    if (state.activeProjectId === editingId) state.activeProjectId = null
    await loadProjects(true)
    renderAssets()
    await loadHistory()
    log('项目已删除，场景仍保留在历史中')
  } catch (err) {
    log(`删除项目失败：${err.message}`, 'error')
  }
}

export function initProjects () {
  $('project-select').addEventListener('change', async (e) => {
    state.activeProjectId = e.target.value || null
    $('project-edit').disabled = !state.activeProjectId
    renderAssets()
    const project = activeProject()
    if (project) applyProjectDefaults(project)
    else log('已切换为不归属项目，配色与风格按提示词推导')
    await loadHistory()
  })

  $('project-new').addEventListener('click', () => openModal(null))
  $('project-edit').addEventListener('click', () => {
    const project = activeProject()
    if (project) openModal(project)
  })

  $('pm-palette-add').addEventListener('click', () => {
    if (draftPalette.length >= MAX_PALETTE) {
      log(`共享色板最多 ${MAX_PALETTE} 个颜色`, 'error')
      return
    }
    draftPalette.push(draftPalette.at(-1) || '#8fa6c4')
    renderDraftPalette()
  })

  $('pm-cancel').addEventListener('click', closeModal)
  $('pm-save').addEventListener('click', saveModal)
  $('pm-delete').addEventListener('click', deleteCurrent)
  $('project-modal').addEventListener('click', (e) => {
    if (e.target === $('project-modal')) closeModal()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('project-modal').hidden) closeModal()
  })

  // 载入历史场景时由 history 模块广播，这里只同步选择器与共享资产显示；
  // 不覆盖表单里的风格/密度——场景自身参数比项目默认值更具体。
  document.addEventListener('project:sync', (e) => {
    const id = e.detail
    if (!id || id === state.activeProjectId) return
    if (!state.projects.some((p) => p.id === id)) return
    state.activeProjectId = id
    $('project-select').value = id
    $('project-edit').disabled = false
    renderAssets()
    loadHistory()
  })
}
