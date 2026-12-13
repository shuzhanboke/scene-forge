// 按场景规格程序化构建几何体。Blender 不可用或 GLB 加载失败时的降级路径，
// 也是 liveThree 模式之外的「无模型文件」渲染方式。
import * as THREE from 'three'
import { $ } from '../core/dom.js'
import { root, scene, camera, controls } from './scene.js'
import { textureLoader, loadAsset } from './loaders.js'

export function materialFrom (item) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(item.color || '#8fa6c4'),
    metalness: item.metallic ?? 0.1,
    roughness: item.roughness ?? 0.65,
    emissive: new THREE.Color(item.emission || '#000000'),
    emissiveIntensity: item.emission ? (item.emissionStrength ?? 0.8) : 0,
    wireframe: $('wireframe').checked
  })
}

export function geometryFor (type, size = 1) {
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

export function makeTree (item) {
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

export function buildProcedural (spec) {
  const bg = spec.environment?.background || '#0c1119'
  scene.background = new THREE.Color(bg)
  scene.fog = spec.environment?.fog ? new THREE.Fog(bg, 12, 48) : null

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
      const geometry = item.scale3 ? new THREE.BoxGeometry(1, 1, 1) : geometryFor(item.type, size)
      mesh = new THREE.Mesh(geometry, materialFrom(item))
      if (item.scale3) mesh.scale.set(item.scale3[0], item.scale3[1], item.scale3[2])
    }
    mesh.position.set(...(item.position || [0, 0, 0]))
    if (item.rotation) mesh.rotation.set(...item.rotation)
    mesh.traverse((o) => { if (o.isMesh) o.castShadow = true })
    root.add(mesh)
  }

  for (const light of spec.lights || []) {
    if (light.type !== 'point') continue
    const p = new THREE.PointLight(light.color || '#ffffff', light.energy || 12, light.distance || 30)
    p.position.set(...(light.position || [0, 4, 0]))
    root.add(p)
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 12, 8),
      new THREE.MeshBasicMaterial({ color: light.color || '#ffffff' })
    )
    bulb.position.copy(p.position)
    root.add(bulb)
  }

  if (spec.model?.url) loadAsset(spec.model.url, spec.model)

  const cam = spec.camera || {}
  camera.position.set(...(cam.position || [9, 7, 11]))
  controls.target.set(...(cam.target || [0, 1.2, 0]))
  controls.update()
}
