// 提示词 → 场景规格（Y-up / glTF 坐标系）。可在无大模型时完全本地工作。

const PALETTES = {
  neon: ['#14f0d0', '#7b5cff', '#ff4fa3', '#1b2c4a', '#07101f'],
  forest: ['#4f9d69', '#9ecf7a', '#6b4a33', '#b9d6a0', '#18271f'],
  space: ['#6f8cff', '#b98bff', '#3ce8ff', '#101831', '#050914'],
  desert: ['#e0a96d', '#c97b4a', '#f2d5a0', '#5b3b2b', '#241812'],
  snow: ['#dbeafe', '#8fb8d9', '#f5f8ff', '#4a6b8a', '#111c2a'],
  white: ['#f7f9fc', '#e3e9f0', '#ffffff', '#c7d2de', '#1a2028'],
  cinematic: ['#e8b06a', '#5c7fb5', '#d9dce6', '#2a3446', '#0d1420'],
  clay: ['#e5a58c', '#f0cfb1', '#9b7064', '#4b3a39', '#1a1518'],
  steel: ['#a8b4c2', '#66727f', '#d3dce7', '#3c454f', '#12171d'],
  default: ['#8fa6c4', '#6ee7ff', '#c4b5fd', '#273246', '#0c1119']
}

const STYLE_HINTS = {
  lowpoly: { roughness: 0.82, metallic: 0.02, segments: 'low' },
  neon: { roughness: 0.28, metallic: 0.35, emission: true },
  clay: { roughness: 0.95, metallic: 0 },
  wireframe: { roughness: 0.6, metallic: 0.1, wireframe: true },
  cinematic: { roughness: 0.42, metallic: 0.18 }
}

const OBJECT_RULES = [
  { re: /(森林|树|树木|树林|woodland|forest|tree)/i, type: 'tree' },
  { re: /(高楼|建筑|城市|都市|街道|广场|city|building|tower|skyscraper)/i, type: 'building' },
  { re: /(圆环|环形|轨道|光环|ring|orbit|halo)/i, type: 'torus' },
  { re: /(水晶|晶体|宝石|crystal|gem)/i, type: 'crystal' },
  { re: /(岩石|石头|石块|rock|stone)/i, type: 'rock' },
  { re: /(球|星球|行星|泡泡|sphere|ball|planet|orb)/i, type: 'sphere' },
  { re: /(圆锥|尖塔|塔|cone|spire)/i, type: 'cone' },
  { re: /(圆柱|柱子|column|cylinder|pillar)/i, type: 'cylinder' },
  { re: /(立方|方块|盒子|cube|box|block)/i, type: 'cube' }
]

const THEME_RULES = [
  { re: /(赛博|霓虹|neon|cyber)/i, palette: 'neon', ground: '#101a2c' },
  { re: /(钢铁|钢材|钢制|钢|金属|铁皮|不锈钢|镀锌|工业|steel|metal|iron|industrial)/i, palette: 'steel', ground: '#1b2027' },
  { re: /(森林|树木|forest|草原|green)/i, palette: 'forest', ground: '#1d2a22' },
  { re: /(太空|宇宙|星空|星际|space|galaxy|cosmic)/i, palette: 'space', ground: '#0a1020' },
  { re: /(沙漠|沙丘|夕阳|desert|dusk)/i, palette: 'desert', ground: '#3a2a20' },
  { re: /(雪|冰川|winter|snow|ice)/i, palette: 'snow', ground: '#243746' },
  { re: /(白色|纯白|洁白|极简|简约|留白|white|minimal)/i, palette: 'white', ground: '#e6ecf4' }
]

const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

const HOUSE_RE = /(小屋|木屋|房子|房屋|棚屋|仓库|厂房|别墅|农舍|cabin|hut|house|shed|warehouse|cottage|barn)/i
const METAL_RE = /(钢铁|钢材|钢制|钢|金属|铁皮|铁|不锈钢|镀锌|工业|steel|metal|iron|chrome|industrial)/i

