// 右侧「场景构成」面板：把 spec 渲染成可读的分组信息。
import { $ } from '../core/dom.js'

export function renderSpecView (spec) {
  const view = $('spec-view')
  const palette = (spec.palette || [])
    .map((c) => `<span class="color-dot" style="background:${c}"></span>${c}`)
    .join('  ')
  const objects = spec.objects || []
  const buildingGroups = new Set(objects.filter((o) => o.group).map((o) => o.group))

  let objRows
  if (buildingGroups.size) {
    // 拼装结构（如小屋）有几十个部件，按建筑聚合成一行，避免面板被刷屏
    const byGroup = new Map()
    for (const o of objects) {
      const key = o.group || 'loose'
      if (!byGroup.has(key)) byGroup.set(key, [])
      byGroup.get(key).push(o)
    }
    objRows = [...byGroup.entries()].map(([key, parts]) => {
      if (key === 'loose') {
        return `<div class="spec-row"><span>独立图元</span><span>${parts.length} 个</span></div>`
      }
      const has = (name) => parts.some((p) => String(p.part || '').includes(name))
      const traits = [
        has('roof') && '人字屋顶',
        has('door') && '门',
        has('window') && '窗',
        has('chimney') && '烟囱',
        has('porch') && '门廊'
      ].filter(Boolean).join(' · ')
      const label = key.replace('house-', '建筑 ')
      return `<div class="spec-row"><span>${label}</span><span>${parts.length} 部件</span></div>
        <div class="spec-row"><span class="spec-sub">结构</span><span class="spec-sub">${traits || '基础体块'}</span></div>`
    }).join('')
  } else {
    objRows = objects.map((o, i) => `
      <div class="spec-row"><span>${String(i + 1).padStart(2, '0')} ${o.type}</span><span>${(o.color || '').toUpperCase()}</span></div>`).join('')
  }

  view.innerHTML = `
    <div class="spec-group">
      <h3>概览</h3>
      <div class="spec-row"><span>风格</span><span>${spec.style || '—'}</span></div>
      <div class="spec-row"><span>布局</span><span>${spec.layout || '—'}</span></div>
      <div class="spec-row"><span>背景</span><span>${(spec.environment?.background || '').toUpperCase()}</span></div>
      <div class="spec-row"><span>色板</span><span>${palette || '—'}</span></div>
    </div>
    <div class="spec-group">
      <h3>${buildingGroups.size ? `建筑 · ${buildingGroups.size}` : `物体 · ${objects.length}`}</h3>
      ${objRows || '<div class="empty-spec">无物体</div>'}
    </div>
    <div class="spec-group">
      <h3>资源</h3>
      <div class="spec-row"><span>图片</span><span>${spec.image?.filename || '无'}</span></div>
      <div class="spec-row"><span>模型</span><span>${spec.model?.filename || '无'}</span></div>
    </div>`
}
