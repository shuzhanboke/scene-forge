// 入口：只做启动。配置、装配、业务分别在 config / app / runner 里。
import { PORT } from './config.js'
import { ensureDirs } from './storage.js'
import { createApp } from './app.js'
import { findBlender } from './blenderRunner.js'

await ensureDirs()
const app = await createApp()

app.listen(PORT, () => {
  console.log(`[scene-forge] http://localhost:${PORT}`)
  console.log(`[scene-forge] blender: ${findBlender() || 'not found (程序化降级)'}`)
})
