import type { Model } from './model.js'
import { DARK, LIGHT } from './theme.js'

/** Membership of each step in the cached routes. Route indices are zero-based. */
export interface PathComparison {
  /** One colour per route, in path order. */
  colors: readonly string[]
  /** Used for nodes and edges traversed by at least two routes. */
  sharedColor: string
  /** Distinct shared nodes, including the two endpoints. */
  sharedNodes: number
  /** Distinct shared edges. Parallel relations count separately. */
  sharedEdges: number
  /** Aligned with paths and their nodes. The source has no incoming step edge. */
  steps: readonly (readonly { node: readonly number[]; edge: readonly number[] }[])[]
}

// 只索引候选经过的节点和边，不扫描全图。用绘制下标区分平行关系和没有 id 的包含线。
export function pathOverlay(m: Model, start: number, routes: readonly number[][]) {
  const { theme } = m
  const defaults = theme.scheme === 'light' ? LIGHT : DARK
  const sharedColor = theme.highlight
  const colors = [...new Set([theme.accent, theme.palette[1], theme.palette[4], ...defaults.palette])]
    .filter(color => color && color !== sharedColor).slice(0, routes.length)
  const nodes = new Map<number, number[]>(), edges = new Map<number, number[]>()
  function add(map: Map<number, number[]>, key: number, index: number) {
    const owners = map.get(key) ?? []
    owners.push(index)
    map.set(key, owners)
    return owners
  }
  const steps = routes.map((route, index) => {
    let i = start
    const steps = [{ node: add(nodes, i, index), edge: [] as number[] }]
    for (const k of route) {
      const { s, t } = m.base.edges[k]
      i = s === i ? t : s
      steps.push({ node: add(nodes, i, index), edge: add(edges, k, index) })
    }
    return steps
  })
  const shared = (map: Map<number, number[]>) => [...map.values()].filter(p => p.length > 1).length
  const summary: PathComparison = { colors, sharedColor, steps, sharedNodes: shared(nodes), sharedEdges: shared(edges) }

  // 两端相同的边在屏幕上错开。反向边的法线相反，按同一端点顺序分配偏移。
  const pairs = new Map<string, number[]>()
  for (const k of edges.keys()) {
    const { s, t } = m.base.edges[k]
    const key = s < t ? s + ',' + t : t + ',' + s
    const group = pairs.get(key) ?? []
    group.push(k)
    pairs.set(key, group)
  }
  const bends = new Map<number, number>()
  for (const group of pairs.values()) if (group.length > 1) group.forEach((k, i) => {
    const { s, t } = m.base.edges[k]
    bends.set(k, (i - (group.length - 1) / 2) * (s < t ? 14 : -14))
  })
  const color = (owners: number[]) => owners.length > 1 ? sharedColor : colors[owners[0]]
  return { nodes, edges, bends, color, summary }
}

export type PathOverlay = ReturnType<typeof pathOverlay>
