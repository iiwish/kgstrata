import { Strata, branches, host } from './engine-fixture'
import { expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import { fitText } from '../src/engine/print-graph'

function canvasStub() {
  const texts: string[] = []
  const gradient = () => ({ addColorStop() {} })
  const ellipse = vi.fn()
  const ctx = new Proxy({
    measureText: (s: string) => ({ width: [...s].length * 10 }),
    fillText: (s: string) => texts.push(s),
    ellipse, createLinearGradient: gradient, createRadialGradient: gradient,
  }, { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) })
  const canvas = {
    width: 0, height: 0, getContext: () => ctx,
    toBlob: (done: BlobCallback, type: string) => done(new Blob([], { type })),
  }
  vi.stubGlobal('document', { createElement: () => canvas })
  return { canvas, texts, ellipse, ctx: ctx as unknown as CanvasRenderingContext2D }
}

it('按实测宽度省略文字，保留完整字符', () => {
  const { ctx } = canvasStub()
  expect(fitText(ctx, '😀abc', 30)).toBe('😀a…')
  expect(fitText(ctx, '中文', 20)).toBe('中文')
})

it('子图 PNG 按成员统计图层与边，平面排版不绘制层盘，标题和图例可独立控制', async () => {
  const s = new Strata(host)
  s.setData(small(2))
  const graph = s.startSubgraph(['c:order', 'tbl:orders'])!
  s.editSubgraph({ groups: [{ name: 'Example', color: 0, nodes: ['c:order'] }] })
  s.editSubgraph('free')
  const { canvas, texts, ellipse } = canvasStub()
  expect((await s.exportSubgraphImage({ title: ' A\nB ' }))?.type).toBe('image/png')
  expect(canvas).toMatchObject({ width: 2560, height: 1440 })
  expect(texts).toContain('A B')
  expect(texts).toContain('Layers  2     Nodes  2     Edges  ' + graph.edgeCount)
  expect(texts.join(' ')).toContain('Example')
  expect(texts).toEqual(expect.arrayContaining(['本体', '物理表']))
  expect(ellipse).toHaveBeenCalled()
  texts.length = 0
  ellipse.mockClear()
  await s.exportSubgraphImage({ layout: 'free', showStats: false, showLegend: false })
  expect(ellipse).not.toHaveBeenCalled()
  expect(texts.join(' ')).not.toMatch(/Layers|Example|物理表/)
})

it('三列图例按实测宽度省略组名和第二行备注，不压缩字形，计数跟随显示的组名', async () => {
  const s = new Strata(host)
  s.setData(small(2))
  const ids = ['c:order', 'c:customer', 'tbl:orders']
  s.startSubgraph(ids)
  const groups = ids.map((id, color) => ({
    name: color ? id : '甲'.repeat(32), note: color ? '短注' : '乙'.repeat(80), color, nodes: [id],
  }))
  s.editSubgraph({ groups })
  const { ctx } = canvasStub()
  const draw = vi.spyOn(ctx, 'fillText')
  await s.exportSubgraphImage()
  // 每列 400，每字 10，名称可用 296，备注每行可用 350。
  const y = expect.any(Number)
  expect(draw).toHaveBeenCalledWith('甲'.repeat(28) + '…', 66, y)
  expect(draw).toHaveBeenCalledWith('1', 40 + 38 + 290, y, 52)
  expect(draw).toHaveBeenCalledWith('乙'.repeat(35), 66, y)
  expect(draw).toHaveBeenCalledWith('乙'.repeat(34) + '…', 66, y)
  expect(draw).toHaveBeenCalledWith('短注', 466, y)
  expect(s.subgraph?.groups).toEqual(groups)
})

it('对比路径导出包含端点、路线与共享计数，缺少二维上下文时返回空', async () => {
  const s = branches()
  const comparison = s.comparePaths()!.comparison!
  const { texts } = canvasStub()
  expect((await s.exportPathImage())?.type).toBe('image/png')
  expect(texts).toContain('顾客 → 商品')
  expect(texts).toContain(s.text('ui.explore-shared', { nodes: comparison.sharedNodes, edges: comparison.sharedEdges }))
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) })
  expect(await s.exportPathImage()).toBeNull()
})
