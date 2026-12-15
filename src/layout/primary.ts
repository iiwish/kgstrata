// 主图层：扇区力导（d3-force）。也给和已经摆好的图一条映射都没有的层用
import {
  forceLink,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import type { ResolvedNode } from '../types.js'
import { primaryForces } from './forces.js'
import { decayFor, hash01, R0, TAU, wrap, type Pos } from './util.js'

interface SimNode extends SimulationNodeDatum {
  id: string
  ax: number
  ay: number
  /** 扇区中心角；NaN 表示不受扇区约束 */
  sector: number
  half: number
  rad: number
}

type SimLink = SimulationLinkDatum<SimNode> & { cross: boolean }

export function layoutPrimary(
  nodes: ResolvedNode[],
  edges: [string, string][],
  ctx: {
    R: number
    groupIndex: Map<string, number>
    sectors: { angle: number; span: number }[]
    deg: (id: string) => number
    intraNbrs: Map<string, string[]>
    rWorld: (n: ResolvedNode) => number
    out: Map<string, Pos>
  },
): void {
  const { R, groupIndex, sectors, deg, intraNbrs } = ctx
  if (nodes.length === 0) return

  // 没写 group 的节点只为布局借一个领域：跟着同层邻居里票数最多的领域走，几轮传播让链状的也能借到
  const eff = new Map<string, number>()
  for (const n of nodes) {
    const gi = n.group !== undefined ? groupIndex.get(n.group) : undefined
    if (gi !== undefined) eff.set(n.id, gi)
  }
  for (let round = 0; round < nodes.length; round++) {
    let changed = false
    for (const n of nodes) {
      if (eff.has(n.id)) continue
      const votes = new Map<number, { c: number; best: number }>()
      for (const o of intraNbrs.get(n.id) ?? []) {
        const g = eff.get(o)
        if (g === undefined) continue
        const v = votes.get(g) ?? { c: 0, best: 0 }
        v.c++
        v.best = Math.max(v.best, deg(o))
        votes.set(g, v)
      }
      let pick = -1
      let pv = { c: 0, best: -1 }
      for (const [g, v] of [...votes].sort((a, b) => a[0] - b[0])) {
        if (v.c > pv.c || (v.c === pv.c && v.best > pv.best)) {
          pick = g
          pv = v
        }
      }
      if (pick >= 0) {
        eff.set(n.id, pick)
        changed = true
      }
    }
    if (!changed) break
  }
  const loose = nodes.filter((n) => !eff.has(n.id))

  // 不用 indexOf 和展开求最大值：没有分组的大层（几万个节点）前者是平方的，后者会撑爆调用栈
  const looseAt = new Map(loose.map((n, i) => [n.id, i]))
  let maxDeg = 1
  for (const n of nodes) maxDeg = Math.max(maxDeg, deg(n.id))
  // 模拟空间随节点数按面积放大：几千个节点挤在 R0 = 15 里，碰撞检测会退化成近乎两两比较
  const R0s = R0 * Math.max(1, Math.sqrt(nodes.length / 110))
  const toSim = R0s / R
  const sim: SimNode[] = nodes.map((n) => {
    const hub = deg(n.id) / maxDeg
    const rA = R0s * (0.42 + 0.48 * (1 - hub))
    const g = eff.get(n.id)
    let theta: number
    let sector = NaN
    let half = 0
    if (g !== undefined) {
      sector = sectors[g].angle
      half = (sectors[g].span / 2) * 0.9
      theta = sector
    } else {
      theta = -Math.PI / 2 + (TAU * looseAt.get(n.id)!) / loose.length
    }
    const ax = Math.cos(theta) * rA
    const ay = Math.sin(theta) * rA
    // 初始位置：锚点附近按 id 哈希抖动，角度不出扇区
    const jt = g !== undefined ? (hash01(n.id + '#a') - 0.5) * 1.6 * half : 0
    const jr = rA * (0.85 + 0.3 * hash01(n.id + '#r'))
    return {
      id: n.id,
      ax,
      ay,
      sector,
      half,
      rad: ctx.rWorld(n) * toSim + 1.4,
      x: Math.cos(theta + jt) * jr,
      y: Math.sin(theta + jt) * jr,
    }
  })
  const effOf = new Map(sim.map((s) => [s.id, eff.get(s.id)]))
  const links: SimLink[] = edges.map(([s, t]) => ({
    source: s,
    target: t,
    cross: effOf.get(s) === undefined || effOf.get(s) !== effOf.get(t),
  }))

  // 扇区约束：越界的切向推回，靠盘心的径向推出，力度与越界量成正比
  // 内缘按当前外径取比例：manyBody 会把整体撑到 R0 之外，事后缩放时固定的 0.2·R0 会被压得太靠里
  const sectorForce = (alpha: number) => {
    let outer = R0s
    for (const s of sim) outer = Math.max(outer, Math.hypot(s.x!, s.y!))
    const inner = 0.2 * outer
    for (const s of sim) {
      const x = s.x!
      const y = s.y!
      const rho = Math.hypot(x, y)
      if (rho < inner) {
        const ux = rho > 1e-9 ? x / rho : Math.cos(Number.isNaN(s.sector) ? 0 : s.sector)
        const uy = rho > 1e-9 ? y / rho : Math.sin(Number.isNaN(s.sector) ? 0 : s.sector)
        const k = (inner - rho) * 2 * alpha
        s.vx! += ux * k
        s.vy! += uy * k
      }
      if (Number.isNaN(s.sector) || rho < 1e-9) continue
      const d = wrap(Math.atan2(y, x) - s.sector)
      const over = Math.abs(d) - s.half
      if (over <= 0) continue
      // 切向（角度增大方向）是 (-sin, cos)；按弧长算力度
      const k = -Math.sign(d) * over * rho * 0.5 * alpha
      s.vx! += (-y / rho) * k
      s.vy! += (x / rho) * k
    }
  }

  // 大图少跑几轮、Barnes-Hut 放粗一点：初始位置已经在各自的锚点附近，收敛用不了 400 轮
  const ticks = nodes.length > 600 ? Math.max(90, Math.round((400 * 600) / nodes.length)) : 400
  const theta = nodes.length > 600 ? 1.2 : 0.9
  const simulation = forceSimulation<SimNode>(sim).stop()
  const { charge, collide } = primaryForces(sim, theta, simulation.randomSource())
  simulation
    .alphaDecay(decayFor(ticks))
    .force(
      'link',
      forceLink<SimNode, SimLink>(links)
        .id((d) => d.id)
        .distance((l) => (l.cross ? 7 : 5))
        .strength((l) => (l.cross ? 0.2 : 0.5)),
    )
    .force('charge', charge)
    .force('collide', collide)
    .force('ax', forceX<SimNode>((d) => d.ax).strength(0.12))
    .force('ay', forceY<SimNode>((d) => d.ay).strength(0.12))
    .force('sector', sectorForce)
  simulation.tick(ticks)

  let maxRho = 0
  for (const s of sim) maxRho = Math.max(maxRho, Math.hypot(s.x!, s.y!))
  const k = maxRho > 1e-9 ? R / maxRho : 1
  for (const s of sim) ctx.out.set(s.id, { x: s.x! * k, z: s.y! * k })
}
