import { Strata, calls, pick, host, canvasOf, primeLooks, userMoves, indexOfNode, core, drawn, edgeIds, branches } from './engine-fixture'
import { describe, expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import * as model from '../src/model'
import { isPathBookmark } from '../src/engine/bookmark'
import { isSubgraphBookmark, subgraphColors } from '../src/engine/subgraph'
import { pathPlugin } from '../src/path'

describe('自由探索与自定义子图', () => {
  function tree() {
    const s = new Strata(host)
    const data = small(2)
    const ids = ['a', 'b', 'c', 'x', 'y', 'leaf', 'other']
    data.nodes = ids.map(id => ({ id, layer: 'onto', label: id }))
    data.relations = [
      ['a', 'b'], ['b', 'a'], ['a', 'c'], ['b', 'x'], ['c', 'x'], ['y', 'b'], ['leaf', 'y'],
    ].map(([source, target]) => ({ id: source + target, source, target }))
    s.setData(data)
    return s
  }

  it('触摸与点击增减独立选择，忽略空白，复用排名和镜头；隔离后只画成员间的平行关系', () => {
    const s = tree()
    const changes = vi.fn()
    s.on('subgraph', changes)
    const select = vi.fn()
    s.on('select', select)
    expect(s.startSubgraph()).toMatchObject({ picking: true, nodes: [], canUndo: false })
    expect(s.saveSubgraph()).toBeNull()
    primeLooks(s)
    const click = (id: string, pointerType = 'touch') => {
      pick.index = indexOfNode(s, id) ?? -1
      canvasOf(s).fire('pointerdown', { pointerType })
      canvasOf(s).fire('pointerup', { pointerType })
    }
    const rank = core(s).state.scope!.rank
    click('a')
    click('b', 'mouse')
    click('missing')
    expect(s.subgraph).toMatchObject({ selected: ['a', 'b'], nodes: ['a', 'b'], edgeCount: 2 })
    expect(drawn(s).looks.nodes.filter(n => n.ring)).toHaveLength(2)
    expect(drawn(s).ids).toHaveLength(7)
    expect(s.editSubgraph('isolate')?.placement.mode).toBe('layered')
    expect(drawn(s).looks.flat).toBe(false)
    const fits = calls.filter(v => v.name === 'fit').length
    click('a')
    expect(s.subgraph!.selected).toEqual(['b'])
    expect(drawn(s).ids).toEqual(['a', 'b'])
    expect(edgeIds(s)).toEqual(['ab', 'ba'])
    expect(core(s).state.scope!.rank).toBe(rank)
    expect(calls.filter(v => v.name === 'fit')).toHaveLength(fits)
    expect(select).not.toHaveBeenCalled()
    expect(s.selected).toBeNull()
    s.clearExploration()
    expect(changes).toHaveBeenLastCalledWith(null)
    expect(drawn(s).ids).toHaveLength(7)
  })

  it('多起点逐跳扩展，去重且只选新节点；剪枝保留共享节点和孤立起点，隐藏后不被扩展带回', () => {
    const s = tree()
    const start = s.startSubgraph(['a', 'other', 'a'])!
    expect(start).toMatchObject({ nextCount: 2, roots: ['a', 'other'] })
    expect(s.editSubgraph('expand')).toMatchObject({ selected: ['b', 'c'], edgeCount: 3, nextCount: 2 })
    expect(s.editSubgraph('expand')).toMatchObject({ selected: ['x', 'y'], edgeCount: 6, nextCount: 1 })
    const full = s.editSubgraph('expand')
    expect(full).toMatchObject({ selected: ['leaf'], edgeCount: 7, nextCount: 0 })
    expect(s.editSubgraph('expand')).toBe(full)
    s.editSubgraph({ select: ['b'] })
    const before = s.saveSubgraph()
    const pruned = s.editSubgraph('hide')!
    expect(pruned).toMatchObject({ nodes: ['a', 'other', 'c', 'x'], excluded: ['b', 'y', 'leaf'], edgeCount: 2, selected: [] })
    expect(edgeIds(s)).toEqual(['ac', 'cx'])
    expect(s.editSubgraph('undo')!.selected).toEqual(['b'])
    expect(s.saveSubgraph()).toEqual(before)
    s.editSubgraph('hide')
    s.editSubgraph('pick')
    expect(drawn(s).ids).not.toContain('b')
    expect(s.editSubgraph({ select: ['a', 'x'] })!.nextCount).toBe(0)
    expect(s.editSubgraph({ toggle: 'b' })).toMatchObject({ excluded: ['y', 'leaf'], roots: ['a', 'other', 'b'] })
    expect(start.nodes).toEqual(['a', 'other'])
  })

  it('撤销保留原有展开，外部视图恢复后不能撤销旧会话', () => {
    const s = new Strata(host)
    s.setData(small(2))
    s.startSubgraph(['c:order'])
    s.editSubgraph({ toggle: 'fld:orders.id' })
    const saved = s.saveSubgraph()!
    s.editSubgraph('undo')
    expect(s.expanded).toEqual([])
    const build = vi.spyOn(model, 'buildModel')
    expect(s.restoreSubgraph(saved)?.nodes).toContain('fld:orders.id')
    expect(build).toHaveBeenCalledTimes(1)
    build.mockRestore()
    s.editSubgraph({ toggle: 'c:product' })
    s.editSubgraph('undo')
    expect(s.expanded).toEqual(['tbl:orders'])
    s.setView({ expanded: [] })
    expect(s.editSubgraph('undo')).toBeNull()
    expect(s.expanded).toEqual([])
  })

  it('跨层扩展尊重图层，添加折叠节点可撤销；独立快照恢复投影、多选、已隐藏分支', () => {
    const s = new Strata(host, { hidden: ['metric'] })
    s.setData(small(3))
    s.select('c:order')
    const start = s.startSubgraph()!
    expect(start.selected).toEqual(['c:order'])
    expect(s.editSubgraph({ toggle: 'm:gmv' })).toBeNull()
    expect(s.editSubgraph({ toggle: 'fld:orders.id' })!.edgeCount).toBe(1)
    expect(s.expanded).toEqual(['tbl:orders'])
    expect(s.editSubgraph('undo')!.nodes).toEqual(start.nodes)
    expect(s.expanded).toEqual([])
    s.editSubgraph({ toggle: 'fld:orders.id' })
    s.editSubgraph('expand')
    expect(s.subgraph!.nodes).toContain('tbl:orders')
    expect(s.subgraph!.nodes).not.toContain('m:gmv')
    s.editSubgraph({ select: ['c:customer'] })
    s.editSubgraph('hide')
    s.editSubgraph({ select: ['fld:orders.id', 'tbl:orders'] })
    const saved = JSON.parse(JSON.stringify(s.saveSubgraph()))
    expect(isSubgraphBookmark(saved)).toBe(true)
    expect(isPathBookmark(saved)).toBe(false)
    expect(saved).toMatchObject({ hidden: ['metric'], expanded: ['tbl:orders'], excluded: ['c:customer'] })
    expect(s.selected).toBe('c:order')
    expect(s.savePath()).toBeNull()
    s.setTheme({ scheme: 'light' })
    expect(s.saveSubgraph()).toEqual(saved)
    s.editSubgraph('reset')
    expect(s.saveSubgraph()).toBeNull()
    s.editSubgraph('undo')
    expect(s.saveSubgraph()).toEqual(saved)
    const other = new Strata(host, { hidden: ['table'] })
    other.setData(small(3))
    expect(other.restoreSubgraph(saved)).toMatchObject({ picking: false, canUndo: false, selected: saved.selected })
    expect(other.saveSubgraph()).toEqual(saved)
    expect(new Set(drawn(other).ids)).toEqual(new Set(saved.nodes))
    saved.nodes.pop()
    expect(other.saveSubgraph()).toEqual(s.saveSubgraph())
    other.setLayerVisible('metric', true)
    expect(other.subgraph).toBeNull()
  })

  it('无效或过期的子图不改变现有路径、投影、事件和镜头', () => {
    const s = branches()
    const path = s.comparePaths()!
    const saved = s.savePath()!
    const view = s.view
    const changes = vi.fn()
    s.on('subgraph', changes)
    const base = { version: 1, nodes: ['c:customer'], roots: ['c:customer'], selected: [], excluded: [], expanded: [], hidden: [] }
    for (const bad of [null, saved, {}, { ...base, version: 2 }, { ...base, nodes: Array(1) },
      { ...base, selected: ['via'] }, { ...base, roots: [] }, { ...base, roots: ['via'] },
      { ...base, nodes: ['c:customer', 'c:customer'] }, { ...base, excluded: base.nodes },
      { ...base, hidden: [2] }, { ...base, expanded: {} }]) {
      expect(isSubgraphBookmark(bad)).toBe(false)
      expect(s.restoreSubgraph(bad)).toBeNull()
    }
    for (const bad of [{ hidden: ['missing'] }, { hidden: ['onto'] }, { expanded: ['missing'] },
      { nodes: [...base.nodes, 'fld:orders.id'] }, { excluded: ['gone'] }]) {
      expect(s.restoreSubgraph({ ...base, ...bad })).toBeNull()
    }
    expect(s.startSubgraph(['missing'])).toBeNull()
    expect(s.exploration).toBe(path)
    expect(s.view).toEqual(view)
    expect(changes).not.toHaveBeenCalled()
    const graph = s.startSubgraph()!
    expect(graph.placement.mode).toBe('layered')
    expect(new Set(graph.nodes)).toEqual(new Set(path.paths.flat().map(n => n.id)))
    expect(s.exploration).toBeNull()
    expect(s.editSubgraph({ select: ['gone'] })).toBeNull()
    expect(s.subgraph).toBe(graph)
    expect(s.restorePath(saved)?.comparison).toBeDefined()
    expect(s.subgraph).toBeNull()
  })

  it('全选时不能误删全部成员，重选不改变取景，撤销最多保留二十步', () => {
    const s = tree()
    const q = s.startSubgraph(['a', 'b'])!
    expect(s.editSubgraph('hide')).toBe(q)
    expect(s.editSubgraph('undo')).toBe(q)
    userMoves(s)
    for (let i = 0; i < 21; i++) s.editSubgraph({ toggle: 'a' })
    expect(core(s).framing).toBe('manual')
    for (let i = 0; i < 20; i++) {
      expect(s.subgraph!.canUndo).toBe(true)
      s.editSubgraph('undo')
    }
    expect(s.subgraph).toMatchObject({ canUndo: false, selected: ['b'] })
    expect(s.editSubgraph('hide')).toMatchObject({ roots: ['a'], excluded: ['b'] })
    expect(s.editSubgraph('fit')).toBe(s.subgraph)
    expect(core(s).framing).toBe('plugin')
  })

  it('可添加的搜索结果排除隐藏层与超限字段，嵌套节点可作为起点并整步撤销', () => {
    const s = new Strata(host, { childLimit: 2, hidden: ['onto'] })
    const data = small(2)
    data.nodes.push(
      { id: 'detail', label: '详细信息', parent: 'fld:orders.id', layer: 'table' },
      { id: 'capped', label: '隐藏字段', parent: 'tbl:orders', layer: 'table' },
    )
    s.setData(data)
    const search = (q: string) => s.searchNodes(q, { visibleOnly: 'expandable' })
    const start = s.startSubgraph([])!
    expect(search('订单')).toEqual([])
    expect(search('隐藏字段')).toEqual([])
    expect(search('详细信息')[0]).toMatchObject({ id: 'detail', folded: true })
    expect(s.editSubgraph({ toggle: 'capped' })).toBeNull()
    expect(s.subgraph).toBe(start)
    expect(s.editSubgraph({ toggle: 'detail' })!.roots).toEqual(['detail'])
    expect(s.expanded.sort()).toEqual(['fld:orders.id', 'tbl:orders'])
    expect(s.editSubgraph('undo')).toEqual(start)
    expect(s.expanded).toEqual([])
  })

  it('分组覆盖子图颜色和边端点，不改全景；主题切换、扩展、裁剪与撤销保持成员一致', () => {
    const s = tree()
    const i = indexOfNode(s, 'a')
    const original = drawn(s).looks.nodes[i].color
    const { placement } = s.startSubgraph(['a', 'b', 'c'])!
    const groups = [{ name: '起点', note: '重点关注', color: 5, nodes: ['a', 'c'] }, { name: '支线', color: 0, nodes: ['b'] }]
    expect(s.editSubgraph({ groups })?.placement).toBe(placement)
    const looks = drawn(s).looks
    expect(looks.nodes[i].color).toBe(subgraphColors(s.theme)[5])
    expect(looks.edges[0]).toMatchObject({ colorA: looks.nodes[i].color, colorB: subgraphColors(s.theme)[0] })
    s.setTheme({ scheme: 'light', palette: ['#123456', '#123456'] })
    const palette = subgraphColors(s.theme)
    expect(new Set(palette).size).toBe(6)
    expect(drawn(s).looks.nodes[i].color).toBe(palette[5])
    s.editSubgraph('expand')
    expect(drawn(s).looks.nodes[indexOfNode(s, 'x')].color).toBe(s.theme.ungrouped)
    s.editSubgraph({ select: ['b', 'c'] })
    expect(s.editSubgraph('hide')?.groups).toEqual([{ ...groups[0], nodes: ['a'] }])
    expect(s.editSubgraph('undo')?.groups).toEqual(groups)
    s.setTheme({})
    s.clearExploration()
    expect(drawn(s).looks.nodes[i].color).toBe(original)
  })

  it('分组快照不共享引用，忽略额外字段，兼容无分组收藏', () => {
    const s = tree()
    s.startSubgraph(['a', 'b'])
    const legacy = s.saveSubgraph()!
    const groups = [{ name: '__proto__', color: 3, nodes: ['b'], note: '关注', extra: 'private' }]
    s.editSubgraph({ groups })
    groups[0].nodes.push('a')
    const saved = JSON.parse(JSON.stringify(s.saveSubgraph()))
    const expected = [{ name: '__proto__', color: 3, nodes: ['b'], note: '关注' }]
    expect(saved.groups).toEqual(expected)
    const other = tree()
    expect(other.restoreSubgraph(saved)?.groups).toEqual(expected)
    saved.groups[0].nodes.length = 0
    expect(other.subgraph?.groups).toEqual(expected)
    expect(s.saveSubgraph()?.groups).toEqual(expected)
    expect(other.restoreSubgraph(legacy)?.groups).toEqual([])
    expect(other.saveSubgraph()).toEqual(legacy)
  })

  it('拒绝重复分组、非法注释、颜色越界和图外成员，失败时不覆盖工作区', () => {
    const s = tree()
    s.startSubgraph(['a', 'b', 'c'])
    const g = { name: '甲', color: 1, nodes: ['a'] }
    expect(isSubgraphBookmark({ ...s.saveSubgraph(), groups: [{ ...g, name: '甲'.repeat(32), note: '乙'.repeat(80) }] })).toBe(true)
    const h = { name: '乙', color: 2, nodes: ['b'] }
    const before = s.editSubgraph({ groups: [g] })
    for (const groups of [null, {}, [null], [g, g], [g, { ...h, color: 1 }], [g, { ...h, name: '甲' }],
      [g, { ...h, nodes: ['a'] }], ...[
        { nodes: [] }, { nodes: ['a', 'a'] }, { nodes: ['x'] }, { name: ' ' }, { name: 'a'.repeat(33) },
        { note: 'a'.repeat(81) }, { note: 'a\nb' }, { note: 1 }, { color: 6 }, { color: -1 }, { color: 1.2 },
      ].map(bad => [{ ...g, ...bad }])]) {
      const input = { ...s.saveSubgraph(), groups }
      expect(isSubgraphBookmark(input)).toBe(false)
      expect(s.restoreSubgraph(input)).toBeNull()
      expect(s.editSubgraph({ groups } as never)).toBeNull()
      expect(s.subgraph).toBe(before)
    }
    expect(s.editSubgraph('undo')?.groups).toEqual([])
  })

  it('新建和扩展保留分层坐标；从平面重置再撤销时精确恢复手动排布和固定状态', () => {
    const s = tree()
    expect(s.startSubgraph(['a'])?.placement.mode).toBe('layered')
    expect(s.editSubgraph('expand')?.placement.mode).toBe('layered')
    expect(s.editSubgraph({ move: 'a', x: 4, z: -2 })).toBeNull()
    expect(drawn(s).looks.flat).toBe(false)
    s.editSubgraph('free')
    s.editSubgraph({ move: 'a', x: 4, z: -2 })
    const saved = s.saveSubgraph()
    expect(s.editSubgraph('reset')).toMatchObject({ picking: true, placement: { mode: 'layered', pinned: [] } })
    s.editSubgraph('undo')
    expect(s.saveSubgraph()).toEqual(saved)
    expect(drawn(s).looks.flat).toBe(true)
  })

  it('独立排布只使用成员之间的边；拖动更新连线、自动固定，切换和退出不污染全景坐标', () => {
    const s = tree()
    const i = indexOfNode(s, 'a')
    const original = core(s).model!.layout.nodes.get('a')!
    const { x, z } = original
    const q = s.startSubgraph(['a', 'b', 'c'])!
    expect(q.placement).toMatchObject({ mode: 'layered', pinned: [] })
    expect(q.placement.positions).toHaveLength(3)
    expect(new Set(q.placement.positions.map(String)).size).toBe(3)
    expect(tree().startSubgraph(['a', 'b', 'c'])!.placement).toEqual(q.placement)
    expect(s.editSubgraph('free')?.placement.mode).toBe('free')
    expect(drawn(s).looks.flat).toBe(true)
    const before = s.saveSubgraph()
    const moved = s.editSubgraph({ move: 'a', x: 12, z: -5.5 })!
    expect(moved.placement.pinned).toEqual(['a'])
    expect(moved.placement.positions[0]).toEqual([12, -5.5])
    expect(moved.placement.positions.slice(1)).toEqual(q.placement.positions.slice(1))
    const looks = drawn(s).looks
    expect(looks.nodes[i]).toMatchObject({ x: 12, z: -5.5 })
    expect(looks.edges[0].a).toMatchObject({ x: 12, z: -5.5 })
    expect(looks.edges[1].b).toMatchObject({ x: 12, z: -5.5 })
    s.editSubgraph('undo')
    expect(s.saveSubgraph()).toEqual(before)
    s.editSubgraph({ move: 'a', x: 12, z: -5.5 })
    for (const action of ['layered', 'pick'] as const) {
      s.editSubgraph(action)
      expect(drawn(s).looks.flat).toBe(false)
      expect(drawn(s).looks.nodes[i]).toMatchObject({ x, z })
      expect(s.editSubgraph({ move: 'a', x: 1, z: 2 })).toBeNull()
      s.editSubgraph('free')
      expect(drawn(s).looks.nodes[i]).toMatchObject({ x: 12, z: -5.5 })
    }
    s.clearExploration()
    expect(original).toMatchObject({ x, z })
    expect(drawn(s).looks.nodes[i]).toMatchObject({ x, z })
    expect(drawn(s).looks.flat).toBe(false)
  })

  it('多选固定在扩展与重排时保持原位，取消固定后可重新布局；剪枝与撤销同步恢复位置', () => {
    const s = tree()
    s.startSubgraph(['a'])
    s.editSubgraph('free')
    s.editSubgraph('expand')
    s.editSubgraph({ move: 'b', x: -30, z: 21 })
    const pinned = s.editSubgraph({ pin: true })!.placement
    expect(pinned.pinned).toEqual(['b', 'c'])
    expect(s.editSubgraph('expand')!.placement.positions.slice(1, 3)).toEqual(pinned.positions.slice(1))
    expect(s.editSubgraph('relayout')!.placement.positions.slice(1, 3)).toEqual(pinned.positions.slice(1))
    s.editSubgraph({ select: ['b'] })
    const before = s.saveSubgraph()
    const pruned = s.editSubgraph('hide')!
    expect(pruned.placement.pinned).toEqual(['c'])
    expect(pruned.placement.positions[pruned.nodes.indexOf('c')]).toEqual(pinned.positions[2])
    s.editSubgraph('undo')
    expect(s.saveSubgraph()).toEqual(before)
    s.editSubgraph({ pin: false, ids: ['b'] })
    const next = s.editSubgraph('relayout')!.placement
    expect(next.positions[1]).not.toEqual(pinned.positions[1])
    expect(next.positions[2]).toEqual(pinned.positions[2])
  })

  it('保存位置与固定状态的独立副本，兼容仅有成员的分层书签；非法坐标、成员或模式不改变现场', async () => {
    const s = tree()
    s.startSubgraph([])
    await expect(s.exportSubgraphImage()).resolves.toBeNull()
    s.startSubgraph(['a', 'b'])
    s.editSubgraph('free')
    s.editSubgraph({ move: 'b', x: 0, z: -7 })
    const saved = s.saveSubgraph()!
    expect(saved.placement).toMatchObject({ mode: 'free', pinned: ['b'] })
    const detached = JSON.parse(JSON.stringify(saved))
    const fresh = tree()
    expect(fresh.restoreSubgraph(detached)!.placement).toEqual(saved.placement)
    detached.placement.positions[1][0] = 100
    detached.placement.pinned.length = 0
    fresh.setTheme({ scheme: 'light' })
    expect(fresh.saveSubgraph()).toEqual(saved)
    const live = fresh.subgraph
    const corrupt = [
      null, { positions: undefined }, { mode: 'other' }, { pinned: ['missing'] }, { pinned: ['a', 'a'] },
      { positions: [[1, 2]] }, { positions: Array(2) }, { positions: [[0, 0], [1, 2, 3]] },
      ...[NaN, Infinity, 1e20, null, '2'].map(x => ({ positions: [[0, 0], [x, 1]] })),
    ]
    for (const bad of corrupt) {
      const input = { ...saved, placement: bad && { ...saved.placement, ...bad } }
      expect(isSubgraphBookmark(input)).toBe(false)
      expect(fresh.restoreSubgraph(input)).toBeNull()
    }
    expect(fresh.editSubgraph({ move: 'b', x: Infinity, z: 0 })).toBeNull()
    expect(fresh.editSubgraph({ move: 'x', x: 0, z: 1 })).toBeNull()
    expect(fresh.editSubgraph({ pin: true, ids: ['a', 'missing'] })).toBeNull()
    expect(fresh.subgraph).toBe(live)
    const legacy = { ...saved }
    delete legacy.placement
    expect(fresh.restoreSubgraph(legacy)?.placement.mode).toBe('layered')
    expect(fresh.editSubgraph('free')!.placement.positions).toHaveLength(2)
  })

  it('切换回放、换图与销毁不保留子图或陈旧下标', () => {
    const s = tree()
    const path = s.use(pathPlugin())
    path.play(['a', 'b'])
    s.startSubgraph(['a'])
    expect(s.view.path).toBeNull()
    path.play(['a', 'b'])
    expect(s.subgraph).toBeNull()
    s.startSubgraph(['c'])
    s.setData(small(2))
    expect(s.subgraph).toBeNull()
    expect(s.editSubgraph('undo')).toBeNull()
    s.startSubgraph(['c:order'])
    s.dispose()
    expect(s.startSubgraph()).toBeNull()
    expect(s.saveSubgraph()).toBeNull()
  })
})
