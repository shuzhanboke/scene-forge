// 历史场景：右栏列表、载入、以及生成完成后刷新。
import { $, log, setStep, showError, setStatus } from '../core/dom.js'
import { state } from '../core/state.js'
import { api } from '../core/api.js'
import { showResult } from '../viewer/result-view.js'

/** 历史条目的引擎徽标。三种管线要能区分开，不能都显示成 JS。 */
function engineBadge (engine) {
  if (engine === 'blender' || engine === 'blender-script') return 'BL'
  if (engine === 'live-three') return 'JS'
  return 'PX'
}

const RATING_MARK = { good: '满意', bad: '待改' }

export function renderHistory () {
  const view = $('history-view')
  $('history-count').textContent = String(state.history.length)
  if (!state.history.length) {
    view.innerHTML = state.activeProjectId
      ? '<div class="empty-spec">该项目下还没有场景</div>'
      : '<div class="empty-spec">暂无历史记录</div>'
    return
  }
  view.innerHTML = ''
  for (const item of state.history) {
    const row = document.createElement('div')
    row.className = 'history-item'
    row.dataset.id = item.id
    if (state.result?.id === item.id) row.classList.add('active')

    const name = document.createElement('span')
    name.textContent = item.prompt.slice(0, 26)
    const meta = document.createElement('span')
    const mark = RATING_MARK[item.rating]
    meta.textContent = mark ? `${engineBadge(item.engine)} · ${mark}` : engineBadge(item.engine)
    if (item.rating === 'good') meta.style.color = 'var(--success)'
    if (item.rating === 'bad') meta.style.color = 'var(--error)'
    row.append(name, meta)
    row.addEventListener('click', () => loadScene(item.id))
    view.appendChild(row)
  }
}

export async function loadHistory () {
  try {
    // 选中项目时只列该项目下的场景，避免历史被无关产物淹没
    const data = await api.listScenes(state.activeProjectId)
    state.history = data.scenes || []
    renderHistory()
  } catch (err) {
    log(`历史记录读取失败：${err.message}`, 'error')
  }
}

export async function loadScene (id) {
  try {
    const result = await api.getScene(id)
    showResult(result)
    $('prompt').value = result.prompt || ''
    if (result.style) $('style').value = result.style
    if (result.density) $('density').value = result.density
    // 场景属于某个项目时把选择器同步过去，否则会出现「看着项目里的场景，却显示不归属项目」
    if (result.projectId) {
      document.dispatchEvent(new CustomEvent('project:sync', { detail: result.projectId }))
    }
    setStep(3)
    document.querySelectorAll('.history-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.id === id)
    })
    log(`已载入历史场景：${String(result.prompt).slice(0, 32)}`, 'ok')
    setStatus('已载入历史场景')
  } catch (err) {
    showError(`载入失败：${err.message}`)
    log(`载入失败：${err.message}`, 'error')
  }
}
