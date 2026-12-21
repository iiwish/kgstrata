import { Strata, host, edgeIds, branches } from './engine-fixture'
import { describe, expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import * as model from '../src/model'
import { isPathBookmark } from '../src/engine/bookmark'

describe('路径书签', () => {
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
    const build = vi.spyOn(model, 'buildModel')
    const restored = s.restorePath(saved)!
    expect(build).toHaveBeenCalledTimes(1)
    build.mockRestore()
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

})
