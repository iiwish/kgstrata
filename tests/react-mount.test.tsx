// @vitest-environment happy-dom
// <StrataCanvas> 真的挂到 DOM 上：注入假的 Strata（create 属性），不要 WebGL。
// 测创建和销毁成对、StrictMode 双挂载、options 按值同步到 setter、面板点击调到实例方法。
// 只有这个文件用 happy-dom，其他测试还是 node 环境。

import { SubgraphPanel } from '../demo/src/SubgraphPanel'
import type { Subgraph } from '../src/engine/subgraph'
import { StrictMode, act, createRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeroInfo, LayerInfo, OverlapInfo, Strata, StrataOptions } from '../src/engine'
import type { NodeDetails as Details } from '../src/engine/details'
import type { NodeExploration } from '../src/engine/explore'
import { DEFAULT_LOCALE, message } from '../src/locale'
import { Emitter, type StrataEvents } from '../src/plugin'
import { StrataCanvas } from '../src/react/canvas'
import { useStrata } from '../src/react/context'
import { NodeDetails } from '../src/react/details'
import { usePathLibrary } from '../src/react/path-library'
import { lensPosition, NodeLens } from '../src/react/lens'
import { NodeSearch } from '../src/react/search'
import { LayerList } from '../src/react/panels'
import { SYNCED_OPTIONS, syncOptions } from '../src/react/store'
import { DARK } from '../src/theme'
import type { StrataData } from '../src/types'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const LAYERS: LayerInfo[] = [
  { id: 'onto', name: 'Ontology', visible: true, count: 9 },
  { id: 'table', name: 'Tables', visible: true, count: 22 },
]
const HERO: HeroInfo = { id: 'onto', follow: false, mix: { onto: 1, table: 0 } }
const DATA = { version: 2, layers: [], nodes: [], relations: [] } as unknown as StrataData

/** 假的 Strata：只有 <StrataCanvas> 和面板用到的成员，方法都是 vi.fn */
function fakeStrata(options: StrataOptions) {
  const events = new Emitter<StrataEvents>()
  const s = {
    options,
    events,
    disposed: false,
    on: events.on.bind(events),
    layers: LAYERS,
    hero: HERO,
    expanded: [] as string[],
    focus: null as string | null,
    locale: options.locale ?? DEFAULT_LOCALE,
    messages: {},
    theme: DARK,
    inset: { left: 0, right: 0, top: 0, bottom: 0 },
    expand: vi.fn(),
    layoutInfo: null,
    data: DATA,
    nodeDetails: vi.fn((): Details | null => null),
    exploration: null as NodeExploration | null,
    explorationTypes: new Map([['fk', '外键'], ['map', '映射']]),
    selectPath: vi.fn(),
    comparePaths: vi.fn(),
    focusNeighborhood: vi.fn(),
    clearExploration: vi.fn(),
    findPath: vi.fn(),
    select: vi.fn((_id: string | null) => {}),
    searchNodes: vi.fn(() => [] as { id: string; label: string; limited?: boolean }[]),
    locateNode: vi.fn((_id: string) => vi.fn()),
    text: (key: Parameters<typeof message>[1], vars?: Record<string, string | number>) => message(s.locale, key, vars),
    use: vi.fn(),
    setData: vi.fn(() => []),
    dispose: vi.fn(() => {
      s.disposed = true
    }),
    setLocale: vi.fn(),
    setTheme: vi.fn(),
    setLabels: vi.fn(),
    setColorBy: vi.fn(),
    setIdleRotate: vi.fn(),
    focusLayer: vi.fn(),
    setLayerVisible: vi.fn(),
  }
  return s
}
type Fake = ReturnType<typeof fakeStrata>

let made: Fake[] = []
const create = vi.fn((_host: HTMLElement, options: StrataOptions) => {
  const s = fakeStrata(options)
  made.push(s)
  return s as unknown as Strata
})
const live = () => made.filter((s) => !s.disposed)
const setters = (s: Fake) => ({ setLocale: s.setLocale.mock.calls, setTheme: s.setTheme.mock.calls, setLabels: s.setLabels.mock.calls, setColorBy: s.setColorBy.mock.calls })
const NONE = { setLocale: [], setTheme: [], setLabels: [], setColorBy: [] }

let container: HTMLDivElement
let root: Root
const render = (el: ReactNode) => act(() => root.render(el))

