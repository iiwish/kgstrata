// 展开出来的子节点：在父节点旁边排成一张卡片（像 ER 图里的表），顶层节点不动
import type { PlacedNode, Resolved, ResolvedNode, StrataLayout } from '../types.js'
import { importanceOf } from './importance.js'
import { TAU, wrap } from './util.js'

/** 子节点画多大（世界单位） */
const CHILD_R = 0.2
/** 卡片的行距、名字每个字符大约占多宽、列与列之间的空、卡片离父节点边缘多远（世界单位，第一层子节点） */
const ROW = 1.1
const CHAR_W = 0.17
const COL_GAP = 0.6
const GAP = 0.7
/** 一列最多几行；行数在这之下按卡片接近方形来定 */
const MAX_ROWS = 20
/** 挑方向时，别的顶层节点离卡片至少留多远 */
const CLEAR = 0.8

/** How an expanded node's children are ordered on its card. `mapped`: the children mapped to another layer, one section per target (its top-level node), the largest section first; `keys`: children with a relation in their own layer to a node outside the parent (foreign keys); `rest`: the others. Within a section, data order. */
export interface ChildSections {
  mapped: { target: string; ids: string[] }[]
  keys: string[]
  rest: string[]
}

/** Sorts an expanded node's drawn children into card sections (see `ChildSections`). `kids` in data order; `topOf` gives a drawn node's top-level ancestor. */
export function childSections(kids: readonly ResolvedNode[], data: Resolved, topOf: (id: string) => string): ChildSections {
  const ids = new Set(kids.map((n) => n.id))
  const home = kids.length > 0 ? topOf(kids[0].id) : ''
  const targets = new Map<string, Set<string>>()
  const keyed = new Set<string>()
  for (const k of data.links) {
    for (const [mine, other] of [
      [k.source, k.target],
      [k.target, k.source],
    ]) {
      if (!ids.has(mine)) continue
      const t = topOf(other)
      const set = targets.get(mine)
      if (set) set.add(t)
      else targets.set(mine, new Set([t]))
    }
  }
  for (const l of data.layers) {
    for (const e of l.edges ?? []) {
      if (ids.has(e.source) && topOf(e.target) !== home) keyed.add(e.source)
      if (ids.has(e.target) && topOf(e.source) !== home) keyed.add(e.target)
    }
  }
  // 一个字段映射到几个本体时，归到这张表里字段最多的那个（一样多取 id 小的）
  const size = new Map<string, number>()
  for (const set of targets.values()) for (const t of set) size.set(t, (size.get(t) ?? 0) + 1)
  const better = (a: string, b: string) => size.get(a)! - size.get(b)! || (a < b ? 1 : a > b ? -1 : 0)
  const sections = new Map<string, string[]>()
  const keys: string[] = []
  const rest: string[] = []
  for (const n of kids) {
    const set = targets.get(n.id)
    if (set) {
      const t = [...set].reduce((a, b) => (better(a, b) >= 0 ? a : b))
      const arr = sections.get(t)
      if (arr) arr.push(n.id)
      else sections.set(t, [n.id])
    } else if (keyed.has(n.id)) keys.push(n.id)
    else rest.push(n.id)
  }
  const mapped = [...sections].map(([target, list]) => ({ target, ids: list }))
  mapped.sort((a, b) => b.ids.length - a.ids.length || (a.target < b.target ? -1 : a.target > b.target ? 1 : 0))
  return { mapped, keys, rest }
}

/** A card's rectangle on the plate: top-left corner (smallest x and z), width along x, height along z. */
export interface CardRect {
  x: number
  z: number
  w: number
  h: number
}

/**
 * Where a card of `w` × `h` goes next to a parent at (`px`, `pz`) with radius `pr`: of eight directions,
 * the one whose card covers the fewest of `others` (top-level nodes), ties broken towards pointing away
 * from the plate centre. A card must not overlap any of `avoid` (the cards of the parent's ancestors,
 * for a card inside a card): in each direction it is pushed further out until it is clear, and a longer
 * push costs more. `gap` is the space between the parent's edge and the card. Returns the card.
 */
