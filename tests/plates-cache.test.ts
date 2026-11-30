import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import { layoutStrata } from '../src/layout'
import { buildModel } from '../src/model'
import { createFog } from '../src/renderer/fog'
import { PLATE_CACHE, Plates } from '../src/renderer/plates'
import { normalize, project } from '../src/resolve'
import { DARK } from '../src/theme'
import { createInk } from '../src/renderer/ink'

// 盘面的缓存：每份输入建一次，只留最近的几份。换语言、展开都会出新的一份，不能一直攒着

beforeEach(() => {
  // 盘边的大字画在 canvas 上：node 里没有，给一个什么都不画的
  // 读什么都是一个空函数（返回自己，渐变的 addColorStop 也接得住），measureText 给个宽度
  const ctx: object = new Proxy(
    {},
    { get: (_t, key) => (key === 'measureText' ? () => ({ width: 10 }) : () => ctx), set: () => true },
  )
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) })
})
afterEach(() => vi.unstubAllGlobals())

describe('盘面的缓存', () => {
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
