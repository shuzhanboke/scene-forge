import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'

const $ = (id) => document.getElementById(id)

const state = {
  imageFile: null,
  modelFile: null,
  result: null,
  logs: [],
  polling: null,
  previewUrls: {},
  history: [],
  mode: 'classic',
  liveFrame: null
}

// 三种生成能力的说明（与 server/config.js 保持一致）
const MODE_DETAILS = {
  classic: '关键词解析成规格，Blender 无头渲染导出 GLB，浏览器只负责展示与交互。画质上限最高。',
  blenderMcp: '让 LLM 直接写 Blender Python 建模脚本，无头执行导出 GLB。没配 LLM 时用内置模板脚本。',
  liveThree: 'LLM 直接写一段 three.js 场景代码，浏览器执行。无需模型文件，最适合快速原型与互动网站。'
}

/* ---------- three.js viewer ---------- */

const canvas = $('scene-canvas')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.05
renderer.outputColorSpace = THREE.SRGBColorSpace

const scene = new THREE.Scene()
scene.background = new THREE.Color('#0c1119')

// 程序化环境贴图：金属材质没有环境反射会渲染成近黑，这里用渐变天空 + 柔光斑代替 HDR。
function buildEnvironment () {
  const canvasEl = document.createElement('canvas')
  canvasEl.width = 512
  canvasEl.height = 256
  const ctx = canvasEl.getContext('2d')
  const sky = ctx.createLinearGradient(0, 0, 0, 256)
  sky.addColorStop(0, '#e8f1fb')
  sky.addColorStop(0.42, '#a9bccf')
  sky.addColorStop(0.52, '#5d6c7d')
  sky.addColorStop(1, '#141a21')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 512, 256)

  const blob = (x, y, r, color, alpha) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.globalAlpha = alpha
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
  }
  blob(120, 58, 96, '#ffffff', 0.95)
  blob(370, 84, 78, '#cfe4ff', 0.55)
  blob(250, 210, 130, '#2a3340', 0.6)

  const texture = new THREE.CanvasTexture(canvasEl)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.SRGBColorSpace
  const pmrem = new THREE.PMREMGenerator(renderer)
  const env = pmrem.fromEquirectangular(texture).texture
  texture.dispose()
  pmrem.dispose()
  return env
}

scene.environment = buildEnvironment()
if ('environmentIntensity' in scene) scene.environmentIntensity = 0.75

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000)
camera.position.set(9, 7, 11)

const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.06
controls.target.set(0, 1.2, 0)
controls.minDistance = 1.5
controls.maxDistance = 120

const ambient = new THREE.HemisphereLight('#b9d9ff', '#1b2230', 1.25)
scene.add(ambient)
const keyLight = new THREE.DirectionalLight('#fff2dd', 2.4)
keyLight.position.set(7, 12, 6)
keyLight.castShadow = true
keyLight.shadow.mapSize.set(2048, 2048)
keyLight.shadow.camera.left = -20
keyLight.shadow.camera.right = 20
keyLight.shadow.camera.top = 20
keyLight.shadow.camera.bottom = -20
scene.add(keyLight)

const root = new THREE.Group()
scene.add(root)
const grid = new THREE.GridHelper(40, 40, '#2b3d51', '#1a2431')
grid.position.y = -0.01
grid.material.transparent = true
grid.material.opacity = 0.55
scene.add(grid)

const loaderGLB = new GLTFLoader()
const loaderOBJ = new OBJLoader()
const textureLoader = new THREE.TextureLoader()

function resize () {
  const rect = canvas.parentElement.getBoundingClientRect()
  const w = Math.max(1, Math.floor(rect.width))
  const h = Math.max(1, Math.floor(rect.height))
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
new ResizeObserver(resize).observe(canvas.parentElement)
resize()

function clearRoot () {
  state.liveFrame = null
  state.liveClock = 0
  for (const child of [...root.children]) {
    child.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose()
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
        mats.forEach((m) => {
          if (m.map) m.map.dispose()
          m.dispose()
        })
      }
    })
    root.remove(child)
  }
}