export function cardCorner(px: number, pz: number, pr: number, w: number, h: number, others: readonly { x: number; z: number; r: number }[], avoid: readonly CardRect[] = [], gap = GAP): CardRect {
  const out = Math.hypot(px, pz) > 1e-6 ? Math.atan2(pz, px) : Math.PI / 2
  const margin = gap / 2
  const clear = (x0: number, z0: number) => avoid.every((a) => x0 + w + margin <= a.x || a.x + a.w + margin <= x0 || z0 + h + margin <= a.z || a.z + a.h + margin <= z0)
  let best: CardRect = { x: px + pr + gap, z: pz - h / 2, w, h }
  let bestCost = Infinity
  for (let k = 0; k < 8; k++) {
    // 从“背向盘心”起，左右交替往外试
    const turn = (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * (TAU / 8)
    const a = wrap(out + turn)
    const ux = Math.cos(a)
    const uz = Math.sin(a)
    const reach0 = pr + gap + Math.abs(ux) * (w / 2) + Math.abs(uz) * (h / 2)
    // 卡片里的卡片：沿这个方向往外推，直到不压着祖先的卡片
    let reach = reach0
    const step = Math.max(gap / 2, 0.05)
    for (let guard = 0; guard < 400 && !clear(px + ux * reach - w / 2, pz + uz * reach - h / 2); guard++) reach += step
    const x0 = px + ux * reach - w / 2
    const z0 = pz + uz * reach - h / 2
    if (!clear(x0, z0)) continue
    let hits = 0
    for (const o of others) {
      const dx = Math.max(x0 - o.x, 0, o.x - (x0 + w))
      const dz = Math.max(z0 - o.z, 0, o.z - (z0 + h))
      if (Math.hypot(dx, dz) < o.r + CLEAR) hits++
    }
    const cost = hits * 10 + Math.abs(turn) + (reach - reach0)
    if (cost < bestCost) {
      bestCost = cost
      best = { x: x0, z: z0, w, h }
    }
  }
  return best
}

/** Adds expanded children next to their parents on a laid-out graph, as a card: rows of names in columns, mapped children first (grouped by what they map to), then foreign keys, then the rest. The card goes on the side of the parent with the fewest other nodes. Top-level positions do not move, so expanding never reshuffles the picture, and a card depends only on its parent and the top-level nodes, so expanding one node never moves another's card. A child's importance is its `importance` (or deprecated `weight`), else its rank by degree among its siblings. A mapped child takes the colour of the group of what it maps to, a foreign key its parent's, the rest none (unless the data gives them a group). `base` is the collapsed layout, `data` the graph drawn now. Children join their parent's mapping block; mappings to children take the class of the rolled-up mapping. */
export function placeChildren(base: StrataLayout, data: Resolved): StrataLayout {
  const nodes = new Map(base.nodes)
  const radii = [...base.radii]
  const linkClass = new Map(base.linkClass)
  const groupIndex = new Map(data.groups.map((g, i) => [g.id, i]))
  const parentOf = new Map<string, string>()
  const groupOf = new Map<string, string | undefined>()
  const degree = new Map<string, number>()
  const bump = (id: string) => degree.set(id, (degree.get(id) ?? 0) + 1)
  for (const l of data.layers) {
    for (const n of l.nodes) {
      groupOf.set(n.id, n.group)
      if (n.parent !== undefined) parentOf.set(n.id, n.parent)
    }
    for (const e of l.edges ?? []) {
      bump(e.source)
      bump(e.target)
    }
  }
  for (const k of data.links) {
    bump(k.source)
    bump(k.target)
  }
  const top = (id: string) => {
    let cur = id
    for (let p = parentOf.get(cur); p !== undefined; p = parentOf.get(cur)) cur = p
    return cur
  }
  data.layers.forEach((layer, li) => {
    const kids = new Map<string, ResolvedNode[]>()
    for (const n of layer.nodes) {
      if (n.parent === undefined) continue
      const arr = kids.get(n.parent)
      if (arr) arr.push(n)
      else kids.set(n.parent, [n])
    }
    // 挑方向时要躲开的：这一层的顶层节点（不看别的卡片：展开一个节点不该挪动另一张卡片）
    const tops: PlacedNode[] = []
    /** 摆好了的卡片：父节点 id → 卡片 */
    const cards = new Map<string, CardRect>()
    for (const p of base.nodes.values()) if (p.layer === li && p.depth === 0) tops.push(p)
    // 一层一层往里摆：父节点先有位置，子节点才有地方排
    let pending = [...kids.keys()]
    while (pending.length > 0) {
      const ready = pending.filter((id) => nodes.has(id))
      if (ready.length === 0) break
      pending = pending.filter((id) => !nodes.has(id))
      for (const pid of ready) {
        const p = nodes.get(pid)!
        const list = kids.get(pid)!
        const byId = new Map(list.map((n) => [n.id, n]))
        // 兄弟之间按连接数排名（和顶层节点在同一层里排名一样）：名字互相避让时连得多的字段先占位
        const imp = importanceOf(list, (id) => degree.get(id) ?? 0)
        const sec = childSections(list, data, top)
        const colour = new Map<string, number>()
        for (const s of sec.mapped) {
          const gi = groupIndex.get(groupOf.get(s.target) ?? '') ?? -1
          for (const id of s.ids) colour.set(id, gi)
        }
        for (const id of sec.keys) colour.set(id, p.group)
        const order = [...sec.mapped.flatMap((s) => s.ids), ...sec.keys, ...sec.rest]

        // 卡片：一列一列往下排；行数让卡片接近方形，一列不超过 MAX_ROWS 行
        const scale = Math.pow(0.6, p.depth)
        const row = ROW * scale
        const widthOf = (id: string) => (byId.get(id)!.label.length * CHAR_W + COL_GAP) * scale
        const avg = order.reduce((a, id) => a + widthOf(id), 0) / order.length
        const rows = Math.min(order.length, MAX_ROWS, Math.max(6, Math.ceil(Math.sqrt((order.length * avg) / row))))
        const cols = Math.ceil(order.length / rows)
        const colW: number[] = []
        for (let c = 0; c < cols; c++) colW.push(Math.max(1.2 * scale, ...order.slice(c * rows, (c + 1) * rows).map(widthOf)))
        const w = colW.reduce((a, b) => a + b, 0)
        const h = rows * row
        // 卡片里的卡片：躲开祖先的卡片（只看祖先，不看别的卡片：展开一个节点不该挪动另一张卡片）
        const avoid: CardRect[] = []
        for (let a = parentOf.get(pid); a !== undefined; a = parentOf.get(a)) {
          const c = cards.get(a)
          if (c) avoid.push(c)
        }
        const corner = cardCorner(
          p.x,
          p.z,
          p.r,
          w,
          h,
          tops.filter((o) => o.id !== pid),
          avoid,
          GAP * scale,
        )
        cards.set(pid, corner)
        const r = CHILD_R * Math.pow(0.8, p.depth)
        let left = corner.x
        order.forEach((id, i) => {
          const c = Math.floor(i / rows)
          if (i > 0 && i % rows === 0) left += colW[c - 1]
          const n = byId.get(id)!
          const x = left + colW[c] / 2
          const z = corner.z + (i - c * rows + 0.5) * row
          const own = n.group !== undefined ? groupIndex.get(n.group) : undefined
          nodes.set(id, {
            id,
            layer: li,
            x,
            z,
            r,
            group: own ?? colour.get(id) ?? -1,
            depth: p.depth + 1,
            degree: degree.get(id) ?? 0,
            importance: imp.get(id)!,
            blocks: p.blocks,
          })
          radii[li] = Math.max(radii[li] ?? 0, Math.hypot(x, z) + r + 2.5)
        })
      }
    }
  })
  // 连到子节点上的映射：收起时它上卷成了“顶层祖先之间”的那条映射，归类跟着它
  for (const k of data.links) {
    if (linkClass.has(k.id)) continue
    const cls = base.linkClass.get(`${top(k.source)}|${k.type ?? ''}|${top(k.target)}`)
    if (cls) linkClass.set(k.id, cls)
  }
  return { ...base, nodes, radii, linkClass }
}