beforeEach(() => {
  made = []
  create.mockClear()
  // happy-dom 没有排版，宿主高度总是 0：开发模式的“高度是 0”提醒在这里不看
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

function typeIn(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('子图本地存储', () => {
  const key = 'test-subgraph-library'
  const snapshot = { version: 1, nodes: ['a'], selected: [], roots: ['a'], excluded: [], hidden: [], expanded: [] }
  const skipped = [null, { name: 'future', snapshot: { ...snapshot, version: 7 } }, { name: 'bad', snapshot: {} }]
  const click = (label: string) => act(() => container.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!.click())
  const save = () => act(() => { container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
  async function setup(raw: string) {
    localStorage.setItem(key, raw)
    const engine = { ...fakeStrata({}), theme: DARK, data: { layers: [], nodes: [{ id: 'a', label: 'A' }] }, saveSubgraph: () => snapshot }
    const graph = { ...snapshot, groups: [], picking: true, placement: { pinned: [], mode: 'layered' } }
    await render(<SubgraphPanel engine={engine as unknown as Strata} graph={graph as unknown as Subgraph}
      storageKey={key} zh shareUrl="https://example.org" />)
    click('保存子图')
    typeIn(container.querySelector<HTMLInputElement>('form input')!, 'new')
  }
  afterEach(() => localStorage.removeItem(key))

  it('混合条目可读，配额异常后重试和删除均保留未知记录', async () => {
    const raw = JSON.stringify([{ name: 'old', snapshot }, ...skipped])
    await setup(raw)
    expect(container.textContent).toContain('已保留')
    expect(container.querySelectorAll('.sg-item')).toHaveLength(1)
    vi.stubGlobal('localStorage', {
      getItem: localStorage.getItem.bind(localStorage),
      setItem() { throw new DOMException('Full', 'QuotaExceededError') },
    })
    try { save() } finally { vi.unstubAllGlobals() }
    expect(localStorage.getItem(key)).toBe(raw)
    expect(container.querySelector('[role=alert]')).toBeTruthy()
    save()
    click('删除 old')
    act(() => container.querySelector<HTMLButtonElement>('.sg-delete')!.click())
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{ name: 'new', snapshot }, ...skipped])
  })

  it('损坏 JSON 拒绝覆盖', async () => {
    await setup('{broken')
    save()
    expect(container.querySelector('[role=alert]')).toBeTruthy()
    expect(localStorage.getItem(key)).toBe('{broken')
  })
})

describe('路径收藏工具', () => {
  const storageKey = 'kgstrata-test-bookmarks'
  const click = (selector: string) => act(() => container.querySelector<HTMLButtonElement>(selector)!.click())
  const saved = {
    version: 1, source: 'a', target: 'b', active: 0, paths: [[['b', 'one', 'fk', false]]],
    filter: { types: ['fk', 'map'], direction: 'outgoing', containment: false }, expanded: [], hidden: [],
  }
  async function setup() {
    const s = Object.assign(fakeStrata({ locale: 'zh-CN' }), {
      savePath: vi.fn(() => saved), restorePath: vi.fn(() => null),
      exportPathImage: vi.fn(async () => null),
    })
    s.exploration = { pathIndex: 0 } as NodeExploration
    function Tools() {
      const { actions, library } = usePathLibrary(s as unknown as Strata, { storageKey, shareUrl: 'https://example.org/graph' })
      return <>{actions}{library}</>
    }
    await render(<Tools />)
    return s
  }
  afterEach(() => localStorage.removeItem(storageKey))

  it('多选类型顺序不产生重复收藏，过期条目可以取消；存储事件同步外部更新', async () => {
    const s = await setup()
    const toggle = '.kgs-path-actions button:first-child'
    click(toggle)
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual([saved])
    expect(container.querySelector(toggle)?.getAttribute('aria-pressed')).toBe('true')
    localStorage.setItem(storageKey, JSON.stringify([{ ...saved, filter: { ...saved.filter, types: ['map', 'fk'] } }]))
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: storageKey })) })
    expect(container.querySelector(toggle)?.getAttribute('aria-pressed')).toBe('true')
    click('.kgs-saved-toggle')
    expect(container.querySelector('.kgs-saved-row small')?.textContent).toContain('仅出向 · 映射 / 外键')
    click('.kgs-saved-row button:first-child')
    expect(s.restorePath).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role=status]')?.textContent).toContain('路径无效')
    click('.kgs-saved-row button:last-child')
    expect(localStorage.getItem(storageKey)).toBe('[]')
    expect(container.querySelector(toggle)?.getAttribute('aria-pressed')).toBe('false')
    expect(container.textContent).toContain('暂无收藏路径')
  })

  it('混合收藏只显示有效路径，取消和重新收藏保留其余条目', async () => {
    const skipped = [{ ...saved, version: 2 }, null, { version: 1 }]
    localStorage.setItem(storageKey, JSON.stringify([saved, ...skipped]))
    await setup()
    click('.kgs-saved-toggle')
    expect(container.querySelectorAll('.kgs-saved-row')).toHaveLength(1)
    expect(container.textContent).toContain('已保留')
    click('.kgs-saved-row button:last-child')
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual(skipped)
    click('.kgs-path-actions button:first-child')
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual([saved, ...skipped])
  })

  it('取消收藏遇到配额异常时保留混合数组和收藏状态', async () => {
    const raw = JSON.stringify([{ version: 2 }, saved, null])
    localStorage.setItem(storageKey, raw)
    await setup()
    vi.stubGlobal('localStorage', {
      getItem: localStorage.getItem.bind(localStorage),
      setItem() { throw new DOMException('Full', 'QuotaExceededError') },
    })
    try { click('.kgs-path-actions button:first-child') } finally { vi.unstubAllGlobals() }
    expect(localStorage.getItem(storageKey)).toBe(raw)
    expect(container.textContent).toContain('空间不足')
    expect(container.querySelector('.kgs-path-actions button')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('损坏的存储不被覆盖，无法写入时不会显示收藏成功', async () => {
    localStorage.setItem(storageKey, 'bad-json')
    await setup()
    click('.kgs-path-actions button:first-child')
    expect(container.querySelector('[role=status]')?.textContent).toContain('存储不可用')
    expect(localStorage.getItem(storageKey)).toBe('bad-json')
    expect(container.querySelector('.kgs-path-actions button')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('导出失败显示反馈并解除忙碌状态', async () => {
    const s = await setup()
    const button = container.querySelector<HTMLButtonElement>('.kgs-path-actions button:last-child')!
    await act(async () => button.click())
    expect(s.exportPathImage).toHaveBeenCalledTimes(1)
    expect(button.disabled).toBe(false)
    expect(container.querySelector('[role=status]')?.textContent).toBe('图片导出失败')
  })
})

describe('节点详情', () => {
  const a: Details = {
    id: 'a', label: '订单', group: null, groupName: null, type: 'table', layer: 'table', layerName: '表', color: '#123456',
    attrs: { enabled: false, count: 0, next: null, config: ['<b>name</b>', 42] }, expanded: false, folds: 3, limited: 0, hidden: false, childNoun: '字段',
    relations: Array.from({ length: 30 }, (_, i) => ({
      kind: 'intra', incoming: false, node: { id: 'n' + i, label: '表' + i, layer: 'table', layerName: '表', color: '#abc', hidden: false },
      relation: { id: String(i), source: 'a', target: 'n' + i, label: '外键' },
    })),
  }
  a.relations.push({
    kind: 'cross', incoming: true,
    node: { id: 'b', label: '交易', layer: 'onto', layerName: '本体', color: '#fff', hidden: true },
    relation: { id: 'map', source: 'b', target: 'a', members: ['1', '2'] },
  })
  const click = (selector: string) => act(() => container.querySelector<HTMLButtonElement>(selector)!.click())
  async function setup() {
    await render(<StrataCanvas data={DATA} create={create}><NodeDetails locale="zh-CN" /></StrataCanvas>)
    const [s] = live()
    let node: Details | null = null
    s.select.mockImplementation(id => {
      node = id === null ? null : id === 'a' ? a : { ...a, id, label: id === 'b' ? '交易' : id, relations: [] }
      s.events.emit('select', { source: 'api', node, pointer: null })
    })
    s.nodeDetails.mockImplementation(() => node)
    s.locateNode.mockImplementation(id => {
      const from = node!.id
      s.select(id)
      return vi.fn(() => s.select(from))
    })
    expect(container.querySelector('.kgs-details')).toBeNull()
    act(() => s.select('a'))
    return s
  }

  it('属性保留零、布尔值、null 和嵌套数据，不把用户内容作为 HTML；可展开和关闭', async () => {
    const s = await setup()
    click('.kgs-details-tabs button:last-child')
    expect(Array.from(container.querySelectorAll('dd'), el => el.textContent)).toEqual([
      'a', '订单', 'table', '表', 'false', '0', 'null', '["<b>name</b>",42]',
    ])
    expect(container.querySelector('dd b')).toBeNull()
    click('[aria-label="展开节点"]')
    expect(s.expand).toHaveBeenCalledWith('a', true)
    click('[aria-label="关闭详情"]')
    expect(container.querySelector('.kgs-details')).toBeNull()
  })

  it('按需渲染和筛选，沿关系跳转后能返回原筛选与滚动位置', async () => {
    const s = await setup()
    const count = () => container.querySelectorAll('.kgs-details-row').length
    expect(count()).toBe(24)
    click('.kgs-details-more')
    expect(count()).toBe(30)
    typeIn(container.querySelector('input')!, '外键')
    expect(count()).toBe(24)
    typeIn(container.querySelector('input')!, '表2')
    expect(count()).toBe(11)
    container.querySelector('.kgs-details-body')!.scrollTop = 40
    click('.kgs-details-row')
    expect(s.locateNode).toHaveBeenCalledWith('n2')
    click('[aria-label="返回订单"]')
    expect(container.querySelector('input')!.value).toBe('表2')
    expect(container.querySelector('.kgs-details-body')!.scrollTop).toBe(40)
    expect(count()).toBe(11)
  })

  it('跨层映射显示隐藏状态和汇总数；从面板外选点或换图清空历史', async () => {
    const s = await setup()
    click('.kgs-details-tabs button:nth-child(2)')
    expect(container.querySelector('[aria-label="隐藏图层"]')).not.toBeNull()
    expect(container.querySelector('.kgs-details-row b')?.textContent).toBe('×2')
    click('.kgs-details-row')
    expect(s.locateNode).toHaveBeenCalledWith('b')
    click('[aria-label="返回订单"]')
    expect(container.querySelector('.kgs-details-tabs [aria-pressed=true]')?.textContent).toContain('跨层映射')
    click('.kgs-details-row')
    act(() => s.select('a'))
    expect(container.querySelector('[aria-label="返回订单"]')).toBeNull()
    click('.kgs-details-row')
    expect(container.querySelector('[aria-label="返回订单"]')).not.toBeNull()
    act(() => s.events.emit('layout', { pending: false, worker: false, nodes: 2, ms: 1 }))
    expect(container.querySelector('[aria-label="返回订单"]')).toBeNull()
  })

  it('一跳和两跳切换，二跳分组优先展示，筛选只作用于本地邻居，退出保留选中', async () => {
    const s = await setup()
    const nodes = ['订单', '用户', '会员'].map((label, distance) => ({
      id: 'abc'[distance], label, distance, color: '#abc', layerName: '表', via: null,
    }))
    for (let i = 0; i < 13; i++) nodes.push({ ...nodes[2], id: 'extra' + i, label: '记录' + i })
    s.focusNeighborhood.mockImplementation((hops: 1 | 2) => {
      s.exploration = { source: 'a', target: null, hops, nodes: nodes.filter(n => n.distance <= hops), filter: {}, paths: [], pathIndex: -1, limited: false }
      s.events.emit('explore', s.exploration)
    })
    s.clearExploration.mockImplementation(() => {
      s.exploration = null
      s.events.emit('explore', null)
    })
    click('.kgs-explore button:nth-child(2)')
    expect(container.querySelectorAll('.kgs-details-row')).toHaveLength(1)
    click('.kgs-explore button:nth-child(3)')
    expect(container.querySelector('.kgs-details-row')?.textContent).toContain('会员')
    expect(container.querySelectorAll('.kgs-details-row')).toHaveLength(15)
    typeIn(container.querySelector('input')!, '记录12')
    expect(container.querySelectorAll('.kgs-details-row')).toHaveLength(1)
    expect(container.querySelector('.kgs-details-row')?.textContent).toContain('记录12')
    expect(s.searchNodes).not.toHaveBeenCalled()
    click('.kgs-explore button:first-child')
    expect(container.querySelector('.kgs-details-tabs')).not.toBeNull()
    expect(s.select).toHaveBeenCalledTimes(1)
  })

  it('方向和类型多选会重查当前终点，切换邻域和重置类型均保留方向', async () => {
    const s = await setup()
    s.findPath.mockImplementation((target: string | null, filter: NodeExploration['filter'] = {}) => {
      s.exploration = { source: 'a', target, hops: null, nodes: [], filter, paths: [], pathIndex: -1, limited: false }
      s.events.emit('explore', s.exploration)
    })
    s.searchNodes.mockReturnValue([{ id: 'b', label: '交易' }])
    click('.kgs-explore button:last-child')
    const direction = container.querySelector('select')!
    act(() => {
      direction.value = 'incoming'
      direction.dispatchEvent(new Event('change', { bubbles: true }))
    })
    typeIn(container.querySelector('input[type=search]')!, '交易')
    click('.kgs-details-row')
    expect(s.findPath).toHaveBeenLastCalledWith('b', { direction: 'incoming' })
    click('.kgs-explore-filters button')
    click('label[title=fk] input')
    expect(s.findPath).toHaveBeenLastCalledWith('b', { direction: 'incoming', types: ['fk'], containment: false })
    click('label[title=map] input')
    const filter = { direction: 'incoming', types: ['fk', 'map'], containment: false }
    expect(s.findPath).toHaveBeenLastCalledWith('b', filter)
    expect(container.querySelector('.kgs-explore-filters button')?.textContent).toBe('外键 · 映射')
    click('.kgs-explore button:nth-child(3)')
    expect(s.focusNeighborhood).toHaveBeenLastCalledWith(2, filter)
    click('.kgs-explore-types button')
    expect(s.findPath).toHaveBeenLastCalledWith('b', { direction: 'incoming' })
    expect(container.querySelectorAll('input:checked')).toHaveLength(0)
  })

  it('平行关系展示区别、跳数及搜索限制，切换走缓存而非重查', async () => {
    const s = await setup()
    const from = { id: 'a', label: '订单', layerName: '表', color: '#abc', distance: 0, via: null }
    const paths = ['key1', 'key2'].map(id => [from, {
      ...from, id: 'b', label: '交易', distance: 1, via: { kind: 'intra' as const, id, label: '外键', reversed: false },
    }])
    const show = (pathIndex: number) => {
      s.exploration = { source: 'a', target: 'b', hops: null, nodes: paths[pathIndex], paths, pathIndex, filter: {}, limited: true }
      s.events.emit('explore', s.exploration)
    }
    s.selectPath.mockImplementation(show)
    act(() => show(0))
    expect(Array.from(container.querySelectorAll('.kgs-route-options small'), el => el.textContent)).toEqual(['key1', 'key2'])
    expect(container.textContent).toContain('备选路径搜索已达上限')
    click('.kgs-route-options button:last-child')
    expect(s.selectPath).toHaveBeenCalledWith(1)
    expect(s.findPath).not.toHaveBeenCalled()
    expect(container.querySelector('.kgs-route-options [aria-pressed=true]')?.textContent).toContain('路径 2 · 1 跳')
    expect(container.querySelector('.kgs-route li > small')?.getAttribute('title')).toBe('key2')
  })

  it('对比标出共用计数和逐步所属路线，切换及退出均保留当前路径，不重复查找', async () => {
    const s = await setup()
    const from = { id: 'a', label: '订单', layerName: '表', color: '#abc', distance: 0, via: null }
    const paths = ['购买', '退货'].map(label => [from, {
      ...from, id: 'b', label: '交易', distance: 1, via: { kind: 'intra' as const, id: label, label, reversed: false },
    }])
    const summary = {
      colors: ['#ff0000', '#00ff00'], sharedColor: '#000000', sharedNodes: 2, sharedEdges: 0,
      steps: paths.map((_, i) => [{ node: [0, 1], edge: [] }, { node: [0, 1], edge: [i] }]),
    }
    const show = (pathIndex: number, compare: boolean) => {
      s.exploration = { source: 'a', target: 'b', hops: null, nodes: paths[pathIndex], paths, pathIndex,
        filter: {}, limited: false, comparison: compare ? summary : undefined }
      s.events.emit('explore', s.exploration)
    }
    s.comparePaths.mockImplementation(enabled => show(s.exploration!.pathIndex, enabled))
    s.selectPath.mockImplementation(index => show(index, !!s.exploration?.comparison))
    act(() => show(0, false))
    click('.kgs-route-compare')
    expect(s.comparePaths).toHaveBeenLastCalledWith(true)
    expect(container.querySelector('.kgs-route-shared')?.textContent).toBe('共用节点 2 · 共用关系 0')
    expect(container.querySelectorAll('.kgs-route-options i')).toHaveLength(2)
    expect(container.querySelectorAll('[aria-label="所属路径：1, 2"]')).toHaveLength(2)
    click('.kgs-route-options button:last-child')
    expect(container.querySelector('.kgs-route-compare')?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('.kgs-route li > small span')?.getAttribute('aria-label')).toBe('所属路径：2')
    click('.kgs-route-compare')
    expect(s.comparePaths).toHaveBeenLastCalledWith(false)
    expect(container.querySelector('.kgs-route-members')).toBeNull()
    expect(container.querySelector('.kgs-route-shared')).toBeNull()
    expect(container.querySelector('.kgs-route li > small')?.textContent).toBe('退货')
    expect(s.findPath).not.toHaveBeenCalled()
  })

  it('搜索终点仅限可见图，跳过起点与输入法确认；无路径时保留终点搜索框', async () => {
    const s = await setup()
    s.findPath.mockImplementation((target: string | null = null) => {
      s.exploration = { source: 'a', target, hops: null, nodes: [], filter: {}, paths: [], pathIndex: -1, limited: false }
      s.events.emit('explore', s.exploration)
    })
    s.searchNodes.mockReturnValue([{ id: 'a', label: '订单' }, { id: 'b', label: '订单明细' }])
    click('.kgs-explore button:last-child')
    const input = container.querySelector('input')!
    typeIn(input, '订单')
    expect(s.searchNodes).toHaveBeenCalledWith('订单', expect.objectContaining({ visibleOnly: true }))
    expect(container.querySelectorAll('.kgs-details-row')).toHaveLength(1)
    const enter = (isComposing: boolean) => act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing }))
    })
    enter(true)
    expect(s.findPath).toHaveBeenCalledTimes(1)
    enter(false)
    expect(s.findPath).toHaveBeenLastCalledWith('b', {})
    expect(container.querySelector('[role=status]')?.textContent).toContain('没有通往')
    expect(container.querySelector('input')?.value).toBe('')
    expect(s.locateNode).not.toHaveBeenCalled()
  })
})

