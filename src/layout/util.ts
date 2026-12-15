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

interface Particle extends Pos {
  id: string
  pinned?: boolean
}

// 钉住的点不动，由另一方承担全部位移。只在确实相撞时计算方向和位移。
function pushApart(a: Particle, b: Particle, m: number): boolean {
  let dx = b.x - a.x
  let dz = b.z - a.z
  if (Math.abs(dx) >= m || Math.abs(dz) >= m) return false
  let dist = Math.hypot(dx, dz)
  if (dist >= m) return false
  if (dist < 1e-9) {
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
  return true
}

/** 一轮分离。给出所有 minDist 的上界时，大图只查相邻九格。 */
export function separate(
  pts: Particle[],
  minDist: (i: number, j: number) => number,
  cellSize?: number,
): void {
  if (pts.length < 192 || !cellSize) {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        if (!pts[i].pinned || !pts[j].pinned) pushApart(pts[i], pts[j], minDist(i, j))
      }
    }
    return
  }

  // 坐标低 16 位合成格键；远处的格若同键，只会多做一次距离检查。
  const key = (x: number, z: number) => ((x & 0xffff) << 16) | (z & 0xffff)
  const cell = (p: Pos) => key(Math.floor(p.x / cellSize), Math.floor(p.z / cellSize))
  const grid = new Map<number, number[]>()
  const add = (at: number, j: number) => {
    const bucket = grid.get(at)
    if (bucket) bucket.push(j)
    else grid.set(at, [j])
  }
  for (let j = 0; j < pts.length; j++) add(cell(pts[j]), j)

  const near: number[] = []
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    let cursor = i
    // 位移立刻生效，按原来的 i、j 顺序处理。a 换格就从上次的 j 之后重新找；
    // b 换格要立刻更新索引，后面的点还会找它。早于当前 i 的点不会再被访问。
    while (cursor < pts.length - 1) {
      const x = Math.floor(a.x / cellSize)
      const z = Math.floor(a.z / cellSize)
      near.length = 0
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(key(x + dx, z + dz))
          if (bucket) for (const j of bucket) if (j > cursor) near.push(j)
        }
      }
      near.sort((u, v) => u - v)
      cursor = pts.length
      for (const j of near) {
        const b = pts[j]
        if (a.pinned && b.pinned) continue
        const old = cell(b)
        if (!pushApart(a, b, minDist(i, j))) continue
        const next = cell(b)
        if (next !== old) {
          const bucket = grid.get(old)!
          bucket.splice(bucket.indexOf(j), 1)
          add(next, j)
        }
        if (cell(a) !== key(x, z)) {
          cursor = j
          break
        }
      }
    }
  }
}
