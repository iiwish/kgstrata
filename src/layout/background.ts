// 主线程这一头：把 layoutStrata 交给 Web Worker 跑，页面不卡。引擎用（大图的 setData），不公开。
// worker 起不来（打包器没处理 new Worker(new URL(…))、CSP 不让、文件 404）就记下来，以后都在主线程算。
import type { LayoutOptions, Resolved, StrataLayout } from '../types.js'
import type { LayoutReply, LayoutRequest } from './worker.js'

/** 被新的一次布局顶掉、或者实例销毁了：这次的结果不要了（不是出错） */
export class LayoutCancelled extends Error {
  constructor() {
    super('layout cancelled')
    this.name = 'LayoutCancelled'
  }
}

/** 这个环境有没有 Web Worker（测试、服务端渲染里没有） */
export const hasWorker = () => typeof Worker === 'function'

interface Waiting {
  resolve: (layout: StrataLayout) => void
  reject: (err: unknown) => void
}

/** 只发布局读的那几项：标签、属性、样子都不用，少拷一点，也不会碰到拷不了的东西（属性里的函数） */
export function layoutInput(data: Resolved): Resolved {
  return {
    groups: data.groups.map((g) => ({ id: g.id, name: '', color: '', ...(g.grouping !== undefined ? { grouping: g.grouping } : {}) })),
    layers: data.layers.map((l) => ({
      id: l.id,
      name: '',
      ...(l.grouping !== undefined ? { grouping: l.grouping } : {}),
      nodes: l.nodes.map((n) => {
        const o: Resolved['layers'][number]['nodes'][number] = { id: n.id, label: '' }
        if (n.group !== undefined) o.group = n.group
        if (n.parent !== undefined) o.parent = n.parent
        if (n.importance !== undefined) o.importance = n.importance
        if (n.weight !== undefined) o.weight = n.weight
        return o
      }),
      edges: (l.edges ?? []).map((e) => ({ id: e.id, source: e.source, target: e.target })),
    })),
    links: data.links.map((k) => {
      const o: Resolved['links'][number] = { id: k.id, source: k.source, target: k.target }
      if (k.type !== undefined) o.type = k.type
      if (k.weight !== undefined) o.weight = k.weight
      if (k.primary) o.primary = true
      return o
    }),
  }
}

/** 一个后台的布局 worker：用到才起，cancel 时直接停掉（几秒的模拟不用算完），下次再起一个新的 */
export class BackgroundLayout {
  private worker: Worker | null = null
  private next = 0
  private readonly waiting = new Map<number, Waiting>()
  /** worker 起不来过：以后都不用它 */
  broken = false

  /** 能不能在后台算 */
  get available(): boolean {
    return !this.broken && hasWorker()
  }

  /** 在 worker 里算；worker 出了问题 reject（调用方改在主线程算），被 cancel 时 reject LayoutCancelled */
  run(data: Resolved, opts: LayoutOptions): Promise<StrataLayout> {
    return new Promise<StrataLayout>((resolve, reject) => {
      let w: Worker
      try {
        w = this.spawn()
      } catch (err) {
        this.broken = true
        return reject(err)
      }
      const id = ++this.next
      this.waiting.set(id, { resolve, reject })
      try {
        w.postMessage({ id, data: layoutInput(data), opts: { ...opts } } satisfies LayoutRequest)
      } catch (err) {
        this.waiting.delete(id)
        reject(err)
      }
    })
  }

  /** 不要正在算的了：停掉 worker，等着的都 reject LayoutCancelled */
  cancel() {
    this.worker?.terminate()
    this.worker = null
    this.fail(new LayoutCancelled())
  }

  private fail(err: unknown) {
    const all = [...this.waiting.values()]
    this.waiting.clear()
    for (const w of all) w.reject(err)
  }

  private spawn(): Worker {
    if (this.worker) return this.worker
    // 这个写法各家打包器都认（Vite、webpack 5、Rollup 加插件、Parcel、Next.js）：worker 单独打成一个文件
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'kgstrata-layout' })
    w.onmessage = (e: MessageEvent<LayoutReply>) => {
      const job = this.waiting.get(e.data.id)
      if (!job) return
      this.waiting.delete(e.data.id)
      if ('layout' in e.data) job.resolve(e.data.layout)
      else job.reject(new Error(e.data.error))
    }
    // 加载失败（404、CSP、语法错）也走这里：记下来，以后都在主线程算
    w.onerror = (e) => {
      e.preventDefault?.()
      this.broken = true
      this.worker?.terminate()
      this.worker = null
      this.fail(new Error(`layout worker failed: ${e.message || 'could not load'}`))
    }
    w.onmessageerror = () => this.fail(new Error('layout worker: message could not be read'))
    this.worker = w
    return w
  }
}
