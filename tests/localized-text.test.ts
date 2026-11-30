import { describe, expect, it } from 'vitest'
import { buildStrataDiff } from '../src/diff'
import { auditMappings } from '../src/headless'
import { isLocalizedText, pickText, registerLocale } from '../src/locale'
import { nodeInfoFrom } from '../src/react/path'
import { hasLocalizedText, normalize, project, validate } from '../src/resolve'
import type { PlacedNode, StrataData, StrataLayout } from '../src/types'

// 按语言给的名字（LocalizedText）：normalize 时按语言挑成字符串，往后只见字符串

const bilingual = (): StrataData => ({
  version: 2,
  layers: [
    { id: 'onto', name: { en: 'Ontology', 'zh-CN': '本体' } },
    { id: 'table', name: 'Tables' },
  ],
  groupings: [{ id: 'domain', name: { en: 'Domain', 'zh-CN': '领域' }, groups: [{ id: 'sales', name: { en: 'Sales', 'zh-CN': '销售' } }] }],
  nodes: [
    { id: 'c:order', layer: 'onto', label: { en: 'Order', 'zh-CN': '订单' }, type: 'entity', groups: { domain: 'sales' } },
    { id: 'c:customer', layer: 'onto', label: { 'zh-CN': '顾客' }, type: 'entity' },
    { id: 'tbl:orders', layer: 'table', label: 'orders', type: 'table' },
  ],
  relations: [
    { source: 'c:customer', target: 'c:order', type: 'places', label: { en: 'places', 'zh-CN': '下单' } },
    { source: 'c:order', target: 'tbl:orders', type: 'stored' },
  ],
})

describe('normalize：按语言挑名字', () => {
  it('节点、层、组、关系的名字都按 locale 挑；整理过的数据里都是字符串', () => {
    const en = normalize(bilingual(), { locale: 'en' }).data
    expect(en.layers.map((l) => l.name)).toEqual(['Ontology', 'Tables'])
    expect(en.groups[0].name).toBe('Sales')
    expect(en.nodes.map((n) => n.label)).toEqual(['Order', '顾客', 'orders'])
    expect(en.relations[0].label).toBe('places')
    const zh = normalize(bilingual(), { locale: 'zh-CN' }).data
    expect(zh.layers.map((l) => l.name)).toEqual(['本体', 'Tables'])
    expect(zh.groups[0].name).toBe('销售')
    expect(zh.nodes.map((n) => n.label)).toEqual(['订单', '顾客', 'orders'])
    expect(project(zh).layers[0].edges![0].label).toBe('下单')
  })

  it('登记的语言顺着回退链找；缺省是 en', () => {
    registerLocale('labels-test-zh-tw', {}, { fallback: 'zh-CN' })
    expect(normalize(bilingual(), { locale: 'labels-test-zh-tw' }).data.nodes[0].label).toBe('订单')
    expect(normalize(bilingual()).data.nodes[0].label).toBe('Order')
  })

  it('先找语言本身（没登记的也认）、再找它的基础语言，然后顺着回退链，最后用第一项', () => {
    const v = { en: 'Company', fr: 'Société', 'zh-CN': '企业' }
    expect(pickText(v, 'fr')).toBe('Société')
    expect(pickText(v, 'fr-CA')).toBe('Société')
    expect(pickText(v, 'de')).toBe('Company')
    expect(pickText({ 'zh-CN': '企业' }, 'de')).toBe('企业')
    const d = bilingual()
    d.nodes[0].label = v
    expect(normalize(d, { locale: 'fr' }).data.nodes[0].label).toBe('Société')
  })

  it('没写名字：用 id，不报（和 0.3 一样）', () => {
    const d = bilingual()
    delete (d.nodes[2] as { label?: unknown }).label
    delete (d.groupings![0].groups[0] as { name?: unknown }).name
    delete d.groupings![0].name
    expect(validate(d).filter((i) => i.code === 'bad-label')).toEqual([])
    const n = normalize(d).data
    expect(n.nodes[2].label).toBe('tbl:orders')
    expect(n.groups[0].name).toBe('sales')
  })

  it('名字给得不对：validate 报 bad-label（警告），整理时用 id；关系用类型', () => {
    const d = bilingual()
    d.nodes[0].label = 42 as never
    d.nodes[1].label = {}
    d.layers[1].name = ['x'] as never
    d.groupings![0].groups[0].name = { en: 1 } as never
    d.relations[0].label = null as never
    const issues = validate(d, { locale: 'zh-CN' })
    expect(issues.filter((i) => i.code === 'bad-label').map((i) => [i.level, i.id])).toEqual([
      ['warning', 'sales'],
      ['warning', 'table'],
      ['warning', 'c:order'],
      ['warning', 'c:customer'],
      ['warning', 'c:customer|places|c:order'],
    ])
    expect(issues.find((i) => i.code === 'bad-label')!.message).toContain('sales')
    const n = normalize(d).data
    expect(n.nodes.map((x) => x.label)).toEqual(['c:order', 'c:customer', 'orders'])
    expect(n.layers[1].name).toBe('table')
    expect(n.groups[0].name).toBe('sales')
    expect(project(n).layers[0].edges![0].label).toBe('places')
    // 字符串的、写对了的不报
    expect(validate(bilingual()).filter((i) => i.code === 'bad-label')).toEqual([])
  })

  it('hasLocalizedText：只有字符串的数据换语言不用重新整理', () => {
    expect(hasLocalizedText(bilingual())).toBe(true)
    const plain = bilingual()
    plain.layers[0].name = 'O'
    plain.groupings = []
    plain.nodes.forEach((n) => (n.label = n.id))
    plain.relations.forEach((r) => delete r.label)
    expect(hasLocalizedText(plain)).toBe(false)
  })
})

