// 展开出来的子节点：围着父节点摆一圈，顶层节点不动
import type { Resolved, ResolvedNode, StrataLayout } from '../types.js'
import { importanceOf } from './importance.js'
import { TAU } from './util.js'

/** 子节点画多大（世界单位） */
const CHILD_R = 0.2

/** Adds expanded children around their parents on a laid-out graph. Top-level positions do not move, so expanding never reshuffles the picture. A child's importance is its `importance` (or deprecated `weight`), else its rank by degree among its siblings. `base` is the collapsed layout, `data` the graph drawn now. Children join their parent's mapping block; mappings to children take the class of the rolled-up mapping. */
export function placeChildren(base: StrataLayout, data: Resolved): StrataLayout {
  const nodes = new Map(base.nodes)
  const radii = [...base.radii]
  const linkClass = new Map(base.linkClass)
  const groupIndex = new Map(data.groups.map((g, i) => [g.id, i]))
  const parentOf = new Map<string, string>()
  const degree = new Map<string, number>()
  const bump = (id: string) => degree.set(id, (degree.get(id) ?? 0) + 1)
  for (const l of data.layers) {
    for (const e of l.edges ?? []) {
      bump(e.source)
      bump(e.target)
    }
  }
  for (const k of data.links) {
    bump(k.source)
    bump(k.target)
  }
  data.layers.forEach((layer, li) => {
    const kids = new Map<string, ResolvedNode[]>()
    for (const n of layer.nodes) {
      if (n.parent === undefined) continue
      parentOf.set(n.id, n.parent)
      const arr = kids.get(n.parent)
      if (arr) arr.push(n)
      else kids.set(n.parent, [n])
    }
    // 一层一层往里摆：父节点先有位置，子节点才有地方围
    let pending = [...kids.keys()]
    while (pending.length > 0) {
      const ready = pending.filter((id) => nodes.has(id))
      if (ready.length === 0) break
      pending = pending.filter((id) => !nodes.has(id))
      for (const pid of ready) {
        const p = nodes.get(pid)!
        const list = kids.get(pid)!
        // 兄弟之间按连接数排名（和顶层节点在同一层里排名一样）：名字互相避让时连得多的字段先占位
        const imp = importanceOf(list, (id) => degree.get(id) ?? 0)
        // 一圈：离父节点够远、彼此也排得开。从“背向盘心”的方向起排，位置由顺序定
        const rho = Math.max(p.r + 0.9, (list.length * (CHILD_R * 2 + 0.6)) / TAU) * Math.pow(0.6, p.depth)
        const a0 = Math.hypot(p.x, p.z) > 1e-6 ? Math.atan2(p.z, p.x) : -Math.PI / 2
        list.forEach((n, i) => {
          const a = a0 + (TAU * i) / list.length
          const x = p.x + Math.cos(a) * rho
          const z = p.z + Math.sin(a) * rho
          const r = CHILD_R * Math.pow(0.8, p.depth)
          const gi = n.group !== undefined ? groupIndex.get(n.group) : undefined
          nodes.set(n.id, {
            id: n.id,
            layer: li,
            x,
            z,
            r,
            group: gi ?? p.group,
            depth: p.depth + 1,
            degree: degree.get(n.id) ?? 0,
            importance: imp.get(n.id)!,
            blocks: p.blocks,
          })
          radii[li] = Math.max(radii[li] ?? 0, Math.hypot(x, z) + r + 2.5)
        })
      }
    }
  })
  // 连到子节点上的映射：收起时它上卷成了“顶层祖先之间”的那条映射，归类跟着它
  const top = (id: string) => {
    let cur = id
    for (let p = parentOf.get(cur); p !== undefined; p = parentOf.get(cur)) cur = p
    return cur
  }
  for (const k of data.links) {
    if (linkClass.has(k.id)) continue
    const cls = base.linkClass.get(`${top(k.source)}|${k.type ?? ''}|${top(k.target)}`)
    if (cls) linkClass.set(k.id, cls)
  }
  return { ...base, nodes, radii, linkClass }
}
