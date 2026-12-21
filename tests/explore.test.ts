import { Strata, calls, pick, host, canvasOf, primeLooks, indexOfNode, core, drawn, edgeIds, branches } from './engine-fixture'
import { describe, expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import { pathPlugin } from '../src/path'

describe('局部关系聚焦与路径发现', () => {
  it('一跳只显示直接邻居，两跳按最小距离去重；只保留范围内的边且悬停不改中心', () => {
    const s = new Strata(host)
    s.setData(small(3))
    expect(s.focusNeighborhood(1)).toBeNull()
    s.select('c:customer')
    s.shot('top', { duration: 0 })
    const before = s.view
    const events = vi.fn()
    s.on('explore', events)
    const one = s.focusNeighborhood(1)!
    expect(one.nodes.map(n => [n.id, n.distance])).toEqual([['c:customer', 0], ['c:order', 1], ['tbl:customers', 1]])
    expect(core(s).overlay).toBe(false)
    core(s).state.hover = indexOfNode(s, 'c:order')
    expect(drawn(s).ids).toEqual(one.nodes.map(n => n.id))
    expect(drawn(s).edges).toHaveLength(2)
    const two = s.focusNeighborhood(2)!
    expect(two.nodes.filter(n => n.distance === 2).map(n => n.id).sort()).toEqual(['c:order_line', 'm:aov', 'm:gmv', 'tbl:orders'])
    const local = drawn(s)
    expect(local.ids.sort()).toEqual(two.nodes.map(n => n.id).sort())
    expect(local.edges).toEqual(core(s).model!.base.edges.filter(e => local.looks.nodes[e.s].visible && local.looks.nodes[e.t].visible))
    expect(calls.filter(c => c.name === 'fit').at(-1)?.args[0]).toHaveLength(two.nodes.length)
    s.clearExploration()
    expect(events).toHaveBeenCalledTimes(3)
    expect(events).toHaveBeenLastCalledWith(null)
    expect(s.view).toEqual(before)
    expect(core(s).overlay).toBe(true)
    expect(drawn(s).ids).toHaveLength(10)
  })

  it('最短路径按跳数而非权重，反向边标明方向；环、等长路线和平行边不导致多画', () => {
    const s = new Strata(host)
    const data = small(2)
    data.relations.push({ id: 'parallel', source: 'c:customer', target: 'c:order', type: 'another', weight: 200 })
    s.setData(data)
    s.select('tbl:orders')
    const route = s.findPath('c:customer')!
    expect(route.nodes).toMatchObject([
      { id: 'tbl:orders', distance: 0, via: null },
      { id: 'tbl:customers', distance: 1, via: { kind: 'intra', label: 'fk', reversed: false } },
      { id: 'c:customer', distance: 2, via: { kind: 'cross', reversed: true } },
    ])
    expect(drawn(s).edges).toHaveLength(2)
    expect(route.nodes.map(n => drawn(s).looks.nodes[indexOfNode(s, n.id)].step)).toEqual([1, 2, 3])
    expect(s.findPath('c:customer')).toEqual(route)
    expect(s.selected).toBe('tbl:orders')
    s.select('c:customer')
    expect(s.exploration).toBeNull()
    expect(s.findPath('c:order')!.nodes).toHaveLength(2)
    expect(drawn(s).edges).toHaveLength(1)
    expect(s.findPath('c:customer')!.nodes.map(n => n.id)).toEqual(['c:customer'])
    expect(drawn(s).edges).toHaveLength(0)
    s.clearExploration()
    expect(drawn(s).looks.nodes.every(n => !n.step)).toBe(true)
  })

  it('按跳数取前三条无环路径，平行边可区分；切换只画当前路径并复用候选', () => {
    const s = new Strata(host)
    const data = small(2)
    const source = 'c:customer', target = 'c:product'
    data.relations = [
      { id: 'via', source, target: 'c:order', type: 'alpha' },
      { id: 'end', source: 'c:order', target, type: 'beta' },
      { id: 'first', source, target, type: 'alpha', label: '第一条' },
      { id: 'parallel', source, target, type: 'alpha', label: '第二条' },
      { id: 'cycle', source: 'c:order', target: source, type: 'beta' },
    ]
    s.setData(data)
    s.select(source)
    const events = vi.fn()
    s.on('explore', events)
    const result = s.findPath(target)!
    expect(s.explorationTypes.get('alpha')).toBe('alpha')
    expect(result.pathIndex).toBe(0)
    expect(result.paths.map(p => p.slice(1).map(n => n.via?.id))).toEqual([['first'], ['parallel'], ['via', 'end']])
    expect(edgeIds(s)).toEqual(['first'])
    const alt = s.selectPath(1)!
    expect(alt.paths).toBe(result.paths)
    expect(alt.nodes).toBe(result.paths[1])
    expect(edgeIds(s)).toEqual(['parallel'])
    for (const i of [-1, 1.5, 3]) expect(s.selectPath(i)).toBeNull()
    expect(s.exploration).toBe(alt)
    expect(events).toHaveBeenCalledTimes(2)
    expect(events).toHaveBeenLastCalledWith(alt)
    s.setTheme({ scheme: 'light' })
    s.setLocale('zh-CN')
    expect(s.exploration?.pathIndex).toBe(1)
    expect(edgeIds(s)).toEqual(['parallel'])
    const margin = () => (calls.filter(c => c.name === 'fit').at(-1)!.args[1] as { margin: number }).margin
    const regular = margin()
    core(s).renderer.height = 568
    core(s).renderer.rig.fitHeight = 0.3
    expect(s.selectPath(2)!.nodes.map(n => n.id)).toEqual([source, 'c:order', target])
    expect(margin()).toBeGreaterThan(regular)
    expect(edgeIds(s)).toEqual(['via', 'end'])
    expect(s.selected).toBe(source)
    const self = s.findPath(source)!
    expect(self.paths).toEqual([[self.nodes[0]]])
    expect(self.pathIndex).toBe(0)
    s.clearExploration()
    expect(s.selectPath(0)).toBeNull()
  })

  it('叠加只画三条路径的并集，共用段只画一次；换路线复用镜头、成员索引和序号缓冲', () => {
    const s = branches()
    const original = s.exploration!
    const events = vi.fn()
    s.on('explore', events)
    const result = s.comparePaths()!
    const comparison = result.comparison!
    expect(result.paths).toBe(original.paths)
    expect(result.nodes).toBe(original.nodes)
    expect(comparison).toMatchObject({ sharedNodes: 3, sharedEdges: 1 })
    expect(new Set([comparison.sharedColor, ...comparison.colors]).size).toBe(4)
    expect(comparison.steps[2]).toEqual([
      { node: [0, 1, 2], edge: [] },
      { node: [0, 2], edge: [0, 2] },
      { node: [2], edge: [2] },
      { node: [0, 1, 2], edge: [2] },
    ])
    expect(edgeIds(s)).toEqual(['ab', 'bd', 'ac', 'cd', 'bx', 'xd'])
    const fits = () => calls.filter(c => c.name === 'fit')
    expect(fits().at(-1)?.args[0]).toHaveLength(5)
    const n = fits().length
    const rank = core(s).state.scope!.rank
    const { looks, ids } = drawn(s)
    expect(ids).toHaveLength(5)
    expect(looks.edges[0].colorA).toBe(comparison.sharedColor)
    expect(looks.edges[1].colorB).toBe(comparison.colors[0])
    expect(looks.edges[2].colorA).toBe(comparison.colors[1])
    expect(looks.edges[4].colorA).toBe(comparison.colors[2])
    expect(looks.nodes[indexOfNode(s, 'c:order')].color).toBe(comparison.sharedColor)
    expect(looks.nodes[indexOfNode(s, 'via')]).toMatchObject({ color: comparison.colors[2], step: 0 })
    const switched = s.selectPath(1)!
    expect(switched.comparison).toBe(comparison)
    expect(switched.nodes).toBe(original.paths[1])
    expect(core(s).state.scope!.rank).toBe(rank)
    expect(fits()).toHaveLength(n)
    expect(drawn(s).looks.nodes[indexOfNode(s, 'c:order')].step).toBe(0)
    expect(drawn(s).looks.nodes[indexOfNode(s, 'c:order_line')].step).toBe(2)
    expect(s.comparePaths()).toBe(switched)
    expect(events).toHaveBeenCalledTimes(2)
    const single = s.comparePaths(false)!
    expect(single.pathIndex).toBe(1)
    expect(single.comparison).toBeUndefined()
    expect(edgeIds(s)).toEqual(['ac', 'cd'])
    expect(fits().at(-1)?.args[0]).toHaveLength(3)
    expect(events).toHaveBeenLastCalledWith(single)
    expect(s.comparePaths()?.comparison).toBe(comparison)
  })

  it('换主题、语言和筛选后重建对比；候选不足、等待终点和退出探索不残留叠加', () => {
    const s = branches()
    const dark = s.comparePaths()!.comparison!
    s.selectPath(2)
    s.setLocale('zh-CN')
    s.setTheme({ scheme: 'light', palette: ['#123456'] })
    const light = s.exploration!.comparison!
    expect(s.exploration?.pathIndex).toBe(2)
    expect(light.sharedColor).not.toBe(dark.sharedColor)
    expect(new Set([light.sharedColor, ...light.colors]).size).toBe(4)
    expect(drawn(s).looks.edges[0].colorA).toBe(light.sharedColor)
    const pair = s.findPath('c:product', { direction: 'outgoing', types: ['a'] })!
    expect(pair.pathIndex).toBe(0)
    expect(pair.comparison?.colors).toHaveLength(2)
    expect(edgeIds(s)).toEqual(['ab', 'bd', 'bx', 'xd'])
    const one = s.findPath('c:product', { types: ['b'] })!
    expect(one.comparison).toBeUndefined()
    expect(s.comparePaths()).toBeNull()
    expect(s.exploration).toBe(one)
    expect(edgeIds(s)).toEqual(['ac', 'cd'])
    s.findPath()
    expect(s.comparePaths()).toBeNull()
    s.focusNeighborhood(2)
    expect(s.comparePaths()).toBeNull()
    s.clearExploration()
    expect(s.comparePaths()).toBeNull()
    expect(core(s).state.scope).toBeUndefined()
  })

  it('同端点平行边和反向边分别着色和错开，退出对比清除偏移', () => {
    const s = new Strata(host)
    const data = small(2)
    const source = 'c:customer', target = 'c:order'
    data.relations = [
      { id: 'first', source, target },
      { id: 'last', source, target },
      { id: 'reverse', source: target, target: source },
    ]
    s.setData(data)
    s.select(source)
    s.findPath(target)
    const cmp = s.comparePaths()!.comparison!
    expect(cmp).toMatchObject({ sharedNodes: 2, sharedEdges: 0 })
    expect(cmp.steps.map(p => p[1].edge)).toEqual([[0], [1], [2]])
    const lines = drawn(s).looks.edges
    expect(lines.map(e => e.colorA)).toEqual(cmp.colors)
    expect(new Set([lines[0].bend, lines[1].bend, -lines[2].bend!]).size).toBe(3)
    expect(s.selectPath(2)?.nodes[1].via?.reversed).toBe(true)
    s.comparePaths(false)
    expect(edgeIds(s)).toEqual(['reverse'])
    expect(drawn(s).looks.edges.every(e => e.bend === undefined)).toBe(true)
  })

  it('每一步都按原始方向与类型筛选，未指定类型、跨层上卷和包含边可独立选择', () => {
    const s = new Strata(host)
    s.setData(small(2))
    const from = 'c:customer', to = 'tbl:orders'
    s.select(from)
    expect(new Set(s.explorationTypes.keys())).toEqual(new Set([null, 'fk', 'maps-to']))
    const types = [null, 'maps-to']
    const forward = s.findPath(to, { direction: 'outgoing', types })!
    expect(forward.nodes.map(n => n.id)).toEqual([from, 'c:order', to])
    expect(forward.nodes[2].via).toMatchObject({ type: 'maps-to', reversed: false })
    types.pop()
    expect(forward.filter.types).toEqual([null, 'maps-to'])
    expect(s.findPath(to, { direction: 'outgoing', types })).toMatchObject({ paths: [], pathIndex: -1, nodes: [] })
    expect(s.selectPath(0)).toBeNull()
    expect(core(s).state.scope).toBeUndefined()
    expect(s.findPath(to, { direction: 'incoming' })!.paths).toEqual([])
    expect(s.findPath(to, { types: ['fk', 'maps-to'] })!.nodes.map(n => n.id)).toEqual([from, 'tbl:customers', to])
    expect(s.findPath(to, { types: ['fk', 'maps-to'], direction: 'outgoing' })!.nodes).toEqual([])
    s.select(to)
    const reverse = s.findPath(from, { direction: 'incoming', types: [null, 'maps-to'] })!
    expect(reverse.nodes.slice(1).map(n => [n.id, n.via?.reversed])).toEqual([['c:order', true], [from, true]])
    s.expand(to)
    s.select(to)
    expect(s.explorationTypes.has(undefined)).toBe(true)
    const field = 'fld:orders.id'
    expect(s.findPath(field, { types: [] })!.nodes).toEqual([])
    expect(s.findPath(field, { containment: false, direction: 'outgoing' })!.paths).toEqual([])
    expect(s.findPath(field, { types: [], containment: true, direction: 'outgoing' })!.nodes[1].via?.kind).toBe('contain')
    s.setLayerVisible('table', false)
    expect([...s.explorationTypes.keys()]).toEqual([null])
  })

  it('有向邻域只画允许的边，不把可见端点之间的反向或异类平行边补回来', () => {
    const s = new Strata(host)
    const data = small(2)
    const source = 'c:customer', target = 'c:order'
    data.relations = [
      { id: 'out', source, target, type: 'a' },
      { id: 'other', source, target, type: 'b' },
      { id: 'in', source: target, target: source, type: 'a' },
      { id: 'next', source: target, target: 'c:product', type: 'a' },
    ]
    s.setData(data)
    s.select(source)
    const local = s.focusNeighborhood(2, { types: ['a'], direction: 'outgoing' })!
    expect(local.nodes.map(n => n.id)).toEqual([source, target, 'c:product'])
    expect(edgeIds(s)).toEqual(['out', 'next'])
    expect(s.focusNeighborhood(2, { types: ['a'], direction: 'incoming' })!.nodes[1].via?.reversed).toBe(true)
    expect(edgeIds(s)).toEqual(['in'])
    s.focusNeighborhood(1, { types: ['a'] })
    expect(edgeIds(s)).toEqual(['out', 'in'])
    expect(s.selectPath(0)).toBeNull()
    s.focusNeighborhood(2, { types: [] })
    expect(drawn(s).ids).toEqual([source])
    expect(edgeIds(s)).toEqual([])
  })

  it('密集环路搜索有上限，只返回已找到的简单路径，不把耗尽预算误报成断开', () => {
    const s = new Strata(host)
    const data = small(2)
    const source = 'c:customer', junction = 'c:order_line', target = 'c:order'
    data.relations = [{ source, target: junction }, { source: junction, target }]
    const clique = [junction]
    for (let i = 0; i < 10; i++) {
      const id = 'extra' + i
      data.nodes.push({ id, layer: 'onto', label: id })
      for (const other of clique) data.relations.push({ source: other, target: id })
      clique.push(id)
    }
    s.setData(data)
    s.select(source)
    const result = s.findPath(target)!
    expect(result.limited).toBe(true)
    expect(result.paths).toHaveLength(1)
    expect(result.nodes.map(n => n.id)).toEqual([source, junction, target])
    expect(s.findPath('c:product')).toMatchObject({ paths: [], limited: false })
    s.select(junction)
    expect(s.findPath(target)?.limited).toBe(false)
  })

  it('不通过隐藏层、穿透线和折叠节点抄近路，无路径可重试，孤立点仍能聚焦', () => {
    const s = new Strata(host, { hidden: ['onto'] })
    s.setData(small(3))
    s.select('m:gmv')
    expect(s.findPath('c:order')).toBeNull()
    expect(s.findPath('missing')).toBeNull()
    expect(s.searchNodes('订单', { visibleOnly: true })).toEqual([])
    expect(s.searchNodes('customer_id', { visibleOnly: true })).toEqual([])
    expect(s.focusNeighborhood(2)!.nodes.map(n => n.id)).toEqual(['m:gmv', 'm:aov'])
    expect(drawn(s).looks.extra.bridges).toEqual([])
    expect(s.findPath('tbl:orders')).toMatchObject({ target: 'tbl:orders', nodes: [] })
    expect(core(s).state.scope).toBeUndefined()
    expect(s.findPath('m:aov')!.nodes).toHaveLength(2)
    s.setLayerVisible('onto', true)
    expect(s.exploration).toBeNull()
    expect(s.findPath('tbl:orders')!.nodes.map(n => n.id)).toEqual(['m:gmv', 'c:order', 'tbl:orders'])
    expect(s.findPath('fld:orders.id')).toBeNull()
    s.expand('tbl:orders')
    expect(s.exploration).toBeNull()
    s.select('tbl:orders')
    expect(s.findPath('fld:orders.id')!.nodes[1].via).toMatchObject({ kind: 'contain', reversed: false })
    s.setData({ ...small(2), relations: [] })
    expect(s.exploration).toBeNull()
    s.select('c:product')
    expect(s.focusNeighborhood(1)!.nodes).toHaveLength(1)
    expect(drawn(s).ids).toEqual(['c:product'])
  })

  it('在图上点终点时保留起点；换语言、主题更新详情，回放和模式接管退出局部图', () => {
    const s = new Strata(host)
    const path = s.use(pathPlugin())
    const data = small(2)
    data.nodes[0].label = { en: 'Buyer', 'zh-CN': '买家' }
    s.setData(data)
    s.select('c:order')
    primeLooks(s)
    const select = vi.fn()
    s.on('select', select)
    expect(s.findPath(null, { direction: 'outgoing', types: [null] })).toMatchObject({ source: 'c:order', target: null, nodes: [] })
    pick.index = indexOfNode(s, 'c:customer')
    canvasOf(s).fire('pointerdown')
    canvasOf(s).fire('pointerup')
    expect(s.exploration).toMatchObject({ target: 'c:customer', paths: [], filter: { direction: 'outgoing', types: [null] } })
    expect(s.findPath()).toMatchObject({ source: 'c:order', target: null, nodes: [] })
    pick.index = indexOfNode(s, 'c:customer')
    canvasOf(s).fire('pointerdown')
    canvasOf(s).fire('pointerup')
    expect(select).not.toHaveBeenCalled()
    expect(s.exploration).toMatchObject({ source: 'c:order', target: 'c:customer' })
    s.setLocale('zh-CN')
    s.setTheme({ scheme: 'light' })
    expect(s.exploration?.nodes[1].label).toBe('买家')
    expect(s.exploration?.nodes[1].color).toBe(s.nodeDetails('c:customer')!.color)
    path.play(['c:order', 'tbl:orders'])
    expect(s.exploration).toBeNull()
    path.clear()
    s.select('c:order')
    s.focusNeighborhood(2)
    const ctx = s.use({ name: 'test', install: ctx => ctx })
    const model = ctx.model!
    const handle = ctx.takeOver({ model, base: model.renderer, looks: () => { throw new Error('unused') } })
    expect(s.exploration).toBeNull()
    expect(s.focusNeighborhood(1)).toBeNull()
    expect(s.findPath('c:customer')).toBeNull()
    handle.release()
    s.dispose()
    expect(s.findPath('c:customer')).toBeNull()
  })
})
