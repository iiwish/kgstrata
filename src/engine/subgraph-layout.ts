import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force'
import type { Model } from '../model.js'

export type Point = readonly [x: number, z: number]

/** Coordinates on the independent plane in the same order as Subgraph.nodes. */
export interface SubgraphPlacement {
  readonly mode: 'free' | 'layered'
  readonly positions: readonly Point[]
  readonly pinned: readonly string[]
}

const LIMIT = 10_000
export const validCoordinate = (n: number) => Number.isFinite(n) && Math.abs(n) <= LIMIT

export function copyPlacement(p: SubgraphPlacement): SubgraphPlacement {
  return { mode: p.mode, positions: p.positions.map(([x, z]) => [x, z]), pinned: p.pinned.slice() }
}

// 只对成员间的关系做力导，绝不将全景模型的节点或边交给会原地写入的 d3。
export function arrangeMembers(m: Model, ids: readonly string[], old = new Map<string, Point>(), pinned: readonly string[] = []): Point[] {
  if (ids.length === pinned.length) return ids.map(id => old.get(id)!)
  if (ids.length === 1) return [[0, 0]]
  const fixed = new Set(pinned)
  const indices = new Map(ids.map((id, i) => [m.index.get(id)!, i]))
  const nodes: SimulationNodeDatum[] = ids.map(id => {
    const p = old.get(id)
    if (!p) return {}
    // 重排从现有位置起步，只有明确固定的成员使用硬约束。
    return fixed.has(id) ? { fx: p[0], fy: p[1] } : { x: p[0], y: p[1] }
  })
  const links = []
  for (const [i, source] of indices) {
    for (const j of m.adj[i]) {
      const target = indices.get(j)
      if (target !== undefined && source < target) links.push({ source, target })
    }
  }
  // 大子图限制同步迭代量；初始螺旋和随机源均由 d3 的确定性默认值提供。
  const steps = Math.max(3, Math.min(64, Math.floor(60_000 / (nodes.length + links.length + 1))))
  forceSimulation(nodes).stop()
    .force('link', forceLink(links).distance(6).strength(0.4))
    .force('charge', forceManyBody().strength(-9).distanceMax(24))
    .force('x', forceX(0).strength(0.07))
    .force('y', forceY(0).strength(0.1))
    .force('collision', forceCollide(2.3))
    .alphaDecay(1 - Math.pow(0.01, 1 / steps)).tick(steps)
  const round = (n: number) => Math.max(-LIMIT, Math.min(LIMIT, Math.round(n * 1000) / 1000))
  return nodes.map((n, i) => fixed.has(ids[i]) ? old.get(ids[i])! : [round(n.x!), round(n.y!)])
}

export function planePositions(m: Model, ids: readonly string[], placement: SubgraphPlacement) {
  if (placement.mode === 'layered') return
  return new Map(ids.map((id, i) => [m.index.get(id)!, placement.positions[i]]))
}
