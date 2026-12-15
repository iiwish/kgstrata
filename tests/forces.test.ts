import { describe, expect, it } from 'vitest'
import { forceCollide, forceManyBody, forceSimulation } from 'd3-force'
import { primaryForces } from '../src/layout/forces'
import { hash01 } from '../src/layout/util'

describe('主图层空间力', () => {
  it.each([0.9, 1.2])('与 d3 的逐轮位置、速度相同，theta = %s', (theta) => {
    const points = Array.from({ length: 700 }, (_, i) => ({
      x: hash01('x' + i) * 100 - 50, y: hash01('y' + i) * 100 - 50, rad: 1.4 + (i % 7) / 10,
    }))
    // 边界、共轴和重合，覆盖随机微扰和退回 d3 的情形。
    for (let i = 0; i < 8; i++) points[i].x = 0
    points[1].y = points[0].y
    const ref = forceSimulation(structuredClone(points)).stop()
      .force('charge', forceManyBody().strength(-28).distanceMax(30).theta(theta))
      .force('collide', forceCollide<(typeof points)[number]>((p) => p.rad))
    const sim = forceSimulation(points).stop()
    const { charge, collide } = primaryForces(points, theta, sim.randomSource())
    sim.force('charge', charge).force('collide', collide)
    for (const steps of [1, 1, 5, 20]) {
      ref.tick(steps)
      sim.tick(steps)
      expect(sim.nodes()).toEqual(ref.nodes())
    }
  })
})
