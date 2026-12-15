import { truncate } from '../renderer/labels.js'
import type { NodeShape } from '../types.js'
import type { Core } from './core.js'
import { printLayout, type PrintBounds, type PrintPoint } from './print-layout.js'
import type { Point } from './subgraph-layout.js'

type Context = CanvasRenderingContext2D

export function fitText(ctx: Context, s: string, width: number) {
  return truncate(s, '', width, t => ctx.measureText(t).width)
}

// 高分辨率画布上直接合成投影、盘沿和文字，避免把编辑状态的光圈、悬停和补间帧印出来。
function disc(ctx: Context, x: number, y: number, rx: number, ry: number, color: string, light: boolean) {
  ctx.save()
  ctx.strokeStyle = ctx.fillStyle = color
  for (const k of [1, 0.98, 0.75, 0.5, 0.25]) {
    ctx.beginPath()
    ctx.ellipse(x, y, rx * k, ry * k, 0, 0, Math.PI * 2)
    if (k === 1) {
      ctx.globalAlpha = light ? 0.047 : 0.085
      ctx.fill()
    }
    ctx.globalAlpha = k === 1 ? 0.62 : k === 0.98 ? 0.31 : 0.13
    ctx.lineWidth = k === 1 ? 1.1 : 0.7
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.ellipse(x, y + 6, rx, ry, 0, 0, Math.PI)
  ctx.ellipse(x, y, rx, ry, 0, Math.PI, 0, true)
  ctx.closePath()
  ctx.globalAlpha = light ? 0.15 : 0.18
  ctx.fill()
  ctx.globalAlpha = 0.4
  ctx.stroke()
  const rings = Math.min(30, Math.ceil(ry / 6.5))
  ctx.globalAlpha = light ? 0.46 : 0.56
  for (let j = 1; j <= rings; j++) {
    const k = j / (rings + 1)
    const count = Math.ceil(Math.PI * rx * k / 5)
    for (let i = 0; i < count; i++) {
      const a = Math.PI * 2 * (i + j * 0.5) / count
      const dot = 1.6 * Math.sqrt(Math.hypot(Math.sin(a), ry / rx * Math.cos(a)))
      ctx.fillRect(x + rx * k * Math.cos(a) - dot / 2, y + ry * k * Math.sin(a) - dot / 2, dot, dot)
    }
  }
  ctx.restore()
}

function mark(ctx: Context, shape: NodeShape, r: number) {
  ctx.beginPath()
  if (shape === 'bead') ctx.arc(0, 0, r, 0, Math.PI * 2)
  else if (shape === 'octa') {
    ctx.moveTo(0, -r * 1.25)
    ctx.lineTo(r * 1.25, 0)
    ctx.lineTo(0, r * 1.25)
    ctx.lineTo(-r * 1.25, 0)
    ctx.closePath()
  } else if (shape === 'prism') {
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * i / 3
      ctx.lineTo(r * 1.1 * Math.cos(a), r * 1.1 * Math.sin(a))
    }
    ctx.closePath()
  } else if (shape === 'page') {
    ctx.moveTo(0, -r * 1.5)
    for (let i = 0; i < 4; i++) {
      ctx.quadraticCurveTo(r * 0.22, -r * 0.22, r * 1.5, 0)
      ctx.rotate(Math.PI / 2)
    }
    ctx.closePath()
  } else {
    ctx.roundRect(-r * 1.32, -r * 0.72, r * 2.64, r * 1.44, r * 0.12)
  }
}

interface SymbolPoint extends PrintPoint {
  r: number
  root: boolean
  color: string
  rank: number
}