function materialFrom (item) {
  const color = new THREE.Color(item.color || '#8fa6c4')
  return new THREE.MeshStandardMaterial({
    color,
    metalness: item.metallic ?? 0.1,
    roughness: item.roughness ?? 0.65,
    emissive: new THREE.Color(item.emission || '#000000'),
    emissiveIntensity: item.emission ? (item.emissionStrength ?? 0.8) : 0,
    wireframe: $('wireframe').checked
  })
}

function geometryFor (type, size = 1) {
  switch (type) {
    case 'sphere': return new THREE.SphereGeometry(0.72 * size, 32, 20)
    case 'cylinder': return new THREE.CylinderGeometry(0.55 * size, 0.55 * size, 1.5 * size, 24)
    case 'cone': return new THREE.ConeGeometry(0.65 * size, 1.6 * size, 24)
    case 'torus': return new THREE.TorusGeometry(0.72 * size, 0.18 * size, 12, 40)
    case 'crystal': return new THREE.OctahedronGeometry(0.85 * size, 0)
    case 'rock': return new THREE.DodecahedronGeometry(0.7 * size, 0)
    case 'building': return new THREE.BoxGeometry(1.05 * size, 2.4 * size, 1.05 * size)
    case 'tree': return null
    default: return new THREE.BoxGeometry(1.15 * size, 1.15 * size, 1.15 * size)
  }
}

function makeTree (item) {
  const group = new THREE.Group()
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.18, 1.1, 10),
    new THREE.MeshStandardMaterial({ color: '#6b4a33', roughness: 0.9, wireframe: $('wireframe').checked })
  )
  trunk.position.y = 0.55
  trunk.castShadow = true
  group.add(trunk)
  const crown = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.72, 1),
    materialFrom({ ...item, color: item.color || '#3e8e62', roughness: 0.85 })
  )
  crown.position.y = 1.55
  crown.castShadow = true
  group.add(crown)
  return group
}

function buildProcedural (spec) {
  const bg = spec.environment?.background || '#0c1119'
  scene.background = new THREE.Color(bg)
  if (spec.environment?.fog) {
    scene.fog = new THREE.Fog(bg, 12, 48)
  } else {
    scene.fog = null
  }

  if (spec.ground?.enabled !== false) {
    const groundMat = spec.image?.mode === 'ground'
      ? new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 })
      : new THREE.MeshStandardMaterial({ color: spec.ground?.color || '#1a2430', roughness: 0.9, metalness: 0.05 })
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(spec.ground?.size || 40, spec.ground?.size || 40), groundMat)
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.02
    ground.receiveShadow = true
    root.add(ground)
    if (spec.image?.mode === 'ground' && spec.image?.url) {
      textureLoader.load(spec.image.url, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping
        groundMat.map = tex
        groundMat.needsUpdate = true
      })
    }
  }

  if (spec.image?.url && spec.image?.mode !== 'ground') {
    const backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 15),
      new THREE.MeshBasicMaterial({ map: null, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    )
    backdrop.position.set(0, 7, -13)
    root.add(backdrop)
    textureLoader.load(spec.image.url, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace
      backdrop.material.map = tex
      backdrop.material.needsUpdate = true
    })
  }

  for (const item of spec.objects || []) {
    const size = item.scale || 1
    let mesh
    if (item.type === 'tree') {
      mesh = makeTree(item)
    } else {
      // scale3 表示图元三轴真实尺寸（小屋等拼装结构用），此时用单位立方体再缩放。
      const geometry = item.scale3
        ? new THREE.BoxGeometry(1, 1, 1)
        : geometryFor(item.type, size)
      mesh = new THREE.Mesh(geometry, materialFrom(item))
      if (item.scale3) mesh.scale.set(item.scale3[0], item.scale3[1], item.scale3[2])
    }
    mesh.position.set(...(item.position || [0, 0, 0]))
    if (item.rotation) mesh.rotation.set(...item.rotation)
    mesh.traverse((o) => { if (o.isMesh) o.castShadow = true })
    root.add(mesh)
  }

  for (const light of spec.lights || []) {
    if (light.type === 'point') {
      const p = new THREE.PointLight(light.color || '#ffffff', light.energy || 12, light.distance || 30)
      p.position.set(...(light.position || [0, 4, 0]))
      root.add(p)
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), new THREE.MeshBasicMaterial({ color: light.color || '#ffffff' }))
      bulb.position.copy(p.position)
      root.add(bulb)
    }
  }

  if (spec.model?.url) loadAsset(spec.model.url, spec.model)

  const cam = spec.camera || {}
  camera.position.set(...(cam.position || [9, 7, 11]))
  controls.target.set(...(cam.target || [0, 1.2, 0]))
  controls.update()
}

