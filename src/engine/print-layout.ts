import { forceCollide, forceSimulation, forceX, forceY } from 'd3-force'
import { OrthographicCamera, Vector3 } from 'three'
import type { Model } from '../model.js'
import type { Point } from './subgraph-layout.js'

export interface PrintBounds { left: number; right: number; top: number; bottom: number }
export interface PrintPoint { i: number; x: number; y: number }

// 图层按数据顺序排列，只分配实际有成员的盘。统一正交投影，避免近处的层挡住远处的节点。
export function printLayout(m: Model, ids: readonly string[], box: PrintBounds, plane?: readonly Point[]) {
  const byLayer = new Map<number, number[]>()
  const coords = ids.map((id, k) => {
    const i = m.index.get(id)!, layer = m.base.nodes[i].layer
    const row = byLayer.get(layer) ?? []
    row.push(i)
    byLayer.set(layer, row)
    const p = m.layout.nodes.get(id)!
    const [x, z] = plane?.[k] ?? [p.x, p.z]
    return { i, x, z, layer }
  })
  const layers = [...byLayer.keys()].sort((a, b) => a - b)
  const width = box.right - box.left, height = box.bottom - box.top
  const cx = box.left + width / 2, cy = box.top + height / 2
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (const { x, z } of coords) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x)
    z0 = Math.min(z0, z); z1 = Math.max(z1, z)
  }
  for (const p of coords) {
    p.x -= (x0 + x1) / 2
    p.z -= (z0 + z1) / 2
  }
  const points = new Map<number, PrintPoint>()
  if (plane) {
    // 平面编辑稿只做等比缩放，不能在排版时移动手动钉住的节点。
    const scale = Math.min((width - 100) / Math.max(1, x1 - x0), (height - 72) / Math.max(1, z1 - z0))
    for (const { i, x, z } of coords) points.set(i, { i, x: cx + x * scale, y: cy + z * scale })
    return { points, plates: [] }
  }

  // 像全景一样让成员多的层铺开，稀疏层按比例缩小，所有盘共用一个倾角。
  const largest = layers.reduce((n, li) => Math.max(n, byLayer.get(li)!.length), 1)
  const weights = layers.map(li => 0.44 + 0.56 * Math.sqrt(byLayer.get(li)!.length / largest))
  const step = height / weights.reduce((sum, k) => sum + k, 0)
  const rx = width * 0.45, ry = Math.min(rx * 0.66, step * 0.432)
  const pitch = Math.asin(ry / rx)
  let top = box.top
  const plates = layers.map((layer, j) => {
    const k = weights[j]
    const y = top + k * step / 2
    top += k * step
    return { layer, x: cx, y, rx: rx * k, ry: ry * k, members: byLayer.get(layer)! }
  })
  const rows = new Map(plates.map(p => [p.layer, p]))
  // 只转动整摞圆盘，保留跨层的垂直对应。选取能在宽画幅里展开最多节点的方位。
  let extent = 0, xx = 0, xz = 0, zz = 0
  for (const p of coords) {
    extent = Math.max(extent, Math.hypot(p.x, p.z))
    xx += p.x * p.x; xz += p.x * p.z; zz += p.z * p.z
  }
  const angle = -Math.atan2(2 * xz, xx - zz) / 2
  const scale = extent ? rx * 0.83 / extent : 1
  const camera = new OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 1, 5000)
  camera.position.setFromSphericalCoords(2000, Math.PI / 2 - pitch, angle)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const v = new Vector3()
  for (const { i, x, z, layer } of coords) {
    const elevation = (cy - rows.get(layer)!.y) / Math.cos(pitch)
    v.set(x * scale, elevation, z * scale).project(camera)
    points.set(i, { i, x: cx + v.x * width / 2, y: cy - v.y * height / 2 })
  }
  // 离群点会把整个簇挤在盘边。所有层共享单调的横向展开，重合的映射端点仍然对齐。
  if (points.size > 4) {
    const order = [...points.values()].sort((a, b) => a.x - b.x)
    for (let i = 0; i < order.length;) {
      let j = i + 1
      while (j < order.length && order[j].x - order[i].x < 1) j++
      const spread = cx + ((i + j - 1) / (order.length - 1) - 1) * rx * 0.84
      for (; i < j; i++) order[i].x = 0.26 * order[i].x + 0.74 * spread
    }
  }
  // 在印刷坐标中轻推相邻点，防止俯仰投影把前后两排压在一起。
  for (const p of plates) {
    const nodes = p.members.map(i => points.get(i)!)
    for (const n of nodes) {
      n.x = cx + (n.x - cx) * p.rx / rx
      n.y = p.y + (n.y - p.y) * p.ry / ry
    }
    const spacing = Math.min(38, Math.sqrt(p.rx * p.ry / nodes.length) * 0.6, p.ry * 0.45)
    if (nodes.length > 1 && nodes.length <= 1200) forceSimulation(nodes).stop()
      .force('x', forceX<PrintPoint>(d => d.x).strength(0.15))
      .force('y', forceY<PrintPoint>(d => d.y).strength(0.15))
      .force('collision', forceCollide(spacing).iterations(2))
      .tick(18)
    for (const n of nodes) {
      const k = Math.max(1, Math.hypot((n.x - cx) / p.rx, (n.y - p.y) / p.ry) / 0.89)
      n.x = cx + (n.x - cx) / k
      n.y = p.y + (n.y - p.y) / k
    }
  }
  return { points, plates }
}
