// 排在外圈：没有映射的节点用，朝着本层邻居的方向
import type { ResolvedNode } from '../types.js'
import { TAU, wrap, type Pos } from './util.js'

export function layoutRing(
  nodes: ResolvedNode[],
  ctx: {
    R: number
    rOf: (n: ResolvedNode) => number
    linkedPlaced: (id: string, preferPrimary: boolean) => Pos[]
    out: Map<string, Pos>
  },
): void {
  const { R, rOf, out } = ctx
  if (nodes.length === 0) return
  const rr = R * 1.06
  const ring: { id: string; a: number; r: number }[] = []
  const loose: ResolvedNode[] = []
  for (const n of nodes) {
    let sx = 0
    let sz = 0
    for (const p of ctx.linkedPlaced(n.id, false)) {
      const h = Math.hypot(p.x, p.z)
      if (h < 1e-6) continue
      sx += p.x / h
      sz += p.z / h
    }
    // 圆周平均：所连节点方向相互抵消时视作没有方向
    if (Math.hypot(sx, sz) < 1e-6) loose.push(n)
    else ring.push({ id: n.id, a: Math.atan2(sz, sx), r: rOf(n) })
  }

  const sortRing = () => ring.sort((p, q) => p.a - q.a || (p.id < q.id ? -1 : 1))
  const gapOf = (p: { r: number }, q: { r: number }) => (p.r + q.r + 2.2) / rr

  const relax = () => {
    if (ring.length < 2) return
    sortRing()
    const need = ring.reduce((s, p, i) => s + gapOf(p, ring[(i + 1) % ring.length]), 0)
    if (need >= TAU) {
      // 放不下就均分，保持原有顺序
      const a0 = ring[0].a
      ring.forEach((p, i) => (p.a = wrap(a0 + (TAU * i) / ring.length)))
      return
    }
    for (let it = 0; it < 400; it++) {
      let moved = false
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i]
        const q = ring[(i + 1) % ring.length]
        let d = q.a - p.a
        if (i === ring.length - 1) d += TAU
        const g = gapOf(p, q)
        if (d < g - 1e-9) {
          const push = (g - d) / 2
          p.a -= push
          q.a += push
          moved = true
        }
      }
      for (const p of ring) p.a = wrap(p.a)
      sortRing()
      if (!moved) break
    }
    for (const p of ring) p.a = wrap(p.a)
  }

  relax()
  // 没有 links 的逐个插进当前最大的空隙
  for (const n of loose) {
    if (ring.length === 0) {
      ring.push({ id: n.id, a: -Math.PI / 2, r: rOf(n) })
      continue
    }
    sortRing()
    let best = 0
    let bestGap = -1
    for (let i = 0; i < ring.length; i++) {
      let d = ring[(i + 1) % ring.length].a - ring[i].a
      if (i === ring.length - 1) d += TAU
      if (d > bestGap) {
        bestGap = d
        best = i
      }
    }
    ring.push({ id: n.id, a: wrap(ring[best].a + bestGap / 2), r: rOf(n) })
  }
  relax()
  for (const p of ring) out.set(p.id, { x: Math.cos(p.a) * rr, z: Math.sin(p.a) * rr })
}
