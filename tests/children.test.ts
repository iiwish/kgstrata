import { describe, expect, it } from 'vitest'
import { Expansion } from '../src/engine/expansion'
import { layoutStrata } from '../src/layout'
import { buildModel } from '../src/model'
import { labelText } from '../src/renderer/labels'
import { foldBeyondLimit, normalize, project } from '../src/resolve'
import { Styler, type StyleState } from '../src/styler'
import type { StrataData } from '../src/types'

// 展开一张很宽的表：childLimit 从引擎传到 project，没画的个数跟在表名后面

/** 一个本体、两张表；wide 有 n 个字段，前两个映射到本体 */
function data(n: number): StrataData {
  const nodes: StrataData['nodes'] = [
    { id: 'c', layer: 'onto', label: 'Customer' },
    { id: 'wide', layer: 'table', label: 'wide', type: 'table' },
    { id: 'other', layer: 'table', label: 'other', type: 'table' },
  ]
  for (let i = 0; i < n; i++) nodes.push({ id: `wide.f${i}`, layer: 'table', label: `f${i}`, type: 'field', parent: 'wide' })
  return {
    version: 2,
    layers: [
      { id: 'onto', name: 'Ontology' },
      { id: 'table', name: 'Tables' },
    ],
    nodes,
    relations: [
      { source: 'c', target: 'wide.f0', type: 'maps-to' },
      { source: 'c', target: 'wide.f1', type: 'maps-to' },
      { source: 'wide', target: 'other', type: 'fk' },
    ],
  }
}

const state: StyleState = { hover: -1, selected: -1, focusLayer: null, stage: null, spot: null, group: -1, time: 0 }

function expanded(n: number, limit?: number) {
  const normal = normalize(data(n)).data
  const collapsed = project(normal)
  const x = new Expansion(['wide'], limit)
  x.load(normal, collapsed, layoutStrata(collapsed))
  return x.graph()!
}

describe('childLimit', () => {
  it('缺省 40：150 个字段画 40 个，表上记着另外 110 个', () => {
    const g = expanded(150)
    const kids = g.data.layers[1].nodes.filter((n) => n.parent === 'wide')
    expect(kids).toHaveLength(40)
    // 带映射的两个一定在里面
    expect(kids.map((n) => n.id)).toEqual(expect.arrayContaining(['wide.f0', 'wide.f1']))
    expect(g.data.layers[1].nodes.find((n) => n.id === 'wide')!.more).toBe(110)
    for (const k of kids) expect(g.layout.nodes.get(k.id)!.depth).toBe(1)
  })

  it('引擎的 childLimit 传到 project；Infinity 全画', () => {
    expect(expanded(150, 10).data.layers[1].nodes.filter((n) => n.parent === 'wide')).toHaveLength(10)
    expect(expanded(150, Infinity).data.layers[1].nodes.filter((n) => n.parent === 'wide')).toHaveLength(150)
  })

  it('样式：没画的个数跟在表名后面（徽标），全画了就没有', () => {
    const look = (limit?: number) => {
      const g = expanded(60, limit)
      const m = buildModel(g.data, g.layout)
      return new Styler(m).resolve(state).nodes[m.index.get('wide')!].badge
    }
    expect(look()).toBe('+20')
    expect(look(Infinity)).toBeNull()
  })
})