describe('节点搜索', () => {
  it('快捷键聚焦、组合输入不误选、上下键切换，连续定位后返回首次搜索前的视图', async () => {
    await render(<StrataCanvas data={DATA} create={create}><NodeSearch locale="zh-CN" /></StrataCanvas>)
    const [s] = live()
    const input = container.querySelector('input')!
    const press = (key: string, isComposing = false) => act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, isComposing }))
    })
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })) })
    expect(document.activeElement).toBe(input)
    expect(s.searchNodes).not.toHaveBeenCalled()
    s.searchNodes.mockReturnValue([{ id: 'a', label: '订单' }, { id: 'b', label: '订单明细' }])
    typeIn(input, '订')
    press('Enter', true)
    expect(s.locateNode).not.toHaveBeenCalled()
    press('ArrowDown')
    expect(container.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('订单明细')
    press('Enter')
    expect(s.locateNode).toHaveBeenCalledWith('b')
    expect(input.value).toBe('订单明细')
    act(() => input.focus())
    press('ArrowUp')
    press('Enter')
    expect(s.locateNode).toHaveBeenLastCalledWith('a')
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="返回定位前视图"]')!.click())
    expect(s.locateNode.mock.results[0].value).toHaveBeenCalledOnce()
    expect(s.locateNode.mock.results[1].value).not.toHaveBeenCalled()
    expect(input.value).toBe('')
  })

  it('未命中、展开受限、取消与换数据不触发定位', async () => {
    await render(<StrataCanvas data={DATA} create={create}><NodeSearch locale="zh-CN" /></StrataCanvas>)
    const [s] = live()
    const input = container.querySelector('input')!
    act(() => input.focus())
    typeIn(input, '无结果')
    expect(container.textContent).toContain('没有匹配的节点')
    s.searchNodes.mockReturnValue([{ id: 'a', label: '明细', limited: true }])
    typeIn(input, '明细')
    expect(container.textContent).toContain('超出展开上限')
    act(() => container.querySelector<HTMLElement>('[role="option"]')!.click())
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(container.querySelector('[role="listbox"]')).toBeNull()
    act(() => input.focus())
    act(() => s.events.emit('layout', { pending: true, nodes: 2, worker: true, ms: 0 }))
    expect(input.disabled).toBe(true)
    expect(container.querySelector('[role="listbox"]')).toBeNull()
    expect(s.locateNode).not.toHaveBeenCalled()
  })
})

