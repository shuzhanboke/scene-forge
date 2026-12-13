// 把一次生成结果呈现到视口：三条管线分别走 GLB 加载、代码执行、程序化构建。
import * as THREE from 'three'
import { $, log, setStep, setFeedbackState } from '../core/dom.js'
import { state } from '../core/state.js'
import { api } from '../core/api.js'
import {
  root, camera, ambient, keyLight, renderer, clearRoot
} from './scene.js'
import { loaderGLB } from './loaders.js'
import { buildProcedural } from './builders.js'
import { renderSpecView } from '../features/spec-view.js'

/**
 * 能力三：在浏览器里执行 LLM 写的 three.js 代码。
 * 用 Function 构造而不是 eval，注入 THREE 与 ctx；约定代码定义 setupScene(THREE, ctx)。
 */
export function executeLiveThree (code) {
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

function engineLabel (result) {
  const size = result.glbSize ? ` · GLB ${(result.glbSize / 1024).toFixed(0)} KB` : ''
  switch (result.engine) {
    case 'blender': return `Blender ${result.blenderVersion || ''}${size}`
    case 'blender-script': return `AI 脚本驱动 Blender ${result.blenderVersion || ''}${size}`
    case 'live-three': return `AI 直写 three.js · 浏览器实时执行${result.llmDriven ? ' · LLM 驱动' : ' · 内置模板'}`
    default: return '浏览器程序化渲染 · 本机未检测到 Blender'
  }
}

export function showResult (result) {
  state.result = result
  const spec = result.spec || {}
  clearRoot()

  // 老的历史记录里没有顶层 title，回退到 spec.title，避免标题栏全是「已生成场景」。
  $('scene-title').textContent = result.title || spec.title || '已生成场景'
  $('scene-sub').textContent = (result.prompt || '').slice(0, 72)
  $('engine-strip').textContent = engineLabel(result)
  $('viewport-overlay').hidden = true

  const isGLB = result.engine === 'blender' || result.engine === 'blender-script'
  ambient.intensity = isGLB ? 0.55 : 1.25
  keyLight.intensity = isGLB ? 0.8 : 2.4
  renderer.toneMappingExposure = isGLB ? 0.95 : 1.05

  if (result.engine === 'live-three' && result.codeUrl) {
    api.code(result.codeUrl).then((code) => {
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
      // matte=1 用于排查「金属材质在无环境反射时发黑」的问题
      const matte = new URLSearchParams(location.search).get('matte') === '1'
      root.traverse((o) => {
        if (!o.isMesh) return
        o.castShadow = true
        o.receiveShadow = true
        if (!matte) return
        const mats = Array.isArray(o.material) ? o.material : [o.material]
        for (const m of mats) {
          if (m && 'metalness' in m) { m.metalness = 0.12; m.roughness = 0.78 }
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
  // 评分按钮跟随该场景已有的评价状态（历史回看时也能看到之前给过什么评价）
  setFeedbackState(result.feedback?.rating || null)

  const buildingCount = new Set((spec.objects || []).filter((o) => o.group).map((o) => o.group)).size
  $('stats-text').textContent = buildingCount
    ? `${buildingCount} 建筑 · ${spec.objects.length} 部件 · ${spec.lights?.length || 0} lights`
    : `${spec.objects?.length || 0} objects · ${spec.lights?.length || 0} lights`

  setStep(3)
}
