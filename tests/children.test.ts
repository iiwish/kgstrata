import { describe, expect, it } from 'vitest'
import { Expansion } from '../src/engine/expansion'
import { layoutStrata } from '../src/layout'
import { buildModel } from '../src/model'
import { normalize, project } from '../src/resolve'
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