export function drawGraph(ctx: Context, c: Core, ids: readonly string[], box: PrintBounds, plane?: readonly Point[]) {
  const m = c.model!, scope = c.state.scope!, { theme } = c
  const { overlay, path, colors } = scope
  const light = theme.scheme === 'light'
  const roots = new Set(c.subgraph?.result.roots)
  const { points, plates } = printLayout(m, ids, box, plane)
  ctx.save()
  ctx.textBaseline = 'middle'
  for (const [j, p] of plates.entries()) {
    const tone = p.layer === m.renderer.anchor ? theme.tone.primary : theme.tone.aligned
    disc(ctx, p.x, p.y, p.rx, p.ry, tone, light)
    const x = 40, y = p.y
    ctx.font = '600 12px ' + theme.mono
    ctx.fillStyle = theme.accent
    ctx.fillText(String(j + 1).padStart(2, '0'), x, y - 13)
    ctx.fillStyle = theme.line
    ctx.globalAlpha = 0.55
    ctx.fillRect(x + 24, y - 13, p.x - p.rx - x - 32, 1)
    ctx.globalAlpha = 1
    ctx.fillStyle = theme.highlight
    ctx.font = '600 17px ' + theme.font
    const name = fitText(ctx, m.data.layers[p.layer].name, box.left - x - 42)
    ctx.fillText(name, x, y + 12)
    const offset = ctx.measureText(name).width
    ctx.fillStyle = theme.plate.caption
    ctx.font = '500 13px ' + theme.mono
    ctx.fillText(String(p.members.length), x + offset + 10, y + 13)
  }

  const nodes = new Map<number, SymbolPoint>()
  const radius = Math.max(2, Math.min(8.2, 52 / Math.sqrt(ids.length)))
  for (const [i, p] of points) {
    const n = m.base.nodes[i]
    const owners = overlay?.nodes.get(i)
    const color = owners ? overlay!.color(owners) : path ? theme.accent
      : colors ? colors.get(i) ?? theme.ungrouped : m.groupColors[n.group] ?? theme.ungrouped
    const root = roots.size < 8 && roots.has(n.id)
    const rank = path ? scope.rank[i] : 0
    const r = root ? radius * 1.38 : radius * (1 - n.mag * 0.07)
    nodes.set(i, { ...p, color, r, root, rank })
  }
  const density = Math.min(1, Math.sqrt(110 / Math.max(1, c.subgraph?.result.edgeCount ?? 1)))
  for (const [i, a] of nodes) {
    for (const k of m.incident[i]) {
      const e = m.base.edges[k]
      const b = nodes.get(e.t)
      if (e.s !== i || !b) continue
      const owners = overlay?.edges.get(k)
      if (path && !path.has(k) && !owners) continue
      const cross = e.kind === 'cross', dash = cross && m.edgeClass[k] === 'outer'
      const bend = overlay?.bends.get(k) ?? 0
      const dy = b.y - a.y, dx = b.x - a.x
      const d = Math.hypot(dx, dy) || 1
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      const arch = !plane && e.kind === 'intra' ? Math.min(plates[0].ry * 0.63, d * 0.32) : 0
      ctx.quadraticCurveTo((a.x + b.x) / 2 - 2 * bend * dy / d, (a.y + b.y) / 2 + 2 * bend * dx / d - arch, b.x, b.y)
      ctx.setLineDash(dash ? [4, 4] : [])
      ctx.globalAlpha = path ? path.has(k) ? 1 : 0.66 : density * (cross ? 0.51 : 0.68)
      ctx.lineWidth = path ? path.has(k) ? 2.6 : 1.8 : cross ? 1.15 : 1.45
      if (owners) ctx.strokeStyle = overlay!.color(owners)
      else if (a.color === b.color || density < 0.4) ctx.strokeStyle = a.color
      else {
        const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
        grad.addColorStop(0, a.color)
        grad.addColorStop(1, b.color)
        ctx.strokeStyle = grad
      }
      ctx.stroke()
    }
  }
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  for (const { i, x, y, color, r, root } of nodes.values()) {
    ctx.save()
    ctx.translate(x, y)
    if (root) {
      ctx.strokeStyle = color
      ctx.lineWidth = 1.25
      ctx.beginPath()
      ctx.arc(0, 0, r * 1.7, 0, 2 * Math.PI)
      ctx.stroke()
    }
    mark(ctx, m.base.nodes[i].shape, r)
    if (!light && radius > 4) {
      ctx.shadowBlur = 18
      ctx.shadowColor = color
    }
    ctx.strokeStyle = theme.background
    ctx.lineWidth = light ? 3.5 : 2
    ctx.stroke()
    ctx.fillStyle = color
    ctx.fill()
    if (m.base.nodes[i].shape === 'tablet' && r > 4) {
      ctx.shadowBlur = 0
      ctx.strokeStyle = color
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.fillStyle = theme.background
      ctx.globalAlpha = 0.77
      ctx.fill()
    }
    ctx.restore()
  }
  // 同时给所有节点和已排文字留出禁区。先排根节点和路径步骤，再按度数处理普通节点。
  const ordered = [...nodes.values()].sort((a, b) => Number(b.root) - Number(a.root)
    || Number(!!b.rank) - Number(!!a.rank) || m.adj[b.i].length - m.adj[a.i].length)
  const occupied = ordered.map(p => {
    const d = p.r * (p.root ? 1.7 : 1.2) + 2
    return { left: p.x - d, right: p.x + d, top: p.y - d, bottom: p.y + d }
  })
  ctx.lineJoin = 'round'
  ctx.strokeStyle = theme.label.halo
  ctx.lineWidth = 4
  ctx.textAlign = 'center'
  for (const n of ordered.slice(0, 160)) {
    const size = n.root ? 18 : ids.length > 55 ? 13 : 15
    ctx.font = (n.root || n.rank ? '700 ' : '550 ') + size + 'px ' + (m.base.nodes[n.i].mono ? theme.mono : theme.font)
    const label = fitText(ctx, (n.rank ? n.rank + ' · ' : '') + m.specs[n.i].label, 158)
    const w = ctx.measureText(label).width / 2 + 3, h = size / 2 + 3
    const d = n.r * (n.root ? 1.7 : 1.2) + 5
    for (const [dx, dy] of [[0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, -1], [1, 1], [-1, 1]]) {
      const x = n.x + (w + d) * dx, y = n.y + (h + d) * dy
      const left = x - w, right = x + w, top = y - h, bottom = y + h
      if (left < box.left || right > box.right || top < box.top - 8 || bottom > box.bottom + 8) continue
      if (occupied.some(o => left < o.right && right > o.left && top < o.bottom && bottom > o.top)) continue
      occupied.push({ left, right, top, bottom })
      ctx.fillStyle = n.root ? theme.highlight : theme.label.primary
      ctx.strokeText(label, x, y)
      ctx.fillText(label, x, y)
      break
    }
  }
  ctx.restore()
}