describe('重叠节点放大镜', () => {
  const choices = (count: number): OverlapInfo => ({
    pointer: { x: 20, y: 30 },
    choose: vi.fn(), preview: vi.fn(),
    candidates: Array.from({ length: count }, (_, i) => ({
      id: 'id-' + i, label: 'same', layerName: 'Tables', layer: 'table', group: null, groupName: null, type: null,
      folds: i === 1 ? 3 : 0, expanded: false, childNoun: null, x: 20, y: 30, radius: 2, color: '#ff9900',
    })),
  })

  it('在可用区域内定位，横竖屏边缘都不会被截掉', () => {
    const inset = { left: 20, right: 40, top: 60, bottom: 24 }
    const p = lensPosition({ x: 810, y: 348 }, 844, 390, 284, 290, inset)
    expect(p.left + 284).toBeLessThan(810)
    expect(p.top + 290).toBeLessThanOrEqual(390 - 24)
    const q = lensPosition({ x: 1, y: 1 }, 320, 740, 284, 352, inset)
    expect(q.left).toBeGreaterThanOrEqual(0)
    expect(q.left + 284).toBeLessThanOrEqual(320)
    expect(q.top).toBeGreaterThanOrEqual(60)
  })

  it('同名节点显示 id；键盘、编号和展开操作使用对应的候选，关闭后移除监听', async () => {
    await render(<StrataCanvas data={DATA} create={create}><NodeLens locale="zh-CN" /></StrataCanvas>)
    const [s] = live()
    const req = choices(3)
    act(() => s.events.emit('overlap', req))
    expect(req.preview).toHaveBeenCalledOnce()
    const panel = container.querySelector('.kgs-lens')!
    expect(panel.getAttribute('aria-label')).toContain('附近节点')
    expect(panel.textContent).toContain('id-1')
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' })) })
    expect(document.activeElement?.getAttribute('title')).toBe('id-1')
    act(() => panel.querySelectorAll<HTMLButtonElement>('.kgs-lens-pin')[2].click())
    expect(req.choose).toHaveBeenCalledWith('id-2')
    act(() => panel.querySelector<HTMLButtonElement>('.kgs-lens-fold')!.click())
    expect(s.expand).toHaveBeenCalledWith('id-1', true)
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(req.choose).toHaveBeenLastCalledWith(null)
    act(() => s.events.emit('overlap', null))
    expect(container.querySelector('.kgs-lens')).toBeNull()
    await render(null)
    expect(s.events.has('overlap')).toBe(false)
  })

  it('大量候选分批显示，能按 id 搜索并选到最后一项', async () => {
    await render(<StrataCanvas data={DATA} create={create}><NodeLens /></StrataCanvas>)
    const [s] = live()
    const req = choices(120)
    act(() => s.events.emit('overlap', req))
    const rows = () => container.querySelectorAll<HTMLButtonElement>('.kgs-lens-list > div > button:first-child')
    expect(rows()).toHaveLength(40)
    const input = container.querySelector('input')!
    typeIn(input, 'id-119')
    expect(rows()).toHaveLength(1)
    act(() => rows()[0].click())
    expect(req.choose).toHaveBeenCalledWith('id-119')
  })
})

