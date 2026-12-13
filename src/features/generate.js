// 生成流程：模式切换、提交任务、轮询进度。
import {
  $, log, clearLog, setStep, setProgress, setBusy, hideError, showError, setStatus, resetFeedbackState
} from '../core/dom.js'
import { state } from '../core/state.js'
import { api } from '../core/api.js'
import { showResult } from '../viewer/result-view.js'
import { loadHistory } from './history.js'
import { loadInsights } from './feedback.js'

/** 把后端 stage 文案映射到顶部四阶段进度条的下标。 */
function stageIndex (stage) {
  if (/完成/.test(stage)) return 3
  if (/导出|程序化|加载/.test(stage)) return 2
  if (/建模|Blender|脚本|代码/.test(stage)) return 1
  return 0
}

export async function pollJob (jobId) {
  return new Promise((resolve, reject) => {
    let lastLog = 0
    const tick = async () => {
      try {
        const data = await api.getJob(jobId)
        for (const entry of data.logs.slice(lastLog)) log(entry.msg, entry.level)
        lastLog = data.logs.length

        const stage = data.stage || ''
        setProgress(stageIndex(stage))
        setStatus(data.status === 'running' ? `生成中 · ${stage || '处理中'}` : data.status)

        if (data.status === 'done') return resolve(data.result)
        if (data.status === 'error') return reject(new Error(data.error || '生成失败'))
        state.polling = setTimeout(tick, 450)
      } catch (err) {
        reject(err)
      }
    }
    tick()
  })
}

/**
 * 模式切换。说明文案来自后端 /api/health 的 modes，避免前端再维护一份重复常量。
 */
export function initModeSwitch (modes) {
  const detailById = Object.fromEntries((modes || []).map((m) => [m.id, m.detail]))
  document.querySelectorAll('#mode-switch .mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#mode-switch .mode-btn').forEach((b) => {
        const on = b === btn
        b.classList.toggle('active', on)
        b.setAttribute('aria-checked', String(on))
      })
      state.mode = btn.dataset.mode
      $('mode-detail').textContent = detailById[state.mode] || ''
      log(`已切换能力：${btn.querySelector('strong').textContent}`)
    })
  })
}

export function initGenerate () {
  $('generate-btn').addEventListener('click', async () => {
    const prompt = $('prompt').value.trim()
    if (!prompt) {
      log('请先输入提示词', 'error')
      $('prompt').focus()
      return
    }

    setBusy(true)
    setStep(2)
    hideError()
    resetFeedbackState()
    $('progress-panel').hidden = false
    setProgress(0)
    clearLog()
    setStatus('提交任务…')
    log(`提交生成任务：${prompt.slice(0, 48)}${prompt.length > 48 ? '…' : ''}`)

    try {
      const form = new FormData()
      form.append('prompt', prompt)
      form.append('style', $('style').value)
      form.append('density', $('density').value)
      form.append('mode', state.mode)
      // 归属项目后，后端会继承项目的共享色板与参考素材
      if (state.activeProjectId) form.append('projectId', state.activeProjectId)
      if (state.imageFile) form.append('image', state.imageFile)
      if (state.modelFile) form.append('model', state.modelFile)

      const data = await api.generate(form)
      const result = await pollJob(data.jobId)

      showResult(result)
      setStep(3)
      setProgress(3)
      $('progress-panel').hidden = true
      log('场景生成完成，可导出或复制分享链接', 'ok')
      setStatus('完成')
      loadHistory()
      loadInsights()
    } catch (err) {
      log(`生成失败：${err.message}`, 'error')
      setStatus('失败')
      $('progress-panel').hidden = true
      showError(`生成失败：${err.message}`)
    } finally {
      setBusy(false)
      if (state.polling) clearTimeout(state.polling)
    }
  })
}
