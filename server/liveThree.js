// 模式三「AI 直写 three.js」：LLM 生成一段自包含的 three.js 场景代码，浏览器执行。
// 约定：代码里实现一个全局函数 setupScene(THREE, ctx) 或 export 风格的 setup，
// ctx 提供 { scene, camera, renderer, controls, width, height }，代码往 scene 里塞物体即可。
// 没配 LLM 时回退内置模板（一个悬浮几何体动画），保证这条链路离线可演示。
import { askLLM } from './aiClient.js'

const SYSTEM = `You write self-contained three.js scene code. Output ONLY JavaScript code (no markdown fences, no explanation).
Contract:
- Define a function setupScene(THREE, ctx) where ctx = { scene, camera, renderer, controls, width, height }.
- Add your own meshes, lights, materials into ctx.scene. You may animate via a function ctx.onFrame(t) (t in seconds).
- Use ONLY the THREE namespace passed in and plain JS. No imports, no network calls, no DOM outside ctx.
- Make it visually rich: multiple objects, distinct materials, at least one light, pleasing composition.
- The camera is already set up; position objects within roughly [-10,10] on each axis and near y=0.
- Keep under 200 lines. Return only the code.`

export async function buildThreeCode (params) {
  const prompt = params.prompt || '一个旋转的霓虹星系'
  let code = null
  if (process.env.SCENE_LLM_URL && process.env.SCENE_LLM_KEY) {
    const raw = await askLLM({
      system: SYSTEM,
      user: `Write a three.js scene for: ${prompt}\nStyle: ${params.style || 'cinematic'}`,
      json: false
    })
    if (raw) {
      // 去掉可能的代码围栏
      const fenced = raw.match(/```(?:js|javascript)?\s*([\s\S]*?)```/i)
      code = fenced ? fenced[1] : raw
    }
  }
  if (!code || !/function\s+setupScene/.test(code)) code = fallbackCode(prompt)
  return { code, title: prompt.slice(0, 16), llm: !!code && code !== fallbackCode(prompt) }
}

function fallbackCode (prompt) {
  return `// Offline fallback scene for: ${String(prompt).replace(/\n/g, ' ').slice(0, 80)}
function setupScene(THREE, ctx) {
  const { scene } = ctx
  const group = new THREE.Group()
  scene.add(group)
  const colors = [0x6ee7ff, 0xff4fa3, 0xffd166, 0x5ee0a0]
  for (let i = 0; i < 24; i++) {
    const g = new THREE.IcosahedronGeometry(0.35 + Math.random() * 0.5, 0)
    const m = new THREE.MeshStandardMaterial({
      color: colors[i % colors.length], metalness: 0.6, roughness: 0.25,
      emissive: colors[i % colors.length], emissiveIntensity: 0.25
    })
    const mesh = new THREE.Mesh(g, m)
    const a = (i / 24) * Math.PI * 2
    mesh.position.set(Math.cos(a) * (3 + i * 0.12), (i % 5) * 0.8 - 1.5, Math.sin(a) * (3 + i * 0.12))
    group.add(mesh)
  }
  const key = new THREE.PointLight(0xffffff, 120, 60)
  key.position.set(6, 10, 6)
  scene.add(key)
  const rim = new THREE.DirectionalLight(0x88bbff, 2)
  rim.position.set(-8, 4, -6)
  scene.add(rim)
  ctx.onFrame = (t) => { group.rotation.y = t * 0.25; group.rotation.x = Math.sin(t * 0.3) * 0.15 }
}
`
}
