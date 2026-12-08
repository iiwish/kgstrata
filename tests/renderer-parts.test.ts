import { describe, expect, it } from 'vitest'
import { BufferAttribute } from 'three'
import { PICK_PX, pickGap } from '../src/renderer/index'
import { uploadFirst } from '../src/renderer/upload'

// 渲染器里不碰 WebGL 的几块：指着哪个节点、实例缓冲每帧传多少

describe('指着哪个节点', () => {
  it('小节点：离中心 PICK_PX 以内都算，越近越好', () => {
    expect(pickGap(PICK_PX - 1, 3)).toBe(PICK_PX - 4)
    expect(pickGap(PICK_PX, 3)).toBeNull()
    expect(pickGap(5, 3)!).toBeLessThan(pickGap(9, 3)!)
  })
  it('放大以后的大节点：圆里哪儿都点得中，圆外就不算', () => {
    expect(pickGap(38, 40)).toBe(0)
    expect(pickGap(41, 40)).toBeNull()
  })
  it('落在两个圆里的都是 0：由远近分先后', () => {
    expect(pickGap(2, 20)).toBe(pickGap(18, 20))
  })
})

describe('实例缓冲只传用到的部分', () => {
  type Ranges = { updateRanges: { start: number; count: number }[] }
  it('新接口：一段，从 0 到用到的项数；每帧换掉上一帧的', () => {
    const attr = new BufferAttribute(new Float32Array(300), 3)
    uploadFirst(attr, 10)
    uploadFirst(attr, 4)
    expect((attr as unknown as Ranges).updateRanges).toEqual([{ start: 0, count: 12 }])
    expect(attr.version).toBe(2)
  })
  it('一项都没有时也传一项（长度 0 在 WebGL2 里是“传到末尾”）；不超过容量', () => {
    const attr = new BufferAttribute(new Float32Array(30), 3)
    uploadFirst(attr, 0)
    expect((attr as unknown as Ranges).updateRanges).toEqual([{ start: 0, count: 3 }])
    uploadFirst(attr, 99)
    expect((attr as unknown as Ranges).updateRanges).toEqual([{ start: 0, count: 30 }])
  })
  it('r159 以前的接口：写 updateRange', () => {
    const old = { count: 100, itemSize: 4, needsUpdate: false, updateRange: { offset: 0, count: -1 } }
    uploadFirst(old as unknown as BufferAttribute, 7)
    expect(old.updateRange).toEqual({ offset: 0, count: 28 })
    expect(old.needsUpdate).toBe(true)
  })
})
