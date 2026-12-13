// 后端能力探测：Blender 是否就绪、护栏阈值、模式说明都从 /api/health 拿。
import { $, log } from '../core/dom.js'
import { api } from '../core/api.js'

/** 返回 health 数据供调用方复用（例如模式说明文案），失败时返回 null。 */
export async function checkHealth () {
  try {
    const data = await api.health()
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
    return data
  } catch (err) {
    $('engine-badge').textContent = '后端连接失败'
    $('engine-badge').className = 'badge badge-fallback'
    log(`后端连接失败：${err.message}`, 'error')
    return null
  }
}
