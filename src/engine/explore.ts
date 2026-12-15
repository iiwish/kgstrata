import { pathOverlay, type PathComparison } from '../comparison.js'
import type { Model } from '../model.js'
import type { EdgeKind } from '../types.js'
import { emit, hiddenOf, type Core } from './core.js'
import { camera, fitPoints, framePlane, nodePoints, rememberCamera } from './shots.js'

/** Restrictions applied to every step, relative to the node being visited. */
export interface ExplorationFilter {
  direction?: 'both' | 'outgoing' | 'incoming'
  /** Allowed relation type ids. Null denotes untyped relations. Omit for all types. */
  types?: readonly (string | null)[]
  /** Include parent-to-child edges. Defaults to true only when types is omitted. */
  containment?: boolean
}

/** A node and the first edge by which it was reached. */
export interface ExplorationNode {
  id: string
  label: string
  layerName: string
  color: string
  distance: number
  via: null | {
    kind: EdgeKind
    id?: string
    type?: string
    label?: string
    /** The original edge points back to the preceding node. */
    reversed: boolean
  }
}

/** A temporary view of the visible, projected graph. The source is the selection. */
export interface NodeExploration {
  source: string
  /** Null for path discovery. */
  hops: 1 | 2 | null
  /** Null for a neighbourhood or while picking the destination. */
  target: string | null
  filter: ExplorationFilter
  /** Up to three loopless paths in hop order. Parallel edges count as different routes. */
  paths: readonly (readonly ExplorationNode[])[]
  /** Index into paths, or -1 when no path is displayed. */
  pathIndex: number
  /** Present while the graph shows all candidate paths together. Nodes still follows the active path. */
  comparison?: PathComparison
  /** The search budget stopped the search for further alternatives. */
  limited: boolean
  /** Breadth-first neighbourhood or active path, including the source. Empty while picking or disconnected. */
  nodes: readonly ExplorationNode[]
}

export function frameExploration(c: Core, duration: number) {
  const m = c.model
  if (!m) return
  if (c.subgraph?.result.picking) return camera(c, 'overview', duration)
  const overlay = c.state.scope?.overlay
  const ids = c.subgraph?.result.nodes ?? (overlay ? Array.from(overlay.nodes.keys(), i => m.base.nodes[i].id) : c.exploration?.result.nodes.map(n => n.id))
  if (!ids?.length) return
  // 短屏上下都有面板，路径序号与标签需要额外的取景余量。
  const height = c.renderer.height * c.renderer.rig.fitHeight
  const reserve = overlay ? 350 : c.state.scope?.plane ? 314 : c.state.scope?.path ? 304 : c.subgraph ? 294 : 0
  const margin = reserve ? Math.max(1.12, Math.min(2.1, reserve / height)) : 1.12
  const placement = c.subgraph?.result.placement
  if (placement?.mode === 'free') return framePlane(c, placement.positions, duration, margin)
  const points = nodePoints(m, ids, id => m.index.get(id)!)
  fitPoints(c, points, { duration, elevation: 0.58, margin: ids.length === 1 ? 2.6 : margin })
}

export function clearExploration(c: Core, duration = 0) {
  const session = c.subgraph ?? c.exploration
  if (!session || c.disposed) return
  const event = c.subgraph ? 'subgraph' : 'explore'
  c.subgraph = undefined
  c.exploration = undefined
  c.state.scope = undefined
  session.restore(duration)
  emit(c, event, null)
}

type Allows = (edge: number, from: number) => boolean

