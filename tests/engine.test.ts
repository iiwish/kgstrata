import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import type { OverlapInfo, SelectInfo, StrataView } from '../src/engine'
import type { Core } from '../src/engine/core'
import { isPathBookmark } from '../src/engine/bookmark'
import { isSubgraphBookmark, subgraphColors } from '../src/engine/subgraph'
import { layoutStrata } from '../src/layout'
import { layoutFromJSON, layoutToJSON } from '../src/layout-io'
import { pathPlugin } from '../src/path'
import { registerLocale } from '../src/locale'
import { resolve } from '../src/resolve'
import { DARK } from '../src/theme'
import type { LabelOptions, Resolved, StrataLayout } from '../src/types'

// 引擎本身（选中、镜头、主次、语言、主题、注入的布局）。渲染器要 WebGL：这里换成一个只记账的假渲染器，
// 引擎的其余部分（整理、布局、模型、样式、事件）都是真的。

/** 假渲染器记下来的调用 */
const calls: { name: string; args: unknown[] }[] = []
const record = (name: string) => (...args: unknown[]) => void calls.push({ name, args })

/** 假的画布：记下监听，测试里直接调 */
class FakeCanvas {
  handlers = new Map<string, (e: unknown) => void>()
  style: Record<string, string> = {}
  addEventListener(type: string, cb: (e: unknown) => void) {
    this.handlers.set(type, cb)
  }
  removeEventListener(type: string) {
    this.handlers.delete(type)
  }
  getBoundingClientRect() {
    return { left: 0, top: 0 }
  }
  fire(type: string, e: Record<string, unknown> = {}) {
    this.handlers.get(type)?.({ clientX: 0, clientY: 0, buttons: 0, preventDefault() {}, ...e })
  }
}

/** pick 返回什么：测试里改 */
let picked = -1

vi.mock('../src/renderer/index.js', () => ({
  FLOAT: 0.45,
  StrataRenderer: class {
    gl = { domElement: new FakeCanvas() }
    height = 800
    rig = {
      idleRotate: true,
      fitAspect: 1,
      fitHeight: 1,
      controls: {
        handlers: new Map<string, () => void>(),
        addEventListener(type: string, cb: () => void) {
          this.handlers.set(type, cb)
        },
        target: { x: 0, y: 0, z: 0 },
      },
      camera: { position: { x: 0, y: 0, z: 40 } },
      frame: record('frame'),
      fit: record('fit'),
      fly: record('fly'),
    }
    theme: unknown
    constructor(_host: unknown, opts: { theme: unknown }) {
      this.theme = opts.theme
    }
    setBase = record('setBase')
    setLayout = record('setLayout')
    setInset = record('setInset')
    resize() {}
    restore() {}
    dispose() {}
    goalY = () => 0
    goalScale = () => 1
    pick = (...args: unknown[]) => {
      calls.push({ name: 'pick', args })
      return picked
    }
    overlaps = vi.fn()
    frame = record('draw')
    setTheme = (t: unknown) => {
      this.theme = t
      calls.push({ name: 'setTheme', args: [t] })
    }
  },
}))

const { Strata } = await import('../src/engine')

beforeEach(() => {
  calls.length = 0
  picked = -1
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => vi.unstubAllGlobals())

const host = {} as HTMLElement
const canvasOf = (s: InstanceType<typeof Strata>) => (s as unknown as { renderer: { gl: { domElement: FakeCanvas } } }).renderer.gl.domElement
/** 引擎画的那一帧的样子：有了它指针才点得中东西 */
const primeLooks = (s: InstanceType<typeof Strata>) => ((s as unknown as { core: { looks: unknown } }).core.looks = { nodes: [] })
/** 用户拖了一下镜头（轨道控制的 start） */
const userMoves = (s: InstanceType<typeof Strata>) =>
  (s as unknown as { renderer: { rig: { controls: { handlers: Map<string, () => void> } } } }).renderer.rig.controls.handlers.get('start')!()
const indexOfNode = (s: InstanceType<typeof Strata>, id: string) => (s as unknown as { core: { model: { index: Map<string, number> } } }).core.model.index.get(id)!

describe('只认 id', () => {
  it("shot('layer', id) 框住那一层；不认得的层什么都不做", () => {
    const s = new Strata(host)
    s.setData(small(3))
    calls.length = 0
    s.shot('layer', { layer: 'table' })
    expect(calls.filter((c) => c.name === 'fit')).toHaveLength(1)
    calls.length = 0
    s.shot('layer', { layer: 'nope' })
    s.shot('layer')
    expect(calls.filter((c) => c.name === 'fit')).toHaveLength(0)
  })

  it('悬停：layer、group 是 id，名字另给；表收着的字段数和名词', () => {
    const s = new Strata(host, { locale: 'zh-CN' })
    s.setData(small(2))
    primeLooks(s)
    const hovers: unknown[] = []
    s.on('hover', (h) => hovers.push(h))
    picked = indexOfNode(s, 'tbl:orders')
    canvasOf(s).fire('pointermove', { clientX: 30, clientY: 40 })
    expect(hovers[0]).toMatchObject({
      id: 'tbl:orders',
      layer: 'table',
      layerName: '物理表',
      group: 'domain/sales',
      groupName: '销售',
      folds: 2,
      childNoun: '字段',
      expanded: false,
      pointer: { x: 30, y: 40 },
    })
    expect(Object.keys(hovers[0] as object)).not.toContain('x')
    // 英文的名词；自己配的 nodeStyles 盖掉内置的
    const en = new Strata(host, { nodeStyles: { entity: { childNoun: 'attributes' } } })
    en.setData(small(2))
    primeLooks(en)
    const got: unknown[] = []
    en.on('hover', (h) => got.push(h))
    picked = indexOfNode(en, 'tbl:orders')
    canvasOf(en).fire('pointermove')
    picked = indexOfNode(en, 'c:order')
    canvasOf(en).fire('pointermove')
    expect(got.map((h) => (h as { childNoun: string | null }).childNoun)).toEqual(['fields', 'attributes'])
  })

  it('LayerInfo.count 是顶层节点数（收着的字段不算，展开以后也不算）', () => {
    const s = new Strata(host)
    s.setData(small(2))
    expect(s.layers.map((l) => [l.id, l.count])).toEqual([
      ['onto', 4],
      ['table', 4],
    ])
    s.expand('tbl:orders')
    expect(s.layers.find((l) => l.id === 'table')!.count).toBe(4)
  })
})

describe('程序选中和鼠标选中走同一条路', () => {
  it('select(id) 发 select 事件（source api），开着跟随时主角跟过去', () => {
    const s = new Strata(host, { follow: true })
    s.setData(small(2))
    const events: SelectInfo[] = []
    s.on('select', (e) => events.push(e))
    expect(s.hero.id).toBe('onto')
    s.select('tbl:products')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ node: { id: 'tbl:products', layer: 'table' }, source: 'api', pointer: null })
    expect(s.hero.id).toBe('table')
    expect(s.view.selected).toBe('tbl:products')
    // 收在表里的字段算在表头上；null 清掉，也发事件
    s.select('fld:orders.id')
    expect(events[1].node?.id).toBe('tbl:orders')
    s.select(null)
    expect(events[2]).toEqual({ node: null, source: 'api', pointer: null })
  })

  it('不开跟随：主角不动', () => {
    const s = new Strata(host)
    s.setData(small(2))
    s.select('tbl:products')
    expect(s.hero.id).toBe('onto')
  })

  it('setView 恢复选中：事件照发（source api），但不跟随、不抢镜头', () => {
    const s = new Strata(host, { follow: true })
    s.setData(small(2))
    const events: SelectInfo[] = []
    s.on('select', (e) => events.push(e))
    calls.length = 0
    s.setView({ selected: 'tbl:products', camera: { position: [1, 2, 3], target: [0, 0, 0] } })
    expect(events).toEqual([expect.objectContaining({ node: expect.objectContaining({ id: 'tbl:products' }), source: 'api' })])
    expect(s.hero.id).toBe('onto')
    // 镜头只按给的 camera 飞一次，没有为了跟随重新取景
    expect(calls.filter((c) => c.name === 'frame' || c.name === 'fit')).toHaveLength(0)
    expect(calls.filter((c) => c.name === 'fly')).toHaveLength(1)
  })

  it('点一下：source pointer，带指针的位置；再点一次放开', () => {
    const s = new Strata(host, { follow: true })
    s.setData(small(2))
    primeLooks(s)
    const events: SelectInfo[] = []
    s.on('select', (e) => events.push(e))
    picked = indexOfNode(s, 'tbl:customers')
    canvasOf(s).fire('pointerdown', { clientX: 5, clientY: 6 })
    canvasOf(s).fire('pointerup', { clientX: 5, clientY: 6 })
    expect(events[0]).toMatchObject({ node: { id: 'tbl:customers' }, source: 'pointer', pointer: { x: 5, y: 6 } })
    expect(s.hero.id).toBe('table')
    canvasOf(s).fire('pointerdown', { clientX: 5, clientY: 6 })
    canvasOf(s).fire('pointerup', { clientX: 5, clientY: 6 })
    expect(events[1]).toMatchObject({ node: null, source: 'pointer' })
    expect(calls.filter((c) => c.name === 'pick').map((c) => c.args[3])).toEqual([false, false])
  })

  it('手指允许小幅偏移；拖回原点、双指缩放、取消和孤立抬起都不算轻点', () => {
    const s = new Strata(host)
    s.setData(small(2))
    primeLooks(s)
    picked = indexOfNode(s, 'c:order')
    const canvas = canvasOf(s)
    const select = vi.fn()
    const hover = vi.fn()
    s.on('select', select)
    s.on('hover', hover)
    const finger = (type: string, id = 1, x = 0) =>
      canvas.fire('pointer' + type, { pointerType: 'touch', pointerId: id, isPrimary: id === 1, clientX: x })
    finger('up')
    finger('down')
    finger('move', 1, 15)
    finger('up')
    finger('down')
    finger('up', 1, 15)
    finger('down')
    finger('down', 2)
    finger('up', 2)
    finger('up')
    finger('down')
    finger('cancel')
    finger('up')
    finger('down', 2)
    finger('leave', 2)
    canvas.fire('pointerdown', { pointerType: 'mouse' })
    canvas.fire('pointerup', { pointerType: 'mouse', clientX: 6 })
    expect(select).not.toHaveBeenCalled()
    finger('down')
    finger('move', 1, 6)
    finger('up', 1, 6)
    expect(hover).not.toHaveBeenCalled()
    expect(select).toHaveBeenCalledOnce()
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ pointer: { x: 6, y: 0, hit: 'c:order' } }))
    expect(calls.filter((c) => c.name === 'pick').map((c) => c.args[3])).toEqual([true])
  })
})

describe('节点详情和关联探索', () => {
  it('按端点区分方向，保留平行边、元数据和隐藏图层的上卷映射，不改变视图', () => {
    const s = new Strata(host, { hidden: ['onto'] })
    const data = small(2)
    const attrs = { active: false, count: 0, nested: [null, { owner: 'sales' }] }
    data.nodes.find(n => n.id === 'tbl:orders')!.attrs = attrs
    data.relations.push({ source: 'tbl:orders', target: 'tbl:customers', id: 'second', type: 'fk', label: 'alt', attrs: { key: 'bill_to' } })
    s.setData(data)
    expect(s.nodeDetails()).toBeNull()
    expect(s.nodeDetails('missing')).toBeNull()
    expect(s.nodeDetails('fld:orders.id')).toBeNull()
    s.select('tbl:orders')
    const before = s.view
    const node = s.nodeDetails()!
    expect(node).toMatchObject({ id: 'tbl:orders', folds: 2, attrs, groupName: '销售' })
    expect(node.relations).toMatchObject([
      { incoming: false, kind: 'intra', node: { id: 'tbl:customers' }, relation: { type: 'fk' } },
      { incoming: true, kind: 'intra', node: { id: 'tbl:order_items' } },
      { incoming: false, kind: 'intra', node: { id: 'tbl:customers' }, relation: { id: 'second', label: 'alt', attrs: { key: 'bill_to' } } },
      { incoming: true, kind: 'cross', node: { id: 'c:order', layerName: '本体', hidden: true }, relation: { type: 'maps-to', weight: 2 } },
    ])
    expect(node.relations[3].relation?.members).toHaveLength(2)
    expect(s.nodeDetails('c:order')!.relations.at(-1)).toMatchObject({ incoming: false, kind: 'cross', node: { id: 'tbl:orders', hidden: false } })
    expect(s.view).toEqual(before)
  })

  it('展开时包含线与业务关系分离，子节点接回映射；沿关系跳转并逐步退回', () => {
    const s = new Strata(host, { hidden: ['onto'] })
    s.setData(small(2))
    s.select('tbl:orders')
    s.expand('tbl:orders')
    const parent = s.nodeDetails()!
    expect(parent.expanded).toBe(true)
    expect(parent.relations.filter(r => r.kind === 'contain')).toMatchObject([
      { incoming: false, node: { id: 'fld:orders.id' }, relation: null },
      { incoming: false, node: { id: 'fld:orders.customer_id' }, relation: null },
    ])
    expect(parent.relations.some(r => r.kind === 'cross')).toBe(false)
    const start = s.view
    const back = s.locateNode('fld:orders.id')!
    const child = s.nodeDetails()!
    expect(child.relations).toMatchObject([
      { incoming: true, kind: 'contain', node: { id: 'tbl:orders' } },
      { incoming: true, kind: 'cross', node: { id: 'c:order' } },
    ])
    const mid = s.view
    const undo = s.locateNode(child.relations[1].node.id)!
    expect(s.nodeDetails()!.relations.filter(r => r.kind === 'cross')).toHaveLength(2)
    expect(s.view.hidden).toEqual([])
    undo()
    expect(s.view).toEqual(mid)
    back()
    expect(s.view).toEqual(start)
    s.select('fld:orders.id')
    s.expand('tbl:orders', false)
    expect(s.nodeDetails()).toMatchObject({ id: 'tbl:orders', expanded: false, folds: 2 })
  })
})

