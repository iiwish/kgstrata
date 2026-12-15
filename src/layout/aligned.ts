// 其余的层：对齐到它所映射的节点下方
import type { BlockType, LinkClass, MappingBlock, ResolvedNode } from '../types.js'
import { layoutRing } from './ring.js'
import { centroidOf, hash01, separate, TAU, type Pos } from './util.js'

export interface Mapping {
  /** data.links 的下标 */
  index: number
  id: string
  /** 数据里指定了它是主映射 */
  primary: boolean
  /** 已经摆好的一端 */
  anchor: string
  /** 这一层的一端 */
  aligned: string
  weight: number
}

/**
 * 把映射看成一张二分图。先挑主映射：定位一侧的每个节点挑分量最大的那条；对齐一侧还没被挑中的节点
 * 再各挑一条。被主映射连在一起的就是一个对应块，块作为整体上下对齐：
 * 一对一的正正落在下方；一对多的围着那个点散开；多对一的落在几个定位节点的重心下面。
 * 没有映射的节点排到外圈，朝着本层邻居的方向。
 */
export function layoutAligned(
  nodes: ResolvedNode[],
  maps: Mapping[],
  ctx: {
    R: number
    li: number
    rOf: (n: ResolvedNode) => number
    intraNbrs: Map<string, string[]>
    out: Map<string, Pos>
    blocks: MappingBlock[]
    blocksOf: Map<string, number[]>
    /** 节点在哪一层 */
    layerOf: (id: string) => number
    linkClass: Map<string, LinkClass>
  },
): void {
  const { R, rOf, out } = ctx
  if (nodes.length === 0) return
  const byAnchor = new Map<string, Mapping[]>()
  const byAligned = new Map<string, Mapping[]>()
  const push = (m: Map<string, Mapping[]>, k: string, v: Mapping) => {
    const arr = m.get(k)
    if (arr) arr.push(v)
    else m.set(k, [v])
  }
  for (const m of maps) {
    push(byAnchor, m.anchor, m)
    push(byAligned, m.aligned, m)
  }

  // ── 挑主映射：分量大的优先；一样大就挑对方连得少的（更专一），再按 id ──
  const primary = new Set<number>()
  const taken = new Set<string>()
  for (const a of [...byAnchor.keys()].sort()) {
    const best = [...byAnchor.get(a)!].sort(
      (p, q) => Number(q.primary) - Number(p.primary) || q.weight - p.weight || byAligned.get(p.aligned)!.length - byAligned.get(q.aligned)!.length || (p.aligned < q.aligned ? -1 : p.aligned > q.aligned ? 1 : p.index - q.index),
    )[0]
    primary.add(best.index)
    taken.add(best.aligned)
  }
  for (const f of [...byAligned.keys()].sort()) {
    if (taken.has(f)) continue
    const best = [...byAligned.get(f)!].sort(
      (p, q) => Number(q.primary) - Number(p.primary) || q.weight - p.weight || byAnchor.get(p.anchor)!.length - byAnchor.get(q.anchor)!.length || (p.anchor < q.anchor ? -1 : p.anchor > q.anchor ? 1 : p.index - q.index),
    )[0]
    primary.add(best.index)
  }

  // ── 成块：并查集 ──
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    let cur = x
    while (parent.get(cur) !== r) {
      const next = parent.get(cur)!
      parent.set(cur, r)
      cur = next
    }
    return r
  }
  // 两层的 id 全局唯一，直接放进同一个并查集
  for (const m of maps) {
    if (!parent.has(m.anchor)) parent.set(m.anchor, m.anchor)
    if (!parent.has(m.aligned)) parent.set(m.aligned, m.aligned)
  }
  for (const m of maps) {
    if (!primary.has(m.index)) continue
    const a = find(m.anchor)
    const b = find(m.aligned)
    if (a !== b) parent.set(a > b ? a : b, a > b ? b : a)
  }
  const members = new Map<string, { anchors: string[]; aligned: string[] }>()
  for (const id of [...parent.keys()].sort()) {
    const root = find(id)
    const g = members.get(root) ?? { anchors: [], aligned: [] }
    members.set(root, g)
    if (byAnchor.has(id)) g.anchors.push(id)
    else g.aligned.push(id)
  }
  for (const root of [...members.keys()].sort()) {
    const g = members.get(root)!
    const index = ctx.blocks.length
    const type: BlockType = g.anchors.length === 1 ? (g.aligned.length === 1 ? 'one-one' : 'one-many') : g.aligned.length === 1 ? 'many-one' : 'many-many'
    const c = centroidOf(g.anchors.map((a) => out.get(a)!))!
    ctx.blocks.push({ index, type, anchors: g.anchors, aligned: g.aligned, anchorLayer: ctx.layerOf(g.anchors[0]), alignedLayer: ctx.li, center: [c.x, c.z] })
    for (const id of [...g.anchors, ...g.aligned]) {
      const list = ctx.blocksOf.get(id)
      if (list) list.push(index)
      else ctx.blocksOf.set(id, [index])
    }
  }
  const blockAt = (id: string) => find(id)
  for (const m of maps) ctx.linkClass.set(m.id, primary.has(m.index) ? 'primary' : blockAt(m.anchor) === blockAt(m.aligned) ? 'inner' : 'outer')

  // ── 目标位置：块里和它有映射的定位节点，按分量取重心 ──
  const mapped = nodes.filter((n) => byAligned.has(n.id))
  const pts = mapped.map((n) => {
    let x = 0
    let z = 0
    let w = 0
    const root = blockAt(n.id)
    for (const m of byAligned.get(n.id)!) {
      if (blockAt(m.anchor) !== root) continue
      const p = out.get(m.anchor)!
      x += p.x * m.weight
      z += p.z * m.weight
      w += m.weight
    }
    const g = members.get(root)!
    // 一对一的钉住：正正落在下方，分离时不动
    return { id: n.id, tx: x / w, tz: z / w, x: x / w, z: z / w, pinned: g.anchors.length === 1 && g.aligned.length === 1 }
  })
  // 目标重合的（一对多）围着那个点排一圈，不交给分离去随机推开
  const stacks = new Map<string, typeof pts>()
  for (const p of pts) {
    const key = `${Math.round(p.tx * 4)},${Math.round(p.tz * 4)}`
    const arr = stacks.get(key)
    if (arr) arr.push(p)
    else stacks.set(key, [p])
  }
  for (const stack of stacks.values()) {
    if (stack.length < 2) continue
    const rho = 1.2 + 0.32 * stack.length
    const a0 = hash01(stack[0].id + '#fan') * TAU
    stack.forEach((p, i) => {
      const a = a0 + (TAU * i) / stack.length
      p.tx = p.x = p.tx + Math.cos(a) * rho
      p.tz = p.z = p.tz + Math.sin(a) * rho
    })
  }
  // 一对一的层没有可移动的点，无需做任何一轮分离。
  if (pts.some((p) => !p.pinned)) {
    const radii = mapped.map(rOf)
    const minD = (i: number, j: number) => radii[i] + radii[j] + 1.4
    const maxD = 2 * radii.reduce((max, r) => Math.max(max, r), 0) + 1.4
    for (let it = 0; it < 100; it++) {
      if (it < 80) {
        for (const p of pts) {
          if (p.pinned) continue
          p.x += (p.tx - p.x) * 0.1
          p.z += (p.tz - p.z) * 0.1
        }
      }
      separate(pts, minD, maxD)
    }
  }
  for (const p of pts) out.set(p.id, { x: p.x, z: p.z })

  // ── 没有映射的：外圈，朝着本层邻居的方向 ──
  const orphans = nodes.filter((n) => !byAligned.has(n.id))
  if (orphans.length > 0) {
    const reach = pts.reduce((max, p) => Math.max(max, Math.hypot(p.x, p.z)), R)
    layoutRing(orphans, {
      R: reach,
      rOf,
      linkedPlaced: (id) => (ctx.intraNbrs.get(id) ?? []).filter((o) => byAligned.has(o)).map((o) => out.get(o)!),
      out,
    })
  }
}
