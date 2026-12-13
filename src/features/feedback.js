// 质量反馈：视口里的「满意 / 需改进」+ 右栏的质量洞察。
// 闭环意义：没有评价信号，就无法知道哪套提示词与参数组合真的有效，
// 只能凭感觉反复重试；有了评价，好样本可以一键套用，坏样本可以避开。
import { $, log, setStatus, setFeedbackState } from '../core/dom.js'
import { state } from '../core/state.js'
import { api } from '../core/api.js'
import { loadHistory, loadScene } from './history.js'

const STYLE_LABEL = { cinematic: '电影感', lowpoly: '低多边形', neon: '霓虹', clay: '黏土', wireframe: '线框' }
const MODE_LABEL = { classic: '经典管线', blenderMcp: 'AI 脚本', liveThree: 'AI 直写' }

const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
))

/** 当前结果上已有的评分（老历史记录可能没有 feedback 字段）。 */
function currentRating () {
  return state.result?.feedback?.rating || null
}

async function rate (value) {
  const result = state.result
  if (!result) return
  // 再次点同一个按钮视为取消评价，避免误点后无法回退
  const next = currentRating() === value ? null : value
  try {
    const data = await api.feedback(result.id, { rating: next })
    result.feedback = data.feedback
    setFeedbackState(next)
    log(next === 'good' ? '已标记为满意，可用于优质样本复用'
      : next === 'bad' ? '已标记为需改进，会出现在待优化列表'
        : '已取消评价')
    setStatus(next ? '评价已保存' : '评价已取消')
    await Promise.all([loadInsights(), loadHistory()])
  } catch (err) {
    log(`评价保存失败：${err.message}`, 'error')
  }
}

function bestStyle (byStyle) {
  const entries = Object.entries(byStyle || {}).filter(([, v]) => v.good + v.bad > 0)
  if (!entries.length) return null
  entries.sort((a, b) => (b[1].good - b[1].bad) - (a[1].good - a[1].bad))
  return entries[0][0]
}

function sampleRow (sample, kind) {
  const row = document.createElement('div')
  row.className = `sample-item ${kind === 'bad' ? 'bad' : ''}`
  row.dataset.id = sample.id

  const tag = document.createElement('span')
  tag.className = 'sample-tag'
  tag.textContent = kind === 'bad' ? '避开' : '套用'

  const prompt = document.createElement('span')
  prompt.className = 'sample-prompt'
  prompt.textContent = sample.prompt || '(无提示词)'

  const meta = document.createElement('span')
  meta.className = 'sample-tag'
  meta.textContent = `${MODE_LABEL[sample.mode] || sample.mode} · ${STYLE_LABEL[sample.style] || sample.style}`

  row.append(tag, prompt, meta)
  row.addEventListener('click', () => loadScene(sample.id))
  return row
}

function renderInsights (data) {
  const view = $('insights-view')
  $('insight-rate').textContent = data.goodRate === null ? '—' : `${data.goodRate}%`

  if (!data.rated) {
    view.innerHTML = `<div class="empty-spec">${data.total} 个场景尚无评价<br />点视口的「满意 / 需改进」开始沉淀</div>`
    return
  }

  const style = bestStyle(data.byStyle)
  view.innerHTML = `
    <div class="insight-summary">
      <strong>${data.goodRate}%</strong>
      <span>好评 · ${data.good}/${data.rated} 条评价 / 共 ${data.total} 个场景</span>
    </div>
    <div class="insight-track"><div class="insight-fill" style="width:${data.goodRate}%"></div></div>
    ${style ? `<div class="insight-summary"><span>最稳风格：${STYLE_LABEL[style] || style}</span></div>` : ''}`

  if (data.best?.length) {
    const title = document.createElement('div')
    title.className = 'section-title'
    title.style.margin = '6px 0 2px'
    title.innerHTML = '<span>优质样本 · 点击套用参数</span>'
    view.appendChild(title)
    for (const sample of data.best) view.appendChild(sampleRow(sample, 'good'))
  }
  if (data.worst?.length) {
    const title = document.createElement('div')
    title.className = 'section-title'
    title.style.margin = '8px 0 2px'
    title.innerHTML = '<span>待优化 · 避开这些组合</span>'
    view.appendChild(title)
    for (const sample of data.worst) view.appendChild(sampleRow(sample, 'bad'))
  }
}

export async function loadInsights () {
  try {
    renderInsights(await api.insights())
  } catch (err) {
    log(`洞察读取失败：${err.message}`, 'error')
  }
}

export function initFeedback () {
  $('rate-good').addEventListener('click', () => rate('good'))
  $('rate-bad').addEventListener('click', () => rate('bad'))
}
