// 模式二「AI 操纵 Blender」：让 LLM 写一段 Blender Python 脚本（或回退到内置模板），
// 在 --background 里执行，把脚本造的场景导出成 GLB。与经典管线的区别是：
// 经典=关键词→JSON spec→固定生成器；本模式=LLM→任意 Python 建模代码→执行→GLB。
import { askLLM, extractJSON } from './aiClient.js'

const SYSTEM = `You are a Blender Python scripting expert. Write a self-contained Blender Python script that builds a 3D scene from the user's description.
Rules (MUST follow):
- The script runs in Blender background mode with --factory-startup. bpy is already imported.
- Clear the scene first (delete all objects).
- Build geometry with bpy.ops.mesh.* / bpy.data.* and create materials with nodes.
- Add at least one camera named "SceneCamera" and 1-3 lights (light type 'AREA' or 'POINT').
- Set the camera as scene.camera, point it at the scene center.
- The finished scene must look good when exported to glTF.
- OUTPUT ONLY a JSON object: {"title": "short scene title", "code": "<the full Python script as a string>"}. No markdown fences outside JSON.
- Keep the script under 200 lines. Use only built-in bpy/math/mathutils modules.
- Write real geometry (multiple objects, distinct materials), NOT a single empty cube.`

export async function buildBlenderScript (params) {
  const prompt = params.prompt || '一座赛博朋克风格的城市夜景'
  let generated = null
  if (process.env.SCENE_LLM_URL && process.env.SCENE_LLM_KEY) {
    const raw = await askLLM({
      system: SYSTEM,
      user: `Build a Blender scene for: ${prompt}\nStyle: ${params.style || 'cinematic'}`,
      json: true
    })
    generated = extractJSON(raw)
  }

  const code = (generated && typeof generated.code === 'string' && generated.code.length > 40)
    ? generated.code
    : fallbackScript(prompt, params.style)
  const title = (generated && generated.title) || prompt.slice(0, 16)
  return { code, title, llm: !!generated }
}

function fallbackScript (prompt, style) {
  // 离线模板：生成一段有层次感的程序化城镇，证明这条链路不依赖 LLM 也能跑通。
  const safe = String(prompt).replace(/"""/g, "'''")
  return `# Auto-fallback scene for: ${safe}
import bpy, math, random
from mathutils import Vector

random.seed(42)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)

def mat(name, color, metallic=0.0, rough=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = (*color, 1)
        bsdf.inputs['Metallic'].default_value = metallic
        bsdf.inputs['Roughness'].default_value = rough
    return m

palette = [mat(f'p{i}', c, 0.2, 0.4) for i, c in enumerate([
    (0.10, 0.35, 0.55), (0.75, 0.25, 0.45), (0.95, 0.75, 0.25), (0.15, 0.6, 0.5)])]

# ground
bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.02))
bpy.context.object.name = 'Ground'
bpy.context.object.data.materials.append(mat('Ground', (0.06, 0.07, 0.10), 0.0, 0.9))

# procedural town
for i in range(36):
    gx, gy = (i % 6 - 2.5) * 3.2, (i // 6 - 2.5) * 3.2
    h = random.uniform(1.2, 6.0)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(gx, gy, h / 2))
    o = bpy.context.object
    o.name = f'Tower_{i:02d}'
    o.scale = (random.uniform(0.8, 1.4), random.uniform(0.8, 1.4), h)
    o.data.materials.append(palette[i % len(palette)])

# lighting
bpy.ops.object.light_add(type='AREA', location=(8, -8, 12))
bpy.context.object.data.energy = 2500
bpy.context.object.data.size = 10
bpy.ops.object.light_add(type='POINT', location=(-8, 6, 8))
bpy.context.object.data.energy = 1200
bpy.context.object.data.color = (0.9, 0.4, 0.7)

# camera
bpy.ops.object.camera_add(location=(14, -18, 12), rotation=(math.radians(65), 0, math.radians(38)))
bpy.context.scene.camera = bpy.context.object
bpy.context.object.name = 'SceneCamera'
`
}