// 反向广搜给出到终点的距离下界（rank = 距离 + 1）。迭代加深只扩展可能在本轮到达的分支。
// 用边下标记录路线，保留平行关系；栈上的节点不能再入栈，长链也不递归。
function alternatives(m: Model, start: number, end: number, rank: Int32Array, allows: Allows) {
  const routes: number[][] = []
  const edges = m.base.edges
  const used = new Uint8Array(rank.length)
  const path: number[] = []
  const stack = [start], cursor = [0]
  let bound = rank[start] - 1
  // 第一条最短路径上距离严格递减，至多检查 2E 个端点；只限制额外绕行的工作量。
  let budget = Math.max(100_000, edges.length * 8)
  while (bound >= 0 && bound < rank.length) {
    let next = Infinity
    used[start] = 1
    while (stack.length) {
      const depth = stack.length - 1
      const i = stack[depth]
      if (i === end) {
        if (depth === bound) routes.push(path.slice())
        if (routes.length === 3) return { routes, limited: false }
      } else if (cursor[depth] < m.incident[i].length) {
        if (--budget < 0) return { routes, limited: true }
        const k = m.incident[i][cursor[depth]++]
        const e = edges[k], j = e.s === i ? e.t : e.s
        if (used[j] || !rank[j] || !allows(k, i)) continue
        const cost = depth + rank[j]
        if (cost > bound) {
          next = Math.min(next, cost)
          continue
        }
        used[j] = 1
        stack.push(j)
        cursor.push(0)
        path.push(k)
        continue
      }
      used[i] = 0
      stack.pop()
      cursor.pop()
      path.pop()
    }
    bound = next
    stack.push(start)
    cursor.push(0)
  }
  return { routes, limited: false }
}

export function selectPath(c: Core, index: number, options: { refresh?: boolean; compare?: boolean } = {}): NodeExploration | null {
  const session = c.exploration, m = c.model
  if (!session || !m || !Number.isInteger(index) || !session.routes[index]) return null
  const previous = session.result
  const compare = options.compare ?? !!previous.comparison
  if (compare && session.routes.length < 2) return null
  if (compare) session.overlay ??= pathOverlay(m, c.state.selected, session.routes)
  const overlay = compare ? session.overlay : undefined
  const nodes = previous.paths[index]
  const result = session.result = { ...previous, nodes, pathIndex: index, comparison: overlay?.summary }
  const previousRank = overlay && previous.comparison && c.state.scope?.rank
  const rank = previousRank ?? new Int32Array(m.base.nodes.length)
  if (previousRank) for (const n of previous.nodes) rank[m.index.get(n.id)!] = 0
  nodes.forEach((n, k) => { rank[m.index.get(n.id)!] = k + 1 })
  c.state.scope = { rank, path: new Set(session.routes[index]), overlay }
  // 对比中切换当前路线只改变编号与强调，不打断缩放或平移。
  if (!options.refresh && !previousRank) frameExploration(c, c.reducedMotion ? 0 : 0.45)
  emit(c, 'explore', result)
  return result
}

interface QueryResult {
  result: NodeExploration
  routes: number[][]
  rank: Int32Array
  allowed?: Set<number>
}