describe('两版一起定收哪些（看变化）', () => {
  const drawn = (r: ReturnType<typeof project>) => new Set(r.layers[1].nodes.filter((n) => n.parent === 'wide').map((n) => n.id))
  const before = normalize(data(50)).data
  // 后一版删掉 f2..f11，又给 f45 加了一条映射
  const after = (() => {
    const d = data(50)
    d.nodes = d.nodes.filter((n) => !/^wide\.f([2-9]|1[01])$/.test(n.id))
    d.relations.push({ source: 'c', target: 'wide.f45', type: 'maps-to' })
    return normalize(d).data
  })()
  const removed = new Set(Array.from({ length: 10 }, (_, i) => `wide.f${i + 2}`))

  it('没改的字段两版要么都画、要么都不画：只有真删掉的不一样', () => {
    const fold = foldBeyondLimit([before, after], ['wide'])
    const b = drawn(project(before, ['wide'], { fold }))
    const a = drawn(project(after, ['wide'], { fold }))
    for (const id of a) expect(b.has(id)).toBe(true)
    for (const id of b) if (!a.has(id)) expect(removed.has(id)).toBe(true)
    // 后一版才有映射的字段：两版都画，比出来是“加了映射”而不是“加了字段”
    expect(a.has('wide.f45')).toBe(true)
    expect(b.has('wide.f45')).toBe(true)
    // 每一版各自记着自己有几个没画
    expect(project(before, ['wide'], { fold }).layers[1].nodes.find((n) => n.id === 'wide')!.more).toBe(50 - b.size)
    expect(project(after, ['wide'], { fold }).layers[1].nodes.find((n) => n.id === 'wide')!.more).toBe(40 - a.size)
  })

  it('各算各的会出假的增删（这就是要一起定的原因）', () => {
    const b = drawn(project(before, ['wide']))
    const a = drawn(project(after, ['wide']))
    expect([...a].some((id) => !b.has(id))).toBe(true)
  })
})

describe('子节点的颜色：缺省和 colorBy 是同一条规则', () => {
  // 本体 c 在 dom/a；表 wide 在 dom/b，另有 db 分组 db/x。f0 映射到 c，f2 是外键（连到 other），f3 什么都没连
  function coloured(): StrataData {
    const d = data(4)
    d.groupings = [
      { id: 'dom', groups: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] },
      { id: 'db', groups: [{ id: 'x', name: 'X' }] },
    ]
    d.layers[0].grouping = 'dom'
    d.layers[1].grouping = 'dom'
    d.nodes.find((n) => n.id === 'c')!.groups = { dom: 'a', db: 'x' }
    d.nodes.find((n) => n.id === 'wide')!.groups = { dom: 'b', db: 'x' }
    d.relations = d.relations.filter((r) => r.target !== 'wide.f1')
    d.relations.push({ source: 'wide.f2', target: 'other', type: 'fk' })
    return d
  }
  const groups = (colorBy: Record<string, string> = {}) => {
    const r = project(normalize(coloured()).data, ['wide'])
    const m = buildModel(r, layoutStrata(r), undefined, colorBy)
    const g = (id: string) => {
      const i = m.base.nodes[m.index.get(id)!].group
      return i >= 0 ? r.groups[i].id : null
    }
    return { mapped: g('wide.f0'), key: g('wide.f2'), rest: g('wide.f3'), concept: g('c'), table: g('wide') }
  }

  it('缺省：映射出去的跟着本体，外键跟着表，其余灰', () => {
    const c = groups()
    expect(c.mapped).toBe(c.concept)
    expect(c.key).toBe(c.table)
    expect(c.rest).toBeNull()
    expect(c.concept).not.toBe(c.table)
  })

  it('colorBy 换了表层的分组：同一条规则，颜色跟着各自现在画的颜色', () => {
    const c = groups({ wide: 'db', table: 'db' })
    expect(c.table).toBe('db/x')
    expect(c.mapped).toBe(c.concept)
    expect(c.key).toBe('db/x')
    expect(c.rest).toBeNull()
    const both = groups({ table: 'db', onto: 'db' })
    expect(both.mapped).toBe('db/x')
  })
})

describe('+N 在截断以后还在', () => {
  it('名字截断时 +N 留在末尾', () => {
    const text = labelText({ text: 'ods_order_raw_with_a_very_long_name', full: false }, '  +110', 60, (s) => s.length * 7)
    expect(text.endsWith('  +110')).toBe(true)
    expect(text.length).toBeLessThan('ods_order_raw_with_a_very_long_name  +110'.length)
  })
})