function loadAsset (url, meta = {}) {
  const apply = (obj) => {
    // 上传的模型常自带相机 / 灯光 / 地面，GLB 模式下会与场景自己的叠加。
    // 在浏览器这一侧也过滤一次，保证走程序化降级时观感一致。
    const drop = []
    obj.traverse((o) => {
      if (o.isCamera || o.isLight) drop.push(o)
    })
    for (const o of drop) o.parent?.remove(o)

    const box = new THREE.Box3().setFromObject(obj)
    if (Number.isFinite(box.min.y)) {
      const size = new THREE.Vector3()
      box.getSize(size)
      const center = new THREE.Vector3()
      box.getCenter(center)
      // 与 Blender 侧同样的规则：水平居中、底面贴地。
      obj.position.set(
        (meta.position?.[0] || 0) - center.x * (meta.scale || 1),
        (meta.position?.[1] || 0) - box.min.y * (meta.scale || 1),
        (meta.position?.[2] || 0) - center.z * (meta.scale || 1)
      )
    } else {
      obj.position.set(...(meta.position || [0, 0, 0]))
    }
    obj.scale.setScalar(meta.scale || 1)
    if (meta.rotation) obj.rotation.set(...meta.rotation)
    obj.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true
        o.receiveShadow = true
        if ($('wireframe').checked && o.material) o.material.wireframe = true
      }
    })
    root.add(obj)
  }
  const ext = (meta.filename || url).split('?')[0].toLowerCase()
  if (ext.endsWith('.obj')) {
    loaderOBJ.load(url, apply, undefined, (err) => log(`OBJ 加载失败: ${err.message}`, 'error'))
  } else {
    loaderGLB.load(url, (gltf) => apply(gltf.scene), undefined, (err) => log(`模型加载失败: ${err.message}`, 'error'))
  }
}

// 能力三：在浏览器里执行 LLM 写的 three.js 代码。
// 用 Function 构造而不是 eval，注入 THREE 与 ctx；约定代码定义 setupScene(THREE, ctx)。
function executeLiveThree (code) {
  state.liveFrame = null
  const ctx = {
    scene: root,
    camera,
    renderer,
    width: renderer.domElement.width,
    height: renderer.domElement.height,
    onFrame: null
  }
  const setup = new Function('THREE', 'ctx', `${code}\n;return typeof setupScene === 'function' ? setupScene : null;`)
  const fn = setup(THREE, ctx)
  if (typeof fn === 'function') fn(THREE, ctx)
  if (typeof ctx.onFrame === 'function') state.liveFrame = ctx.onFrame
}

