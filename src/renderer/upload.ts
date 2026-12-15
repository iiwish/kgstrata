import { type BufferAttribute, DynamicDrawUsage } from 'three'

// three r159 起支持多段；更早的版本只有一个 updateRange。
type Ranged = {
  updateRanges?: { start: number; count: number }[]
  updateRange?: { offset: number; count: number }
}

export function dynamic<T extends BufferAttribute>(attr: T): T {
  attr.setUsage(DynamicDrawUsage)
  // 第一次建 GL 缓冲时 three 整块上传，但不会清空 updateRanges。
  attr.onUpload(() => {
    const a = attr as unknown as Ranged
    if (a.updateRanges) a.updateRanges.length = 0
    else if (a.updateRange) a.updateRange.count = -1
  })
  return attr
}

// 在紧排后的可见槽位上比较，不按对象身份缓存：样式和位置会原地修改。
// 先转为 GPU 实际收到的 float32，避免 0.1 之类的值每帧都被当作变化。
export function write(attr: BufferAttribute, i: number, x: number, y = 0, z = 0, w = 0, copies = 1) {
  const n = attr.itemSize
  const dst = attr.array
  const start = i * n
  const end = start + n * copies
  if (dst[start] === Math.fround(x) && (n < 2 || dst[start + 1] === Math.fround(y))
    && (n < 3 || dst[start + 2] === Math.fround(z)) && (n < 4 || dst[start + 3] === Math.fround(w))) return
  for (let j = start; j < end; j += n) {
    dst[j] = x
    if (n > 1) dst[j + 1] = y
    if (n > 2) dst[j + 2] = z
    if (n > 3) dst[j + 3] = w
  }
  // 隐藏或未绘制时保留待上传区间。小于等于 512 字节的空隙不拆请求；
  // 超过八段时合并最近的一对，避免把大图后半段的稀疏变化全连起来。
  const a = attr as unknown as Ranged
  const ranges = a.updateRanges
  if (ranges) {
    const last = ranges[ranges.length - 1]
    if (!last) attr.needsUpdate = true
    if (!last || start > last.start + last.count + 128) {
      ranges.push({ start, count: end - start })
      if (ranges.length > 8) {
        let at = 0
        let min = Infinity
        for (let j = 0; j + 1 < ranges.length; j++) {
          const gap = ranges[j + 1].start - ranges[j].start - ranges[j].count
          if (gap < min) {
            min = gap
            at = j
          }
        }
        const left = ranges[at]
        const right = ranges.splice(at + 1, 1)[0]
        const max = Math.max(left.start + left.count, right.start + right.count)
        left.start = Math.min(left.start, right.start)
        left.count = max - left.start
      }
    } else {
      const max = Math.max(end, last.start + last.count)
      last.start = Math.min(start, last.start)
      last.count = max - last.start
    }
  } else if (a.updateRange) {
    const r = a.updateRange
    if (r.count < 0) {
      r.offset = start
      r.count = end - start
      attr.needsUpdate = true
    } else {
      const max = Math.max(end, r.offset + r.count)
      r.offset = Math.min(start, r.offset)
      r.count = max - r.offset
    }
  }
}
