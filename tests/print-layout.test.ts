import { describe, expect, it } from 'vitest'
import { printLayout } from '../src/engine/print-layout'
import { layoutStrata } from '../src/layout'
import { buildModel } from '../src/model'
import { normalize, project } from '../src/resolve'
import { small, SMALL_PATH } from './fixtures/small'

const box = { left: 182, right: 1240, top: 92, bottom: 524 }
const model = () => {
  const data = project(normalize(small(3)).data)
  return buildModel(data, layoutStrata(data, { anchor: 'onto' }))
}

describe('分层成图', () => {
  it('按真实数据顺序显示非空层，层间留白，跳过没有入选的图层', () => {
    const m = model()
    const pair = printLayout(m, ['tbl:orders', 'm:gmv'], box)
    expect(pair.plates.map(p => p.layer)).toEqual([0, 2])
    expect(pair.points.size).toBe(2)
    expect(pair.plates[0].y + pair.plates[0].ry).toBeLessThan(pair.plates[1].y - pair.plates[1].ry)
    const single = printLayout(m, ['tbl:orders'], box)
    expect(single.plates.map(p => p.layer)).toEqual([2])
    const node = single.points.get(m.index.get('tbl:orders')!)!
    expect(node.x).toBeCloseTo(single.plates[0].x)
    expect(node.y).toBeCloseTo(single.plates[0].y)
  })

  it('三层路径和大范围子图的盘沿与所有节点都在可打印区内，不改全图', () => {
    const m = model()
    const original = structuredClone(m.layout)
    for (const ids of [SMALL_PATH, [...m.index.keys()]]) {
      const result = printLayout(m, ids, box)
      expect(result).toEqual(printLayout(m, ids, box))
      expect(result.plates.map(p => p.layer)).toEqual([0, 1, 2])
      expect(result.points.size).toBe(ids.length)
      for (const p of result.plates) {
        expect(p.x - p.rx).toBeGreaterThan(box.left)
        expect(p.x + p.rx).toBeLessThan(box.right)
        expect(p.y - p.ry).toBeGreaterThan(box.top)
        expect(p.y + p.ry).toBeLessThan(box.bottom)
        for (const i of p.members) {
          const n = result.points.get(i)!
          expect(m.base.nodes[i].layer).toBe(p.layer)
          expect(Math.hypot((n.x - p.x) / p.rx, (n.y - p.y) / p.ry)).toBeLessThan(0.91)
        }
      }
    }
    expect(m.layout).toEqual(original)
  })

  it('平面稿只作等比缩放，极端拖拽坐标和重叠位置不触发重排', () => {
    const m = model()
    const ids = ['m:gmv', 'c:order', 'tbl:orders', 'tbl:products']
    const positions = [[-10000, -5000], [10000, -5000], [10000, 5000], [10000, 5000]] as const
    const { plates, points } = printLayout(m, ids, box, positions)
    expect(plates).toEqual([])
    const [a, b, c, d] = ids.map(id => points.get(m.index.get(id)!)!)
    expect((b.x - a.x) / (c.y - b.y)).toBeCloseTo(2)
    expect(a.y).toBe(b.y)
    expect(c.x).toBe(d.x)
    expect(c.y).toBe(d.y)
  })

  it('同一位置的多个成员在分层稿中分离，单层数据不添加空盘', () => {
    const m = model()
    const ids = ['c:order', 'c:order_line', 'c:product']
    for (const id of ids) Object.assign(m.layout.nodes.get(id)!, { x: 0, z: 0 })
    const { points, plates } = printLayout(m, ids, box)
    expect(plates).toHaveLength(1)
    expect(new Set([...points.values()].map(p => [p.x, p.y].join(','))).size).toBe(3)
  })
})