describe('<StrataCanvas> 挂载和卸载', () => {
  it.each([null, DATA])('不传 onIssues 也接收挂载后到达的数据；同一引用只给一次（初值 %j）', async (first) => {
    const next = { ...DATA, title: 'B' }
    const draw = (data: StrataData | null, onIssues?: () => void) =>
      render(<StrictMode><StrataCanvas data={data} create={create} onIssues={onIssues} /></StrictMode>)
    await draw(first)
    const [s] = live()
    await draw(next)
    const report = vi.fn()
    await draw(next, report)
    expect(report).not.toHaveBeenCalled()
    expect(s.setData.mock.calls).toEqual(first ? [[first], [next]] : [[next]])
    await draw(DATA, report)
    expect(report).toHaveBeenCalledWith([])
    await draw(next)
    expect(report).toHaveBeenCalledTimes(1)
    expect(s.setData).toHaveBeenLastCalledWith(next)
    expect(live()[0]).toBe(s)
  })

  it.each([true, false])('首次 setData 发出的布局事件也能收到（worker: %s）', async (worker) => {
    const onLayout = vi.fn()
    const info = { pending: worker, worker, nodes: 2, ms: 0 }
    const s = fakeStrata({})
    s.setData.mockImplementation(() => {
      s.events.emit('layout', info)
      return []
    })
    await render(<StrataCanvas data={DATA} create={() => s as unknown as Strata} onLayout={onLayout} />)
    expect(onLayout.mock.calls).toEqual([[info]])
    if (worker) {
      const done = { ...info, pending: false, ms: 12 }
      s.events.emit('layout', done)
      expect(onLayout.mock.calls).toEqual([[info], [done]])
    }
    await render(<div />)
    s.events.emit('layout', info)
    expect(onLayout).toHaveBeenCalledTimes(worker ? 2 : 1)
  })

  it('挂载创建一个实例、给数据、调 onReady；卸载时先清理再 dispose', async () => {
    const order: string[] = []
    const ref = createRef<Strata | null>()
    const onReady = vi.fn(() => () => order.push('cleanup'))
    await render(<StrataCanvas ref={ref} data={DATA} options={{ locale: 'zh-CN' }} create={create} onReady={onReady} />)
    expect(create).toHaveBeenCalledTimes(1)
    const [s] = made
    expect(s.options).toEqual({ locale: 'zh-CN' })
    expect(create.mock.calls[0][0]).toBe(container.querySelector('.kgs-canvas-host'))
    expect(s.setData).toHaveBeenCalledWith(DATA)
    expect(onReady).toHaveBeenCalledWith(s, [])
    expect(ref.current).toBe(s)
    // 首次挂载不重复调 setter：创建时已经给了
    expect(setters(s)).toEqual(NONE)
    s.dispose.mockImplementation(() => void order.push('dispose'))
    await act(() => root.unmount())
    expect(order).toEqual(['cleanup', 'dispose'])
    expect(s.dispose).toHaveBeenCalledTimes(1)
    root = createRoot(container) // afterEach 再卸一次
  })

  it('StrictMode 双挂载：造两次、销毁一次，最后只剩一个活的，children 拿到的就是它', async () => {
    const seen: (Strata | null)[] = []
    function Probe() {
      seen.push(useStrata())
      return null
    }
    await render(
      <StrictMode>
        <StrataCanvas data={DATA} options={{ theme: { background: '#000000' } }} create={create}>
          <Probe />
        </StrataCanvas>
      </StrictMode>,
    )
    expect(create).toHaveBeenCalledTimes(2)
    expect(made[0].dispose).toHaveBeenCalledTimes(1)
    expect(live()).toHaveLength(1)
    const [alive] = live()
    expect(seen.at(-1)).toBe(alive)
    // 双挂载也不额外调 setter
    for (const s of made) expect(setters(s)).toEqual(NONE)
    await act(() => root.unmount())
    expect(live()).toHaveLength(0)
    root = createRoot(container)
  })
})