describe('局部关系聚焦与路径发现', () => {
  const core = (s: InstanceType<typeof Strata>) => (s as unknown as { core: Core }).core
  function drawn(s: InstanceType<typeof Strata>) {
    const c = core(s), m = c.model!
    const looks = c.styler!.resolve(c.state)
    const ids = looks.nodes.flatMap((l, i) => l.visible ? [m.specs[i].id] : [])
    const edges = looks.edges.flatMap((l, i) => l.visible ? [m.base.edges[i]] : [])
    return { ids, edges, looks }
  }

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

  function edgeIds(s: InstanceType<typeof Strata>) {
    return drawn(s).looks.edges.flatMap((e, i) => e.visible ? [core(s).model!.edgeId[i]] : [])
  }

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
        picked = indexOfNode(s, id) ?? -1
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
      const h = { name: '乙', color: 2, nodes: ['b'] }
      const before = s.editSubgraph({ groups: [g] })
      for (const groups of [null, {}, [null], [g, g], [g, { ...h, color: 1 }], [g, { ...h, name: '甲' }],
        [g, { ...h, nodes: ['a'] }], ...[
          { nodes: [] }, { nodes: ['a', 'a'] }, { nodes: ['x'] }, { name: ' ' }, { name: 'a'.repeat(17) },
          { note: 'a'.repeat(37) }, { note: 'a\nb' }, { note: 1 }, { color: 6 }, { color: -1 }, { color: 1.2 },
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

  function branches() {
    const s = new Strata(host)
    const data = small(2)
    data.nodes.push({ id: 'via', layer: 'onto', label: '中转' })
    data.relations = [
      { id: 'ab', source: 'c:customer', target: 'c:order', type: 'a' },
      { id: 'bd', source: 'c:order', target: 'c:product', type: 'a' },
      { id: 'ac', source: 'c:customer', target: 'c:order_line', type: 'b' },
      { id: 'cd', source: 'c:order_line', target: 'c:product', type: 'b' },
      { id: 'bx', source: 'c:order', target: 'via', type: 'a' },
      { id: 'xd', source: 'via', target: 'c:product', type: 'a' },
      { id: 'extra', source: 'via', target: 'c:order_line', type: 'a' },
    ]
    s.setData(data)
    s.select('c:customer')
    s.findPath('c:product', { direction: 'outgoing' })
    return s
  }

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

  it('路径书签可以跨实例恢复关系过滤、对比及当前路线，不包含名称、属性或样式', () => {
    const s = branches()
    s.findPath('c:product', { direction: 'outgoing', types: ['a'], containment: false })
    s.comparePaths()
    const original = s.selectPath(1)!
    const saved = s.savePath()!
    expect(saved).toMatchObject({ version: 1, active: 1, paths: [expect.any(Array), expect.any(Array)] })
    expect(JSON.stringify(saved)).not.toMatch(/中转|顾客|商品|attrs|label|color/)
    const copy = JSON.parse(JSON.stringify(saved))
    expect(isPathBookmark(copy)).toBe(true)
    saved.paths[1][0][0] = 'changed'
    expect(s.exploration).toEqual(original)
    const other = branches()
    other.select('via')
    const restored = other.restorePath(copy)!
    expect(restored.nodes).toEqual(original.nodes)
    expect(restored.filter).toEqual(original.filter)
    expect(restored.comparison?.steps).toEqual(original.comparison?.steps)
    expect(other.selected).toBe('c:customer')
    expect(other.savePath()).toEqual(copy)
    expect(edgeIds(other)).toEqual(['ab', 'bd', 'bx', 'xd'])
  })

  it('单条收藏按实际关系恢复，不依赖候选下标；平行关系消失时不误选', () => {
    const s = new Strata(host)
    const data = small(2)
    const source = 'c:customer', target = 'c:order'
    data.relations = [{ id: 'first', source, target }, { id: 'second', source, target }]
    s.setData(data)
    s.select(source)
    s.findPath(target)
    s.selectPath(1)
    const single = s.savePath()!
    expect(single.paths).toHaveLength(1)
    expect(JSON.stringify(single)).not.toContain('first')
    s.comparePaths()
    const both = s.savePath()!
    s.setData({ ...data, relations: data.relations.slice().reverse() })
    expect(s.restorePath(single)).toMatchObject({ pathIndex: 0, comparison: undefined })
    expect(edgeIds(s)).toEqual(['second'])
    const restored = s.restorePath(both)!
    expect(restored.nodes[1].via?.id).toBe('second')
    expect(s.savePath()).toEqual(both)
    s.setTheme({ scheme: 'light' })
    expect(s.savePath()).toEqual(both)
    s.setData({ ...data, relations: [data.relations[0]] })
    s.select('c:product')
    expect(s.restorePath(single)).toBeNull()
    expect(s.restorePath(both)).toBeNull()
    expect(s.selected).toBe('c:product')
  })

  it('跨层字段路径恢复展开和图层显隐，显式保留包含线、无类型与入向关系', () => {
    const s = new Strata(host, { hidden: ['metric'] })
    s.setData(small(3))
    s.expand('tbl:orders')
    s.select('fld:orders.id')
    const q = s.findPath('c:customer', { direction: 'incoming', types: [null, 'maps-to'], containment: true })!
    const saved = s.savePath()!
    expect(saved).toMatchObject({ hidden: ['metric'], expanded: ['tbl:orders'], source: 'fld:orders.id' })
    s.setExpanded([])
    s.setLayerVisible('metric', true)
    s.setLayerVisible('onto', false)
    const restored = s.restorePath(saved)!
    expect(restored.nodes).toEqual(q.nodes)
    expect(restored.filter).toEqual(q.filter)
    expect(s.view.hidden).toEqual(['metric'])
    expect(s.expanded).toEqual(['tbl:orders'])
    s.findPath('tbl:orders', { types: [], containment: true })
    const parent = s.savePath()!
    s.setExpanded([])
    expect(s.restorePath(parent)!.nodes[1].via).toMatchObject({ kind: 'contain', reversed: true })
  })

  it('外部书签校验版本、类型、方向、图层和步骤身份；失败时不改变选中和原探索', () => {
    const s = branches()
    const before = s.comparePaths()!
    const saved = s.savePath()!
    const view = s.view
    const events = vi.fn()
    s.on('explore', events)
    for (const invalid of [
      null, {}, 'bad', { ...saved, version: 2 }, { ...saved, active: 3 }, { ...saved, active: 0.5 },
      { ...saved, paths: [] }, { ...saved, paths: Array(1) }, { ...saved, paths: [[], [], [], []] }, { ...saved, paths: [[['id', null]]] },
      { ...saved, filter: { ...saved.filter, direction: 'forward' } },
      { ...saved, filter: { ...saved.filter, types: [{}] } }, { ...saved, hidden: [1] },
      { ...saved, filter: { ...saved.filter, containment: 1 } },
    ]) {
      expect(isPathBookmark(invalid)).toBe(false)
      expect(s.restorePath(invalid)).toBeNull()
    }
    for (const stale of [
      { ...saved, source: 'unknown' }, { ...saved, target: 'missing' },
      { ...saved, hidden: ['onto'] }, { ...saved, hidden: ['missing'] }, { ...saved, expanded: ['missing'] },
      { ...saved, paths: [saved.paths[0], saved.paths[0]] }, { ...saved, filter: { ...saved.filter, types: [] } },
    ]) expect(s.restorePath(stale)).toBeNull()
    expect(s.exploration).toBe(before)
    expect(s.view).toEqual(view)
    expect(events).not.toHaveBeenCalled()
  })

  it('非路径、未找到结果和已销毁状态不能收藏或导出', async () => {
    const s = branches()
    const saved = s.savePath()
    for (const action of [() => s.focusNeighborhood(2), () => s.findPath(), () => s.findPath('c:product', { types: [] }), () => s.dispose()]) {
      action()
      expect(s.savePath()).toBeNull()
      await expect(s.exportPathImage()).resolves.toBeNull()
    }
    expect(s.restorePath(saved)).toBeNull()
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
    picked = indexOfNode(s, 'c:customer')
    canvasOf(s).fire('pointerdown')
    canvasOf(s).fire('pointerup')
    expect(s.exploration).toMatchObject({ target: 'c:customer', paths: [], filter: { direction: 'outgoing', types: [null] } })
    expect(s.findPath()).toMatchObject({ source: 'c:order', target: null, nodes: [] })
    picked = indexOfNode(s, 'c:customer')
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

describe('节点搜索和定位', () => {
  it('全名、ID 优先，支持不连续匹配、跨字段查询、图层筛选和条数上限；搜索不改变视图', () => {
    const s = new Strata(host)
    s.setData(small(3))
    const before = s.view
    expect(s.searchNodes('订单')[0].id).toBe('c:order')
    expect(s.searchNodes('  ＴＢＬ:ORDERS  ')[0].id).toBe('tbl:orders')
    expect(s.searchNodes('订细')[0].id).toBe('c:order_line')
    expect(s.searchNodes('物理表 custid')[0]).toMatchObject({ id: 'fld:orders.customer_id', folded: true, parentLabel: 'orders' })
    expect(s.searchNodes('销售', { layer: 'onto' }).map(n => n.id)).toContain('c:order')
    expect(s.searchNodes('订', { limit: 1 })).toHaveLength(1)
    expect(s.searchNodes('订', { layer: 'unknown' })).toEqual([])
    expect(s.searchNodes('订', { limit: 0 })).toEqual([])
    expect(s.searchNodes('  ')).toEqual([])
    expect(s.view).toEqual(before)
  })

  it('定位隐藏层的字段，一次展开祖先，主角和邻居高亮随选择走；返回时恢复选中、折叠和隐藏', () => {
    const s = new Strata(host, { hidden: ['table'] })
    s.setData(small(2))
    s.select('c:order')
    const before = s.view
    expect(s.searchNodes('customer_id')[0]).toMatchObject({ hidden: true, folded: true, limited: false })
    const select = vi.fn()
    s.on('select', select)
    const restore = s.locateNode('fld:orders.customer_id')!
    expect(s.hero.id).toBe('table')
    expect(s.expanded).toEqual(['tbl:orders'])
    expect(s.selected).toBe('fld:orders.customer_id')
    expect(select).toHaveBeenCalledOnce()
    expect(select.mock.calls[0][0]).toMatchObject({ source: 'api', pointer: null })
    const c = (s as unknown as { core: Core }).core
    const looks = c.styler!.resolve(c.state)
    expect(looks.nodes[c.state.selected].ring).not.toBeNull()
    const neighbor = looks.nodes[indexOfNode(s, 'c:order')]
    expect(neighbor.label?.full).toBe(true)
    expect(neighbor.intensity).toBeGreaterThan(looks.nodes[indexOfNode(s, 'c:product')].intensity)
    const pos = c.model!.layout.nodes.get(s.selected!)!
    expect(calls.filter(x => x.name === 'fit').at(-1)?.args[0]).toEqual([[pos.x, 0.45, pos.z]])
    expect(s.searchNodes('customer_id')[0]).toMatchObject({ hidden: false, folded: false })
    restore()
    restore()
    expect(select).toHaveBeenCalledTimes(2)
    expect(s.view).toEqual(before)
  })

  it('从叠看定位到其他层，返回时恢复叠看机位和主次，不改变主角的家', () => {
    const s = new Strata(host, { hero: 'onto' })
    s.setData(small(2))
    s.shot('top', { duration: 0 })
    const c = (s as unknown as { core: Core }).core
    const home = c.hero.home
    const restore = s.locateNode('tbl:orders')!
    expect(c.overlay).toBe(false)
    expect(s.hero.id).toBe('table')
    expect(c.hero.home).toBe(home)
    restore()
    expect(c.overlay).toBe(true)
    expect(c.framing).toBe('top')
    expect(s.hero.id).toBe('onto')
    expect(calls.filter(x => x.name === 'fly').at(-1)?.args[0]).toMatchObject({ fov: 21 })
  })

  it('嵌套字段展开完整祖先链；超出 childLimit 不定位到错误的祖先', () => {
    const data = small(2)
    data.nodes.push(
      { id: 'detail', label: '详细信息', parent: 'fld:orders.id', layer: 'table' },
      { id: 'capped', label: '隐藏字段', parent: 'tbl:orders', layer: 'table' },
    )
    const s = new Strata(host, { childLimit: 2, hidden: ['table'] })
    s.setData(data)
    const before = s.view
    expect(s.searchNodes('隐藏字段')[0].limited).toBe(true)
    expect(s.locateNode('capped')).toBeNull()
    expect(s.locateNode('missing')).toBeNull()
    expect(s.view).toEqual(before)
    expect(s.locateNode('detail')).toBeTypeOf('function')
    expect(s.selected).toBe('detail')
    expect(s.expanded.sort()).toEqual(['fld:orders.id', 'tbl:orders'])
    expect(s.nodeDetails('tbl:orders')).toMatchObject({ expanded: true, limited: 1 })
    expect(s.nodeDetails('capped')).toBeNull()
  })

  it('语言和数据变化使旧索引失效；恢复函数不能跨数据、接管模式和销毁', () => {
    const s = new Strata(host)
    const data = small(2)
    data.nodes[0].label = { en: 'Buyer', 'zh-CN': '买家' }
    s.setData(data)
    expect(s.searchNodes('buyer')[0].id).toBe(data.nodes[0].id)
    s.setLocale('zh-CN')
    expect(s.searchNodes('买家')[0].label).toBe('买家')
    expect(s.searchNodes('buyer')).toEqual([])
    const restore = s.locateNode('tbl:orders')!
    s.setData(small(3))
    s.select('m:gmv')
    restore()
    expect(s.selected).toBe('m:gmv')
    expect(s.searchNodes('买家')).toEqual([])
    const ctx = s.use({ name: 'test', install: ctx => ctx })
    const model = ctx.model!
    const handle = ctx.takeOver({ model, base: model.renderer, looks: () => { throw new Error('unused') } })
    expect(s.searchNodes('订单')).toEqual([])
    expect(s.nodeDetails('c:order')).toBeNull()
    expect(s.locateNode('c:order')).toBeNull()
    handle.release()
    expect(s.nodeDetails('c:order')?.label).toBe('订单')
    s.dispose()
    expect(s.nodeDetails('c:order')).toBeNull()
    expect(s.searchNodes('订单')).toEqual([])
    expect(s.locateNode('c:order')).toBeNull()
  })
})

describe('重叠节点的选择', () => {
  function setup() {
    const s = new Strata(host)
    s.setData(small(2))
    const c = (s as unknown as { core: Core }).core
    const ids = ['c:order', 'tbl:orders']
    const hits = ids.map(id => ({ index: indexOfNode(s, id), x: 105, y: 210, radius: 4 }))
    vi.mocked(c.renderer.overlaps).mockReturnValue(hits)
    picked = hits[0].index
    primeLooks(s)
    for (const hit of hits) c.looks!.nodes[hit.index] = { visible: true, alpha: 1, color: '#eee' } as NonNullable<Core['looks']>['nodes'][number]
    const click = () => {
      const e = { pointerId: 2, pointerType: 'touch', clientX: 104, clientY: 212 }
      canvasOf(s).fire('pointerdown', e)
      canvasOf(s).fire('pointerup', e)
    }
    const events: SelectInfo[] = []
    s.on('select', e => events.push(e))
    return { s, c, click, ids, events }
  }

  it('未订阅时不收集候选；订阅后延迟到确认才选中，保留原坐标和点击语义', () => {
    const { s, c, click, ids, events } = setup()
    click()
    expect(c.renderer.overlaps).not.toHaveBeenCalled()
    expect(events[0].node?.id).toBe(ids[0])
    const requests: (OverlapInfo | null)[] = []
    s.on('overlap', v => requests.push(v))
    click()
    expect(events).toHaveLength(1)
    const req = requests[0]!
    expect(req.candidates.map(n => n.id)).toEqual(ids)
    expect(req.candidates[1]).toMatchObject({ layer: 'table', color: '#eee', x: 105, y: 210 })
    req.preview({} as HTMLCanvasElement)
    expect(c.renderer.preview).toMatchObject({ x: 104, y: 212, zoom: 3 })
    canvasOf(s).fire('pointermove', { clientX: 500 })
    req.choose(ids[1])
    req.choose(ids[0])
    expect(c.renderer.preview).toBeNull()
    expect(requests[1]).toBeNull()
    expect(events).toHaveLength(2)
    expect(events[1]).toMatchObject({ source: 'pointer', node: { id: ids[1] }, pointer: { x: 104, y: 212, hit: ids[1] } })
    click()
    requests[2]!.choose(ids[1])
    expect(events[2]).toMatchObject({ node: null, pointer: { hit: ids[1] } })
  })

  it('接管模式处理被选中的候选，交还以后不能用旧下标选中全景', () => {
    const { s, c, click, ids, events } = setup()
    const ctx = s.use({ name: 'mode', install: ctx => ctx })
    const model = ctx.model!
    const select = vi.fn()
    const mode = ctx.takeOver({ model, base: model.renderer, looks: () => c.looks!, select })
    const requests: OverlapInfo[] = []
    s.on('overlap', req => { if (req) requests.push(req) })
    click()
    requests[0].choose(ids[1])
    expect(select).toHaveBeenCalledWith(indexOfNode(s, ids[1]))
    expect(events[0].pointer?.hit).toBe(ids[1])
    click()
    mode.release()
    requests[1].choose(ids[0])
    expect(events).toHaveLength(1)
    expect(s.selected).toBeNull()
  })

  it('取消、换数据、隐藏层、重复点击、退订和销毁都使旧确认失效', () => {
    for (const action of ['cancel', 'data', 'hidden', 'click', 'off', 'dispose']) {
      const { s, click, events, ids } = setup()
      const requests: (OverlapInfo | null)[] = []
      const off = s.on('overlap', e => requests.push(e))
      click()
      const req = requests[0]!
      if (action === 'cancel') req.choose(null)
      if (action === 'data') s.setData(small(2))
      if (action === 'hidden') s.setLayerVisible('table', false)
      if (action === 'click') click()
      if (action === 'off') off()
      if (action === 'dispose') s.dispose()
      const count = events.length
      req.choose(ids[1])
      expect(events, action).toHaveLength(count)
      s.dispose()
    }
  })
})

describe('基准层叫 anchor', () => {
  it('不写 hero 时主角是基准层（anchor 选项）', () => {
    const s = new Strata(host, { anchor: 'table' })
    s.setData(small(2))
    expect(s.hero.id).toBe('table')
    const t = new Strata(host, { anchor: 'table', hero: 'onto' })
    t.setData(small(2))
    expect(t.hero.id).toBe('onto')
  })
})

describe('契约版本不对是真正的 error', () => {
  it('setData 不画，返回问题；原来的数据和画面不动', () => {
    const s = new Strata(host)
    const good = small(2)
    expect(s.setData(good)).toEqual([])
    calls.length = 0
    const issues = s.setData({ ...small(2), version: 1 as 2 })
    expect(issues).toEqual([expect.objectContaining({ level: 'error', code: 'version' })])
    expect(issues[0].id).toBeUndefined()
    expect(s.data).toBe(good)
    expect(calls.filter((c) => c.name === 'setBase')).toHaveLength(0)
  })
})

describe('语言', () => {
  it('setLocale 换语言、发 locale 事件；messages 按实例覆盖个别文案', () => {
    const s = new Strata(host, { messages: { 'ui.layers': 'Strata' } })
    expect(s.text('ui.layers')).toBe('Strata')
    expect(s.text('ui.overview')).toBe('Overview')
    const got: string[] = []
    s.on('locale', (l) => got.push(l))
    s.setLocale('zh-CN')
    expect(s.locale).toBe('zh-CN')
    expect(got).toEqual(['zh-CN'])
    // 覆盖不随语言变；换语言时可以一起换掉
    expect(s.text('ui.layers')).toBe('Strata')
    expect(s.text('ui.overview')).toBe('总览')
    s.setLocale('zh-CN', {})
    expect(s.text('ui.layers')).toBe('层')
  })

  it('setLocale：按语言给的名字重新挑（悬停、层、盘面），布局不重算；只有字符串的数据不重建', () => {
    const d = small(2)
    d.layers[0].name = { en: 'Ontology', 'zh-CN': '本体' }
    d.nodes.find((n) => n.id === 'c:order')!.label = { en: 'Order', 'zh-CN': '订单' }
    d.groupings![0].groups[0].name = { en: 'Sales', 'zh-CN': '销售' }
    let layouts = 0
    const s = new Strata(host, { layout: () => (layouts++, null) })
    s.setData(d)
    primeLooks(s)
    const hovers: { label: string; type: string | null; layerName: string; groupName: string | null }[] = []
    s.on('hover', (h) => h && hovers.push(h))
    const layers: string[][] = []
    s.on('layers', (ls) => layers.push(ls.map((l) => l.name)))
    picked = indexOfNode(s, 'c:order')
    canvasOf(s).fire('pointermove')
    expect(hovers[0]).toMatchObject({ label: 'Order', type: 'entity', layerName: 'Ontology', groupName: 'Sales' })
    s.select('c:order')
    const selects: SelectInfo[] = []
    s.on('select', (e) => selects.push(e))
    calls.length = 0
    s.setLocale('zh-CN')
    expect(layouts).toBe(1)
    // 指着的、选中的节点按新语言再发一次：面板里存着的名字跟着换，不用等指针动
    expect(hovers[1]).toMatchObject({ label: '订单', layerName: '本体', groupName: '销售' })
    expect(selects).toEqual([expect.objectContaining({ source: 'api', pointer: null, node: expect.objectContaining({ id: 'c:order', label: '订单' }) })])
    expect(layers).toEqual([['本体', '物理表']])
    const base = calls.find((c) => c.name === 'setBase')!.args[0] as { plates: { plates: { name: string }[]; groups: { name: string }[] } }
    expect(base.plates.plates.map((p) => p.name)).toEqual(['本体', '物理表'])
    expect(base.plates.groups[0].name).toBe('销售')
    canvasOf(s).fire('pointermove')
    expect(hovers[2]).toMatchObject({ label: '订单', type: 'entity', layerName: '本体', groupName: '销售' })
    // 只有字符串的数据：换语言不重建
    const plain = new Strata(host)
    plain.setData(small(2))
    calls.length = 0
    const quiet: unknown[] = []
    plain.on('hover', (h) => quiet.push(h))
    plain.setLocale('zh-CN')
    expect(calls.filter((c) => c.name === 'setBase')).toEqual([])
    expect(quiet).toEqual([])
  })

  it('登记的语言：缺的键回退；问题描述、悬停的名词跟着它', () => {
    registerLocale('engine-test', { 'issue.duplicate-layer': 'Couche {layer} en double' }, { fallback: 'zh-CN' })
    const s = new Strata(host, { locale: 'engine-test' })
    const d = small(2)
    d.layers.push({ ...d.layers[0] })
    expect(s.setData(d).find((i) => i.code === 'duplicate-layer')?.message).toBe('Couche onto en double')
    expect(s.text('ui.overview')).toBe('总览')
  })
})

describe('setTheme', () => {
  it('换主题：渲染器重建，组的颜色按新色板，布局和选中不动', () => {
    const s = new Strata(host)
    s.setData(small(2))
    s.select('tbl:products')
    const model = () => (s as unknown as { core: { model: { layout: StrataLayout; data: Resolved } } }).core.model
    const before = model().layout
    const themes: unknown[] = []
    s.on('theme', (t) => themes.push(t))
    calls.length = 0
    s.setTheme({ background: '#ffffff', palette: ['#111111', '#222222'] })
    expect(s.theme.background).toBe('#ffffff')
    expect(themes).toEqual([s.theme])
    expect(calls.some((c) => c.name === 'setTheme')).toBe(true)
    expect(calls.some((c) => c.name === 'setBase')).toBe(true)
    // 没写颜色的组从新色板里取；写了颜色的不变
    expect(model().data.groups.map((g) => g.color)).toEqual(['#58c6ff', '#222222'])
    // 不重新布局：顶层节点的位置原样
    for (const [id, p] of before.nodes) expect(model().layout.nodes.get(id)).toMatchObject({ x: p.x, z: p.z })
    expect(s.view.selected).toBe('tbl:products')
    // 盖在 DARK 上，不是盖在现在的主题上
    s.setTheme({})
    expect(s.theme).toEqual(DARK)
  })
})

describe('注入布局', () => {
  it('外部 JSON 缺失列表：保留当前图和选中，不调用布局提供者', () => {
    const layout = vi.fn(() => null)
    const s = new Strata(host, { layout })
    const data = small(2)
    s.setData(data)
    s.select('tbl:orders')
    const view = s.view
    expect(s.setData(JSON.parse('{"version":2}'))).toMatchObject([{ level: 'error', code: 'invalid-shape' }])
    expect(s.data).toBe(data)
    expect(s.view).toEqual(view)
    expect(layout).toHaveBeenCalledTimes(1)
  })

  it('无效半径、越界或与指定基准层不符的缓存不参与绘制，改用重新计算的布局', () => {
    const data = small(2)
    const full = layoutStrata(resolvedOf(data), { anchor: 'onto' })
    for (const cached of [{ ...full, radii: [NaN, 10] }, { ...full, anchor: 6 }, { ...full, anchor: 1 }]) {
      const s = new Strata(host, { anchor: 'onto', layout: () => cached })
      expect(s.setData(data)).toMatchObject([{ level: 'warning', code: 'layout-incomplete' }])
      const actual = (s as unknown as { core: { expansion: { baseLayout: StrataLayout } } }).core.expansion.baseLayout
      expect(actual).toEqual(full)
      s.dispose()
    }
  })

  it('用注入的布局；headless 算好、存成 JSON、拿回来的也行', () => {
    const json = JSON.parse(JSON.stringify(layoutToJSON(layoutStrata(resolvedOf(small(2)), { radius: 26, anchor: 'onto' }))))
    const cached = layoutFromJSON(json)
    const seen: { radius?: number; anchor?: string }[] = []
    const s = new Strata(host, { anchor: 'onto', layout: (_data, defaults) => (seen.push(defaults), cached) })
    expect(s.setData(small(2))).toEqual([])
    expect(seen[0]).toEqual({ radius: 26, anchor: 'onto' })
    const lay = (s as unknown as { core: { expansion: { baseLayout: StrataLayout } } }).core.expansion.baseLayout
    expect(lay).toBe(cached)
    // 展开仍然在注入的布局上添子节点
    s.expand('tbl:orders')
    const m = (s as unknown as { core: { model: { layout: StrataLayout } } }).core.model
    expect(m.layout.nodes.get('fld:orders.id')).toBeDefined()
    expect(m.layout.nodes.get('tbl:orders')).toMatchObject({ x: cached.nodes.get('tbl:orders')!.x })
  })

  it('缺节点：给一条带 code 的问题，改为自己算；返回 null 就安静地自己算', () => {
    const full = layoutStrata(resolvedOf(small(2)))
    const nodes = new Map(full.nodes)
    nodes.delete('tbl:products')
    const s = new Strata(host, { layout: () => ({ ...full, nodes }) })
    const issues = s.setData(small(2))
    expect(issues).toEqual([expect.objectContaining({ level: 'warning', code: 'layout-incomplete', id: 'tbl:products' })])
    const lay = (s as unknown as { core: { expansion: { baseLayout: StrataLayout } } }).core.expansion.baseLayout
    expect(lay.nodes.has('tbl:products')).toBe(true)
    expect(new Strata(host, { layout: () => null }).setData(small(2))).toEqual([])
  })
})

describe('视图状态', () => {
  it('核心的那几项都用 id', () => {
    const s = new Strata(host)
    s.setData(small(3))
    s.setLayerVisible('onto', false)
    const v: StrataView = s.view
    expect(v.hidden).toEqual(['onto'])
    expect(Object.keys(v.heroMix)).toEqual(['metric', 'onto', 'table'])
  })
})

function resolvedOf(d: ReturnType<typeof small>) {
  return resolve(d).resolved
}

describe('看变化插件的接口', async () => {
  const { diffPlugin } = await import('../src/diff')
  const { pathPlugin } = await import('../src/path')
  const before = small(2)
  const after = small(2)
  after.nodes.push({ id: 'tbl:refunds', layer: 'table', label: 'refunds', type: 'table', groups: { domain: 'sales' } })
  after.relations.push({ source: 'tbl:refunds', target: 'tbl:orders', type: 'fk' })
  after.nodes = after.nodes.filter((n) => n.id !== 'c:product')
  after.relations = after.relations.filter((r) => r.source !== 'c:product' && r.target !== 'c:product')

  it('变化只用 id；视图只露三项；update、selectHunk 认 id；视图状态在看的时候登记', async () => {
    const s = new Strata(host, { follow: true })
    const diff = s.use(diffPlugin())
    s.setData(after)
    expect(s.view.diff).toBe(null)
    const d = (await diff.show(before, after))!
    expect(d.hunks.length).toBeGreaterThan(0)
    const layers = new Set(s.layers.map((l) => l.id))
    for (const h of d.hunks) {
      expect(layers.has(h.layer)).toBe(true)
      for (const id of [...h.nodes, ...h.context]) expect(typeof id).toBe('string')
      expect('index' in h).toBe(false)
    }
    expect(diff.view).toEqual({ layer: 'union', t: 0, selectedHunk: null })
    const added = d.hunks.find((h) => h.nodes.includes('tbl:refunds'))!
    diff.selectHunk(added.id)
    expect(diff.view!.selectedHunk).toBe(added.id)
    // 跟随：这处变化落在哪一层，哪一层当主角
    expect(s.hero.id).toBe(added.layer)
    diff.update({ selectedHunk: 'nope', layer: 'after' })
    expect(diff.view).toEqual({ layer: 'after', t: 0, selectedHunk: null })
    diff.update({ layer: 'replay', t: 1e9 })
    expect(diff.view!.t).toBe(d.duration)
    expect(s.view.diff).toEqual({ layer: 'replay', t: d.duration, selectedHunk: null })
    // setView 正在看的时候恢复看的版本和选中的变化
    s.setView({ diff: { layer: 'before', t: 0, selectedHunk: added.id } })
    expect(diff.view!.selectedHunk).toBe(added.id)
    diff.exit()
    expect(s.view.diff).toBe(null)
    // 没在看时 setView 里的 diff 不管
    s.setView({ diff: { layer: 'before', t: 0, selectedHunk: added.id } })
    expect(diff.active).toBe(false)
  })

  it('换语言：没指定语言时按新语言重新比；登记的语言 kgdiff 不认，落到内置的那一种', async () => {
    registerLocale('engine-test-fr', { 'label.related': 'lié à' })
    const s = new Strata(host)
    const diff = s.use(diffPlugin())
    s.setData(after)
    const en = (await diff.show(before, after))!
    const entered = new Promise((ok) => diff.on('enter', ok))
    s.setLocale('zh-CN')
    const zh = (await entered) as typeof en
    expect(zh.hunks.map((h) => h.id)).toEqual(en.hunks.map((h) => h.id))
    expect(zh.hunks.some((h) => /\p{Script=Han}/u.test(h.title))).toBe(true)
    const again = new Promise((ok) => diff.on('enter', ok))
    s.setLocale('engine-test-fr')
    const fr = (await again) as typeof en
    expect(fr.hunks.map((h) => h.title)).toEqual(en.hunks.map((h) => h.title))
  })

  it('换主题时重新比一遍；模式期间插件也收到 theme', async () => {
    const s = new Strata(host)
    const diff = s.use(diffPlugin())
    s.setData(after)
    await diff.show(before, after)
    const entered = new Promise((ok) => diff.on('enter', ok))
    s.setTheme({ diffScheme: 'light' })
    await entered
    expect(diff.active).toBe(true)
  })

  it('路径：收起的相邻字段共享一次访问，展开和隐藏后进度仍能对应到原步骤', () => {
    const s = new Strata(host)
    const path = s.use(pathPlugin())
    s.setData(small(2))
    path.play(['c:order', 'fld:orders.id', 'fld:orders.customer_id', 'c:order'])
    expect(path.progress).toMatchObject({ ids: ['c:order', 'tbl:orders', 'c:order'], stepIndices: [0, 1, 1, 2] })
    s.expand('tbl:orders')
    expect(path.progress.ids).toEqual(path.ids)
    expect(path.progress.stepIndices).toBeUndefined()
    s.setLayerVisible('table', false)
    expect(path.progress).toMatchObject({ ids: ['c:order', 'c:order'], stepIndices: [0, -1, -1, 1] })
    path.clear()
    expect(path.progress).toEqual({ ids: [], reached: 0 })
  })

  it('路径：程序清掉选中不会停下这一趟，点在空白处才停', () => {
    const s = new Strata(host)
    const path = s.use(pathPlugin())
    s.setData(small(2))
    primeLooks(s)
    path.play(['c:order', 'tbl:orders'])
    s.select(null)
    expect(path.progress.ids).toEqual(['c:order', 'tbl:orders'])
    picked = -1
    canvasOf(s).fire('pointerdown')
    canvasOf(s).fire('pointerup')
    expect(path.progress.ids).toEqual([])
    expect(path.ids).toEqual(['c:order', 'tbl:orders'])
  })
})

describe('插件框过的镜头交还给总览', async () => {
  const { diffPlugin } = await import('../src/diff')
  const { pathPlugin } = await import('../src/path')
  const before = small(2)
  const after = small(2)
  after.nodes = after.nodes.filter((n) => n.id !== 'c:product')
  after.relations = after.relations.filter((r) => r.source !== 'c:product' && r.target !== 'c:product')
  const overviews = () => calls.filter((c) => c.name === 'frame').length

  it('路径：clear 以后回到总览；用户动过镜头就不动', () => {
    const s = new Strata(host)
    const path = s.use(pathPlugin())
    s.setData(small(2))
    path.play(['c:order', 'tbl:orders'])
    expect(calls.some((c) => c.name === 'fit')).toBe(true)
    calls.length = 0
    path.clear()
    expect(overviews()).toBe(1)
    // 没有路径时 clear 不动镜头
    path.clear()
    expect(overviews()).toBe(1)

    path.play(['c:order', 'tbl:orders'])
    userMoves(s)
    calls.length = 0
    path.clear()
    expect(overviews()).toBe(0)
  })

  it('路径：插件框完以后用户又选了别的机位，clear 不抢镜头', () => {
    const s = new Strata(host)
    const path = s.use(pathPlugin())
    s.setData(small(2))
    path.play(['c:order', 'tbl:orders'])
    s.shot('top')
    calls.length = 0
    path.clear()
    expect(overviews()).toBe(0)
  })

  it('看变化：选中一处变化（镜头框住它）以后 exit 回到总览；用户动过镜头就不动', async () => {
    const s = new Strata(host)
    const diff = s.use(diffPlugin())
    s.setData(after)
    const d = (await diff.show(before, after))!
    diff.selectHunk(d.hunks[0].id)
    expect(calls.some((c) => c.name === 'fit')).toBe(true)
    calls.length = 0
    diff.exit()
    expect(overviews()).toBe(1)

    await diff.show(before, after)
    diff.selectHunk(d.hunks[0].id)
    userMoves(s)
    calls.length = 0
    diff.exit()
    expect(overviews()).toBe(0)
  })

  it('看变化：一直停在总览时，exit 按全景的层重新取景', async () => {
    const s = new Strata(host)
    const diff = s.use(diffPlugin())
    s.setData(after)
    await diff.show(before, after)
    calls.length = 0
    diff.exit()
    expect(overviews()).toBe(1)
  })
})

describe('0.2 收尾的几处接口', () => {
  const one = () => {
    const d = small(2)
    d.layers = d.layers.filter((l) => l.id === 'onto')
    d.nodes = d.nodes.filter((n) => n.layer === 'onto')
    return d
  }

  it('focusLayer：几张图并存时等于 setHero，不聚焦、不发 focus；事件和 view.focus 总是对得上', () => {
    const s = new Strata(host)
    s.setData(small(3))
    const focus: (string | null)[] = []
    const heroes: (string | null)[] = []
    s.on('focus', (f) => focus.push(f))
    s.on('hero', (h) => heroes.push(h.id))
    s.focusLayer('table')
    expect(s.hero.id).toBe('table')
    expect(s.view.focus).toBe(null)
    s.setHero('metric')
    s.focusLayer(null)
    // 回到主角的“家”（setHero 设的那层）
    expect(s.hero.id).toBe('metric')
    expect(focus).toEqual([])
    expect(heroes).toEqual(['table', 'metric'])
    // 一张图：聚焦，事件带的就是视图状态里的
    const t = new Strata(host)
    t.setData(one())
    const got: (string | null)[] = []
    t.on('focus', (f) => got.push(f))
    t.focusLayer('onto')
    expect(got).toEqual(['onto'])
    expect(t.view.focus).toBe('onto')
    t.focusLayer(null)
    expect(got).toEqual(['onto', null])
    expect(t.view.focus).toBe(null)
  })

  it('setHeroMix / setHero 返回实际的主次；隐藏的层分量是 0', () => {
    const s = new Strata(host)
    s.setData(small(3))
    s.setLayerVisible('metric', false)
    const r = s.setHeroMix({ metric: 1, onto: 0.4, table: 0.8 })
    expect(r).toEqual({ id: 'table', follow: false, mix: { metric: 0, onto: 0.4, table: 0.8 } })
    expect(r).toEqual(s.hero)
    // 分量全给了隐藏的层：等于没给，主角那层独当主角
    expect(s.setHeroMix({ metric: 1 }).mix).toEqual({ metric: 0, onto: 0, table: 1 })
    expect(s.setHero('metric').id).toBe('table')
    expect(s.setHero('nope').id).toBe('table')
    expect(s.setHero('onto').id).toBe('onto')
    // 一张图：不分主次
    const t = new Strata(host)
    t.setData(one())
    expect(t.setHeroMix({ onto: 1 })).toEqual({ id: null, follow: false, mix: {} })
  })

  it('setLayerVisible 返回这一层调用之后的样子；没有这层是 null', () => {
    const s = new Strata(host)
    s.setData(small(2))
    expect(s.setLayerVisible('onto', false)).toEqual({ id: 'onto', name: '本体', visible: false, count: 4 })
    // 最后一张可见的图藏不了：visible 还是 true
    expect(s.setLayerVisible('table', false)?.visible).toBe(true)
    expect(s.setLayerVisible('nope', false)).toBe(null)
    expect(s.setLayerVisible('onto', true)?.visible).toBe(true)
  })

  it('ctx.followTo 给层的 id，ctx.fit 给节点的 id（收起的算祖先），fitPoints 给盘面的点', () => {
    let ctx!: import('../src/plugin').StrataContext
    const s = new Strata(host, { follow: true })
    s.use({ name: 'probe', install: (c) => void (ctx = c) })
    s.setData(small(2))
    ctx.followTo('table')
    expect(s.hero.id).toBe('table')
    ctx.followTo('nope')
    expect(s.hero.id).toBe('table')
    calls.length = 0
    ctx.fit(['fld:orders.id', 'nope', 'c:order'], { elevation: 0.5, margin: 1 })
    const fit = calls.find((c) => c.name === 'fit')!
    const m = (s as unknown as { core: { model: { layout: StrataLayout } } }).core.model
    const orders = m.layout.nodes.get('tbl:orders')!
    expect((fit.args[0] as number[][]).map((p) => [p[0], p[2]])).toEqual([
      [orders.x, orders.z],
      [m.layout.nodes.get('c:order')!.x, m.layout.nodes.get('c:order')!.z],
    ])
    calls.length = 0
    ctx.fitPoints([{ layer: 0, x: 1, z: 2 }], { elevation: 0.5, margin: 1 })
    expect(calls.find((c) => c.name === 'fit')!.args[0]).toEqual([[1, 0.45, 2]])
  })

  it('路径：再点一次选中的节点只是放开选中，不停回放；点空白才停。pointer.hit 分得清这两种', () => {
    return import('../src/path').then(({ pathPlugin }) => {
      const s = new Strata(host)
      const path = s.use(pathPlugin())
      s.setData(small(2))
      primeLooks(s)
      const events: SelectInfo[] = []
      s.on('select', (e) => events.push(e))
      path.play(['c:order', 'tbl:orders'])
      const click = (i: number) => {
        picked = i
        canvasOf(s).fire('pointerdown')
        canvasOf(s).fire('pointerup')
      }
      click(indexOfNode(s, 'c:order'))
      click(indexOfNode(s, 'c:order'))
      expect(events.slice(-2).map((e) => [e.node?.id ?? null, e.pointer?.hit])).toEqual([
        ['c:order', 'c:order'],
        [null, 'c:order'],
      ])
      expect(path.progress.ids).toEqual(['c:order', 'tbl:orders'])
      click(-1)
      expect(events.at(-1)!.pointer).toEqual({ x: 0, y: 0, hit: null })
      expect(path.progress.ids).toEqual([])
      expect('reached' in path).toBe(false)
    })
  })
})

describe('0.2 命名收尾', () => {
  it('状态都有 getter：selected、focus、group、view；展开的事件叫 expanded，和 getter 同名', () => {
    const s = new Strata(host)
    const expanded: string[][] = []
    s.on('expanded', (ids) => expanded.push(ids))
    s.setData(small(2))
    expect([s.selected, s.focus, s.group]).toEqual([null, null, null])
    s.select('fld:orders.id')
    expect(s.selected).toBe('tbl:orders')
    s.highlightGroup('sales')
    expect(s.group).toBe('domain/sales')
    s.expand('tbl:orders')
    expect(s.expanded).toEqual(['tbl:orders'])
    expect(expanded.at(-1)).toEqual(s.expanded)
    // view 每次给一份新的
    const v = s.view
    expect(v).toMatchObject({ selected: s.selected, group: s.group, focus: s.focus, expanded: s.expanded })
    expect(s.view).not.toBe(v)

    // focus 只在一张图时有，和 focus 事件带的一样
    const one = small(2)
    one.layers = one.layers.filter((l) => l.id === 'onto')
    one.nodes = one.nodes.filter((n) => n.layer === 'onto')
    const ids = new Set(one.nodes.map((n) => n.id))
    one.relations = one.relations.filter((r) => ids.has(r.source) && ids.has(r.target))
    const t = new Strata(host)
    t.setData(one)
    let got: string | null = 'unset'
    t.on('focus', (id) => (got = id))
    t.focusLayer('onto')
    expect(t.focus).toBe('onto')
    expect(got).toBe(t.focus)
    t.focusLayer(null)
    expect(t.focus).toBe(null)
  })

  it('shot 的选项：layer 和 duration 放在一个对象里', () => {
    const s = new Strata(host)
    s.setData(small(2))
    calls.length = 0
    s.shot('layer', { layer: 'table', duration: 0 })
    const fit = calls.find((c) => c.name === 'fit')!
    expect((fit.args[1] as { duration: number }).duration).toBe(0)
    calls.length = 0
    s.shot('overview', { duration: 0.2 })
    expect((calls.find((c) => c.name === 'frame')!.args[1] as { duration: number }).duration).toBe(0.2)
  })

  it('follow：选项、getter、setFollow（返回 HeroInfo，发 hero）', () => {
    const s = new Strata(host, { follow: true })
    s.setData(small(2))
    expect(s.follow).toBe(true)
    expect(s.hero.follow).toBe(true)
    const heroes: boolean[] = []
    s.on('hero', (h) => heroes.push(h.follow))
    expect(s.setFollow(false)).toEqual(s.hero)
    expect(s.follow).toBe(false)
    expect(heroes).toEqual([false])
    expect(s.view.follow).toBe(false)
    expect('setFollowHero' in s).toBe(false)
    expect('heroInfo' in s).toBe(false)
  })

  it('视图状态里主次的分量叫 heroMix；setView({ heroMix }) 恢复', () => {
    const s = new Strata(host)
    s.setData(small(2))
    expect(Object.keys(s.view)).toContain('heroMix')
    expect(Object.keys(s.view)).not.toContain('hero')
    s.setView({ heroMix: { table: 1 } })
    expect(s.hero.id).toBe('table')
  })

  it('setInset 四边；缺的边是 0；getter 给一份拷贝', () => {
    const s = new Strata(host)
    calls.length = 0
    s.setInset({ right: 300, top: 40 })
    expect(calls.find((c) => c.name === 'setInset')!.args[0]).toEqual({ top: 40, right: 300, bottom: 0, left: 0 })
    expect(s.inset).toEqual({ top: 40, right: 300, bottom: 0, left: 0 })
    s.setInset({ left: -5, bottom: Number.NaN })
    expect(s.inset).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
    s.inset.left = 9
    expect(s.inset.left).toBe(0)
  })

  it('spread 的 getter 和 setSpread 成对', () => {
    const s = new Strata(host)
    s.setData(small(2))
    s.setSpread(1.5)
    expect(s.spread).toBe(1.5)
    expect(s.view.spread).toBe(1.5)
  })

  it('插件拿不到 emit：不能伪造核心事件', () => {
    let ctx!: import('../src/plugin').StrataContext
    const s = new Strata(host)
    s.use({ name: 'probe', install: (c) => void (ctx = c) })
    expect('emit' in ctx).toBe(false)
  })
})

describe('映射审计插件', async () => {
  const { auditPlugin, auditColors } = await import('../src/audit')
  const { auditMappings } = await import('../src/headless')
  const { panorama, layered } = await import('../demo/src/data')
  type Mode = { model: { index: Map<string, number>; base: { nodes: { id: string; layer: number }[]; edges: { s: number; t: number; kind: string }[] }; edgeId: string[] }; looks(f: { time: number; dt: number }): import('../src/types').Looks; select?(i: number): void }
  const modeOf = (s: InstanceType<typeof Strata>) => (s as unknown as { core: { active: { mode: Mode } | null } }).core.active?.mode ?? null
  const frame = (s: InstanceType<typeof Strata>) => modeOf(s)!.looks({ time: 1, dt: 0.016 })
  const node = (s: InstanceType<typeof Strata>, id: string) => modeOf(s)!.model.index.get(id)!
  const edge = (s: InstanceType<typeof Strata>, id: string) => modeOf(s)!.model.edgeId.indexOf(id)
  const C = auditColors('dark')

  const setup = (data = panorama('en')) => {
    const s = new Strata(host)
    const audit = s.use(auditPlugin())
    s.setData(data)
    return { s, audit, data }
  }

  it('show 审计 strata 现在的数据、接管画面；exit 交还', () => {
    const { s, audit, data } = setup()
    const seen: string[] = []
    audit.on('enter', () => seen.push('enter'))
    audit.on('exit', () => seen.push('exit'))
    calls.length = 0
    const a = audit.show()!
    expect(a).toEqual(auditMappings(data))
    expect(a.maxHops).toBe(3)
    expect(s.mode).toBe('audit')
    expect(audit.active).toBe(true)
    expect(audit.current).toBe(a)
    expect(calls.filter((c) => c.name === 'setBase')).toHaveLength(1)
    audit.exit()
    expect(s.mode).toBeNull()
    expect(audit.active).toBe(false)
    expect(audit.current).toBeNull()
    expect(seen).toEqual(['enter', 'exit'])
    // 没在审计时 exit、select 什么都不做
    audit.exit()
    audit.select({ kind: 'node', id: 'c:order' })
    expect(seen).toEqual(['enter', 'exit'])
  })

  it('没有数据时 show 返回 null；层不对照样抛 audit-layers', () => {
    const s = new Strata(host)
    const audit = s.use(auditPlugin())
    expect(audit.show()).toBeNull()
    s.setData(panorama('en'))
    expect(() => audit.show({ upper: 'nope' })).toThrow(expect.objectContaining({ code: 'audit-layers' }))
    expect(s.mode).toBeNull()
  })

  it('平时：只有缺口带颜色，没缺口的退成灰', () => {
    const { s, audit } = setup()
    audit.show()
    const L = frame(s)
    expect(L.neutral).toBe(1)
    // 走不通的本体关系：缺口色的虚线
    const unreachable = L.edges[edge(s, 'c:customer||c:coupon_claim')]
    expect([unreachable.colorA, unreachable.dash]).toEqual([C.gap, true])
    // 完全没用到的外键：缺口色的实线；只被路径用到的：弱一档的颜色
    const unused = L.edges[edge(s, 'tbl:orders|fk|tbl:dim_date')]
    expect([unused.colorA, unused.dash]).toEqual([C.gap, false])
    expect(L.edges[edge(s, 'tbl:reviews|fk|tbl:order_items')].colorA).toBe(C.weak)
    // 一端没映射的关系不另外标：缺口在节点上
    expect(L.edges[edge(s, 'c:order||c:invoice')].colorA).not.toBe(C.gap)
    // 没映射的节点：缺口色的环、出名字；走不通的关系两端出名字；没缺口的节点名字收起
    const invoice = L.nodes[node(s, 'c:invoice')]
    expect(invoice.ring?.color).toBe(C.gap)
    expect(invoice.label!.alpha).toBe(1)
    expect(L.nodes[node(s, 'c:coupon_claim')].label!.alpha).toBe(1)
    expect(L.nodes[node(s, 'tbl:dim_region')].ring?.color).toBe(C.gap)
    const quiet = L.nodes[node(s, 'tbl:wishlists')]
    expect(quiet.ring).toBeNull()
    expect(quiet.label!.alpha).toBe(0)
    // 静止时没有东西泛光
    expect(Math.max(...L.nodes.map((n) => n.intensity))).toBeLessThanOrEqual(1)
  })

  it('不在审计的两层里的节点压暗、不出名字', () => {
    const { s, audit } = setup(layered(3, 'en'))
    audit.show()
    const L = frame(s)
    const m = modeOf(s)!.model
    const metric = m.base.nodes.findIndex((n) => n.layer === 0)
    expect(L.nodes[metric].label!.alpha).toBe(0)
    expect(L.nodes[metric].alpha).toBeLessThan(0.5)
  })

  it('选中一条走得通的关系：两端、路径上的表和外键亮起来，镜头框住，发 select', () => {
    const { s, audit } = setup()
    audit.show()
    const got: unknown[] = []
    audit.on('select', (v) => got.push(v))
    calls.length = 0
    audit.select({ kind: 'relation', id: 'c:customer||c:favorite' })
    expect(audit.selected).toEqual({ kind: 'relation', id: 'c:customer||c:favorite' })
    expect(got).toEqual([{ kind: 'relation', id: 'c:customer||c:favorite' }])
    expect(calls.some((c) => c.name === 'fit')).toBe(true)
    const L = frame(s)
    for (const id of ['c:customer', 'c:favorite', 'tbl:customers', 'tbl:wishlists']) expect(L.nodes[node(s, id)].intensity, id).toBeGreaterThan(1)
    expect(L.nodes[node(s, 'c:customer')].ring?.color).toBe(DARK.accent)
    const join = L.edges[edge(s, 'tbl:wishlists|fk|tbl:customers')]
    expect(join.flow).toBeGreaterThan(0)
    expect(join.colorA).toBe(DARK.accent)
    // 别的缺口退一步
    expect(L.edges[edge(s, 'tbl:orders|fk|tbl:dim_date')].alpha).toBeLessThan(0.5)
    expect(L.nodes[node(s, 'tbl:dim_date')].intensity).toBeLessThan(1)
  })

  it('选中只被路径用到的外键：用到它的本体关系一起亮', () => {
    const { s, audit } = setup()
    const a = audit.show()!
    const j = a.joins.find((x) => x.id === 'tbl:reviews|fk|tbl:order_items')!
    audit.select({ kind: 'join', id: j.id })
    const L = frame(s)
    for (const id of j.usedBy) expect(L.edges[edge(s, id)].intensity, id).toBeGreaterThan(1)
    expect(L.edges[edge(s, j.id)].colorA).toBe(C.weak)
  })

  it('在图上点节点选中它，再点一次或点空白处放开；未知的项清掉选中，镜头交还', () => {
    const { s, audit } = setup()
    audit.show()
    const mode = modeOf(s)!
    mode.select!(node(s, 'c:invoice'))
    expect(audit.selected).toEqual({ kind: 'node', id: 'c:invoice' })
    expect(frame(s).nodes[node(s, 'c:order')].intensity).toBeGreaterThan(1)
    mode.select!(node(s, 'c:invoice'))
    expect(audit.selected).toBeNull()
    mode.select!(node(s, 'c:invoice'))
    mode.select!(-1)
    expect(audit.selected).toBeNull()
    audit.select({ kind: 'relation', id: 'c:customer||c:favorite' })
    calls.length = 0
    audit.select({ kind: 'join', id: 'nope' })
    expect(audit.selected).toBeNull()
    expect(calls.filter((c) => c.name === 'frame')).toHaveLength(1)
  })

  it('选中以后 exit 回到总览；用户动过镜头就不动', () => {
    const { s, audit } = setup()
    audit.show()
    audit.select({ kind: 'node', id: 'c:invoice' })
    calls.length = 0
    audit.exit()
    expect(calls.filter((c) => c.name === 'frame')).toHaveLength(1)
    audit.show()
    audit.select({ kind: 'node', id: 'c:invoice' })
    userMoves(s)
    calls.length = 0
    audit.exit()
    expect(calls.filter((c) => c.name === 'frame')).toHaveLength(0)
  })

  it('审计按收起来画：审计时展开不改画面，交还时全景按新的展开状态重建', () => {
    const { s, audit } = setup(small(2))
    audit.show()
    const table = small(2).nodes.find((n) => n.parent)!.parent!
    calls.length = 0
    s.expand(table)
    expect(s.expanded).toEqual([table])
    expect(calls.filter((c) => c.name === 'setBase')).toHaveLength(0)
    expect(s.mode).toBe('audit')
    audit.exit()
    const m = (s as unknown as { core: { model: { index: Map<string, number> } } }).core.model
    expect([...m.index.keys()].some((id) => small(2).nodes.find((n) => n.id === id)?.parent === table)).toBe(true)
  })

  it('已经展开着也按收起来审计、画面不带子节点', () => {
    const data = small(2)
    const table = data.nodes.find((n) => n.parent)!.parent!
    const s = new Strata(host)
    const audit = s.use(auditPlugin())
    s.setData(data)
    s.expand(table)
    audit.show()
    const kids = data.nodes.filter((n) => n.parent === table).map((n) => n.id)
    expect(kids.some((id) => modeOf(s)!.model.index.has(id))).toBe(false)
  })

  it('视图状态带着选中项；换数据就退出；换主题选中项接着用', async () => {
    const { s, audit } = setup()
    expect(s.view.audit).toBeNull()
    audit.show()
    audit.select({ kind: 'relation', id: 'c:customer||c:coupon_claim' })
    expect(s.view.audit).toEqual({ selected: { kind: 'relation', id: 'c:customer||c:coupon_claim' } })
    s.setView({ audit: { selected: { kind: 'node', id: 'c:invoice' } } })
    expect(audit.selected).toEqual({ kind: 'node', id: 'c:invoice' })
    const { createTheme } = await import('../src/theme')
    s.setTheme(createTheme({ diffScheme: 'light' }))
    expect(audit.active).toBe(true)
    expect(audit.selected).toEqual({ kind: 'node', id: 'c:invoice' })
    expect(frame(s).nodes[node(s, 'c:invoice')].ring?.color).toBe(DARK.accent)
    expect(frame(s).nodes[node(s, 'tbl:dim_region')].ring?.color).toBe(auditColors('light').gap)
    let exited = false
    audit.on('exit', () => (exited = true))
    s.setData(panorama('en'))
    expect(exited).toBe(true)
    expect(audit.active).toBe(false)
  })

  it('别的模式接管时审计退出', async () => {
    const { diffPlugin } = await import('../src/diff')
    const { s, audit } = setup(small(2))
    const diff = s.use(diffPlugin())
    audit.show()
    let exited = false
    audit.on('exit', () => (exited = true))
    await diff.show(small(2), small(2))
    expect(s.mode).toBe('diff')
    expect(exited).toBe(true)
  })
})

describe('名字的规则', () => {
  type Inner = { styler: { resolve(st: unknown): { nodes: { label: { alpha: number } }[] } }; model: { index: Map<string, number> } }
  const rest = { hover: -1, selected: -1, focusLayer: null, stage: null, spot: null, group: -1, time: 0 }
  /** 平时（没指着东西、不分主次）这个节点的名字出多少 */
  const labelOf = (s: InstanceType<typeof Strata>, id: string) => {
    const c = (s as unknown as { core: Inner }).core
    return c.styler.resolve(rest).nodes[c.model.index.get(id)!].label.alpha
  }
  const limitOf = (s: InstanceType<typeof Strata>) => (s as unknown as { renderer: { labelLimit: number } }).renderer.labelLimit

  it('选项和 setLabels：样式按新规则出名字，上限交给渲染器；getter 给拷贝', () => {
    const given: LabelOptions = { mode: 'hover', nodes: { 'c:order': 'always' }, max: 12.7 }
    const s = new Strata(host, { labels: given })
    s.setData(small(2))
    expect(limitOf(s)).toBe(12)
    expect(labelOf(s, 'c:order')).toBe(1)
    expect(labelOf(s, 'tbl:orders')).toBe(0)
    // 改调用方给的对象不影响引擎；getter 给的也是拷贝
    given.nodes!['c:order'] = 'hover'
    expect(s.labels).toEqual({ mode: 'hover', nodes: { 'c:order': 'always' }, max: 12.7 })
    s.labels.nodes!['c:order'] = 'hover'
    expect(labelOf(s, 'c:order')).toBe(1)
    s.setLabels({ max: -3 })
    expect(s.labels).toEqual({ max: -3 })
    expect(limitOf(s)).toBe(160)
    expect(labelOf(s, 'tbl:orders')).toBe(1)
    // 展开、换主题重建样式时规则跟着
    s.setLabels({ layers: { table: 'hover' } })
    s.setTheme({ accent: '#ffffff' })
    expect(labelOf(s, 'tbl:orders')).toBe(0)
    s.expand('tbl:orders')
    expect(labelOf(s, 'tbl:orders')).toBe(0)
  })

  it('maxWidth：交给渲染器，缺省 160；0 和 Infinity 不截，不合法的按缺省', () => {
    const widthOf = (s: InstanceType<typeof Strata>) => (s as unknown as { renderer: { labelMaxWidth: number } }).renderer.labelMaxWidth
    const s = new Strata(host, { labels: { maxWidth: 220 } })
    expect(widthOf(s)).toBe(220)
    expect(s.labels).toEqual({ maxWidth: 220 })
    s.setLabels({})
    expect(widthOf(s)).toBe(160)
    s.setLabels({ maxWidth: 0 })
    expect(widthOf(s)).toBe(0)
    s.setLabels({ maxWidth: Infinity })
    expect(widthOf(s)).toBe(0)
    s.setLabels({ maxWidth: -1 })
    expect(widthOf(s)).toBe(160)
    s.setLabels({ maxWidth: NaN })
    expect(widthOf(s)).toBe(160)
  })

  it('没有数据时 setLabels 也收下，setData 之后生效', () => {
    const s = new Strata(host)
    s.setLabels({ mode: 'hover' })
    s.setData(small(2))
    expect(labelOf(s, 'c:order')).toBe(0)
  })
})

describe('模式交接', async () => {
  const { auditPlugin } = await import('../src/audit')
  const { diffPlugin } = await import('../src/diff')
  type Inner = { model: { index: Map<string, number> }; active: unknown }
  const inner = (s: InstanceType<typeof Strata>) => (s as unknown as { core: Inner }).core
  const setup = () => {
    const s = new Strata(host)
    const audit = s.use(auditPlugin())
    const diff = s.use(diffPlugin())
    s.setData(small(2))
    return { s, audit, diff }
  }

  it('看变化时展开、审计接过去再交还：全景按现在的展开状态重建', async () => {
    const { s, audit, diff } = setup()
    await diff.show(small(2), small(2))
    s.expand('tbl:orders')
    await new Promise((r) => setTimeout(r, 0))
    expect(s.mode).toBe('diff')
    audit.show()
    audit.exit()
    expect(s.mode).toBeNull()
    expect(s.expanded).toEqual(['tbl:orders'])
    expect(inner(s).model.index.has('fld:orders.id')).toBe(true)
  })

  it('审计时展开过，换了数据以后再审计、交还：不白白重建，选中留着', () => {
    const { s, audit } = setup()
    audit.show()
    s.expand('tbl:orders')
    s.setData(small(2))
    s.select('c:order')
    audit.show()
    audit.exit()
    expect(s.view.selected).toBe('c:order')
  })

  it('还没回来的 diff.show 不把画面从之后的审计手里抢回去', async () => {
    const { s, audit, diff } = setup()
    const p = diff.show(small(2), small(2))
    audit.show()
    expect(await p).toBeNull()
    expect(s.mode).toBe('audit')
    expect(audit.active).toBe(true)
    // 之后的展开也不会让看变化重新比、抢回画面
    s.expand('tbl:orders')
    await new Promise((r) => setTimeout(r, 0))
    expect(s.mode).toBe('audit')
  })

  it('销毁时接管着的模式被收回：插件不再以为自己在接管，发 exit', () => {
    const { s, audit } = setup()
    const seen: string[] = []
    audit.on('exit', () => seen.push('exit'))
    audit.show()
    s.dispose()
    expect(audit.active).toBe(false)
    expect(s.mode).toBeNull()
    expect(seen).toEqual(['exit'])
  })
})

describe('按另一个分组着色（colorBy）', () => {
  /** 小图再加一个分组：状态。表按状态分成在用、停用；本体只有一个写了状态 */
  const twoGroupings = () => {
    const d = small(2)
    d.groupings!.push({ id: 'status', groups: [{ id: 'live', name: '在用', color: '#00ff00' }, { id: 'retired', name: '停用', color: '#ff0000' }] })
    for (const n of d.nodes) if (n.layer === 'table' && !n.parent) n.groups = { ...n.groups, status: n.id === 'tbl:orders' ? 'retired' : 'live' }
    d.nodes.find((n) => n.id === 'c:order')!.groups!.status = 'live'
    return d
  }
  type Inner = { model: { base: { nodes: { id: string; group: number }[] }; layout: { nodes: Map<string, { x: number; z: number }> }; renderer: { plates: { greyNames?: boolean; territories?: number[] } }; data: { groups: { id: string }[] } }; state: { group: number } }
  const inner = (s: InstanceType<typeof Strata>) => (s as unknown as { core: Inner }).core
  const groupOf = (s: InstanceType<typeof Strata>, id: string) => {
    const m = inner(s).model
    const g = m.base.nodes.find((n) => n.id === id)!.group
    return g >= 0 ? m.data.groups[g].id : null
  }

  it('换着色的分组：颜色、NodeInfo 跟着换，位置、选中不动；getter、事件、视图', () => {
    const s = new Strata(host)
    const seen: Record<string, string>[] = []
    s.on('colorBy', (v) => seen.push(v))
    s.setData(twoGroupings())
    expect(s.colorBy).toEqual({ onto: 'domain', table: 'domain' })
    expect(seen).toEqual([{ onto: 'domain', table: 'domain' }])
    s.select('tbl:orders')
    const layout = inner(s).model.layout
    const before = structuredClone([...layout.nodes].map(([id, p]) => [id, p.x, p.z]))
    calls.length = 0
    s.setColorBy({ table: 'status' })
    expect(s.colorBy).toEqual({ onto: 'domain', table: 'status' })
    expect(seen.at(-1)).toEqual({ onto: 'domain', table: 'status' })
    expect(groupOf(s, 'tbl:orders')).toBe('status/retired')
    expect(groupOf(s, 'tbl:customers')).toBe('status/live')
    // 别的层照旧
    expect(groupOf(s, 'c:customer')).toBe('domain/people')
    // 布局是同一份：没有重新布局
    expect(inner(s).model.layout).toBe(layout)
    expect([...inner(s).model.layout.nodes].map(([id, p]) => [id, p.x, p.z])).toEqual(before)
    expect(calls.filter((c) => c.name === 'setBase')).toHaveLength(1)
    expect(s.selected).toBe('tbl:orders')
    expect(s.view.colorBy).toEqual({ onto: 'domain', table: 'status' })
    // 一样的再给一次：不重建、不发事件
    calls.length = 0
    const n = seen.length
    s.setColorBy({ table: 'status', onto: 'domain' })
    expect(calls.filter((c) => c.name === 'setBase')).toHaveLength(0)
    expect(seen).toHaveLength(n)
  })

  it('基准层换了分组：疆域照布局，领域名变灰；节点在那个分组里没有组就是无组的颜色', () => {
    const s = new Strata(host, { anchor: 'onto', colorBy: { onto: 'status' } })
    s.setData(twoGroupings())
    const plates = inner(s).model.renderer.plates
    expect(plates.greyNames).toBe(true)
    expect(plates.territories!.map((g) => inner(s).model.data.groups[g].id).sort()).toEqual(['domain/people', 'domain/sales'])
    expect(groupOf(s, 'c:order')).toBe('status/live')
    expect(groupOf(s, 'c:customer')).toBe(null)
    s.setColorBy({})
    expect(inner(s).model.renderer.plates.greyNames).toBe(false)
    expect(groupOf(s, 'c:customer')).toBe('domain/people')
  })

  it('不认得的层、分组忽略；setData 之后还在；setView 恢复', () => {
    const s = new Strata(host, { colorBy: { table: 'nope', ghost: 'status' } })
    s.setData(twoGroupings())
    expect(s.colorBy).toEqual({ onto: 'domain', table: 'domain' })
    s.setColorBy({ table: 'status' })
    s.setData(twoGroupings())
    expect(s.colorBy.table).toBe('status')
    s.setView({ colorBy: { table: 'domain' } })
    expect(s.colorBy.table).toBe('domain')
    expect(groupOf(s, 'tbl:orders')).toBe('domain/sales')
  })

  it('展开出来的子节点在着色分组里没有自己的组：按卡片的规则，映射出去的取它映射到的节点现在的颜色', () => {
    const s = new Strata(host)
    s.setData(twoGroupings())
    s.setExpanded(['tbl:orders'])
    s.setColorBy({ table: 'status' })
    expect(groupOf(s, 'tbl:orders')).toBe('status/retired')
    // 两个字段都映射到 c:order：跟着它（本体层还按领域着色），和不换着色分组时一样
    expect(groupOf(s, 'c:order')).not.toBeNull()
    expect(groupOf(s, 'fld:orders.id')).toBe(groupOf(s, 'c:order'))
    expect(groupOf(s, 'fld:orders.customer_id')).toBe(groupOf(s, 'c:order'))
    s.setColorBy({ table: 'status', onto: 'status' })
    expect(groupOf(s, 'fld:orders.id')).toBe(groupOf(s, 'c:order'))
  })

  it('换了着色分组后，强调着的组不再有哪层用：清掉；还在用的留着；setView 先换颜色再强调', () => {
    const s = new Strata(host)
    s.setData(twoGroupings())
    s.highlightGroup('domain/sales')
    // 本体层还按领域着色：留着
    s.setColorBy({ table: 'status' })
    expect(s.group).toBe('domain/sales')
    s.setColorBy({ table: 'status', onto: 'status' })
    expect(s.group).toBe(null)
    expect(inner(s).state.group).toBe(-1)
    s.setView({ colorBy: { onto: 'domain', table: 'domain' }, group: 'domain/sales' })
    expect(s.group).toBe('domain/sales')
    s.setView({ colorBy: { onto: 'status', table: 'status' }, group: 'status/live' })
    expect(s.group).toBe('status/live')
  })

  it('highlightGroup 的裸 id 先找着色的分组', () => {
    const d = twoGroupings()
    // 两个分组里都有叫 live 的组
    d.groupings![0].groups.push({ id: 'live', name: '直播' })
    const s = new Strata(host)
    s.setData(d)
    s.highlightGroup('live')
    expect(s.group).toBe('domain/live')
    s.setColorBy({ table: 'status' })
    s.highlightGroup('live')
    expect(s.group).toBe('status/live')
    s.highlightGroup('domain/live')
    expect(s.group).toBe('domain/live')
  })
})

describe('按需渲染和暂停恢复', () => {
  /** 排着的帧（rAF 的回调）、取消过的编号 */
  let frames: ((t: number) => void)[] = []
  let cancelled: number[] = []
  /** 桩的 IntersectionObserver：记下观察的元素，测试里直接报相交与否 */
  class FakeObserver {
    static all: FakeObserver[] = []
    targets: unknown[] = []
    disconnected = false
    constructor(private readonly cb: (entries: { isIntersecting: boolean }[]) => void) {
      FakeObserver.all.push(this)
    }
    observe(el: unknown) {
      this.targets.push(el)
    }
    disconnect() {
      this.disconnected = true
    }
    report(isIntersecting: boolean) {
      this.cb([{ isIntersecting }])
    }
  }
  beforeEach(() => {
    frames = []
    cancelled = []
    FakeObserver.all = []
    vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      cancelled.push(id)
      if (id > 0 && id <= frames.length) frames[id - 1] = () => {}
    })
  })
  /** 跑排着的最后一帧（之前排的作废） */
  const run = (now: number) => {
    const cb = frames[frames.length - 1]
    const n = frames.length
    cb?.(now)
    return frames.length > n
  }
  const loopOf = (s: InstanceType<typeof Strata>) => (s as unknown as { loop: { paused: boolean } }).loop
  const coreOf = (s: InstanceType<typeof Strata>) => (s as unknown as { core: Core }).core
  const draws = () => calls.filter((c) => c.name === 'draw').length

  it('没有 IntersectionObserver，默认的闲置旋转仍连续绘制', () => {
    const s = new Strata(host)
    s.setData(small(2))
    expect(run(16)).toBe(true)
    expect(run(32)).toBe(true)
    expect(loopOf(s).paused).toBe(false)
  })

  function settled() {
    const s = new Strata(host, { idleRotate: false })
    s.setData(small(3))
    run(16)
    expect(run(32)).toBe(false)
    return s
  }

  it('叠看按短边重新取景，不重新排层；拖动、恢复镜头或插件接管后不抢镜头', () => {
    const s = settled()
    const { renderer } = coreOf(s)
    const fly = () => calls.filter((c) => c.name === 'fly').at(-1)?.args
    s.shot('top', { duration: 0.45 })
    const pose = fly()![0] as { pos: number[] }
    expect(fly()![1]).toBe(0.45)
    run(48)
    calls.length = 0
    renderer.rig.fitAspect = 0.5
    renderer.rig.fitHeight = 0.8
    s.setInset({ top: 80 })
    run(64)
    expect(fly()).toEqual([{ ...pose, pos: [0, pose.pos[1] / 0.4, 0.01] }, 0])
    expect(calls.some((c) => c.name === 'setLayout')).toBe(false)
    const plugin = s.use({ name: 'test-camera', install: (ctx) => ctx })
    let t = 80
    for (const takeOver of [
      () => userMoves(s),
      () => s.setView({ camera: s.view.camera }),
      () => plugin.fit(['c:order'], { elevation: 0.5, margin: 1, duration: 0 }),
    ]) {
      s.shot('top', { duration: 0 })
      takeOver()
      calls.length = 0
      renderer.rig.fitHeight += 0.05
      s.setInset({ top: t })
      run(t += 16)
      expect(calls.some((c) => ['fly', 'fit', 'frame'].includes(c.name))).toBe(false)
    }
    s.dispose()
  })

  it('一层俯视按 duration 直接跳转，转屏不重复触发聚焦；空图不生成无效镜头', () => {
    const s = new Strata(host, { idleRotate: false })
    s.shot('top')
    expect(calls.some((c) => c.name === 'fly')).toBe(false)
    s.setData({ version: 2, layers: [{ id: 'only', name: 'only' }], nodes: [{ id: 'a', layer: 'only', label: 'A' }], relations: [] })
    run(16)
    const focus = vi.fn()
    s.on('focus', focus)
    s.shot('top', { duration: 0 })
    run(32)
    coreOf(s).renderer.rig.fitAspect = 0.4
    s.setInset({ bottom: 128 })
    run(48)
    expect(focus).toHaveBeenCalledExactlyOnceWith('only')
    expect(calls.filter((c) => c.name === 'fly').map((c) => c.args[1])).toEqual([0, 0])
    s.dispose()
  })

  it('叠看中调整层距会退出叠看，后续调整画幅按总览取景', () => {
    const s = settled()
    s.shot('top', { duration: 0 })
    s.setSpread(1.5)
    calls.length = 0
    coreOf(s).renderer.rig.fitHeight = 0.7
    run(48)
    expect(calls.some((c) => c.name === 'frame')).toBe(true)
    expect(calls.some((c) => c.name === 'fly')).toBe(false)
    expect(coreOf(s).overlay).toBe(false)
    s.dispose()
  })

  it('静止不排帧；同一轮修改只唤醒一次，首帧不补空闲时间', () => {
    const s = settled()
    const before = frames.length
    s.select('tbl:orders')
    s.setLabels({ max: 30 })
    s.highlightGroup(null)
    s.setInset({ right: 50 })
    s.setSpread(2)
    expect(frames.length).toBe(before + 1)
    expect(run(10_000)).toBe(false)
    expect(calls.filter((c) => c.name === 'draw').at(-1)?.args[1]).toBe(0.016)
    for (const change of [
      () => s.setView({ camera: s.view.camera }), () => s.shot('overview'), () => s.setLabels(),
      () => s.highlightGroup(null), () => s.setSpread(1), () => s.setInset({}),
      () => s.setData(small(2)), () => s.setTheme(), () => s.setLocale('zh'), () => s.select(null),
      () => canvasOf(s).fire('pointermove'), () => canvasOf(s).fire('pointerleave'),
    ]) {
      const n = frames.length
      picked = 0
      change()
      expect(frames.length).toBe(n + 1)
      expect(run(20_000)).toBe(false)
    }
    s.dispose()
  })

  it('分层子图只画有成员的盘；扩展补回跨层，选点和退出恢复全景的图层', () => {
    const s = settled()
    const core = coreOf(s)
    s.startSubgraph(['c:customer'])
    run(32)
    expect(core.looks?.presence).toEqual([0, 1, 0])
    expect(core.looks?.ground).toBeLessThan(1)
    expect(core.hidden.presence).toEqual([1, 1, 1])
    s.editSubgraph('expand')
    run(64)
    expect(core.looks?.presence).toEqual([0, 1, 1])
    s.editSubgraph('pick')
    run(96)
    expect(core.looks?.presence).toEqual([1, 1, 1])
    expect(core.looks?.ground).toBe(1)
    s.editSubgraph('isolate')
    run(128)
    expect(core.looks?.presence).toEqual([0, 1, 1])
    s.clearExploration()
    run(160)
    expect(core.looks?.presence).toEqual([1, 1, 1])
    s.dispose()
  })

  it('隐藏层的淡出和穿透线画到终点；恢复、渲染器缓动完成才停', () => {
    const s = settled()
    s.setLayerVisible('onto', false)
    const core = coreOf(s)
    let t = 32
    while (run(t += 50)) expect(t).toBeLessThan(3000)
    expect(core.looks?.presence).toEqual([1, 0, 1])
    expect(core.looks?.extra.bridges.length).toBeGreaterThan(0)
    expect(core.state.bridgeIn).toBe(1)
    s.setLayerVisible('onto', true)
    while (run(t += 50)) expect(t).toBeLessThan(6000)
    expect(core.looks?.presence).toEqual([1, 1, 1])
    core.renderer.frame = vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
    s.setSpread(2)
    expect(run(t += 50)).toBe(true)
    expect(run(t += 50)).toBe(false)
    s.dispose()
  })

  it('tick、帧钩子和叠加层默认连续绘制；退订后能停，回调里也能要求下一帧', () => {
    const s = settled()
    const ctx = s.use({ name: 'ticker', install: (ctx) => ctx })
    let t = 32
    for (const bind of [
      () => s.on('tick', vi.fn()), () => ctx.on('tick', vi.fn()),
      () => ctx.onFrame(vi.fn()), () => ctx.overlay({ paint: vi.fn() }),
    ]) {
      const n = frames.length
      const off = bind()
      expect(frames.length).toBe(n + 1)
      expect(run(t += 16)).toBe(true)
      off()
      expect(run(t += 16)).toBe(false)
    }
    const off = ctx.on('tick', () => {
      off()
      s.select(null)
    })
    expect(run(t += 16)).toBe(true)
    expect(run(t += 16)).toBe(false)
    const paint = vi.fn()
    ctx.overlay({ paint, needsFrame: () => false })
    expect(run(t += 16)).toBe(false)
    ctx.invalidate!()
    expect(run(t += 16)).toBe(false)
    expect(paint).toHaveBeenCalledTimes(2)
    s.dispose()
  })

  it('装着路径插件时能停；播放唤醒，清空移除路径线并停下', () => {
    const s = settled()
    const path = s.use(pathPlugin())
    expect(run(48)).toBe(false)
    const n = frames.length
    path.play(['c:order', 'tbl:orders'])
    expect(frames.length).toBe(n + 1)
    for (let i = 0; i < 40; i++) expect(run(10_000 + i * 50)).toBe(true)
    expect(path.progress.reached).toBe(2)
    const core = coreOf(s)
    expect(core.looks?.extra.path).toHaveLength(1)
    path.clear()
    expect(run(12_000)).toBe(false)
    expect(core.looks?.extra.path).toHaveLength(0)
    s.dispose()
  })

  it('被动 tick 不唤醒，也不阻止模式或全景休眠；主动订阅仍可独立退订', () => {
    const s = settled()
    const ctx = s.use({ name: 'mode', install: (ctx) => ctx })
    const n = frames.length
    const tick = vi.fn()
    const off = s.on('tick', tick, { passive: true })
    const pluginTick = vi.fn()
    ctx.on('tick', pluginTick, { passive: true })
    expect(frames.length).toBe(n)
    const model = ctx.model!
    const mode = { model, base: model.renderer, looks: () => coreOf(s).looks! }
    ctx.takeOver(mode)
    expect(run(48)).toBe(true)
    const handle = ctx.takeOver({ ...mode, needsFrame: () => false })
    expect(run(64)).toBe(false)
    const active = s.on('tick', vi.fn())
    expect(run(80)).toBe(true)
    active()
    expect(run(96)).toBe(false)
    off()
    handle.release()
    expect(run(112)).toBe(false)
    expect(tick).toHaveBeenCalledTimes(4)
    expect(pluginTick).toHaveBeenCalledTimes(5)
    s.dispose()
  })

  it('容器、像素比、轨道控制变化唤醒；销毁释放观察器和闲置旋转定时器', () => {
    const disconnect = vi.fn()
    const observe = vi.fn()
    let resize!: () => void
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { resize = cb }
      observe = observe
      disconnect = disconnect
    })
    const media = new EventTarget()
    vi.stubGlobal('matchMedia', () => media)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const s = settled()
      expect(observe).toHaveBeenCalledWith(host)
      const rig = coreOf(s).renderer.rig as unknown as { rotateDelay: number; controls: { handlers: Map<string, () => void> } }
      for (const wake of [resize, () => media.dispatchEvent(new Event('change')), rig.controls.handlers.get('change')!, () => userMoves(s)]) {
        const n = frames.length
        wake()
        expect(frames.length).toBe(n + 1)
        expect(run(100)).toBe(false)
      }
      rig.rotateDelay = 6000
      s.setIdleRotate(true)
      expect(run(200)).toBe(false)
      const n = frames.length
      vi.advanceTimersByTime(5999)
      expect(frames.length).toBe(n)
      rig.rotateDelay = 0
      vi.advanceTimersByTime(1)
      expect(frames.length).toBe(n + 1)
      expect(run(6200)).toBe(true)
      rig.rotateDelay = 6000
      expect(run(6216)).toBe(false)
      expect(vi.getTimerCount()).toBe(1)
      s.dispose()
      expect(vi.getTimerCount()).toBe(0)
      expect(disconnect).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('滚出视口停下，停着时 API 照样生效，回来第一帧按缺省 dt 画最新的状态', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    const s = new Strata(host)
    const io = FakeObserver.all[0]
    expect(io.targets).toEqual([canvasOf(s)])
    s.setData(small(3))
    run(16)
    run(32)
    const times: number[] = []
    s.on('tick', (t) => times.push(t))

    const stale = frames[frames.length - 1]
    io.report(false)
    expect(loopOf(s).paused).toBe(true)
    expect(cancelled).toContain(frames.length)
    // 已经排上的那一帧（取消不及时也一样）不再画、不再排
    const pending = frames.length
    const before = draws()
    stale(48)
    expect(frames.length).toBe(pending)
    expect(draws()).toBe(before)

    // 停着时调 API：状态照改
    calls.length = 0
    s.setLayerVisible('metric', false)
    s.shot('layer', { layer: 'table' })
    s.select('tbl:orders')
    expect(calls.some((c) => c.name === 'fit')).toBe(true)
    expect(s.view.hidden).toEqual(['metric'])
    expect(s.view.selected).toBe('tbl:orders')
    expect(draws()).toBe(0)

    // 又报一次不相交：什么都不做
    io.report(false)
    expect(frames.length).toBe(pending)

    // 回来了：排上一帧，dt 不把停着的十秒补上
    io.report(true)
    expect(loopOf(s).paused).toBe(false)
    expect(frames.length).toBe(pending + 1)
    const t0 = (s as unknown as { core: { time: number } }).core.time
    expect(run(10_000)).toBe(true)
    expect(draws()).toBe(1)
    expect(times[0] - t0).toBeCloseTo(0.016, 5)
    run(10_016)
    expect(times[1] - times[0]).toBeCloseTo(0.016, 5)
    // 又报一次相交：不会多排一条
    const n = frames.length
    io.report(true)
    expect(frames.length).toBe(n)
  })

  it('和上下文丢失配合：看不见时还回来不起，回到视口再起；丢着时回到视口不起', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    const s = new Strata(host)
    const io = FakeObserver.all[0]
    s.setData(small(2))
    const el = canvasOf(s)
    // 丢了 → 看不见 → 还回来：不排帧
    el.fire('webglcontextlost')
    io.report(false)
    let n = frames.length
    el.fire('webglcontextrestored')
    expect(frames.length).toBe(n)
    expect(loopOf(s).paused).toBe(true)
    io.report(true)
    expect(frames.length).toBe(n + 1)
    expect(run(100)).toBe(true)
    // 丢了 → 回到视口（先看不见再看得见）：不排帧，还回来才排
    el.fire('webglcontextlost')
    io.report(false)
    io.report(true)
    n = frames.length
    expect(loopOf(s).paused).toBe(true)
    el.fire('webglcontextrestored')
    expect(frames.length).toBe(n + 1)
    expect(loopOf(s).paused).toBe(false)
  })

  it('销毁时断开观察器，之后报相交也不排帧', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    const s = new Strata(host)
    const io = FakeObserver.all[0]
    io.report(false)
    s.dispose()
    expect(io.disconnected).toBe(true)
    const n = frames.length
    io.report(true)
    expect(frames.length).toBe(n)
  })
})

describe('闲置旋转（idleRotate）', () => {
  const rigOf = (s: InstanceType<typeof Strata>) => (s as unknown as { renderer: { rig: { idleRotate: boolean } } }).renderer.rig

  it('缺省开着；选项和 setIdleRotate 关开；不进视图状态', () => {
    const s = new Strata(host)
    expect(s.idleRotate).toBe(true)
    expect(rigOf(s).idleRotate).toBe(true)
    s.setIdleRotate(false)
    expect(s.idleRotate).toBe(false)
    expect(rigOf(s).idleRotate).toBe(false)
    s.setIdleRotate(true)
    expect(rigOf(s).idleRotate).toBe(true)
    const off = new Strata(host, { idleRotate: false })
    expect(off.idleRotate).toBe(false)
    expect(rigOf(off).idleRotate).toBe(false)
    off.setData(small(2))
    expect(Object.keys(off.view)).not.toContain('idleRotate')
  })

  it('减少动态效果时一律不转', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const s = new Strata(host, { idleRotate: true })
    expect(s.reducedMotion).toBe(true)
    expect(s.idleRotate).toBe(false)
    s.setIdleRotate(true)
    expect(rigOf(s).idleRotate).toBe(false)
  })
})
