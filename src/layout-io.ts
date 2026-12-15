// 布局的存取：StrataLayout ↔ JSON（两张 Map 换成数组），以及注入的布局能不能用。
// 纯数据，不引入 three、d3：headless 里算好、存到服务端的布局，拿回来直接交给 StrataOptions.layout。

import { message, type Locale, type MessageOverrides } from './locale.js'
import type { BlockType, DataIssue, LinkClass, PlacedNode, Resolved, StrataLayout, StrataLayoutJSON } from './types.js'

/** A layout as a value `JSON.stringify` can write. Map order is kept. */
export function layoutToJSON(layout: StrataLayout): StrataLayoutJSON {
  return {
    format: 1,
    nodes: [...layout.nodes.values()].map((n) => ({ ...n, blocks: [...n.blocks] })),
    radii: [...layout.radii],
    groups: layout.groups.map((g) => ({ ...g, centroid: [g.centroid[0], g.centroid[1]] })),
    anchor: layout.anchor,
    blocks: layout.blocks.map((b) => ({ ...b, anchors: [...b.anchors], aligned: [...b.aligned], center: [b.center[0], b.center[1]] })),
    linkClass: [...layout.linkClass.entries()],
  }
}

const LINK_CLASSES: readonly LinkClass[] = ['primary', 'inner', 'outer']
const BLOCK_TYPES: readonly BlockType[] = ['one-one', 'one-many', 'many-one', 'many-many']
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const positive = (v: unknown) => isNum(v) && v > 0
const natural = (v: number) => Number.isSafeInteger(v) && v >= 0
const index = (v: number, length: number) => natural(v) && v < length
const point = (v: unknown) => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1])

// 缓存和布局提供者共用校验。空图没有基准层，空的一层仍有半径和基准层。
function validLayout(layout: StrataLayout): boolean {
  const { nodes, radii, anchor, groups, blocks, linkClass } = layout
  if (!(nodes instanceof Map) || !(linkClass instanceof Map) || !Array.isArray(radii) || !Array.isArray(groups) || !Array.isArray(blocks)) return false
  if (radii.length ? !index(anchor, radii.length) : anchor !== -1) return false
  for (const r of radii) if (!positive(r)) return false
  for (const [key, n] of nodes) {
    if (typeof key !== 'string' || !n || n.id !== key || !index(n.layer, radii.length) || !isNum(n.x) || !isNum(n.z) || !positive(n.r)) return false
    if (!natural(n.depth) || !natural(n.degree) || !isNum(n.importance) || n.importance < 0 || n.importance > 1) return false
    if ((n.group !== -1 && !index(n.group, groups.length)) || !Array.isArray(n.blocks)) return false
    for (const i of n.blocks) if (!index(i, blocks.length)) return false
  }
  for (const [i, g] of groups.entries()) {
    if (!g || g.index !== i || typeof g.id !== 'string' || !point(g.centroid) || !isNum(g.angle) || !isNum(g.span) || g.span < 0 || !isNum(g.spread) || g.spread < 0) return false
  }
  for (const [i, b] of blocks.entries()) {
    if (!b || b.index !== i || !BLOCK_TYPES.includes(b.type) || !point(b.center)) return false
    if (!index(b.anchorLayer, radii.length) || !index(b.alignedLayer, radii.length) || b.anchorLayer === b.alignedLayer) return false
    if (!Array.isArray(b.anchors) || !b.anchors.length || !Array.isArray(b.aligned) || !b.aligned.length) return false
    // 多层图里一个块的定位端可能来自多个已摆好的层，anchorLayer 记的是第一个。
    if (nodes.get(b.anchors[0])?.layer !== b.anchorLayer) return false
    for (const id of b.anchors) if (!nodes.has(id) || nodes.get(id)!.layer === b.alignedLayer) return false
    for (const id of b.aligned) if (nodes.get(id)?.layer !== b.alignedLayer) return false
  }
  for (const [id, cls] of linkClass) if (typeof id !== 'string' || !LINK_CLASSES.includes(cls)) return false
  return true
}

/** Reads a layout back from JSON (`JSON.parse` of it, or `layoutToJSON`'s result). Throws `TypeError` on a wrong shape; whether every node is placed is checked by `setData` (see `checkLayout`). */
export function layoutFromJSON(json: unknown): StrataLayout {
  const j = json as Partial<StrataLayoutJSON> | null
  if (!j || typeof j !== 'object' || j.format !== 1) throw new TypeError('kgstrata: not a layout written by layoutToJSON (format 1)')
  if (!Array.isArray(j.nodes) || !Array.isArray(j.radii) || !Array.isArray(j.groups) || !Array.isArray(j.blocks) || !Array.isArray(j.linkClass) || !isNum(j.anchor))
    throw new TypeError('kgstrata: layout JSON is missing nodes, radii, groups, blocks, linkClass or anchor')
  const nodes = new Map<string, PlacedNode>()
  for (const n of j.nodes) {
    if (!n || typeof n.id !== 'string' || nodes.has(n.id) || !Array.isArray(n.blocks)) throw new TypeError('kgstrata: invalid or duplicate layout node')
    nodes.set(n.id, { ...n, blocks: [...n.blocks] })
  }
  const linkClass = new Map<string, LinkClass>()
  for (const pair of j.linkClass) {
    if (!Array.isArray(pair) || pair.length !== 2 || linkClass.has(pair[0])) throw new TypeError('kgstrata: invalid or duplicate layout linkClass')
    linkClass.set(pair[0], pair[1])
  }
  if (!validLayout({ nodes, radii: j.radii, groups: j.groups, anchor: j.anchor, blocks: j.blocks, linkClass })) {
    throw new TypeError('kgstrata: invalid layout positions, radii, anchor, groups, blocks or linkClass')
  }
  return {
    nodes,
    radii: [...j.radii],
    groups: j.groups.map((g) => ({ ...g, centroid: [g.centroid[0], g.centroid[1]] })),
    anchor: j.anchor,
    blocks: j.blocks.map((b) => ({ ...b, anchors: [...b.anchors], aligned: [...b.aligned], center: [b.center[0], b.center[1]] })),
    linkClass,
  }
}

/** Checks layout geometry and indexes, layer count, node coverage and an optional requested anchor layer id. Returns `null` when it fits, otherwise a `warning` (`code: 'layout-incomplete'`). */
export function checkLayout(data: Resolved, layout: StrataLayout | null | undefined, locale?: Locale, overrides?: MessageOverrides, anchor?: string): DataIssue | null {
  const missing: string[] = []
  const nodes = layout?.nodes instanceof Map ? layout.nodes : null
  data.layers.forEach((l, li) => {
    for (const n of l.nodes) {
      const p = nodes?.get(n.id)
      if (!p || p.id !== n.id || p.layer !== li || !isNum(p.x) || !isNum(p.z) || !positive(p.r)) missing.push(n.id)
    }
  })
  const requested = anchor === undefined ? -1 : data.layers.findIndex((l) => l.id === anchor)
  if (missing.length === 0 && layout && validLayout(layout) && layout.radii.length === data.layers.length &&
      (requested < 0 || layout.anchor === requested) && layout.groups.every((g, i) => data.groups[i]?.id === g.id)) return null
  const key = missing.length || overrides?.['issue.layout-incomplete'] ? 'issue.layout-incomplete' : 'issue.layout-invalid'
  return {
    level: 'warning',
    code: 'layout-incomplete',
    message: message(locale, key, { count: missing.length, node: missing[0] ?? '-' }, overrides),
    ...(missing[0] !== undefined ? { id: missing[0] } : {}),
  }
}
