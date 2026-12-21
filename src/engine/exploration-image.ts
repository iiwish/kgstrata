import { message, type MessageKey } from '../locale.js'
import { graphemes } from '../renderer/labels.js'
import type { Core } from './core.js'
import type { NodeExploration } from './explore.js'
import { drawGraph, fitText } from './print-graph.js'
import { subgraphColors, type Subgraph, type SubgraphGroup, type SubgraphImageOptions } from './subgraph.js'

const graphWidth = 900, width = 1280, height = 720, pixel = 2

function brand(ctx: CanvasRenderingContext2D, c: Core, x: number, y: number) {
  const { theme } = c
  ctx.save()
  ctx.lineWidth = 2
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.strokeStyle = theme.accent
  for (const dy of [0, 5, 10]) {
    ctx.beginPath()
    ctx.moveTo(x, y - 5 + dy)
    ctx.lineTo(x + 12, y + dy)
    ctx.lineTo(x + 24, y - 5 + dy)
    if (!dy) { ctx.lineTo(x + 12, y - 10); ctx.closePath() }
    ctx.stroke()
  }
  ctx.font = '700 19px ' + theme.mono
  ctx.textBaseline = 'middle'
  ctx.fillStyle = theme.highlight
  ctx.fillText('kgstrata', x + 36, y)
  ctx.restore()
}

function header(ctx: CanvasRenderingContext2D, c: Core, graph: Subgraph, options: SubgraphImageOptions) {
  const { theme, model } = c
  brand(ctx, c, 40, 42)
  ctx.save()
  ctx.fillStyle = theme.line
  ctx.globalAlpha = 0.29
  ctx.fillRect(40, 79, width - 80, 1)
  ctx.fillRect(195, 30, 1, 24)
  ctx.globalAlpha = 1
  const roots = graph.roots.slice(0, 3).map(id => model!.specs[model!.index.get(id)!].label)
  const title = options.title?.trim().replace(/[\r\n\t]+/g, ' ') ||
    roots.join(' · ') + (graph.roots.length > 3 ? '  +' + (graph.roots.length - 3) : '')
  ctx.textBaseline = 'middle'
  let titleWidth = width - 40 - 221
  if (options.showStats !== false) {
    const layers = new Set(graph.nodes.map(id => model!.base.nodes[model!.index.get(id)!].layer))
    const stats = message(c.locale, 'ui.print-counts', {
      layers: layers.size, nodes: graph.nodes.length, edges: graph.edgeCount,
    }, c.messages)
    ctx.textAlign = 'right'
    ctx.font = '500 15px ' + theme.font
    ctx.fillStyle = theme.label.secondary
    ctx.fillText(stats, width - 40, 42, 420)
    titleWidth -= Math.min(ctx.measureText(stats).width, 420) + 36
  }
  ctx.textAlign = 'left'
  ctx.font = '600 22px ' + theme.font
  ctx.fillStyle = theme.highlight
  ctx.fillText(fitText(ctx, title, titleWidth), 221, 42)
  ctx.restore()
}

