import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { small } from './fixtures/small'
import { stress } from '../demo/src/data'
import { BackgroundLayout, LayoutCancelled, layoutInput } from '../src/layout/background'
import { layoutStrata } from '../src/layout'
import { normalize, project, resolve } from '../src/resolve'
import type { LayoutInfo } from '../src/engine'
import type { StrataData } from '../src/types'

// 大图的布局放到 Web Worker 里算。Node 里没有 Worker：换成一个假的，它在同一个线程里跑真正的 worker.ts
// （消息照样 structuredClone 一遍，和浏览器里过线程一样），时机由测试控制：flush() 才把排着的消息投出去。

/** worker.ts 挂在 self 上的那一头 */
const scope: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: unknown) => void } = { onmessage: null, postMessage: () => {} }

/** 排着还没投的消息 */
let queue: (() => void)[] = []
const flush = async () => {
  while (queue.length) queue.shift()!()
  // 让 then 链跑完
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

class FakeWorker {
  static made: FakeWorker[] = []
  /** 下一个起来的 worker 加载失败（像 404、CSP 不让） */
  static failNext = false
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null
  onmessageerror: (() => void) | null = null
  terminated = false
  readonly fails: boolean
  constructor(
    readonly url: URL,
    readonly opts: { type?: string; name?: string },
  ) {
    FakeWorker.made.push(this)
    this.fails = FakeWorker.failNext
    FakeWorker.failNext = false
  }
  postMessage(msg: unknown) {
    const data = structuredClone(msg)
    queue.push(() => {
      if (this.terminated) return
      if (this.fails) return this.onerror?.({ message: '', preventDefault() {} })
      scope.postMessage = (reply) => !this.terminated && this.onmessage?.({ data: structuredClone(reply) })
      scope.onmessage!({ data })
    })
  }
  terminate() {
    this.terminated = true
  }
}

beforeAll(async () => {
  vi.stubGlobal('self', scope)
  await import('../src/layout/worker')
  vi.unstubAllGlobals()
})

const collapsedOf = (d: StrataData) => project(normalize(d).data)

describe('layoutInput：只发布局要的', () => {
  it('布局结果和拿整份数据算的一模一样', () => {
    for (const d of [small(3), stress(120)]) {
      const r = collapsedOf(d)
      expect(layoutStrata(layoutInput(r), { radius: 30 })).toEqual(layoutStrata(r, { radius: 30 }))
    }
  })

  it('不带标签、属性：拷得过去（属性里有函数也行）', () => {
    const r = collapsedOf(small(3))
    r.layers[0].nodes[0].attrs = { f: (() => 1) as unknown as string }
    expect(() => structuredClone(r)).toThrow()
    const input = layoutInput(r)
    expect(() => structuredClone(input)).not.toThrow()
    expect(JSON.stringify(input)).not.toContain(r.layers[0].nodes[0].label)
  })
})

describe('BackgroundLayout', () => {
  beforeEach(() => {
    queue = []
    FakeWorker.made = []
    vi.stubGlobal('Worker', FakeWorker)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('大图的对齐、对应块和映射分类与同步布局完全相同', async () => {
    const bg = new BackgroundLayout()
    const input = small(2)
    for (let i = 0; i < 400; i++) {
      const id = 't' + i
      input.nodes.push({ id, layer: 'table', label: id })
      input.relations.push({ source: i % 2 ? 'c:order' : 'c:customer', target: id })
    }
    const data = collapsedOf(input)
    expect(data.links.length).toBeGreaterThanOrEqual(400)
    const task = bg.run(data, { radius: 95 })
    await flush()
    expect(await task).toEqual(layoutStrata(data, { radius: 95 }))
    bg.cancel()
  })

  it('在 worker 里算，结果和主线程的一样；worker 是 module 类型，地址指着 worker 文件', async () => {
    const bg = new BackgroundLayout()
    expect(bg.available).toBe(true)
    const r = collapsedOf(small(3))
    const p = bg.run(r, { radius: 30 })
    await flush()
    expect(await p).toEqual(layoutStrata(r, { radius: 30 }))
    expect(FakeWorker.made).toHaveLength(1)
    expect(FakeWorker.made[0].opts.type).toBe('module')
    expect(String(FakeWorker.made[0].url)).toMatch(/worker\.(ts|js)$/)
    // 第二次用同一个 worker
    const p2 = bg.run(r, {})
    await flush()
    await p2
    expect(FakeWorker.made).toHaveLength(1)
  })

  it('cancel：停掉 worker，等着的 reject LayoutCancelled；下次起一个新的', async () => {
    const bg = new BackgroundLayout()
    const p = bg.run(collapsedOf(small(3)), {})
    bg.cancel()
    await expect(p).rejects.toBeInstanceOf(LayoutCancelled)
    expect(FakeWorker.made[0].terminated).toBe(true)
    const p2 = bg.run(collapsedOf(small(2)), {})
    await flush()
    await expect(p2).resolves.toBeTruthy()
    expect(FakeWorker.made).toHaveLength(2)
  })

  it('worker 起不来：reject，以后不再用它', async () => {
    FakeWorker.failNext = true
    const bg = new BackgroundLayout()
    const p = bg.run(collapsedOf(small(3)), {})
    await flush()
    await expect(p).rejects.toThrow(/layout worker failed/)
    expect(bg.available).toBe(false)
  })

  it('没有 Worker（测试、服务端渲染）：不可用', () => {
    vi.stubGlobal('Worker', undefined)
    expect(new BackgroundLayout().available).toBe(false)
  })
})

// ─── 引擎：setData 在后台布局 ────────────────────────────────────────────────

const calls: { name: string; args: unknown[] }[] = []
const record =
  (name: string) =>
  (...args: unknown[]) =>
    void calls.push({ name, args })

vi.mock('../src/renderer/index.js', () => ({
  FLOAT: 0.45,
  StrataRenderer: class {
    gl = { domElement: { addEventListener() {}, removeEventListener() {}, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) } }
    rig = {
      idleRotate: true,
      fitAspect: 1,
      fitHeight: 1,
      controls: { addEventListener() {}, target: { x: 0, y: 0, z: 0 } },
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
    warmup = record('warmup')
    frame = record('render')
    setLayout = record('setLayout')
    setInset = record('setInset')
    resize() {}
    restore() {}
    dispose() {}
    goalY = () => 0
    goalScale = () => 1
    pick = () => -1
    setTheme = (t: unknown) => {
      this.theme = t
    }
  },
}))

const { Strata } = await import('../src/engine')
const host = {} as HTMLElement
type S = InstanceType<typeof Strata>
const baseLayoutOf = (s: S) => (s as unknown as { core: { expansion: { baseLayout: unknown } } }).core.expansion.baseLayout
const setBases = () => calls.filter((c) => c.name === 'setBase').length

describe('Strata.setData：大图在后台布局', () => {
  beforeEach(() => {
    calls.length = 0
    queue = []
    FakeWorker.made = []
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.stubGlobal('Worker', FakeWorker)
  })
  afterEach(() => vi.unstubAllGlobals())

  const watch = (s: S) => {
    const seen: LayoutInfo[] = []
    const order: string[] = []
    s.on('layout', (i) => {
      seen.push(i)
      order.push(`layout:${i.pending}`)
    })
    s.on('layers', () => order.push('layers'))
    return { seen, order }
  }

  it('预热后没有数据可画时休眠；Worker 结果和排队的视图只唤醒一次', async () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
    const s = new Strata(host, { layoutWorker: true, idleRotate: false })
    frames.shift()!(16)
    expect(frames).toHaveLength(0)
    s.setData(stress(300))
    s.setView({ selected: 'n1' })
    frames.shift()!(48)
    expect(frames).toHaveLength(0)
    expect(calls.filter((c) => c.name === 'warmup')).toHaveLength(1)
    await flush()
    expect(frames).toHaveLength(1)
    frames.shift()!(5000)
    expect(frames).toHaveLength(0)
    expect(s.selected).toBe('n1')
    expect(calls.filter((c) => c.name === 'render')).toHaveLength(1)
    s.dispose()
  })

  it('首个大图任务先发给 worker，等待期间预热一次，不发布 tick 或提前放开 ready', async () => {
    let tick!: FrameRequestCallback
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { tick = fn; return 1 })
    const s = new Strata(host, { layoutWorker: true })
    const event = vi.fn()
    s.on('tick', event)
    const data = stress(300)
    s.setData(data)
    const warmups = () => calls.filter((c) => c.name === 'warmup')
    expect(FakeWorker.made).toHaveLength(1)
    expect(warmups()).toHaveLength(0)
    const ready = vi.fn()
    void s.ready().then(ready)
    tick(16)
    tick(32)
    expect(warmups().map((c) => c.args)).toEqual([[data.nodes.length, data.relations.length]])
    expect(event).not.toHaveBeenCalled()
    expect(setBases()).toBe(0)
    expect(ready).not.toHaveBeenCalled()
    await flush()
    expect(ready).toHaveBeenCalledOnce()
    expect(setBases()).toBe(1)
    s.dispose()
  })

  it('替换、销毁和已有图的后台布局不预热过期任务', async () => {
    let tick!: FrameRequestCallback
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { tick = fn; return 1 })
    const s = new Strata(host, { layoutWorker: 0 })
    s.setData(stress(300))
    s.setData(small(2))
    tick(16)
    await flush()
    s.setData(stress(300))
    tick(32)
    expect(calls.some((c) => c.name === 'render')).toBe(true)
    s.dispose()
    const other = new Strata(host, { layoutWorker: true })
    other.setData(stress(300))
    other.dispose()
    tick(48)
    expect(calls.some((c) => c.name === 'warmup')).toBe(false)
  })

  it('setData 马上返回问题；算的时候什么都不换，算好了一步换上，再发 layout、放开 ready()', async () => {
    const s = new Strata(host, { layoutWorker: 0 })
    const { seen, order } = watch(s)
    const d = small(3)
    const issues = s.setData(d)
    expect(Array.isArray(issues)).toBe(true)
    expect(s.data).toBe(null)
    expect(s.layers).toEqual([])
    expect(s.layoutInfo).toMatchObject({ pending: true, worker: true, ms: 0 })
    expect(setBases()).toBe(0)
    let ready = false
    void s.ready().then(() => (ready = true))
    await Promise.resolve()
    expect(ready).toBe(false)

    await flush()
    expect(ready).toBe(true)
    expect(s.data).toBe(d)
    expect(setBases()).toBe(1)
    expect(s.layoutInfo).toMatchObject({ pending: false, worker: true })
    expect(s.layoutInfo!.nodes).toBe(collapsedOf(d).layers.reduce((n, l) => n + l.nodes.length, 0))
    expect(order).toEqual(['layout:true', 'layers', 'layout:false'])
    expect(seen[1].ms).toBeGreaterThanOrEqual(0)
    // 和主线程算的一样
    const r = collapsedOf(d)
    expect(baseLayoutOf(s)).toEqual(layoutStrata(r, { radius: 26 }))
    s.dispose()
  })

  it('后台替换数据时搜索、详情和定位暂停，ready 后索引指向新图', async () => {
    const s = new Strata(host, { layoutWorker: 0 })
    s.setData(small(3))
    await flush()
    expect(s.searchNodes('成交额')[0].id).toBe('m:gmv')
    s.select('m:gmv')
    expect(s.nodeDetails()?.id).toBe('m:gmv')
    s.setData(small(2))
    expect(s.nodeDetails()).toBeNull()
    expect(s.nodeDetails('c:order')).toBeNull()
    expect(s.findPath('c:order')).toBeNull()
    expect(s.focusNeighborhood(1)).toBeNull()
    expect(s.searchNodes('成交额')).toEqual([])
    expect(s.locateNode('m:gmv')).toBeNull()
    await flush()
    expect(s.searchNodes('成交额')).toEqual([])
    expect(s.searchNodes('订单')[0].id).toBe('c:order')
    expect(s.nodeDetails('c:order')?.relations).toHaveLength(3)
    s.dispose()
  })

  it('新的 setData 顶掉还在算的：停掉旧 worker，只画最后那份；ready() 等到它', async () => {
    const s = new Strata(host, { layoutWorker: 0 })
    const { order } = watch(s)
    s.setData(small(2))
    const waiting = s.ready()
    const last = small(3)
    s.setData(last)
    expect(FakeWorker.made[0].terminated).toBe(true)
    await flush()
    await waiting
    expect(s.data).toBe(last)
    expect(setBases()).toBe(1)
    expect(order.filter((o) => o === 'layout:false')).toHaveLength(1)
    s.dispose()
  })

  it('还在算时来了小图（同步画）：后台那次作废', async () => {
    const s = new Strata(host, { layoutWorker: 50 })
    s.setData(stress(60))
    expect(s.layoutInfo!.pending).toBe(true)
    const tiny = small(2)
    s.setData(tiny)
    expect(s.layoutInfo).toMatchObject({ pending: false, worker: false })
    expect(s.data).toBe(tiny)
    await flush()
    expect(s.data).toBe(tiny)
    expect(setBases()).toBe(1)
    s.dispose()
  })

  it('worker 起不来：改在主线程算，照样画上（worker: false）；以后都同步', async () => {
    FakeWorker.failNext = true
    const s = new Strata(host, { layoutWorker: 0 })
    const { seen } = watch(s)
    const d = small(3)
    s.setData(d)
    await flush()
    await s.ready()
    expect(s.data).toBe(d)
    expect(seen.at(-1)).toMatchObject({ pending: false, worker: false })
    s.setData(small(2))
    expect(s.layoutInfo).toMatchObject({ pending: false, worker: false })
    expect(FakeWorker.made).toHaveLength(1)
    s.dispose()
  })

  it('缺省不用 worker：再大的图也和 0.3 一样，setData 返回前就画上了', async () => {
    const s = new Strata(host)
    const { seen } = watch(s)
    const d = stress(300)
    s.setData(d)
    expect(calls.filter((c) => ['warmup', 'setBase'].includes(c.name)).map((c) => c.name)).toEqual(['warmup', 'setBase'])
    expect(seen).toEqual([expect.objectContaining({ pending: false, worker: false })])
    expect(s.data).toBe(d)
    expect(setBases()).toBe(1)
    expect(FakeWorker.made).toHaveLength(0)
    await expect(s.ready()).resolves.toBeUndefined()
    s.dispose()
  })

  it('layoutWorker: true：300 个顶层节点起才用 worker；数字是自己定的门槛', () => {
    const on = new Strata(host, { layoutWorker: true })
    on.setData(small(3))
    expect(on.layoutInfo).toMatchObject({ pending: false, worker: false })
    on.setData(stress(300))
    expect(on.layoutInfo!.pending).toBe(true)
    on.dispose()
    const custom = new Strata(host, { layoutWorker: 10 })
    custom.setData(small(3))
    expect(custom.layoutInfo!.pending).toBe(true)
    custom.dispose()
  })

  it('算的时候调的 setView 等新数据画上再恢复（几次合在一起）；不在算时照旧马上生效', async () => {
    const s = new Strata(host, { layoutWorker: 0 })
    s.setData(small(3))
    s.setView({ selected: 'c:order' })
    s.setView({ spread: 1.7 })
    expect(s.selected).toBe(null)
    await flush()
    expect(s.selected).toBe('c:order')
    expect(s.spread).toBe(1.7)
    s.setView({ selected: null })
    expect(s.selected).toBe(null)
    s.dispose()
  })

  it('布局失败：前一张图留着，发一条 pending: false 带 error 的 layout，ready() 放开', async () => {
    const s = new Strata(host, { layoutWorker: 0 })
    const first = small(2)
    s.setData(first)
    await flush()
    const { seen } = watch(s)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    // worker 起不来，主线程上的备用也失败
    FakeWorker.failNext = true
    ;(s as unknown as { background: { broken: boolean; worker: unknown } }).background.worker = null
    const strata = await import('../src/layout/strata')
    const spy = vi.spyOn(strata, 'layoutStrata').mockImplementation(() => {
      throw new Error('boom')
    })
    s.setData(small(3))
    const waiting = s.ready()
    await flush()
    await waiting
    spy.mockRestore()
    err.mockRestore()
    expect(s.data).toBe(first)
    expect(seen.at(-1)).toMatchObject({ pending: false, error: 'boom' })
    expect(s.layoutInfo).toMatchObject({ pending: false, error: 'boom' })
    s.dispose()
  })

  it('worker 失败时实例已经销毁：不在主线程补算', async () => {
    FakeWorker.failNext = true
    const s = new Strata(host, { layoutWorker: 0 })
    s.setData(small(3))
    const strata = await import('../src/layout/strata')
    const spy = vi.spyOn(strata, 'layoutStrata')
    // 失败的消息排在队里，先销毁再投出去
    ;(s as unknown as { core: { disposed: boolean } }).core.disposed = true
    await flush()
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('layoutWorker: false、没有 Worker、注入的布局：都同步', () => {
    const off = new Strata(host, { layoutWorker: false })
    off.setData(stress(300))
    expect(off.layoutInfo).toMatchObject({ pending: false, worker: false })
    off.dispose()

    const given = layoutStrata(collapsedOf(small(3)), { radius: 26 })
    const injected = new Strata(host, { layoutWorker: 0, layout: () => given })
    injected.setData(small(3))
    expect(injected.layoutInfo).toMatchObject({ pending: false, worker: false })
    expect(baseLayoutOf(injected)).toBe(given)
    injected.dispose()

    vi.stubGlobal('Worker', undefined)
    const none = new Strata(host, { layoutWorker: 0 })
    none.setData(small(3))
    expect(none.layoutInfo).toMatchObject({ pending: false, worker: false })
    none.dispose()
  })

  it('算的时候换了主题：换上时组的颜色按新色板', async () => {
    const s = new Strata(host, { layoutWorker: 0 })
    s.setData(small(3))
    s.setTheme({ palette: ['#123456'] })
    await flush()
    const groups = (s as unknown as { core: { model: { data: { groups: { color: string }[] } } } }).core.model.data.groups
    expect(groups.map((g) => g.color)).toContain('#123456')
    s.dispose()
  })

  it('算的时候换了语言：换上时按语言给的名字是新语言的；前一张图的名字也跟着换', async () => {
    const bilingual = () => {
      const d = small(3)
      d.layers[0].name = { en: 'Metrics', 'zh-CN': '指标' }
      d.nodes.find((n) => n.id === 'c:order')!.label = { en: 'Order', 'zh-CN': '订单' }
      return d
    }
    const s = new Strata(host, { layoutWorker: 0 })
    s.setData(bilingual())
    await flush()
    const model = () => (s as unknown as { core: { model: { data: { layers: { name: string; nodes: { id: string; label: string }[] }[] } } } }).core.model
    expect(model().data.layers[0].name).toBe('Metrics')
    // 第二份数据还在后台算：这时换语言，画着的那张先换名字，算好换上的那张也是新语言的
    s.setData(bilingual())
    expect(s.layoutInfo?.pending).toBe(true)
    s.setLocale('zh-CN')
    expect(model().data.layers[0].name).toBe('指标')
    await flush()
    expect(s.layoutInfo?.pending).toBe(false)
    expect(model().data.layers[0].name).toBe('指标')
    expect(model().data.layers.flatMap((l) => l.nodes).find((n) => n.id === 'c:order')!.label).toBe('订单')
    expect(s.layers[0].name).toBe('指标')
    s.dispose()
  })

  it('算的时候换了着色的分组：画着的那张先换颜色，算好换上的那张也按新的分组；换语言后组名是新语言的', async () => {
    const twoGroupings = () => {
      const d = small(3)
      d.groupings!.push({ id: 'status', name: { en: 'Status', 'zh-CN': '状态' }, groups: [{ id: 'live', name: { en: 'Live', 'zh-CN': '在用' } }, { id: 'retired', name: { en: 'Retired', 'zh-CN': '停用' } }] })
      for (const n of d.nodes) if (n.layer === 'table' && !n.parent) n.groups = { ...n.groups, status: n.id === 'tbl:orders' ? 'retired' : 'live' }
      return d
    }
    type Inner = { core: { model: { base: { nodes: { id: string; group: number }[] }; data: { groups: { id: string; name: string }[] } } } }
    const groupOf = (id: string) => {
      const m = (s as unknown as Inner).core.model
      const g = m.base.nodes.find((n) => n.id === id)!.group
      return g >= 0 ? m.data.groups[g] : null
    }
    const s = new Strata(host, { layoutWorker: 0 })
    s.setData(twoGroupings())
    await flush()
    s.setData(twoGroupings())
    expect(s.layoutInfo?.pending).toBe(true)
    s.setColorBy({ table: 'status' })
    expect(groupOf('tbl:orders')?.id).toBe('status/retired')
    await flush()
    expect(s.layoutInfo?.pending).toBe(false)
    expect(s.colorBy).toEqual({ metric: 'domain', onto: 'domain', table: 'status' })
    expect(groupOf('tbl:orders')?.id).toBe('status/retired')
    expect(groupOf('tbl:orders')?.name).toBe('Retired')
    // 换语言：重新整理以后着色的分组还在，组名按新语言
    s.setLocale('zh-CN')
    expect(s.colorBy.table).toBe('status')
    expect(groupOf('tbl:orders')).toMatchObject({ id: 'status/retired', name: '停用' })
    expect(groupOf('tbl:customers')).toMatchObject({ id: 'status/live', name: '在用' })
    s.dispose()
  })

  it('文档里缓存布局的写法（resolve + layoutStrata，半径按最大的层算）和引擎自己算的一样', () => {
    const d = stress(400)
    const s = new Strata(host, { layoutWorker: false })
    s.setData(d)
    const { resolved } = resolve(d)
    const most = Math.max(...resolved.layers.map((l) => l.nodes.length))
    expect(layoutStrata(resolved, { radius: 26 * Math.max(1, Math.sqrt(most / 110)) })).toEqual(baseLayoutOf(s))
    s.dispose()
  })

  it('dispose：停掉 worker，ready() 放开', async () => {
    const s = new Strata(host, { layoutWorker: 0 })
    s.setData(small(3))
    const waiting = s.ready()
    s.dispose()
    await waiting
    expect(FakeWorker.made[0].terminated).toBe(true)
    await flush()
    expect(setBases()).toBe(0)
  })
})