// 查询本身不改变视图，恢复外部书签时可以先核对投影和路径，再提交选中与镜头。
export function queryExploration(m: Model, hidden: Set<number>, start: number, hops: 1 | 2 | null, target: string | null, options: ExplorationFilter): QueryResult | null {
  const end = target === null ? undefined : m.index.get(target)
  const { nodes, edges } = m.base
  if (hidden.has(nodes[start].layer) || (target !== null && (end === undefined || hidden.has(nodes[end].layer)))) return null

  const types = options.types && new Set(options.types)
  const direction = options.direction ?? 'both'
  const containment = options.containment ?? !types
  const filter = { direction, types: types && [...types], containment }
  const allows: Allows = (k, from) => {
    if (direction !== 'both' && (edges[k].s === from) !== (direction === 'outgoing')) return false
    const spec = m.edgeSpec[k]
    return spec ? !types || types.has(spec.type ?? null) : containment
  }

  // 邻域从起点正向扩展；路径从终点反向计算距离，判方向时仍以实际行走方向为准。
  const queue = [end ?? start]
  const via = new Map<number, number>()
  const rank = new Int32Array(nodes.length)
  rank[queue[0]] = 1
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]
    if (hops !== null && rank[i] > hops) break
    // 任何经过起点再折返的分支都不可能构成简单路径。
    if (!hops && i === start) continue
    for (const k of m.incident[i]) {
      const e = edges[k]
      const j = e.s === i ? e.t : e.s
      if (rank[j] || hidden.has(nodes[j].layer) || !allows(k, hops ? i : j)) continue
      rank[j] = rank[i] + 1
      if (hops) via.set(j, k)
      queue.push(j)
    }
  }
  const node = (i: number, distance: number, k?: number): ExplorationNode => {
    const n = nodes[i]
    const spec = k === undefined ? null : m.edgeSpec[k]
    return {
      id: n.id, label: m.specs[i].label, layerName: m.data.layers[n.layer].name,
      color: m.groupColors[n.group] ?? m.theme.ungrouped, distance,
      via: k === undefined ? null : { kind: edges[k].kind, id: spec?.id, type: spec?.type, label: spec?.label ?? spec?.type, reversed: edges[k].s === i },
    }
  }
  const { routes, limited } = end === undefined ? { routes: [], limited: false } : alternatives(m, start, end, rank, allows)
  const paths = routes.map(route => {
    let i = start
    const steps = [node(start, 0)]
    for (const k of route) {
      i = edges[k].s === i ? edges[k].t : edges[k].s
      steps.push(node(i, steps.length, k))
    }
    return steps
  })
  const result: NodeExploration = {
    source: nodes[start].id, hops, target, filter, paths, pathIndex: -1, limited,
    nodes: hops ? queue.map(i => node(i, rank[i] - 1, via.get(i))) : [],
  }
  // 有向邻域只画沿指定方向走向下一跳的边，不能把已筛掉的平行边补回来。
  const allowed = hops && (types || !containment || direction !== 'both') ? new Set<number>() : undefined
  if (allowed) for (const i of queue) for (const k of m.incident[i]) {
    const e = edges[k], j = e.s === i ? e.t : e.s
    if (rank[j] && (direction === 'both' || rank[j] > rank[i]) && allows(k, i)) allowed.add(k)
  }
  return { result, routes, rank, allowed }
}

export function explore(c: Core, hops: 1 | 2 | null, target: string | null, options: ExplorationFilter = {}, refresh = false): NodeExploration | null {
  const m = c.model, start = c.state.selected
  if (!m || c.active || c.disposed || start < 0) return null
  const query = queryExploration(m, hiddenOf(c), start, hops, target, options)
  if (!query) return null
  const { result, routes, rank, allowed } = query
  if (c.subgraph) clearExploration(c)
  const restore = c.exploration?.restore ?? rememberCamera(c)
  const previous = c.exploration?.result
  // 书签可保留与当前数据不同的同长路径顺序。纯外观重建时沿用该顺序。
  if (refresh && previous?.comparison) {
    const order = c.exploration!.routes.map(old => routes.findIndex(route =>
      route.length === old.length && route.every((edge, i) => edge === old[i])))
    if (order.length === routes.length && !order.includes(-1)) {
      result.paths = order.map(i => result.paths[i])
      const sorted = order.map(i => routes[i])
      routes.splice(0, routes.length, ...sorted)
    }
  }
  const index = refresh ? previous?.pathIndex ?? 0 : 0
  const compare = routes.length > 1 && previous?.target === target && !!previous.comparison
  c.exploration = { result, restore, routes }
  if (routes.length) return selectPath(c, routes[index] ? index : 0, { refresh, compare })
  c.state.scope = hops ? { rank, path: null, allowed } : undefined
  const duration = c.reducedMotion ? 0 : 0.45
  if (!refresh) {
    if (hops) frameExploration(c, duration)
    // 搜索定位后镜头通常只看得到起点附近。选终点或重试时放开到全图，保留原镜头供退出时恢复。
    else if (c.framing !== 'top') camera(c, 'overview', duration)
  }
  emit(c, 'explore', result)
  return result
}
