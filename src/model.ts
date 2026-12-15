import { mixHex } from './color.js'
import { childSections } from './layout/children.js'
import { DARK, inkOf, type Theme } from './theme.js'
import type { BaseEdge, BaseNode, LinkClass, NodeShape, PlacedNode, Resolved, ResolvedLink, ResolvedNode, StrataLayout } from './types.js'
import type { RendererBase } from './renderer/index.js'

export const DEFAULT_SHAPE: NodeShape = 'bead'

/**
 * 星等 0..5（0 最亮）。星空里极少数星很亮、绝大多数很暗：按名次分，前几个是 0 等，
 * 前十来个 1 等，再往后按分位落到 2、3、4 等。展开出来的子节点是 4 等：它们是细节，不抢父节点的戏。
 */
export function magnitudeOf(p: PlacedNode, count: number): number {
  if (p.depth > 0) return 4
  const imp = p.importance
  if (imp >= Math.max(0.9, 1 - 3.5 / count)) return 0
  if (imp >= Math.max(0.8, 1 - 10 / count)) return 1
  if (imp >= Math.max(0.4, 1 - 60 / count)) return 2
  return imp >= 0.15 ? 3 : 4
}

/** 数据 + 布局整理成渲染器和样式要用的索引 */
export interface Model {
  data: Resolved
  layout: StrataLayout
  base: { nodes: BaseNode[]; edges: BaseEdge[] }
  specs: ResolvedNode[]
  index: Map<string, number>
  /** 每个节点的邻居（所有边，含跨层） */
  adj: number[][]
  /** 每个节点关联的边 */
  incident: number[][]
  /** "s,t" → 边下标（两个方向都登记） */
  edgeAt: Map<string, number>
  /** 关系的类型（落地、外键……）；没写类型的是空串 */
  edgeTag: string[]
  /** 每条边的关系 id（Resolved 里的，上卷过的是上卷后的）；父节点到子节点的包含线是空串 */
  edgeId: string[]
  /** 与绘制下标一一对应，保留平行边和上卷信息。包含线没有原始关系。 */
  edgeSpec: (ResolvedLink | null)[]
  /** 跨层的边是哪一种映射线；不是映射（或不是跨层）为 null */
  edgeClass: (LinkClass | null)[]
  groupColors: string[]
  /** 每个节点所在的全部对应块（夹在中间的层会同时在上下两个块里） */
  blocksOf: number[][]
  renderer: RendererBase
  /** 这张图用的主题：样式、路径、节点的本色都按它 */
  theme: Theme
  /** 每层按哪个分组着色（下标对层；没有分组的层是 undefined）。BaseNode.group 是这个分组里的组 */
  coloring: (string | undefined)[]
}

/**
 * 每层按哪个分组着色：colorBy 里给了、而且这份数据里有这个分组的，用它；否则用这层自己的分组（布局的那个）。
 * 没有分组的层是 undefined
 */
export function colorGroupings(data: Resolved, colorBy: Readonly<Record<string, string>> = {}): (string | undefined)[] {
  const known = new Set(data.groups.map((g) => g.grouping))
  return data.layers.map((l) => {
    const want = Object.hasOwn(colorBy, l.id) ? colorBy[l.id] : undefined
    return typeof want === 'string' && known.has(want) ? want : l.grouping
  })
}

/**
 * 展开出来的子节点（字段）的颜色，按卡片的规则，默认和 colorBy 一样：
 * 自己在着色分组里有组的用自己的；映射出去的取它映射到的那个节点现在画的颜色；外键取父节点现在画的颜色；其余没有组（灰）。
 * 父节点先定好再定子节点（按深度一层一层来），映射到的节点是顶层节点，颜色已经定了
 */
