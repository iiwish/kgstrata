// 静止时不排帧。状态变化、镜头、容器尺寸和插件都走同一个唤醒入口；
// 不可见或上下文丢失时只改状态，恢复后按最新状态画。

import { emit, type Core } from './core.js'
import { frameExploration } from './explore.js'
import type { PluginHost } from './plugins.js'
import { camera, isAutoShot } from './shots.js'

export class FrameLoop {
  /** 仅首张大图的后台布局期间有效，换图、布局结束或销毁即作废。 */
  pendingWarmup: { nodes: number; edges: number } | null = null
  private raf: number | null = null
  private timer?: ReturnType<typeof setTimeout>
  private last = 0
  private aspect = 0
  private fitHeight = 1
  /** WebGL 上下文丢了：循环停着，等它还回来 */
  private lost = false
  /** 画布和视口相交（没有 IntersectionObserver 时一直当它看得见） */
  private visible = true
  private readonly observer: IntersectionObserver | null = null
  private readonly size?: ResizeObserver
  private pixel?: MediaQueryList

  constructor(
    private readonly c: Core,
    private readonly host: PluginHost,
    container: HTMLElement,
  ) {
    const el = c.renderer.gl.domElement
    el.addEventListener('webglcontextlost', this.onLost)
    el.addEventListener('webglcontextrestored', this.onRestored)
    if (typeof IntersectionObserver === 'function') {
      this.observer = new IntersectionObserver(this.onIntersect)
      this.observer.observe(el)
    }
    if (typeof ResizeObserver === 'function') {
      this.size = new ResizeObserver(this.request)
      this.size.observe(container)
    }
    globalThis.addEventListener?.('resize', this.request)
    c.renderer.rig.controls.addEventListener('change', this.request)
    this.watchPixel()
  }

  /** 循环停着吗（销毁了、上下文丢了、画布看不见） */
  get paused(): boolean {
    return this.c.disposed || this.lost || !this.visible
  }

  private watchPixel = () => {
    this.pixel = globalThis.matchMedia?.(`(resolution: ${globalThis.devicePixelRatio}dppx)`)
    this.pixel?.addEventListener?.('change', this.watchPixel, { once: true })
    this.request()
  }

  request = () => {
    if (this.paused || this.raf !== null) return
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  private cancel() {
    if (this.raf !== null) cancelAnimationFrame(this.raf)
    clearTimeout(this.timer)
    this.raf = null
    this.last = 0
  }

  private tick = (now: number) => {
    const c = this.c
    this.raf = null
    if (this.paused) return
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016
    this.last = now
    c.renderer.resize()
    if (this.pendingWarmup) {
      const { nodes, edges } = this.pendingWarmup
      this.pendingWarmup = null
      c.renderer.warmup(nodes, edges)
    }
    // 转屏、面板开合：只调整自动机位，不抢用户或插件摆好的镜头。
    const { fitAspect, fitHeight } = c.renderer.rig
    if (Math.abs(fitAspect - this.aspect) > 1e-3 || Math.abs(fitHeight - this.fitHeight) > 1e-3) {
      this.aspect = fitAspect
      this.fitHeight = fitHeight
      if (isAutoShot(c.framing) && (c.model || c.active)) camera(c, c.framing, 0)
      else if (c.framing === 'plugin' && c.state.scope) frameExploration(c, 0)
    }
    c.time += dt
    const looks = this.host.frame(dt)
    if (looks) {
      c.looks = looks
      const moving = c.renderer.frame(looks, dt, c.time)
      emit(c, 'tick', c.time)
      c.passive.emit('tick', c.time)
      if (moving || c.events.has('tick')) this.request()
    }
    if (this.paused) return
    if (this.host.needsFrame()) this.request()
    if (this.raf !== null) return
    // 轨道交互后的等待期只留一个定时器。静止时间不计入下一次动画。
    const rig = c.renderer.rig
    if (looks && !looks.flat && rig.idleRotate) {
      const delay = rig.rotateDelay
      if (!delay) return this.request()
      this.timer = setTimeout(this.request, delay)
    }
    this.last = 0
  }

  /** 画布进出视口：出去了停掉循环，回来了接上（上下文丢着时等 onRestored） */
  private onIntersect = (entries: IntersectionObserverEntry[]) => {
    const entry = entries[entries.length - 1]
    if (!entry || entry.isIntersecting === this.visible) return
    this.visible = entry.isIntersecting
    if (!this.visible) this.cancel()
    else this.request()
  }

  /** 上下文丢了：停掉循环，告诉外面。three.js 自己会 preventDefault，浏览器才会还回来 */
  private onLost = (e: Event) => {
    e.preventDefault()
    if (this.c.disposed || this.lost) return
    this.lost = true
    this.cancel()
    emit(this.c, 'contextlost', null)
  }

  /** 上下文还回来了：渲染器补上 three.js 不管的那几样，循环从头接上（这一帧的 dt 按缺省算，不会一下跳很远） */
  private onRestored = () => {
    if (this.c.disposed || !this.lost) return
    this.lost = false
    this.c.renderer.restore()
    emit(this.c, 'contextrestored', null)
  }

  /** 停下，摘掉监听：渲染器销毁时会主动丢掉上下文，先摘掉就不会发 contextlost */
  stop() {
    this.pendingWarmup = null
    this.cancel()
    this.observer?.disconnect()
    this.size?.disconnect()
    globalThis.removeEventListener?.('resize', this.request)
    this.pixel?.removeEventListener?.('change', this.watchPixel)
    this.c.renderer.rig.controls.removeEventListener?.('change', this.request)
    const el = this.c.renderer.gl.domElement
    el.removeEventListener('webglcontextlost', this.onLost)
    el.removeEventListener('webglcontextrestored', this.onRestored)
  }
}