describe('<StrataCanvas> options 跟着属性走', () => {
  it('同步闲置旋转与四个事件，移除选项恢复默认且不重建', async () => {
    const onColorBy = vi.fn(), onExplore = vi.fn(), onSubgraph = vi.fn(), onOverlap = vi.fn()
    const view = (idleRotate?: boolean) => render(<StrataCanvas data={DATA} create={create}
      options={{ idleRotate }} {...{ onColorBy, onExplore, onSubgraph, onOverlap }} />)
    await view()
    await view(false)
    await view(false)
    await view()
    expect(made).toHaveLength(1)
    const [s] = made
    expect(s.setIdleRotate.mock.calls).toEqual([[false], [true]])
    s.events.emit('colorBy', { table: 'domain' })
    expect(onColorBy).toHaveBeenCalledWith({ table: 'domain' })
    for (const [event, handler] of [['explore', onExplore], ['subgraph', onSubgraph], ['overlap', onOverlap]] as const) {
      s.events.emit(event, null)
      expect(handler).toHaveBeenCalledWith(null)
    }
  })

  it('内联字面量内容没变：不调 setter；变了的那一项调对应的 setter，不重建', async () => {
    const view = (options: StrataOptions) => render(<StrataCanvas data={DATA} options={options} create={create} />)
    await view({ locale: 'en', theme: { accent: '#ff0000' }, labels: { mode: 'auto' }, colorBy: { table: 'status' }, hero: 'onto' })
    const [s] = made
    // 每次都是新对象、内容一样
    await view({ locale: 'en', theme: { accent: '#ff0000' }, labels: { mode: 'auto' }, colorBy: { table: 'status' }, hero: 'onto' })
    expect(setters(s)).toEqual(NONE)

    await view({ locale: 'en', theme: { accent: '#00ff00' }, labels: { mode: 'auto' }, colorBy: { table: 'status' }, hero: 'onto' })
    expect(setters(s)).toEqual({ ...NONE, setTheme: [[{ accent: '#00ff00' }]] })

    await view({ locale: 'zh-CN', theme: { accent: '#00ff00' }, labels: { mode: 'auto' }, colorBy: { table: 'status' }, hero: 'onto' })
    expect(s.setLocale.mock.calls).toEqual([['zh-CN', undefined]])

    // 去掉的回到缺省
    await view({ locale: 'zh-CN', theme: { accent: '#00ff00' }, hero: 'onto' })
    expect(s.setLabels.mock.calls).toEqual([[{}]])
    expect(s.setColorBy.mock.calls).toEqual([[{}]])

    // 没有 setter 的选项变了：不调、不重建（要靠换 key）
    await view({ locale: 'zh-CN', theme: { accent: '#00ff00' }, hero: 'table' })
    expect(setters(s)).toEqual({ setLocale: [['zh-CN', undefined]], setTheme: [[{ accent: '#00ff00' }]], setLabels: [[{}]], setColorBy: [[{}]] })
    expect(create).toHaveBeenCalledTimes(1)
    expect(s.dispose).not.toHaveBeenCalled()
  })

  it('不给 options 和给 {} 一样，什么都不调', async () => {
    await render(<StrataCanvas data={DATA} create={create} />)
    await render(<StrataCanvas data={DATA} options={{}} create={create} />)
    await render(<StrataCanvas data={DATA} create={create} />)
    expect(setters(made[0])).toEqual(NONE)
  })

  it('换 key 重建：旧的销毁，新的按新选项创建', async () => {
    await render(<StrataCanvas key="a" data={DATA} options={{ hero: 'onto' }} create={create} />)
    await render(<StrataCanvas key="b" data={DATA} options={{ hero: 'table' }} create={create} />)
    expect(made).toHaveLength(2)
    expect(made[0].disposed).toBe(true)
    expect(made[1].options).toEqual({ hero: 'table' })
  })
})