function showResult (result) {
  state.result = result
  const spec = result.spec
  clearRoot()

  // 老的历史记录里没有顶层 title，回退到 spec.title，避免标题栏全是「已生成场景」。
  $('scene-title').textContent = result.title || spec.title || '已生成场景'
  $('scene-sub').textContent = (result.prompt || '').slice(0, 72)
  const engineName = result.engine === 'blender'
    ? `Blender ${result.blenderVersion || ''} · GLB ${result.glbSize ? (result.glbSize / 1024).toFixed(0) + ' KB' : ''}`
    : result.engine === 'blender-script'
      ? `AI 脚本驱动 Blender ${result.blenderVersion || ''} · GLB ${result.glbSize ? (result.glbSize / 1024).toFixed(0) + ' KB' : ''}`
      : result.engine === 'live-three'
        ? `AI 直写 three.js · 浏览器实时执行${result.llmDriven ? ' · LLM 驱动' : ' · 内置模板'}`
        : '浏览器程序化渲染 · 本机未检测到 Blender'
  $('engine-strip').textContent = engineName
  $('viewport-overlay').hidden = true

  const isGLB = result.engine === 'blender' || result.engine === 'blender-script'
  ambient.intensity = isGLB ? 0.55 : 1.25
  keyLight.intensity = isGLB ? 0.8 : 2.4
  renderer.toneMappingExposure = isGLB ? 0.95 : 1.05

  if (result.engine === 'live-three' && result.codeUrl) {
    // 能力三：拉取代码并在浏览器执行
    fetch(result.codeUrl).then((r) => r.text()).then((code) => {
      try {
        executeLiveThree(code)
        log('three.js 场景代码执行成功', 'ok')
      } catch (err) {
        log(`场景代码执行失败，回退程序化渲染: ${err.message}`, 'error')
        buildProcedural(spec)
      }
    }).catch((err) => {
      log(`场景代码加载失败，回退程序化渲染: ${err.message}`, 'error')
      buildProcedural(spec)
    })
  } else if (result.glbUrl) {
    loaderGLB.load(result.glbUrl, (gltf) => {
      root.add(gltf.scene)
      const matte = new URLSearchParams(location.search).get('matte') === '1'
      root.traverse((o) => {
        if (!o.isMesh) return
        o.castShadow = true
        o.receiveShadow = true
        if (matte) {
          const mats = Array.isArray(o.material) ? o.material : [o.material]
          for (const m of mats) {
            if (m && 'metalness' in m) { m.metalness = 0.12; m.roughness = 0.78 }
          }
        }
      })
    }, undefined, (err) => {
      log(`GLB 加载失败，回退程序化渲染: ${err.message}`, 'error')
      buildProcedural(spec)
    })
  } else {
    buildProcedural(spec)
  }

  renderSpecView(spec)
  $('download-glb').disabled = !result.glbUrl
  $('download-blend').disabled = !result.blendUrl
  $('download-code').disabled = !result.codeUrl
  $('download-spec').disabled = false
  $('share-btn').disabled = false
  $('regen-btn').disabled = false
  const buildingCount = new Set((spec.objects || []).filter((o) => o.group).map((o) => o.group)).size
  $('stats-text').textContent = buildingCount
    ? `${buildingCount} 建筑 · ${spec.objects.length} 部件 · ${spec.lights?.length || 0} lights`
    : `${spec.objects?.length || 0} objects · ${spec.lights?.length || 0} lights`
  setStep(3)
}

function renderSpecView (spec) {
  const view = $('spec-view')
  const palette = (spec.palette || []).map((c) => `<span class="color-dot" style="background:${c}"></span>${c}`).join('  ')
  const objects = spec.objects || []
  const buildingGroups = new Set(objects.filter((o) => o.group).map((o) => o.group))

  let objRows
  if (buildingGroups.size) {
    const byGroup = new Map()
    for (const o of objects) {
      const key = o.group || 'loose'
      if (!byGroup.has(key)) byGroup.set(key, [])
      byGroup.get(key).push(o)
    }
    objRows = [...byGroup.entries()].map(([key, parts]) => {
      if (key === 'loose') {
        return `<div class="spec-row"><span>独立图元</span><span>${parts.length} 个</span></div>`
      }
      const has = (name) => parts.some((p) => String(p.part || '').includes(name))
      const traits = [
        has('roof') && '人字屋顶',
        has('door') && '门',
        has('window') && '窗',
        has('chimney') && '烟囱',
        has('porch') && '门廊'
      ].filter(Boolean).join(' · ')
      const label = key.replace('house-', '建筑 ')
      return `<div class="spec-row"><span>${label}</span><span>${parts.length} 部件</span></div>
        <div class="spec-row"><span class="spec-sub">结构</span><span class="spec-sub">${traits || '基础体块'}</span></div>`
    }).join('')
  } else {
    objRows = objects.map((o, i) => `
      <div class="spec-row"><span>${String(i + 1).padStart(2, '0')} ${o.type}</span><span>${(o.color || '').toUpperCase()}</span></div>`).join('')
  }

  view.innerHTML = `
    <div class="spec-group">
      <h3>概览</h3>
      <div class="spec-row"><span>风格</span><span>${spec.style || '—'}</span></div>
      <div class="spec-row"><span>布局</span><span>${spec.layout || '—'}</span></div>
      <div class="spec-row"><span>背景</span><span>${(spec.environment?.background || '').toUpperCase()}</span></div>
      <div class="spec-row"><span>色板</span><span>${palette || '—'}</span></div>
    </div>
    <div class="spec-group">
      <h3>${buildingGroups.size ? `建筑 · ${buildingGroups.size}` : `物体 · ${objects.length}`}</h3>
      ${objRows || '<div class="empty-spec">无物体</div>'}
    </div>
    <div class="spec-group">
      <h3>资源</h3>
      <div class="spec-row"><span>图片</span><span>${spec.image?.filename || '无'}</span></div>
      <div class="spec-row"><span>模型</span><span>${spec.model?.filename || '无'}</span></div>
    </div>`
}

