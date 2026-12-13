// 装配入口：只做「把各模块接起来」和「启动」，不含渲染与业务细节。
import { $, log, setStep, hideError, setStatus } from './core/dom.js'
import { state } from './core/state.js'
import { camera, controls, root, renderer, scene, grid } from './viewer/scene.js'
import { showResult } from './viewer/result-view.js'
import { initUploads } from './features/upload.js'
import { loadHistory, loadScene } from './features/history.js'
import { pollJob, initModeSwitch, initGenerate } from './features/generate.js'
import { checkHealth } from './features/health.js'
import { initProjects, loadProjects } from './features/projects.js'
import { initFeedback, loadInsights } from './features/feedback.js'

/* ---------- 输入区 ---------- */

$('example-chips').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip')
  if (!chip) return
  $('prompt').value = chip.dataset.prompt
  $('prompt').focus()
  setStep(1)
  log(`已填入示例「${chip.textContent.trim()}」，可直接生成或继续修改`)
})

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault()
    if (!$('generate-btn').disabled) $('generate-btn').click()
  }
})

/* ---------- 视口控制 ---------- */

$('show-grid').addEventListener('change', (e) => { grid.visible = e.target.checked })
$('wireframe').addEventListener('change', () => {
  if (state.result) showResult(state.result)
})
$('fit-btn').addEventListener('click', () => {
  camera.position.set(9, 7, 11)
  controls.target.set(0, 1.2, 0)
  controls.update()
})

/* ---------- 导出与分享 ---------- */

function download (field, suffix) {
  const result = state.result
  if (!result || !result[field]) return
  const a = document.createElement('a')
  a.href = result[field]
  a.download = `scene-${result.id}.${suffix}`
  a.click()
}

$('download-glb').addEventListener('click', () => download('glbUrl', 'glb'))
$('download-blend').addEventListener('click', () => download('blendUrl', 'blend'))
$('download-code').addEventListener('click', () => download('codeUrl', 'js'))
$('download-spec').addEventListener('click', () => download('specUrl', 'json'))

$('share-btn').addEventListener('click', async () => {
  if (!state.result) return
  const url = `${location.origin}/?scene=${state.result.id}`
  try {
    await navigator.clipboard.writeText(url)
    log(`分享链接已复制：${url}`, 'ok')
    setStatus('分享链接已复制')
  } catch {
    window.prompt('复制分享链接', url)
  }
})

$('retry-btn').addEventListener('click', () => {
  hideError()
  $('generate-btn').click()
})

$('regen-btn').addEventListener('click', () => {
  if (!$('generate-btn').disabled) $('generate-btn').click()
})

/* ---------- 启动 ---------- */

// 运行时错误直接进日志面板：否则脚本一抛错，界面只是「什么都不动」，无从判断原因。
window.addEventListener('error', (e) => log(`脚本错误：${e.message}`, 'error'))
window.addEventListener('unhandledrejection', (e) => {
  log(`异步错误：${e.reason?.message || e.reason}`, 'error')
})

const query = new URLSearchParams(location.search)
// 支持 ?project=<id> 直接进入某个项目
if (query.get('project')) state.activeProjectId = query.get('project')

initUploads()
initGenerate()
initProjects()
initFeedback()

// 项目必须先加载：历史列表要按当前项目过滤，顺序反了会先列出全部再跳变
loadProjects().then(() => {
  if (query.get('project') && state.activeProjectId) {
    $('project-select').dispatchEvent(new Event('change'))
  } else {
    loadHistory()
  }
})
loadInsights()
checkHealth().then((health) => initModeSwitch(health?.modes))

if (query.get('prompt')) $('prompt').value = query.get('prompt')
if (query.get('auto') === '1') setTimeout(() => $('generate-btn').click(), 400)
if (query.get('scene')) {
  loadScene(query.get('scene'))
} else if (query.get('job')) {
  pollJob(query.get('job'))
    .then((result) => {
      showResult(result)
      setStatus('完成')
    })
    .catch((err) => log(`加载任务失败：${err.message}`, 'error'))
}

/* ---------- 动画循环 ---------- */
let lastTime = performance.now()
function animate (now) {
  requestAnimationFrame(animate)
  const dt = Math.min(0.05, (now - lastTime) / 1000)
  lastTime = now
  controls.update()
  if ($('auto-rotate').checked) root.rotation.y += dt * 0.12
  if (state.liveFrame) {
    state.liveClock = (state.liveClock || 0) + dt
    try {
      state.liveFrame(state.liveClock)
    } catch {
      state.liveFrame = null
    }
  }
  renderer.render(scene, camera)
}
requestAnimationFrame(animate)