function groupLegend(ctx: CanvasRenderingContext2D, c: Core, groups: readonly SubgraphGroup[]) {
  const { theme } = c, palette = subgraphColors(theme)
  const cols = Math.min(groups.length, 3)
  const step = (width - 80) / cols
  const top = height - Math.ceil(groups.length / cols) * 86 - 12
  ctx.save()
  ctx.fillStyle = theme.line
  ctx.globalAlpha = 0.29
  ctx.fillRect(40, top, width - 80, 1)
  ctx.globalAlpha = 1
  for (const [i, g] of groups.entries()) {
    const x = 40 + (i % cols) * step
    const y = top + Math.floor(i / cols) * 86 + 32
    ctx.fillStyle = palette[g.color]
    ctx.beginPath()
    ctx.arc(x + 7, y - 6, 6.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = theme.highlight
    ctx.font = '600 16px ' + theme.font
    const name = fitText(ctx, g.name, step - 104)
    ctx.fillText(name, x + 26, y)
    const nameWidth = ctx.measureText(name).width
    ctx.fillStyle = theme.plate.caption
    ctx.font = '500 14px ' + theme.mono
    ctx.fillText(String(g.nodes.length), x + 38 + nameWidth, y, 52)
    if (!g.note) continue
    ctx.font = '500 14px ' + theme.font
    ctx.fillStyle = theme.label.secondary
    const chars = graphemes(g.note)
    let split = chars.length
    while (split && ctx.measureText(chars.slice(0, split).join('')).width > step - 50) split--
    ctx.fillText(chars.slice(0, split).join(''), x + 26, y + 24)
    if (split < chars.length) ctx.fillText(fitText(ctx, chars.slice(split).join(''), step - 50), x + 26, y + 45)
  }
  ctx.restore()
  return top
}

function legend(ctx: CanvasRenderingContext2D, c: Core, q: NodeExploration, types: ReadonlyMap<string | null | undefined, string>) {
  const { theme } = c
  const { nodes, filter, comparison, pathIndex } = q
  const t = (key: MessageKey, vars?: Record<string, string | number>) => message(c.locale, key, vars, c.messages)
  const text = (value: string, x: number, y: number, size: number, color = theme.highlight, weight = 500) => {
    ctx.font = weight + ' ' + size + 'px ' + theme.font
    ctx.fillStyle = color
    const available = width - x - 28
    if (ctx.measureText(value).width > available) {
      const chars = Array.from(value).slice(0, 100)
      while (chars.length && ctx.measureText(chars.join('') + '…').width > available) chars.pop()
      value = chars.join('') + '…'
    }
    ctx.fillText(value, x, y)
  }
  const bar = (color: string, y: number) => {
    ctx.fillStyle = color
    ctx.fillRect(graphWidth + 28, y - 7, 24, 4)
  }
  ctx.fillStyle = theme.background
  ctx.fillRect(graphWidth, 0, width - graphWidth, height)
  const x = graphWidth + 28
  brand(ctx, c, x, 33)
  text(nodes[0].label + ' → ' + nodes[nodes.length - 1].label, x, 81, 22, theme.highlight, 600)
  const direction = t(filter.direction === 'outgoing' ? 'ui.explore-out' : filter.direction === 'incoming' ? 'ui.explore-in' : 'ui.explore-both')
  const selected = filter.types?.map(id => id === null ? t('ui.explore-untyped') : types.get(id) || id)
  if (filter.containment) selected?.push(t('ui.explore-contain'))
  text(direction + ' · ' + (selected?.join(' / ') ?? t('ui.explore-types')), x, 111, 14, theme.label.primary)
  let y = 150
  for (const [i, path] of q.paths.entries()) {
    if (!comparison && i !== pathIndex) continue
    bar(comparison?.colors[i] ?? theme.accent, y)
    text(t(path.length === 2 ? 'ui.explore-single' : 'ui.explore-option', { i: i + 1, n: path.length - 1 }),
      x + 36, y, 15, i === pathIndex ? theme.highlight : theme.label.primary, i === pathIndex ? 700 : 400)
    y += 25
  }
  if (comparison) {
    bar(comparison.sharedColor, y)
    text(t('ui.explore-shared', { nodes: comparison.sharedNodes, edges: comparison.sharedEdges }), x + 36, y, 14, theme.label.primary)
    y += 25
  }
  ctx.fillStyle = theme.line
  ctx.fillRect(x, y, width - x - 28, 1)
  const color = comparison?.colors[pathIndex] ?? theme.accent
  const dy = Math.min(65, (height - y - 80) / Math.max(1, Math.min(11, nodes.length - 1)))
  y += 44
  // 固定画幅保留起点和终点，超长路径中间省略的步骤不重新编号。
  for (let i = 0; i < nodes.length; i++) {
    if (nodes.length > 12 && i === 6) {
      text('…', x, y, 18)
      i = nodes.length - 6
    } else {
      const { label, via } = nodes[i]
      if (via) text((via.reversed ? '↑  ' : '↓  ') + (via.label || t(via.kind === 'contain' ? 'ui.explore-contain' : 'ui.explore-untyped')),
        x + 35, y - dy / 2, 12, theme.label.primary)
      text(String(i + 1), x, y, 15, color, 600)
      text(label, x + 35, y, 16, theme.highlight, 600)
    }
    y += dy
  }
}

/** Typeset the committed exploration state independently of the live camera and WebGL context. */
export async function explorationImage(c: Core, types?: ReadonlyMap<string | null | undefined, string>, options: SubgraphImageOptions = {}): Promise<Blob | null> {
  const q = c.exploration?.result, graph = c.subgraph?.result
  const ids = graph?.nodes ?? (q?.comparison ? [...new Set(q.paths.flat().map(n => n.id))] : q?.nodes.map(n => n.id))
  if (!c.model || !ids?.length || c.disposed || c.active || !c.state.scope) return null
  const canvas = document.createElement('canvas')
  canvas.width = width * pixel
  canvas.height = height * pixel
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.scale(pixel, pixel)
  const { backdrop } = c.theme
  const wash = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, width * 0.73)
  wash.addColorStop(0, backdrop.center)
  wash.addColorStop(0.72, backdrop.mid)
  wash.addColorStop(1, backdrop.edge)
  ctx.fillStyle = wash
  ctx.fillRect(0, 0, width, height)
  if (graph) {
    header(ctx, c, graph, options)
    const bottom = graph.groups.length && options.showLegend !== false ? groupLegend(ctx, c, graph.groups) : height - 12
    const plane = options.layout === 'free' ? graph.placement.positions : undefined
    drawGraph(ctx, c, ids, { left: plane ? 32 : 182, right: width - 40, top: 92, bottom: bottom - 12 }, plane)
  } else if (q && types) {
    drawGraph(ctx, c, ids, { left: 165, right: graphWidth - 24, top: 32, bottom: height - 32 })
    legend(ctx, c, q, types)
  }
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
}
