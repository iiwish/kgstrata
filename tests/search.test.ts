import { Strata, calls, host, indexOfNode } from './engine-fixture'
import { describe, expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import type { Core } from '../src/engine/core'
import fuzzysort from 'fuzzysort'

describe('节点搜索和定位', () => {
  it('展开、换主题与分组保留文本索引且按当前投影着色', () => {
    const s = new Strata(host)
    const data = small(2)
    data.groupings!.push({ id: 'status', groups: [{ id: 'live', name: '在用', color: '#00ff00' }] })
    data.nodes.find(n => n.id === 'tbl:orders')!.groups!.status = 'live'
    s.setData(data)
    const prepare = vi.spyOn(fuzzysort, 'prepare')
    try {
      expect(s.searchNodes('fld:orders.id')[0].folded).toBe(true)
      prepare.mockClear()
      s.expand('tbl:orders')
      expect(s.searchNodes('fld:orders.id')[0].folded).toBe(false)
      s.setTheme({ scheme: 'light' })
      expect(s.searchNodes('fld:orders.id')[0].color).not.toBe('#58c6ff')
      s.setTheme({})
      s.setColorBy({ table: 'status' })
      expect(s.searchNodes('在用')[0]).toMatchObject({ id: 'tbl:orders', groupName: '在用', color: '#00ff00' })
      expect(prepare).not.toHaveBeenCalledWith('fld:orders.id')
      s.setData(data)
      s.searchNodes('id')
      expect(prepare).toHaveBeenCalledWith('fld:orders.id')
    } finally { prepare.mockRestore() }
  })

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
