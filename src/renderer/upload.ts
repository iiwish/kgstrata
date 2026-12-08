import type { BufferAttribute } from 'three'

/** r159 起的接口，和更早的 updateRange：peer 的范围从 0.154 起，两种都要认 */
type Ranged = {
  addUpdateRange?: (start: number, count: number) => void
  clearUpdateRanges?: () => void
  updateRange?: { offset: number; count: number }
}

/**
 * 标记这一帧只上传前 items 项：实例缓冲按容量开（成倍长），每帧整块上传时大图要多传几 MB。
 * 后面没用到的槽位留着旧数据也不要紧，画的时候只画到实例数。
 */
export function uploadFirst(attr: BufferAttribute, items: number) {
  // 至少一项：WebGL2 的 bufferSubData 把长度 0 当成“到数组末尾”
  const count = Math.max(1, Math.min(items, attr.count)) * attr.itemSize
  const a = attr as unknown as Ranged
  if (typeof a.addUpdateRange === 'function') {
    // 没被画的那几帧（实例数是 0）渲染器不会清掉范围：自己先清，不然越攒越多
    a.clearUpdateRanges?.()
    a.addUpdateRange(0, count)
  } else if (a.updateRange) {
    a.updateRange.offset = 0
    a.updateRange.count = count
  }
  attr.needsUpdate = true
}