// 把“小屋”类提示词展开成一组基础图元：基座、四面墙、门洞、人字屋顶、侧窗、烟囱、门廊。
// 全部用 cube + scale3 + 三轴旋转表达，Blender 与前端程序化渲染都能直接消费。
function buildHouse ({ palette, metalHint, origin = [0, 0, 0], scale = 1, index = 0 }) {
  const s = scale
  const ox = origin[0] || 0
  const oz = origin[2] || 0

  const W = 4.6
  const D = 3.8
  const H = 2.5
  const T = 0.16
  const baseH = 0.32
  const doorW = 1.35
  const doorH = 2.0
  const roofRise = 0.9
  const eaveY = baseH + H
  const halfD = D / 2 + 0.4
  const roofAngle = Math.atan2(roofRise, halfD)
  const roofLen = Math.hypot(roofRise, halfD) + 0.16
  const roofCenterY = eaveY + roofRise / 2 + 0.08
  const ridgeY = eaveY + roofRise + 0.1

  const bodyColor = metalHint ? palette[1] : palette[0]
  const roofColor = metalHint ? palette[3] : palette[2]
  const trimColor = metalHint ? palette[0] : palette[1]
  const metallic = metalHint ? 0.88 : 0.12
  const roughness = metalHint ? 0.32 : 0.72

  const parts = []
  const add = (part, dim, pos, opts = {}) => {
    parts.push({
      id: `house${index + 1}-${part}`,
      type: 'cube',
      part,
      group: `house-${index + 1}`,
      position: [
        Number((ox + pos[0] * s).toFixed(3)),
        Number((pos[1] * s).toFixed(3)),
        Number((oz + pos[2] * s).toFixed(3))
      ],
      rotation: opts.rotation || [0, 0, 0],
      scale: 1,
      scale3: [
        Number((dim[0] * s).toFixed(3)),
        Number((dim[1] * s).toFixed(3)),
        Number((dim[2] * s).toFixed(3))
      ],
      color: opts.color || bodyColor,
      metallic: opts.metallic ?? metallic,
      roughness: opts.roughness ?? roughness,
      ...(opts.emission ? { emission: opts.emission, emissionStrength: opts.emissionStrength || 1.1 } : {})
    })
  }

  // 基座与室内地板
  add('base', [W + 0.5, baseH, D + 0.5], [0, baseH / 2, 0], { color: palette[3], metallic: 0.15, roughness: 0.85 })
  add('floor', [W - 0.12, 0.08, D - 0.12], [0, baseH + 0.04, 0], { color: palette[3], metallic: 0.1, roughness: 0.9 })

  // 四面墙，前墙留门洞
  const wallY = baseH + H / 2
  add('wall-back', [W, H, T], [0, wallY, -D / 2 + T / 2])
  add('wall-left', [T, H, D], [-W / 2 + T / 2, wallY, 0])
  add('wall-right', [T, H, D], [W / 2 - T / 2, wallY, 0])
  const segW = (W - doorW) / 2
  add('wall-front-left', [segW, H, T], [-(doorW / 2 + segW / 2), wallY, D / 2 - T / 2])
  add('wall-front-right', [segW, H, T], [doorW / 2 + segW / 2, wallY, D / 2 - T / 2])
  add('lintel', [doorW, H - doorH, T], [0, baseH + doorH + (H - doorH) / 2, D / 2 - T / 2])

  // 门板与把手
  add('door', [doorW - 0.1, doorH, 0.08], [0, baseH + doorH / 2, D / 2 - T / 2 + 0.07],
    { color: palette[3], metallic: 0.55, roughness: 0.45 })
  add('handle', [0.28, 0.07, 0.07], [doorW / 2 - 0.24, baseH + 1.05, D / 2 + 0.02],
    { color: trimColor, metallic: 0.95, roughness: 0.22 })

  // 四角钢柱，强化工业感
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      add(`post-${sx > 0 ? 'r' : 'l'}${sz > 0 ? 'f' : 'b'}`, [0.2, H + 0.06, 0.2],
        [sx * (W / 2 - 0.1), wallY, sz * (D / 2 - 0.1)],
        { color: trimColor, metallic: 0.92, roughness: 0.26 })
    }
  }

  // 人字屋顶：两块斜板 + 屋脊压条
  add('roof-front', [W + 0.6, 0.12, roofLen], [0, roofCenterY, halfD / 2],
    { rotation: [roofAngle, 0, 0], color: roofColor })
  add('roof-back', [W + 0.6, 0.12, roofLen], [0, roofCenterY, -halfD / 2],
    { rotation: [-roofAngle, 0, 0], color: roofColor })
  add('ridge', [W + 0.7, 0.14, 0.38], [0, ridgeY, 0], { color: trimColor })

  // 两侧窗：玻璃 + 窗台
  const winY = baseH + 1.62
  for (const side of [-1, 1]) {
    for (const dz of [-0.9, 0.9]) {
      const tag = `${side > 0 ? 'r' : 'l'}${dz > 0 ? 'f' : 'b'}`
      add(`window-${tag}`, [0.06, 0.78, 0.95], [side * (W / 2 + 0.01), winY, dz],
        { color: '#a8dcff', metallic: 0.25, roughness: 0.06, emission: '#7cc8ff', emissionStrength: 1.1 })
      add(`sill-${tag}`, [0.16, 0.07, 1.08], [side * (W / 2 + 0.04), winY - 0.44, dz],
        { color: trimColor, metallic: 0.9, roughness: 0.3 })
    }
  }

  // 烟囱
  add('chimney', [0.42, 1.3, 0.42], [W / 2 - 1.0, eaveY + 0.72, -0.9],
    { color: palette[2], metallic: 0.85, roughness: 0.42 })
  add('chimney-cap', [0.58, 0.1, 0.58], [W / 2 - 1.0, eaveY + 1.4, -0.9],
    { color: trimColor, metallic: 0.9, roughness: 0.28 })

  // 台阶与门廊雨棚
  add('step', [1.75, 0.18, 0.6], [0, 0.09, D / 2 + 0.34], { color: palette[3], metallic: 0.2, roughness: 0.8 })
  add('porch-roof', [2.15, 0.1, 1.0], [0, baseH + doorH + 0.14, D / 2 + 0.44],
    { rotation: [0.14, 0, 0], color: roofColor })
  for (const sx of [-1, 1]) {
    add(`porch-post-${sx > 0 ? 'r' : 'l'}`, [0.1, baseH + doorH + 0.1, 0.1],
      [sx * 0.95, (baseH + doorH + 0.1) / 2, D / 2 + 0.82],
      { color: trimColor, metallic: 0.9, roughness: 0.3 })
  }

  return parts
}