/* ---------- UI helpers ---------- */

function log (msg, level = '') {
  state.logs.push({ msg, level })
  const line = document.createElement('div')
  line.className = `log-line ${level}`
  line.textContent = msg
  $('log-view').appendChild(line)
  $('log-view').scrollTop = $('log-view').scrollHeight
  $('log-count').textContent = String(state.logs.length)
}

function setStep (step) {
  document.querySelectorAll('.journey-step').forEach((el) => {
    const n = Number(el.dataset.step)
    el.classList.toggle('active', n === step)
    el.classList.toggle('done', n < step)
  })
}

function setProgress (index) {
  document.querySelectorAll('.progress-step').forEach((el) => {
    const n = Number(el.dataset.p)
    el.classList.toggle('active', n === index)
    el.classList.toggle('done', n < index)
  })
}

function showError (message) {
  $('error-text').textContent = message
  $('error-banner').hidden = false
}

function hideError () {
  $('error-banner').hidden = true
}

function setBusy (busy) {
  $('generate-btn').disabled = busy
  $('generate-btn').querySelector('.btn-label').textContent = busy ? '生成中…' : '生成场景'
  $('generate-btn').querySelector('.btn-spinner').hidden = !busy
  $('regen-btn').disabled = busy || !state.result
}

function setupDropzone (zoneId, inputId, clearId, metaId, key, accept) {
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
    if (file.size > 80 * 1024 * 1024) {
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

setupDropzone('image-zone', 'image-input', 'image-clear', 'image-meta', 'imageFile', ['.png', '.jpg', '.jpeg', '.webp'])
setupDropzone('model-zone', 'model-input', 'model-clear', 'model-meta', 'modelFile', ['.glb', '.gltf', '.obj', '.fbx'])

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

$('show-grid').addEventListener('change', (e) => { grid.visible = e.target.checked })
$('wireframe').addEventListener('change', () => {
  if (!state.result) return
  showResult(state.result)
})
$('fit-btn').addEventListener('click', () => {
  camera.position.set(9, 7, 11)
  controls.target.set(0, 1.2, 0)
  controls.update()
})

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
    $('status-text').textContent = '分享链接已复制'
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

/* ---------- history ---------- */

function renderHistory () {
  const view = $('history-view')
  $('history-count').textContent = String(state.history.length)
  if (!state.history.length) {
    view.innerHTML = '<div class="empty-spec">暂无历史记录</div>'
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
    meta.textContent = item.engine === 'blender' ? 'BL' : 'JS'
    row.append(name, meta)
    row.addEventListener('click', () => loadScene(item.id))
    view.appendChild(row)
  }
}

async function loadHistory () {
  try {
    const res = await fetch('/api/scenes')
    const data = await res.json()
    state.history = data.scenes || []
    renderHistory()
  } catch (err) {
    log(`历史记录读取失败：${err.message}`, 'error')
  }
}

async function loadScene (id) {
  try {
    const res = await fetch(`/api/scenes/${id}/result`)
    if (!res.ok) throw new Error('场景不存在或已被清理')
    const result = await res.json()
    showResult(result)
    $('prompt').value = result.prompt || ''
    if (result.style) $('style').value = result.style
    if (result.density) $('density').value = result.density
    setStep(3)
    document.querySelectorAll('.history-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.id === id)
    })
    log(`已载入历史场景：${String(result.prompt).slice(0, 32)}`, 'ok')
    $('status-text').textContent = '已载入历史场景'
  } catch (err) {
    showError(`载入失败：${err.message}`)
    log(`载入失败：${err.message}`, 'error')
  }
}

/* ---------- generation job ---------- */

async function pollJob (jobId) {
  return new Promise((resolve, reject) => {
    let lastLog = 0
    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${jobId}`)
        const data = await res.json()
        for (const entry of data.logs.slice(lastLog)) log(entry.msg, entry.level)
        lastLog = data.logs.length
        const stage = data.stage || ''
        const progressIndex = /建模|Blender/.test(stage) ? 1
          : /导出|程序化/.test(stage) ? 2
            : /完成|加载|预览/.test(stage) ? 3
              : 0
        setProgress(progressIndex)
        $('status-text').textContent = data.status === 'running' ? `生成中 · ${stage || '处理中'}` : data.status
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

// 三种能力的 UI 切换
document.querySelectorAll('#mode-switch .mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#mode-switch .mode-btn').forEach((b) => {
      const on = b === btn
      b.classList.toggle('active', on)
      b.setAttribute('aria-checked', String(on))
    })
    state.mode = btn.dataset.mode
    $('mode-detail').textContent = MODE_DETAILS[state.mode] || ''
    log(`已切换能力：${btn.querySelector('strong').textContent}`)
  })
})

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
  $('progress-panel').hidden = false
  setProgress(0)
  $('log-view').innerHTML = ''
  state.logs = []
  $('status-text').textContent = '提交任务…'
  log(`提交生成任务：${prompt.slice(0, 48)}${prompt.length > 48 ? '…' : ''}`)

  try {
    const form = new FormData()
    form.append('prompt', prompt)
    form.append('style', $('style').value)
    form.append('density', $('density').value)
    form.append('mode', state.mode)
    if (state.imageFile) form.append('image', state.imageFile)
    if (state.modelFile) form.append('model', state.modelFile)
    const res = await fetch('/api/generate', { method: 'POST', body: form })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || `服务器返回 ${res.status}`)
    const result = await pollJob(data.jobId)
    showResult(result)
    setStep(3)
    setProgress(3)
    $('progress-panel').hidden = true
    log('场景生成完成，可导出或复制分享链接', 'ok')
    $('status-text').textContent = '完成'
    loadHistory()
  } catch (err) {
    log(`生成失败：${err.message}`, 'error')
    $('status-text').textContent = '失败'
    $('progress-panel').hidden = true
    showError(`生成失败：${err.message}`)
  } finally {
    setBusy(false)
    if (state.polling) clearTimeout(state.polling)
  }
})

/* ---------- health ---------- */

async function checkHealth () {
  try {
    const res = await fetch('/api/health')
    const data = await res.json()
    const badge = $('engine-badge')
    if (data.blenderAvailable) {
      badge.textContent = `Blender ${data.blenderVersion || ''} 就绪`
      badge.className = 'badge badge-ok'
      log(`Blender 就绪：${data.blenderPath}`)
    } else {
      badge.textContent = 'Blender 未就绪 · 程序化降级'
      badge.className = 'badge badge-fallback'
      log(`Blender 未就绪：${data.blenderReason || '未找到可执行文件'}`, 'error')
    }
  } catch (err) {
    $('engine-badge').textContent = '后端连接失败'
    $('engine-badge').className = 'badge badge-fallback'
    log(`后端连接失败：${err.message}`, 'error')
  }
}
checkHealth()
loadHistory()

const query = new URLSearchParams(location.search)
if (query.get('prompt')) $('prompt').value = query.get('prompt')
if (query.get('auto') === '1') setTimeout(() => $('generate-btn').click(), 400)
if (query.get('scene')) {
  loadScene(query.get('scene'))
} else if (query.get('job')) {
  pollJob(query.get('job')).then((result) => {
    showResult(result)
    $('status-text').textContent = '完成'
  }).catch((err) => log(`加载任务失败：${err.message}`, 'error'))
}

/* ---------- animation ---------- */

let lastTime = performance.now()
function animate (now) {
  requestAnimationFrame(animate)
  const dt = Math.min(0.05, (now - lastTime) / 1000)
  lastTime = now
  controls.update()
  if ($('auto-rotate').checked) root.rotation.y += dt * 0.12
  if (state.liveFrame) {
    state.liveClock = (state.liveClock || 0) + dt
    try { state.liveFrame(state.liveClock) } catch (err) { state.liveFrame = null }
  }
  renderer.render(scene, camera)
}
requestAnimationFrame(animate)
