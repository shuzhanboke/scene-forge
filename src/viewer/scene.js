// three.js 场景装配：渲染器、相机、控制器、灯光、环境贴图、根节点与视口尺寸。
// 这里只关心「怎么渲染」，不关心「渲染什么」。
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { $ } from '../core/dom.js'
import { state } from '../core/state.js'

const canvas = $('scene-canvas')

export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.05
renderer.outputColorSpace = THREE.SRGBColorSpace

export const scene = new THREE.Scene()
scene.background = new THREE.Color('#0c1119')

/**
 * 程序化环境贴图：金属材质没有环境反射会渲染成近黑。
 * 这里用渐变天空 + 柔光斑代替 HDR 文件，避免额外资源依赖。
 */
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

export const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000)
camera.position.set(9, 7, 11)

export const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.06
controls.target.set(0, 1.2, 0)
controls.minDistance = 1.5
controls.maxDistance = 120

export const ambient = new THREE.HemisphereLight('#b9d9ff', '#1b2230', 1.25)
scene.add(ambient)

export const keyLight = new THREE.DirectionalLight('#fff2dd', 2.4)
keyLight.position.set(7, 12, 6)
keyLight.castShadow = true
keyLight.shadow.mapSize.set(2048, 2048)
keyLight.shadow.camera.left = -20
keyLight.shadow.camera.right = 20
keyLight.shadow.camera.top = 20
keyLight.shadow.camera.bottom = -20
scene.add(keyLight)

/** 所有场景内容都挂在 root 下，切换结果时整体清空。 */
export const root = new THREE.Group()
scene.add(root)

export const grid = new THREE.GridHelper(40, 40, '#2b3d51', '#1a2431')
grid.position.y = -0.01
grid.material.transparent = true
grid.material.opacity = 0.55
scene.add(grid)

export function resize () {
  const rect = canvas.parentElement.getBoundingClientRect()
  const w = Math.max(1, Math.floor(rect.width))
  const h = Math.max(1, Math.floor(rect.height))
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
new ResizeObserver(resize).observe(canvas.parentElement)
resize()

/** 清空场景并释放显存；同时停掉 liveThree 的逐帧回调。 */
export function clearRoot () {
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