function hashSeed (text) {
  let h = 2166136261
  for (const ch of text) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32 (seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// 复数/集合量词：出现这些词时，量词「一座/一个」描述的是整体而不是单体数量，
// 例如「一座白色建筑群」应当铺开成一组建筑，而不是只放一个方块。
const PLURAL_RE = /(群|林|排|列|街区|城市|楼群|社区|系列|一堆|多个|多座|多栋|多棵|若干)/i
const COUNT_RE = /(\d{1,2}|[一两二三四五六七八九十])\s*(个|座|棵|只|块|球|栋|枚|根|条|面|片)/

function detectCount (prompt, fallback) {
  const m = prompt.match(COUNT_RE)
  if (!m) return fallback
  const n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : CN_NUM[m[1]]
  if (!n) return fallback
  // 「一座…建筑群」「一片…森林」这类说法，量词修饰的是集合，回退到密度档位。
  if (n === 1 && PLURAL_RE.test(prompt)) return fallback
  return Math.min(16, Math.max(1, n))
}

function positions (layout, count, rand, spread) {
  const out = []
  if (layout === 'circle') {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2
      out.push([Math.cos(a) * spread, Math.sin(a) * spread])
    }
  } else if (layout === 'grid') {
    const cols = Math.ceil(Math.sqrt(count))
    for (let i = 0; i < count; i++) {
      out.push([((i % cols) - (cols - 1) / 2) * (spread / 1.6), (Math.floor(i / cols) - (Math.ceil(count / cols) - 1) / 2) * (spread / 1.6)])
    }
  } else if (layout === 'line') {
    for (let i = 0; i < count; i++) out.push([(i - (count - 1) / 2) * 2.6, 0])
  } else {
    for (let i = 0; i < count; i++) out.push([(rand() - 0.5) * spread * 1.8, (rand() - 0.5) * spread * 1.8])
  }
  return out
}

export function buildSpec ({ prompt, style = 'cinematic', density = 'balanced', image, model, palette: overridePalette }) {
  const rand = mulberry32(hashSeed(prompt + style + density))
  const theme = THEME_RULES.find((r) => r.re.test(prompt))
  const paletteKey = theme?.palette || (style === 'neon' ? 'neon' : style === 'clay' ? 'clay' : 'default')
  // 项目共享色板优先于主题推导：这是「同一套画风复用」的技术落点，
  // 否则同一项目里每次生成的配色都会随提示词漂移。
  const shared = Array.isArray(overridePalette) ? overridePalette.filter((c) => /^#[0-9a-fA-F]{3,8}$/.test(c)) : []
  const palette = shared.length >= 3 ? shared.slice(0, 6) : (PALETTES[paletteKey] || PALETTES.default)
  const hints = STYLE_HINTS[style] || STYLE_HINTS.cinematic

  let layout = 'random'
  if (/(环形|环绕|围绕|圆|circle|ring|orbit)/i.test(prompt)) layout = 'circle'
  else if (/(网格|阵列|整齐|排列|grid|array|群|建筑群|楼群)/i.test(prompt)) layout = 'grid'
  else if (/(一排|线性|街道|line|row)/i.test(prompt)) layout = 'line'

  const houseLike = HOUSE_RE.test(prompt)
  const metalHint = METAL_RE.test(prompt)
  const densityCount = { sparse: 3, balanced: 6, dense: 11 }[density] || 6
  const count = houseLike ? Math.min(4, detectCount(prompt, 1)) : detectCount(prompt, densityCount)
  const matchedTypes = OBJECT_RULES.filter((r) => r.re.test(prompt)).map((r) => r.type)
  const defaults = paletteKey === 'forest' ? ['tree', 'rock', 'tree']
    : paletteKey === 'space' ? ['sphere', 'torus', 'crystal']
      : paletteKey === 'neon' ? ['building', 'torus', 'crystal']
        : ['cube', 'sphere', 'cylinder']
  const types = matchedTypes.length ? matchedTypes : defaults

  const spread = Math.max(4.5, count * 0.9)
  let objects
  if (houseLike) {
    objects = []
    for (let i = 0; i < count; i++) {
      const offsetX = count === 1 ? 0 : (i - (count - 1) / 2) * 8.6
      const offsetZ = count === 1 ? 0 : (rand() - 0.5) * 2.4
      const unit = 0.92 + rand() * 0.18
      objects.push(...buildHouse({ palette, metalHint, origin: [offsetX, 0, offsetZ], scale: unit, index: i }))
    }
  } else {
    const points = positions(layout, count, rand, spread)
    objects = points.map(([x, z], i) => {
      const type = types[i % types.length]
      const scale = 0.75 + rand() * 0.7
      const color = palette[i % Math.min(3, palette.length)]
      const isTall = type === 'building' || type === 'tree'
      return {
        id: `obj-${i + 1}`,
        type,
        position: [Number(x.toFixed(2)), isTall ? Number((scale * 0.05).toFixed(2)) : Number((0.7 * scale).toFixed(2)), Number(z.toFixed(2))],
        rotation: [0, Number((rand() * Math.PI * 2).toFixed(2)), 0],
        scale: Number(scale.toFixed(2)),
        color,
        metallic: metalHint ? 0.85 : (hints.metallic ?? 0.1),
        roughness: metalHint ? 0.32 : (hints.roughness ?? 0.6),
        ...(hints.emission && i % 2 === 0 ? { emission: color, emissionStrength: 1.4 } : {})
      }
    })
  }

  const viewSpread = houseLike ? (count === 1 ? 10.5 : 5 + count * 4.2) : spread

  const groundEnabled = !((paletteKey === 'space') && !/(地面|平台|地板|ground)/i.test(prompt))
  const bg = palette[palette.length - 1]
  const lightColor = paletteKey === 'neon' ? palette[0] : paletteKey === 'forest' ? '#ffd9a0' : '#dce8ff'

  const spec = {
    version: 1,
    prompt,
    title: prompt.slice(0, 16),
    style,
    density,
    layout: houseLike ? 'grid' : layout,
    palette,
    ground: {
      enabled: groundEnabled,
      color: theme?.ground || '#1a2430',
      size: houseLike ? Math.max(46, count * 22) : Math.max(34, spread * 5)
    },
    environment: {
      background: bg,
      fog: /(雾|薄雾|fog|mist)/i.test(prompt)
    },
    objects,
    lights: houseLike
      ? [
          { type: 'point', color: '#ffe2bd', energy: 26, position: [7, 8, 8], distance: 42 },
          { type: 'point', color: '#9fc4ff', energy: 15, position: [-8, 5.5, -6], distance: 34 }
        ]
      : [
          { type: 'point', color: lightColor, energy: hints.emission ? 26 : 14, position: [0, 6, 2], distance: 34 },
          { type: 'point', color: palette[1], energy: 12, position: [-spread, 3.5, -spread / 2], distance: 26 }
        ],
    camera: houseLike
      ? {
          position: [
            Number((viewSpread * 0.62).toFixed(2)),
            Number((5.4 + count * 0.5).toFixed(2)),
            Number((viewSpread * 0.78).toFixed(2))
          ],
          target: [0, 1.9, 0],
          fov: 45
        }
      : {
          position: [Number((spread * 1.35).toFixed(2)), Number((spread * 0.9).toFixed(2)), Number((spread * 1.5).toFixed(2))],
          target: [0, 1.2, 0],
          fov: 50
        }
  }

  if (image) {
    spec.image = { filename: image.filename, url: image.url, mode: /(贴图|纹理|地面图|texture)/i.test(prompt) ? 'ground' : 'backdrop' }
  }
  if (model) {
    spec.model = { filename: model.filename, url: model.url, position: [0, 0, 0], scale: 1 }
  }
  return spec
}

// 可选：配置了 OpenAI 兼容端点时，用大模型重排提示词理解；失败自动回退本地解析。
export async function llmRefine (spec, { url, key, model }) {
  if (!url || !key) return spec
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: '你是场景规格编辑器。输入 JSON 与提示词，只输出合法 JSON，不要解释。保持字段结构不变，可调整 objects 的 type/position/color/scale、lights、environment.background、palette。type 只能是 cube/sphere/cylinder/cone/torus/crystal/rock/building/tree。坐标使用 Y-up。' },
          { role: 'user', content: JSON.stringify({ prompt: spec.prompt, spec }) }
        ]
      }),
      signal: controller.signal
    })
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`)
    const body = await res.json()
    const parsed = JSON.parse(body.choices?.[0]?.message?.content || '{}')
    if (!Array.isArray(parsed.objects)) throw new Error('LLM 返回结构无效')
    return {
      ...spec,
      ...parsed,
      version: 1,
      prompt: spec.prompt,
      image: spec.image,
      model: spec.model,
      camera: parsed.camera || spec.camera,
      __llmRefined: true
    }
  } catch (err) {
    console.warn('[sceneSpec] LLM refine skipped:', err.message)
    return spec
  } finally {
    clearTimeout(timer)
  }
}
