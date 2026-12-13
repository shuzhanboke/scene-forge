// 能力三：AI 直写 three.js。
// LLM 生成一段自包含场景代码，浏览器执行；不产出模型文件，因此不依赖 Blender。
import { buildSpec } from '../sceneSpec.js'
import { buildThreeCode } from '../liveThree.js'

export async function runLiveThree ({ params, job, log }) {
  job.stage = '生成 three.js 代码'
  log('LLM 直接编写 three.js 场景代码…', 'ok')

  const built = await buildThreeCode(params)

  // spec 仅用于标题与右侧结构面板展示，几何完全由代码决定
  const spec = buildSpec(params)
  spec.title = built.title

  log(`场景代码已生成（${built.code.length} 字符${built.llm ? '，LLM 驱动' : '，内置模板'}）`, 'ok')
  return { engine: 'live-three', spec, glbSize: 0, code: built.code, llm: built.llm }
}
