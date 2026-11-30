// 布局：解析后的数据（Resolved）→ StrataLayout。全程确定性——初始位置只由 id 的哈希决定，d3-force 本身的随机源是固定种子。
// 主图层力导（primary.ts），其余的层对齐到它（aligned.ts），展开出来的子节点最后围着父节点摆（children.ts）。
import type { GroupTerritory, LayoutOptions, LinkClass, MappingBlock, PlacedNode, Resolved, ResolvedNode, StrataLayout } from '../types.js'
import { layoutAligned, type Mapping } from './aligned.js'
import { placeChildren } from './children.js'
import { importanceOf } from './importance.js'
import { layoutPrimary } from './primary.js'
import { centroidOf, TAU, wrap, type Pos } from './util.js'

export function layoutStrata(data: Resolved, opts: LayoutOptions = {}): StrataLayout {
  const R = opts.radius ?? 26
  const layers = data.layers
  const groupIndex = new Map(data.groups.map((g, i) => [g.id, i]))
  const nodeLayer = new Map<string, number>()
  const specOf = new Map<string, ResolvedNode>()
  // 这里只摆顶层节点；展开出来的子节点最后围着父节点摆（placeChildren）
  const tops = layers.map((l) => l.nodes.filter((n) => n.parent === undefined))
  tops.forEach((nodes, li) =>
    nodes.forEach((n) => {
      if (!nodeLayer.has(n.id)) {
        nodeLayer.set(n.id, li)
        specOf.set(n.id, n)
      }
    }),
  )

  // 邻接：同层边、跨层 links 都算进 degree
  const degree = new Map<string, number>()
  const intraNbrs = new Map<string, string[]>()
  const linkNbrs = new Map<string, string[]>()
  const bump = (id: string) => degree.set(id, (degree.get(id) ?? 0) + 1)
  const push = (m: Map<string, string[]>, a: string, b: string) => {
    const arr = m.get(a)
    if (arr) arr.push(b)
    else m.set(a, [b])
  }
  const intraEdges: [string, string][][] = layers.map(() => [])
  layers.forEach((l, li) => {
    for (const e of l.edges ?? []) {
      if (e.source === e.target) continue
      if (nodeLayer.get(e.source) !== li || nodeLayer.get(e.target) !== li) continue
      intraEdges[li].push([e.source, e.target])
      bump(e.source)
      bump(e.target)
      push(intraNbrs, e.source, e.target)
      push(intraNbrs, e.target, e.source)
    }
  })
  for (const k of data.links) {
    if (k.source === k.target || !nodeLayer.has(k.source) || !nodeLayer.has(k.target)) continue
    bump(k.source)
    bump(k.target)
    push(linkNbrs, k.source, k.target)
    push(linkNbrs, k.target, k.source)
  }
  const deg = (id: string) => degree.get(id) ?? 0
  const radiusOf = (n: ResolvedNode): number => 0.28 + 0.05 * Math.min(deg(n.id), 10)

  // 几张图之间的映射数：挑基准、定摆放顺序都用它
  const between = layers.map(() => layers.map(() => 0))
  for (const k of data.links) {
    const a = nodeLayer.get(k.source)
    const b = nodeLayer.get(k.target)
    if (a === undefined || b === undefined || a === b) continue
    between[a][b]++
    between[b][a]++
  }
  // 基准：指定的那张图；没指定就挑和别的图映射最多的那张——它是别的图都要对上的那一张。一样多时取靠前的
  let anchorIdx = opts.anchor !== undefined ? layers.findIndex((l) => l.id === opts.anchor) : -1
  if (anchorIdx < 0) {
    let most = -1
    layers.forEach((_, i) => {
      const c = between[i].reduce((x, y) => x + y, 0)
      if (c > most) {
        most = c
        anchorIdx = i
      }
    })
  }

  // 扇区：张角 ∝ max(成员数, 1.5)，从 -π/2 逆时针排
  const anchorNodes = anchorIdx >= 0 ? tops[anchorIdx].filter((n) => nodeLayer.get(n.id) === anchorIdx) : []
  const counts = data.groups.map(() => 0)
  for (const n of anchorNodes) {
    const gi = n.group !== undefined ? groupIndex.get(n.group) : undefined
    if (gi !== undefined) counts[gi]++
  }
  // 扇区只分给主图层那个分组维度里的组：别的维度的组（比如表按库分的那些）不占地方
  const scope = anchorIdx >= 0 ? layers[anchorIdx].grouping : undefined
  const weights = counts.map((c, i) => (scope === undefined || data.groups[i].grouping === undefined || data.groups[i].grouping === scope ? Math.max(c, 1.5) : 0))
  const totalW = weights.reduce((a, b) => a + b, 0) || 1
  const sectors: { angle: number; span: number }[] = []
  {
    let start = -Math.PI / 2
    for (const w of weights) {
      const span = (w / totalW) * TAU
      sectors.push({ angle: wrap(start + span / 2), span })
      start += span
    }
  }

  const pos = new Map<string, Pos>()
  const blocks: MappingBlock[] = []
  /** 每个节点所在的对应块：夹在中间的层会同时在上下两个块里 */
  const blocksOf = new Map<string, number[]>()
  const linkClass = new Map<string, LinkClass>()

  // ── 主图层 ──
  if (anchorIdx >= 0) {
    layoutPrimary(anchorNodes, intraEdges[anchorIdx], {
      R,
      groupIndex,
      sectors,
      deg,
      intraNbrs,
      rWorld: radiusOf,
      out: pos,
    })
  }

  // 领域的重心按主图层的声明成员算；没有成员的领域落在扇区中线 0.5R 处
  const territories: GroupTerritory[] = data.groups.map((g, i) => {
    const members = anchorNodes.filter((n) => n.group === g.id).map((n) => pos.get(n.id)!)
    const s = sectors[i]
    const c = centroidOf(members) ?? { x: Math.cos(s.angle) * 0.5 * R, z: Math.sin(s.angle) * 0.5 * R }
    let spread = 0
    for (const m of members) spread = Math.max(spread, Math.hypot(m.x - c.x, m.z - c.z))
    return { index: i, id: g.id, angle: s.angle, span: s.span, centroid: [c.x, c.z], spread }
  })

  // ── 其余层 ──
  // 每次挑和已经摆好的图映射最多的那张，这样它总有东西可以对齐
  const ref = anchorIdx >= 0 ? anchorIdx : 0
  const order: number[] = []
  {
    const placedGraphs = anchorIdx >= 0 ? [anchorIdx] : []
    const rest = layers.map((_, i) => i).filter((i) => i !== anchorIdx)
    while (rest.length > 0) {
      const score = (i: number) => placedGraphs.reduce((x, p) => x + between[i][p], 0)
      rest.sort((a, b) => score(b) - score(a) || Math.abs(a - ref) - Math.abs(b - ref) || a - b)
      const next = rest.shift()!
      order.push(next)
      placedGraphs.push(next)
    }
  }

  for (const li of order) {
    const nodes = tops[li].filter((n) => nodeLayer.get(n.id) === li)
    // 映射：一端在这一层，另一端在已经摆好的层
    const inLayer = new Set(nodes.map((n) => n.id))
    const maps: Mapping[] = []
    data.links.forEach((k, index) => {
      const a = inLayer.has(k.target) ? k.source : inLayer.has(k.source) ? k.target : null
      if (a === null || k.source === k.target) return
      const f = a === k.source ? k.target : k.source
      const al = nodeLayer.get(a)
      if (al === undefined || al === li || !pos.has(a)) return
      const w = typeof k.weight === 'number' && Number.isFinite(k.weight) && k.weight > 0 ? k.weight : 1
      maps.push({ index, id: k.id, anchor: a, aligned: f, weight: w, primary: !!k.primary })
    })
    if (maps.length > 0) layoutAligned(nodes, maps, { R, li, rOf: radiusOf, intraNbrs, out: pos, blocks, blocksOf, layerOf: (id) => nodeLayer.get(id) ?? -1, linkClass })
    else {
      // 和已经摆好的图一条映射都没有：没东西可对齐，就自己按力导摆
      layoutPrimary(nodes, intraEdges[li], { R, groupIndex, sectors, deg, intraNbrs, rWorld: radiusOf, out: pos })
    }
  }

  // ── 汇总 ──
  const placed = new Map<string, PlacedNode>()
  const radii: number[] = []
  layers.forEach((_, li) => {
    const nodes = tops[li].filter((n) => nodeLayer.get(n.id) === li)
    const imp = importanceOf(nodes, deg)
    let maxR = 0
    for (const n of nodes) {
      const p = pos.get(n.id) ?? { x: 0, z: 0 }
      const r = radiusOf(n)
      maxR = Math.max(maxR, Math.hypot(p.x, p.z) + r)
      const gi = n.group !== undefined ? groupIndex.get(n.group) : undefined
      placed.set(n.id, {
        id: n.id,
        layer: li,
        x: p.x,
        z: p.z,
        r,
        group: gi ?? -1,
        depth: 0,
        degree: deg(n.id),
        importance: imp.get(n.id)!,
        blocks: blocksOf.get(n.id) ?? [],
      })
    }
    radii.push(Math.max(maxR + 2.5, 0.45 * R, 8))
  })

  const layout: StrataLayout = { nodes: placed, radii, groups: territories, anchor: anchorIdx, blocks, linkClass }
  return layers.some((l) => l.nodes.some((n) => n.parent !== undefined)) ? placeChildren(layout, data) : layout
}