function childColours(data: Resolved, nodes: BaseNode[], index: Map<string, number>, coloring: (string | undefined)[]) {
  const parentOf = new Map<string, string>()
  for (const l of data.layers) for (const n of l.nodes) if (n.parent !== undefined) parentOf.set(n.id, n.parent)
  if (parentOf.size === 0) return
  const top = (id: string) => {
    let cur = id
    for (let p = parentOf.get(cur); p !== undefined; p = parentOf.get(cur)) cur = p
    return cur
  }
  const depth = (id: string) => {
    let d = 0
    for (let p = parentOf.get(id); p !== undefined; p = parentOf.get(p)) d++
    return d
  }
  data.layers.forEach((layer, li) => {
    const by = coloring[li]
    const kids = new Map<string, ResolvedNode[]>()
    for (const n of layer.nodes) {
      if (n.parent === undefined) continue
      const arr = kids.get(n.parent)
      if (arr) arr.push(n)
      else kids.set(n.parent, [n])
    }
    const parents = [...kids.keys()].sort((a, b) => depth(a) - depth(b))
    for (const pid of parents) {
      const list = kids.get(pid)!
      const pi = index.get(pid)
      const sec = childSections(list, data, top)
      const want = new Map<string, number>()
      for (const s of sec.mapped) {
        const ti = index.get(s.target)
        for (const id of s.ids) want.set(id, ti !== undefined ? nodes[ti].group : -1)
      }
      for (const id of sec.keys) want.set(id, pi !== undefined ? nodes[pi].group : -1)
      for (const n of list) {
        // 数据里给了这个字段在着色分组里的组：照给的
        const own = by === layer.grouping ? n.group !== undefined : by !== undefined && !!n.groups && Object.hasOwn(n.groups, by)
        const i = index.get(n.id)
        if (own || i === undefined) continue
        nodes[i].group = want.get(n.id) ?? -1
      }
    }
  })
}

