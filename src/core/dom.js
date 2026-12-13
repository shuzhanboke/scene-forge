// DOM 访问与通用 UI 反馈。所有直接读写界面的小函数集中在这里，
// 业务模块只表达「发生了什么」，不关心具体元素 id。
import { state } from './state.js'

export const $ = (id) => document.getElementById(id)

export function log (msg, level = '') {
  state.logs.push({ msg, level })
  const line = document.createElement('div')
  line.className = `log-line ${level}`
  line.textContent = msg
  const view = $('log-view')
  view.appendChild(line)
  view.scrollTop = view.scrollHeight
  $('log-count').textContent = String(state.logs.length)
}

export function clearLog () {
  state.logs = []
  $('log-view').innerHTML = ''
  $('log-count').textContent = '0'
}

export function setStatus (text) {
  $('status-text').textContent = text
}

/** 左侧三步旅程指示：1 输入 → 2 生成 → 3 完成 */
export function setStep (step) {
  document.querySelectorAll('.journey-step').forEach((el) => {
    const n = Number(el.dataset.step)
    el.classList.toggle('active', n === step)
    el.classList.toggle('done', n < step)
  })
}

/** 顶部四阶段进度条 */
export function setProgress (index) {
  document.querySelectorAll('.progress-step').forEach((el) => {
    const n = Number(el.dataset.p)
    el.classList.toggle('active', n === index)
    el.classList.toggle('done', n < index)
  })
}

export function showError (message) {
  $('error-text').textContent = message
  $('error-banner').hidden = false
}

export function hideError () {
  $('error-banner').hidden = true
}

export function setBusy (busy) {
  $('generate-btn').disabled = busy
  $('generate-btn').querySelector('.btn-label').textContent = busy ? '生成中…' : '生成场景'
  $('generate-btn').querySelector('.btn-spinner').hidden = !busy
  $('regen-btn').disabled = busy || !state.result
}

/** 评分按钮：没有结果时禁用，有结果时按当前评分高亮。 */
export function setFeedbackState (rating) {
  const good = $('rate-good')
  const bad = $('rate-bad')
  if (!good || !bad) return
  good.disabled = false
  bad.disabled = false
  good.classList.toggle('active-good', rating === 'good')
  bad.classList.toggle('active-bad', rating === 'bad')
}

export function resetFeedbackState () {
  const good = $('rate-good')
  const bad = $('rate-bad')
  if (good) { good.disabled = true; good.classList.remove('active-good') }
  if (bad) { bad.disabled = true; bad.classList.remove('active-bad') }
}
