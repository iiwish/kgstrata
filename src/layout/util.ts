// 布局用的小工具：确定性的哈希、角度、重心、两两分离
/** 主图层模拟用的基准半径；跑完再缩放到 opts.radius */
export const R0 = 15
export const TAU = Math.PI * 2

export interface Pos {
  x: number
  z: number
}

/** FNV-1a，映射到 [0, 1)：替代 Math.random，保证同输入同输出 */
export function hash01(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) / 4294967296
}

/** 夹到 (-π, π] */
export function wrap(a: number): number {
  a = (a + Math.PI) % TAU
  if (a < 0) a += TAU
  return a - Math.PI
}

export function centroidOf(pts: { x: number; z: number }[]): { x: number; z: number } | null {
  if (pts.length === 0) return null
  let x = 0
  let z = 0
  for (const p of pts) {
    x += p.x
    z += p.z
  }
  return { x: x / pts.length, z: z / pts.length }
}

/** 指定 tick 数时让 alpha 恰好在最后一 tick 衰减到 alphaMin（0.001） */
export function decayFor(ticks: number): number {
  return 1 - Math.pow(0.001, 1 / ticks)
}

/** 一轮两两分离；钉住的点不动，由另一方承担全部位移 */
export function separate(
  pts: { id: string; x: number; z: number; pinned?: boolean }[],
  minDist: (i: number, j: number) => number,
): void {
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i]
      const b = pts[j]
      if (a.pinned && b.pinned) continue
      const m = minDist(i, j)
      let dx = b.x - a.x
      let dz = b.z - a.z
      let dist = Math.hypot(dx, dz)
      if (dist >= m) continue
      if (dist < 1e-9) {
        // 完全重合时按 id 哈希定方向
        const ang = hash01(a.id + '|' + b.id) * TAU
        dx = Math.cos(ang)
        dz = Math.sin(ang)
        dist = 0
      } else {
        dx /= dist
        dz /= dist
      }
      const over = m - dist
      const wa = a.pinned ? 0 : b.pinned ? 1 : 0.5
      const wb = 1 - wa
      a.x -= dx * over * wa
      a.z -= dz * over * wa
      b.x += dx * over * wb
      b.z += dz * over * wb
    }
  }
}
