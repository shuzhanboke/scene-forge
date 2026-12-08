// 跨模式共享的常量。
export const threeVersion = '0.187.0'

export const MODES = {
  classic: {
    id: 'classic',
    name: '经典 GLB 管线',
    tagline: 'Blender 导出 GLB → three.js 交互',
    detail: '画质上限最高：关键词解析成 spec，Blender 无头渲染导出 GLB，浏览器只负责展示与交互。'
  },
  blenderMcp: {
    id: 'blenderMcp',
    name: 'AI 操纵 Blender',
    tagline: 'LLM 写 Blender Python 脚本',
    detail: '让 LLM 直接写 Blender Python 建模脚本，无头执行导出 GLB；没配置 LLM 时用内置模板脚本，仍能演示完整链路。'
  },
  liveThree: {
    id: 'liveThree',
    name: 'AI 直写 three.js',
    tagline: 'LLM 生成自包含场景代码',
    detail: '无需模型文件：LLM 直接写一段 three.js 场景代码，浏览器执行，最适合快速原型与互动网站。'
  }
}

export function normalizeMode (value) {
  return MODES[value] ? value : 'classic'
}