describe('syncOptions', () => {
  it('同步的是这几项', () => {
    expect(SYNCED_OPTIONS).toEqual(['locale', 'messages', 'theme', 'labels', 'colorBy', 'idleRotate'])
  })

  it('只换文案覆盖：按现在的语言 setLocale 并给新覆盖；覆盖去掉了给 {}', () => {
    const s = fakeStrata({})
    expect(syncOptions(s, { locale: 'zh-CN' }, { locale: 'zh-CN', messages: { 'ui.layers': 'L' } })).toEqual(['locale'])
    expect(syncOptions(s, { messages: { 'ui.layers': 'L' } }, {})).toEqual(['locale'])
    expect(s.setLocale.mock.calls).toEqual([
      ['zh-CN', { 'ui.layers': 'L' }],
      ['en', {}],
    ])
  })

  it('按内容比：嵌套的主题对象换了引用不算变', () => {
    const s = fakeStrata({})
    expect(syncOptions(s, { theme: { label: { primary: '#000' } } }, { theme: { label: { primary: '#000' } } })).toEqual([])
    expect(syncOptions(s, { theme: { label: { primary: '#000' } } }, { theme: { label: { primary: '#111' } } })).toEqual(['theme'])
  })
})

describe('面板点击调到实例方法', () => {
  it('<LayerList>：点一行让它当主角，点眼睛隐藏这一层', async () => {
    await render(
      <StrataCanvas data={DATA} create={create}>
        <LayerList />
      </StrataCanvas>,
    )
    const [s] = made
    const rows = container.querySelectorAll<HTMLButtonElement>('.kgs-layer-main')
    expect([...rows].map((b) => b.textContent)).toEqual(['Ontology9', 'Tables22'])
    await act(() => rows[1].click())
    expect(s.focusLayer).toHaveBeenCalledWith('table')
    const eyes = container.querySelectorAll<HTMLButtonElement>('.kgs-layer-eye')
    await act(() => eyes[0].click())
    expect(s.setLayerVisible).toHaveBeenCalledWith('onto', false)
  })
})
