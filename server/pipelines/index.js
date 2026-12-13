// 管线注册表。新增生成能力 = 新建一个 pipeline 文件 + 在这里注册，主流程不用改。
import { normalizeMode } from '../config.js'
import { runClassic } from './classic.js'
import { runBlenderMcp } from './blender-mcp.js'
import { runLiveThree } from './live-three.js'

const registry = {
  classic: runClassic,
  blenderMcp: runBlenderMcp,
  liveThree: runLiveThree
}

export function getPipeline (mode) {
  return registry[normalizeMode(mode)]
}

/**
 * 所有管线共用的契约：
 *   ({ params, job, blender, log, paths }) => Promise<{
 *     engine: 'blender' | 'blender-script' | 'live-three' | 'procedural',
 *     spec: object,
 *     glbSize: number,
 *     code: string | null,
 *     llm: boolean
 *   }>
 */
export const PIPELINE_KEYS = Object.keys(registry)
