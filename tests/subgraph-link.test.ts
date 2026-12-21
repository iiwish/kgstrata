import { describe, expect, it } from 'vitest'
import { readSubgraphLink, subgraphUrl, SUBGRAPH_PREFIX } from '../demo/src/subgraph-link'
import type { SubgraphBookmark } from '../src/engine/subgraph'

describe('子图分享链接', () => {
  const id = '表/%#? & 字段'
  const saved: SubgraphBookmark = {
    version: 1, nodes: [id], selected: [id], roots: [id], excluded: [], hidden: [], expanded: [],
    placement: { mode: 'free', positions: [[1.5, -2]], pinned: [id] },
  }
  const base = new URL('https://example.org/graph?data=shop#kg-path=test')

  it('只替换片段，非 ASCII、保留字符、位置及固定节点完整往返', () => {
    const url = new URL(subgraphUrl(base, saved)!)
    expect(url.search).toBe('?data=shop')
    expect(url.hash.startsWith(SUBGRAPH_PREFIX)).toBe(true)
    expect(readSubgraphLink(url.hash)).toEqual(saved)
    expect(base.hash).toBe('#kg-path=test')
  })

  it('拒绝未知版本、非法成员和截断的 JSON，按片段长度检查边界', () => {
    for (const value of [null, [], { ...saved, version: 2 }, { ...saved, selected: ['missing'] }, { ...saved, placement: {} }]) {
      expect(readSubgraphLink(SUBGRAPH_PREFIX + encodeURIComponent(JSON.stringify(value)))).toBeNull()
    }
    expect(readSubgraphLink(SUBGRAPH_PREFIX + '%7B')).toBeNull()
    const hash = (SUBGRAPH_PREFIX + encodeURIComponent(JSON.stringify(saved))).padEnd(16_384)
    expect(readSubgraphLink(hash)).toEqual(saved)
    expect(readSubgraphLink(hash + ' ')).toBeNull()
  })

  it('拒绝损坏编码、其他类型和超长链接，不截断成残缺快照', () => {
    expect(readSubgraphLink(base.hash)).toBeNull()
    expect(readSubgraphLink(SUBGRAPH_PREFIX + '%broken')).toBeNull()
    expect(readSubgraphLink(SUBGRAPH_PREFIX + JSON.stringify('x'.repeat(20_000)))).toBeNull()
    expect(subgraphUrl(base, { ...saved, excluded: ['x'.repeat(20_000)] })).toBeNull()
  })
})