describe('看变化：两版用同一种语言挑名字', () => {
  const placed = (id: string, layer: number): PlacedNode => ({ id, layer, x: 0, z: 0, r: 1, group: -1, depth: 0, degree: 1, importance: 0.5, blocks: [] })
  const lay: StrataLayout = {
    nodes: new Map(['c:order', 'c:customer', 'tbl:orders'].map((id, i) => [id, placed(id, i < 2 ? 0 : 1)])),
    radii: [10, 10],
    groups: [],
    anchor: 0,
    blocks: [],
    linkClass: new Map(),
  }
  const statusOf = async (before: StrataData, after: StrataData, locale: string) => {
    const d = await buildStrataDiff(project(normalize(before, { locale }).data), project(normalize(after, { locale }).data), lay, { locale })
    return d.scene.nodes.find((n) => n.id === 'c:order')!.status
  }

  it('字符串换成同名的多语言对象：不算改名', async () => {
    const before = bilingual()
    before.nodes[0].label = 'Order'
    expect(await statusOf(before, bilingual(), 'en')).toBe('unchanged')
  })

  it('只改了另一种语言的名字：这种语言里看不出变化，换到那种语言才看得到', async () => {
    const after = bilingual()
    after.nodes[0].label = { en: 'Order', 'zh-CN': '订货单' }
    expect(await statusOf(bilingual(), after, 'en')).toBe('unchanged')
    expect(await statusOf(bilingual(), after, 'zh-CN')).not.toBe('unchanged')
  })
})

describe('别的地方的名字', () => {
  it('坏掉的对象（有一项不是字符串）：面板和画面一样用 id', () => {
    const d = bilingual()
    d.nodes[0].label = { en: 'B', 'zh-CN': 1 } as never
    expect(isLocalizedText(d.nodes[0].label)).toBe(false)
    expect(normalize(d).data.nodes[0].label).toBe('c:order')
    expect(nodeInfoFrom(d, 'en')('c:order').label).toBe('c:order')
  })

  it('nodeInfoFrom（路径面板）按给的语言挑节点名、层名', () => {
    expect(nodeInfoFrom(bilingual(), 'zh-CN')('c:order')).toEqual({ label: '订单', layer: '本体' })
    expect(nodeInfoFrom(bilingual())('c:order')).toEqual({ label: 'Order', layer: 'Ontology' })
    expect(nodeInfoFrom(bilingual(), 'en')('c:customer')).toEqual({ label: '顾客', layer: 'Ontology' })
  })

  it('auditMappings 吃按语言给名字的数据', () => {
    const a = auditMappings(bilingual(), { locale: 'zh-CN' })
    expect(a.upper).toBe('onto')
    expect(a.lower).toBe('table')
  })
})
