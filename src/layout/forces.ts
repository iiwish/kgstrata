// 主层的斥力、碰撞仍由 d3-force 调度。大图上，两种力在每轮先后使用同一块四叉树工作区。
// 位置、速度、随机源和树的访问顺序遵循 d3-force 3，参数或依赖变化时用逐轮对照测试检查。
import { forceCollide, forceManyBody, type SimulationNodeDatum } from 'd3-force'

interface Particle extends SimulationNodeDatum {
  rad: number
}

const STRENGTH = -28
const RANGE = 30

// 先序存放。after 是整棵子树之后的位置，访问时直接跳过，不为每个点分配遍历栈。
class Cell {
  id = -1
  after = 0
  x = 0
  y = 0
  width = 0
  value = 0
  heads = [-1, -1, -1, -1]
}

export function primaryForces(nodes: Particle[], theta: number, random: () => number) {
  const many = forceManyBody<Particle>().strength(STRENGTH).distanceMax(RANGE).theta(theta)
  const contact = forceCollide<Particle>((n) => n.rad)
  if (nodes.length < 192) return { charge: many, collide: contact }

  const cells: Cell[] = []
  const next = new Int32Array(nodes.length)
  const x = new Float64Array(nodes.length)
  const y = new Float64Array(nodes.length)
  const jitter = () => (random() - 0.5) * 1e-6
  let used = 0

  // 按象限划分索引链。斥力存带权重心和总强度；碰撞存格子左上角和最大半径。
  function split(first: number, left: number, top: number, width: number, predict: boolean, depth: number): boolean {
    const q = cells[used] ??= new Cell()
    used++
    q.width = width
    if (next[first] === -1) {
      q.id = first
      q.x = x[first]
      q.y = y[first]
      q.value = predict ? nodes[first].rad : STRENGTH
      q.after = used
      return true
    }
    // 重合或极近的点由 d3 处理，包括它的重合点链和随机微扰。
    if (depth >= 48) return false
    q.id = -1
    const half = width / 2
    const heads = q.heads
    heads[0] = heads[1] = heads[2] = heads[3] = -1
    for (let i = first; i >= 0;) {
      const k = (x[i] >= left + half ? 1 : 0) + (y[i] >= top + half ? 2 : 0)
      const rest = next[i]
      next[i] = heads[k]
      heads[k] = i
      i = rest
    }
    let sx = 0, sy = 0, total = 0
    for (let k = 0; k < 4; k++) {
      if (heads[k] < 0) continue
      const at = used
      if (!split(heads[k], left + (k & 1) * half, top + (k >> 1) * half, half, predict, depth + 1)) return false
      const child = cells[at]
      if (predict) total = Math.max(total, child.value)
      else {
        total -= child.value
        sx -= child.x * child.value
        sy -= child.y * child.value
      }
    }
    q.x = predict ? left : sx / total
    q.y = predict ? top : sy / total
    q.value = predict ? total : -total
    q.after = used
    return true
  }

  function build(predict: boolean) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i]
      x[i] = predict ? p.x! + p.vx! : p.x!
      y[i] = predict ? p.y! + p.vy! : p.y!
      left = Math.min(left, x[i])
      top = Math.min(top, y[i])
      right = Math.max(right, x[i])
      bottom = Math.max(bottom, y[i])
      next[i] = i - 1
    }
    left = Math.floor(left)
    top = Math.floor(top)
    let width = 1
    while (left + width <= right || top + width <= bottom) width *= 2
    used = 0
    return split(nodes.length - 1, left, top, width, predict, 0)
  }

  function charge(alpha: number) {
    if (!build(false)) {
      many.initialize!(nodes, random)
      return many(alpha)
    }
    for (const p of nodes) {
      for (let i = 0; i < used;) {
        const q = cells[i]
        let dx = q.x - p.x!, dy = q.y - p.y!
        let d2 = dx * dx + dy * dy
        const aggregate = q.width * q.width / (theta * theta) < d2
        if (!aggregate && q.id === -1) {
          i++
          continue
        }
        i = q.after
        if (d2 >= RANGE * RANGE || q.id === p.index) continue
        if (dx === 0) { dx = jitter(); d2 += dx * dx }
        if (dy === 0) { dy = jitter(); d2 += dy * dy }
        if (d2 < 1) d2 = Math.sqrt(d2)
        // 两个分支的乘除顺序也要保留：微小舍入差会在后续的力导轮次中放大。
        if (aggregate) {
          p.vx! += dx * q.value * alpha / d2
          p.vy! += dy * q.value * alpha / d2
        } else {
          const w = q.value * alpha / d2
          p.vx! += dx * w
          p.vy! += dy * w
        }
      }
    }
  }

  function collide(alpha: number) {
    if (!build(true)) {
      contact.initialize!(nodes, random)
      return contact(alpha)
    }
    for (let j = 0; j < nodes.length; j++) {
      const p = nodes[j]
      const cx = p.x! + p.vx!, cy = p.y! + p.vy!
      for (let i = 0; i < used;) {
        const q = cells[i++]
        const reach = p.rad + q.value
        if (q.id === -1) {
          if (q.x > cx + reach || q.x + q.width < cx - reach || q.y > cy + reach || q.y + q.width < cy - reach) i = q.after
          continue
        }
        if (q.id <= j) continue
        const other = nodes[q.id]
        let dx = cx - other.x! - other.vx!, dy = cy - other.y! - other.vy!
        let d2 = dx * dx + dy * dy
        if (d2 >= reach * reach) continue
        if (dx === 0) { dx = jitter(); d2 += dx * dx }
        if (dy === 0) { dy = jitter(); d2 += dy * dy }
        const d = Math.sqrt(d2)
        const move = (reach - d) / d
        const r2 = other.rad * other.rad
        const fraction = r2 / (p.rad * p.rad + r2)
        p.vx! += dx * move * fraction
        p.vy! += dy * move * fraction
        other.vx! -= dx * move * (1 - fraction)
        other.vy! -= dy * move * (1 - fraction)
      }
    }
  }
  return { charge, collide }
}
