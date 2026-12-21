import { Strata, calls, pick, host, canvasOf, primeLooks, userMoves, indexOfNode } from './engine-fixture'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import type { OverlapInfo, SelectInfo, StrataView } from '../src/engine'
import type { Core } from '../src/engine/core'
import { layoutStrata } from '../src/layout'
import { layoutFromJSON, layoutToJSON } from '../src/layout-io'
import { pathPlugin } from '../src/path'
import { registerLocale } from '../src/locale'
import { resolve } from '../src/resolve'
import { DARK } from '../src/theme'
import type { LabelOptions, Resolved, StrataLayout } from '../src/types'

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
    pick.index = indexOfNode(s, 'tbl:orders')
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
    pick.index = indexOfNode(en, 'tbl:orders')
    canvasOf(en).fire('pointermove')
    pick.index = indexOfNode(en, 'c:order')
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
    pick.index = indexOfNode(s, 'tbl:customers')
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
    pick.index = indexOfNode(s, 'c:order')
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

describe('重叠节点的选择', () => {
  function setup() {
    const s = new Strata(host)
    s.setData(small(2))
    const c = (s as unknown as { core: Core }).core
    const ids = ['c:order', 'tbl:orders']
    const hits = ids.map(id => ({ index: indexOfNode(s, id), x: 105, y: 210, radius: 4 }))
    vi.mocked(c.renderer.overlaps).mockReturnValue(hits)
    pick.index = hits[0].index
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
    pick.index = indexOfNode(s, 'c:order')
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
    pick.index = -1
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
        pick.index = i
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

  it('路径选择事件与调用方和插件内部的节点数组相互独立', () => {
    const { audit } = setup()
    audit.show()
    const nodes = ['c:customer', 'c:order']
    audit.on('select', target => {
      if (target?.kind === 'path') (target.nodes as string[]).reverse()
    })
    audit.select({ kind: 'path', nodes })
    expect(nodes).toEqual(['c:customer', 'c:order'])
    expect(audit.selected).toEqual({ kind: 'path', nodes })
  })

  it('路径对照点亮两层、桥和缺口，清除后恢复', () => {
    const { s, audit } = setup()
    audit.show()
    const nodes = ['c:customer', 'c:order', 'c:coupon', 'c:promotion']
    audit.select({ kind: 'path', nodes })
    const looks = frame(s)
    const join = edge(s, 'tbl:orders|fk|tbl:customers')
    expect(looks.edges[join].flow).toBeGreaterThan(0)
    for (const id of [...nodes, 'tbl:orders', 'tbl:customers']) expect(looks.nodes[node(s, id)].intensity).toBeGreaterThan(1)
    const bridge = modeOf(s)!.model.base.edges.findIndex(e => e.kind === 'cross' && [e.s, e.t].includes(node(s, 'c:customer')) && [e.s, e.t].includes(node(s, 'tbl:customers')))
    expect(looks.edges[bridge].intensity).toBeGreaterThan(1)
    for (const id of ['c:coupon||c:order', 'c:promotion||c:coupon']) expect(looks.edges[edge(s, id)]).toMatchObject({ dash: true, colorA: C.gap })
    audit.select(null)
    expect(frame(s).edges[join].flow).toBe(0)
    audit.select({ kind: 'path', nodes: ['c:customer', 'unknown'] })
    expect(audit.selected).toBeNull()
  })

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
      pick.index = 0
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
