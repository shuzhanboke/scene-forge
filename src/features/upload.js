// 图片与 3D 模型上传区：点击、键盘、拖拽三种方式，带缩略图预览与清除。
import { $, log, setStep } from '../core/dom.js'
import { state } from '../core/state.js'

const MAX_SIZE = 80 * 1024 * 1024

export function setupDropzone (zoneId, inputId, clearId, metaId, key, accept) {
  const zone = $(zoneId)
  const input = $(inputId)
  const clear = $(clearId)
  const meta = $(metaId)

  const setFile = (file) => {
    if (!file) return
    if (!accept.some((a) => file.name.toLowerCase().endsWith(a))) {
      log(`不支持的文件类型: ${file.name}`, 'error')
      return
    }
    if (file.size > MAX_SIZE) {
      log(`文件超过 80MB: ${file.name}`, 'error')
      return
    }
    state[key] = file
    zone.classList.add('has-file')
    clear.hidden = false
    meta.hidden = false
    meta.innerHTML = ''

    if (state.previewUrls[key]) URL.revokeObjectURL(state.previewUrls[key])
    if (key === 'imageFile') {
      const url = URL.createObjectURL(file)
      state.previewUrls[key] = url
      const thumb = document.createElement('img')
      thumb.className = 'asset-thumb'
      thumb.src = url
      thumb.alt = '图片预览'
      meta.appendChild(thumb)
    } else {
      const tag = document.createElement('span')
      tag.className = 'asset-tag'
      tag.textContent = file.name.split('.').pop().toUpperCase()
      meta.appendChild(tag)
    }

    const text = document.createElement('span')
    text.textContent = `${file.name} · ${(file.size / 1024).toFixed(0)} KB`
    meta.appendChild(text)
    log(`已选择${key === 'imageFile' ? '图片' : '模型'}: ${file.name}`)
    setStep(1)
  }

  zone.addEventListener('click', (e) => { if (e.target !== clear) input.click() })
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') input.click() })
  input.addEventListener('change', () => setFile(input.files[0]))
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragover') })
  zone.addEventListener('dragleave', () => zone.classList.remove('dragover'))
  zone.addEventListener('drop', (e) => {
    e.preventDefault()
    zone.classList.remove('dragover')
    setFile(e.dataTransfer.files[0])
  })

  clear.addEventListener('click', (e) => {
    e.stopPropagation()
    state[key] = null
    input.value = ''
    if (state.previewUrls[key]) {
      URL.revokeObjectURL(state.previewUrls[key])
      delete state.previewUrls[key]
    }
    zone.classList.remove('has-file')
    clear.hidden = true
    meta.hidden = true
    meta.innerHTML = ''
  })
}

export function initUploads () {
  setupDropzone('image-zone', 'image-input', 'image-clear', 'image-meta', 'imageFile', ['.png', '.jpg', '.jpeg', '.webp'])
  setupDropzone('model-zone', 'model-input', 'model-clear', 'model-meta', 'modelFile', ['.glb', '.gltf', '.obj', '.fbx'])
}
