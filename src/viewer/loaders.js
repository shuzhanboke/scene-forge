// 外部资源加载：GLB / OBJ 模型与图片贴图。
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { $, log } from '../core/dom.js'
import { root } from './scene.js'

export const loaderGLB = new GLTFLoader()
export const loaderOBJ = new OBJLoader()
export const textureLoader = new THREE.TextureLoader()

/** 载入用户上传的模型：水平居中、底面贴地，并剔除自带的相机与灯光。 */
export function loadAsset (url, meta = {}) {
  const apply = (obj) => {
    // 上传的模型常自带相机 / 灯光 / 地面，GLB 模式下会与场景自己的叠加。
    // 在浏览器这一侧也过滤一次，保证走程序化降级时观感一致。
    const drop = []
    obj.traverse((o) => {
      if (o.isCamera || o.isLight) drop.push(o)
    })
    for (const o of drop) o.parent?.remove(o)

    const box = new THREE.Box3().setFromObject(obj)
    if (Number.isFinite(box.min.y)) {
      const center = new THREE.Vector3()
      box.getCenter(center)
      // 与 Blender 侧同样的规则：水平居中、底面贴地。
      obj.position.set(
        (meta.position?.[0] || 0) - center.x * (meta.scale || 1),
        (meta.position?.[1] || 0) - box.min.y * (meta.scale || 1),
        (meta.position?.[2] || 0) - center.z * (meta.scale || 1)
      )
    } else {
      obj.position.set(...(meta.position || [0, 0, 0]))
    }
    obj.scale.setScalar(meta.scale || 1)
    if (meta.rotation) obj.rotation.set(...meta.rotation)
    obj.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true
        o.receiveShadow = true
        if ($('wireframe').checked && o.material) o.material.wireframe = true
      }
    })
    root.add(obj)
  }

  const ext = (meta.filename || url).split('?')[0].toLowerCase()
  if (ext.endsWith('.obj')) {
    loaderOBJ.load(url, apply, undefined, (err) => log(`OBJ 加载失败: ${err.message}`, 'error'))
  } else {
    loaderGLB.load(url, (gltf) => apply(gltf.scene), undefined, (err) => log(`模型加载失败: ${err.message}`, 'error'))
  }
}