/** colorBy：层的 id → 按哪个分组着色（StrataOptions.colorBy）。只换颜色，布局（领域的扇区）照旧 */
export function buildModel(data: Resolved, layout: StrataLayout, theme: Theme = DARK, colorBy: Readonly<Record<string, string>> = {}): Model {
  const nodes: BaseNode[] = []
  const specs: ResolvedNode[] = []
  const index = new Map<string, number>()
  const groupAt = new Map(data.groups.map((g, i) => [g.id, i]))
  const coloring = colorGroupings(data, colorBy)
  data.layers.forEach((layer, li) => {
    // 名次只在顶层节点里排：展开几张表不该让别的节点掉档
    const count = layer.nodes.filter((n) => n.parent === undefined).length
    const by = coloring[li]
    const same = by === layer.grouping
    const byId = new Map(layer.nodes.map((n) => [n.id, n]))
    // 节点在着色分组里的组：自己没有的跟着最近的有组的祖先。展开出来的子节点随后由 childColours 按卡片的规则改写（自己有组的除外）
    const keyOf = (n: ResolvedNode | undefined): string | undefined => {
      for (let k = 0; n && k < 64; k++, n = n.parent !== undefined ? byId.get(n.parent) : undefined) {
        if (by !== undefined && n.groups && Object.hasOwn(n.groups, by)) return n.groups[by]
      }
      return undefined
    }
    for (const n of layer.nodes) {
      const p = layout.nodes.get(n.id)
      if (!p) continue
      // 按布局的分组着色时用布局给的组（注入的布局可能自己定了组）；换了分组时按节点在那个分组里的组
      const key = same ? undefined : keyOf(n)
      const group = same ? p.group : key !== undefined ? (groupAt.get(key) ?? -1) : -1
      index.set(n.id, nodes.length)
      nodes.push({ id: n.id, layer: li, shape: n.shape ?? DEFAULT_SHAPE, r: p.r, group, mono: !!n.mono, mag: magnitudeOf(p, count) })
      specs.push(n)
    }
  })
  childColours(data, nodes, index, coloring)
  const edges: BaseEdge[] = []
  const edgeTag: string[] = []
  const edgeClass: (LinkClass | null)[] = []
  const edgeId: string[] = []
  const edgeSpec: (ResolvedLink | null)[] = []
  const add = (s: string, t: string, kind: BaseEdge['kind'], spec: ResolvedLink | null, cls: LinkClass | null = null) => {
    const a = index.get(s)
    const b = index.get(t)
    if (a === undefined || b === undefined || a === b) return
    edges.push({ s: a, t: b, kind })
    edgeSpec.push(spec)
    edgeTag.push(spec?.type ?? '')
    edgeId.push(spec?.id ?? '')
    edgeClass.push(cls)
  }
  data.layers.forEach((layer) => {
    for (const n of layer.nodes) if (n.parent !== undefined) add(n.parent, n.id, 'contain', null)
    for (const e of layer.edges ?? []) add(e.source, e.target, 'intra', e)
  })
  for (const l of data.links) add(l.source, l.target, 'cross', l, layout.linkClass.get(l.id) ?? null)
  const adj: number[][] = nodes.map(() => [])
  const incident: number[][] = nodes.map(() => [])
  const edgeAt = new Map<string, number>()
  edges.forEach((e, i) => {
    adj[e.s].push(e.t)
    adj[e.t].push(e.s)
    incident[e.s].push(i)
    incident[e.t].push(i)
    edgeAt.set(`${e.s},${e.t}`, i)
    if (!edgeAt.has(`${e.t},${e.s}`)) edgeAt.set(`${e.t},${e.s}`, i)
  })
  // 亮色：为暗底挑的颜色（数据里写的、DARK 色板里取的）压深到纸上站得住
  const groupColors = data.groups.map((g) => (theme.scheme === 'light' ? inkOf(g.color) : g.color))
  const anchor = Math.max(layout.anchor, 0)
  const renderer: RendererBase = {
    nodes,
    edges,
    layers: data.layers.length,
    anchor,
    plates: {
      anchor,
      groups: data.groups.map((g, gi) => ({ color: groupColors[gi], name: g.name, angle: layout.groups[gi]?.angle ?? 0 })),
      // 疆域（领域名写在哪）按布局的分组；基准层换了着色的分组时，领域名退成灰的：它说的是“在哪”，不再是“什么颜色”
      territories: [...new Set(data.layers[anchor]?.nodes.map((n) => layout.nodes.get(n.id)?.group ?? -1).filter((g) => g >= 0))],
      greyNames: data.layers[anchor] !== undefined && coloring[anchor] !== data.layers[anchor].grouping,
      plates: data.layers.map((layer, li) => {
        const members = nodes.filter((n) => n.layer === li)
        return {
          index: li,
          radius: layout.radii[li] ?? 12,
          name: layer.name,
          // 盘边写的数：顶层节点数（展开出来的子节点不算，和 LayerInfo.count 一样）
          count: data.layers[li].nodes.filter((n) => n.parent === undefined).length,
          // 基准层和对齐过来的图各一种点阵色
          tone: li !== anchor ? theme.tone.aligned : theme.tone.primary,
          nodes: members.map((n) => {
            const p = layout.nodes.get(n.id)!
            return { x: p.x, z: p.z, group: n.group, weight: p.importance }
          }),
        }
      }),
    },
  }
  const blocksOf = nodes.map((n) => layout.nodes.get(n.id)?.blocks ?? [])
  return { data, layout, base: { nodes, edges }, specs, index, adj, incident, edgeAt, edgeTag, edgeId, edgeSpec, edgeClass, groupColors, blocksOf, renderer, theme, coloring }
}

/** 节点的本色：饱和的领域色，只往白里兑一点。没有领域的用中性的浅蓝灰 */
export function nodeColor(m: Model, i: number): string {
  const n = m.base.nodes[i]
  const gc = n.group >= 0 ? m.groupColors[n.group] : m.theme.ungrouped
  return mixHex(gc, '#ffffff', m.theme.starWhite)
}
