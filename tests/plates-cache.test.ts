import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NormalBlending, type Mesh, type Points, type ShaderMaterial } from 'three'
import { small } from './fixtures/small'
import { layoutStrata } from '../src/layout'
import { buildModel } from '../src/model'
import { createFog } from '../src/renderer/fog'
import { PLATE_CACHE, Plates } from '../src/renderer/plates'
import { normalize, project } from '../src/resolve'
import { DARK, LIGHT } from '../src/theme'
import { createInk, setInk } from '../src/renderer/ink'

// 盘面的缓存：每份输入建一次，只留最近的几份。换语言、展开都会出新的一份，不能一直攒着

const colorStop = vi.fn()
beforeEach(() => {
  colorStop.mockClear()
  // 盘边的大字画在 canvas 上：node 里没有，给一个什么都不画的
  // 读什么都是一个空函数（返回自己，渐变的 addColorStop 也接得住），measureText 给个宽度
  const ctx: object = new Proxy(
    {},
    {
      get: (_t, key) => {
        if (key === 'addColorStop') return colorStop
        return key === 'measureText' ? () => ({ width: 10 }) : () => ctx
      },
      set: () => true,
    },
  )
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) })
})
afterEach(() => vi.unstubAllGlobals())

describe('盘面的缓存', () => {
  it('无分组的亮色盘面保留轮廓，只缓存单像素贴图，切回暗色释放', () => {
    const ink = createInk(LIGHT)
    const plates = new Plates(LIGHT, createFog(70, 190), ink)
    const nodes = [{ x: 0, z: 0, group: -1, weight: 1 }]
    const input = { anchor: 0, groups: [], plates: [{ index: 0, radius: 4, name: 'test', count: 1, tone: LIGHT.tone.primary, nodes }] }
    plates.build(input, 1)
    const wash = plates.group.children[0].children.find((o) => o.renderOrder === -2) as Mesh
    const mat = wash.material as ShaderMaterial
    expect(mat.blending).toBe(NormalBlending)
    expect(mat.uniforms.uPaper).toBe(ink.uPaper)
    const texture = mat.uniforms.uMap.value
    expect(texture.image).toMatchObject({ width: 1, height: 1 })
    expect(colorStop).not.toHaveBeenCalled()
    const dispose = vi.spyOn(texture, 'dispose')
    plates.build(input, 2)
    expect(plates.group.children[0].children).toContain(wash)
    expect(dispose).not.toHaveBeenCalled()
    setInk(ink, DARK)
    plates.setTheme(DARK)
    expect(dispose).toHaveBeenCalledOnce()
    plates.build(input, 1)
    expect(plates.group.children[0].children.some((o) => o.renderOrder === -2)).toBe(false)
    plates.dispose()
  })

  it('点阵按最近节点着色，同组渐变一致，没有分组的盘不建底色贴图', () => {
    const plates = new Plates(DARK, createFog(70, 190), createInk(DARK))
    const nodes = [
      { x: -2, z: -1, group: 0, weight: 1 }, { x: 2, z: 1, group: 1, weight: 1 },
      { x: -1, z: 2, group: 0, weight: 1 }, { x: 2, z: 1, group: 0, weight: 1 },
    ]
    const plate = { index: 0, radius: 4, name: 'test', count: 4, tone: '#ffffff', nodes }
    const groups = ['#ff0000', '#123456'].map((color) => ({ name: color, color, angle: 0 }))
    plates.build({ anchor: 0, groups, plates: [plate] }, 1)
    const geo = (plates.group.children[0].children[0] as Points).geometry
    const pos = geo.getAttribute('position')
    const dot = geo.getAttribute('aDot')
    for (let i = 0; i < pos.count; i++) {
      const d = nodes.map((n) => Math.hypot(n.x - pos.getX(i), n.z - pos.getZ(i)))
      const min = Math.min(...d)
      expect(dot.getX(i)).toBe(nodes[d.indexOf(min)].group)
      expect(dot.getY(i)).toBeCloseTo(Math.exp(-min * min / (2 * 3.3 * 3.3)), 6)
    }
    const stops = colorStop.mock.calls
    expect(stops[5][1]).toMatch(/^rgba\(18,52,86,/)
    expect(stops.slice(0, 5)).toEqual(stops.slice(10, 15))
    plates.build({ anchor: 0, groups, plates: [{ ...plate, nodes: nodes.map((n) => ({ ...n, group: -1 })) }] }, 1)
    expect(colorStop).toHaveBeenCalledTimes(20)
    expect(plates.group.children[0].children).toHaveLength(2)
    plates.dispose()
  })

  it(`只留最近 ${PLATE_CACHE} 份；挤出去的贴图释放掉；来回切的两份照样命中`, () => {
    const r = project(normalize(small(2)).data)
    const lay = layoutStrata(r, { radius: 26 })
    const inputs = Array.from({ length: 5 }, () => buildModel(r, lay).renderer.plates)
    const plates = new Plates(DARK, createFog(70, 190), createInk(DARK))
    plates.build(inputs[0], 1)
    const first = (plates as unknown as { textures: { dispose: () => void }[] }).textures
    const disposed = vi.fn()
    for (const t of first) t.dispose = disposed
    expect(first.length).toBeGreaterThan(0)
    for (const input of inputs.slice(1)) plates.build(input, 1)
    expect(plates.cached).toBe(PLATE_CACHE)
    expect(disposed).toHaveBeenCalledTimes(first.length)
    // 全景 ↔ 看变化：两份来回切不重建
    const a = (plates as unknown as { plates: unknown[] }).plates
    plates.build(inputs[3], 1)
    plates.build(inputs[4], 1)
    expect((plates as unknown as { plates: unknown[] }).plates).toBe(a)
    expect(plates.group.children).toHaveLength(a.length)
    plates.dispose()
    expect(plates.cached).toBe(0)
  })
})
