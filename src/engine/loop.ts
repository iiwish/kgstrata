// 每帧的循环：排下一帧、算 dt、画布尺寸变了重新取景、走插件宿主的管线、交给渲染器画。
// WebGL 上下文丢了就停下，还回来再接上。画布不在视口里（滚出去了、容器 display:none）也停下，回来再接上：
// 停着时 API 照样改状态，回来的第一帧按最新的状态画。没有 IntersectionObserver 的环境一直跑。

import { emit, type Core } from './core.js'
import type { PluginHost } from './plugins.js'
import { camera } from './shots.js'

export class FrameLoop {
  private raf = 0
  private last = 0
  private aspect = 0
  private fitHeight = 1
  /** WebGL 上下文丢了：循环停着，等它还回来 */
  private lost = false
  /** 画布和视口相交（没有 IntersectionObserver 时一直当它看得见） */
  private visible = true
  private readonly observer: IntersectionObserver | null = null

  constructor(
    private readonly c: Core,
    private readonly host: PluginHost,
  ) {
    const el = c.renderer.gl.domElement
    el.addEventListener('webglcontextlost', this.onLost)
    el.addEventListener('webglcontextrestored', this.onRestored)
    if (typeof IntersectionObserver === 'function') {
      this.observer = new IntersectionObserver(this.onIntersect)
      this.observer.observe(el)
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  /** 循环停着吗（销毁了、上下文丢了、画布看不见） */
  get paused(): boolean {
    return this.c.disposed || this.lost || !this.visible
  }

  /** 从停着接上：dt 从缺省算起，不会把停着的那段时间一下补上 */
  private resume() {
    cancelAnimationFrame(this.raf)
    this.last = 0
    this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    const c = this.c
    // 销毁了、上下文丢了、看不见了：不再排下一帧（onRestored / onIntersect 重新起）
    if (this.paused) return
    this.raf = requestAnimationFrame(this.tick)
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016
    this.last = now
    c.renderer.resize()
    // 取景的宽高比、没被挡住的高度比例变了（画布尺寸、setInset）：还停在总览就重新取景
    const { fitAspect, fitHeight } = c.renderer.rig
    if (Math.abs(fitAspect - this.aspect) > 1e-3 || Math.abs(fitHeight - this.fitHeight) > 1e-3) {
      this.aspect = fitAspect
      this.fitHeight = fitHeight
      if (c.autoFrame) camera(c, 'overview', 0)
    }
    c.time += dt
    const looks = this.host.frame(dt)
    if (!looks) return
    c.looks = looks
    c.renderer.frame(looks, dt, c.time)
    emit(c, 'tick', c.time)
  }

  /** 画布进出视口：出去了停掉循环，回来了接上（上下文丢着时等 onRestored） */
  private onIntersect = (entries: IntersectionObserverEntry[]) => {
    const entry = entries[entries.length - 1]
    if (!entry || entry.isIntersecting === this.visible) return
    this.visible = entry.isIntersecting
    if (!this.visible) cancelAnimationFrame(this.raf)
    else if (!this.paused) this.resume()
  }

  /** 上下文丢了：停掉循环，告诉外面。three.js 自己会 preventDefault，浏览器才会还回来 */
  private onLost = (e: Event) => {
    e.preventDefault()
    if (this.c.disposed || this.lost) return
    this.lost = true
    cancelAnimationFrame(this.raf)
    emit(this.c, 'contextlost', null)
  }

  /** 上下文还回来了：渲染器补上 three.js 不管的那几样，循环从头接上（这一帧的 dt 按缺省算，不会一下跳很远） */
  private onRestored = () => {
    if (this.c.disposed || !this.lost) return
    this.lost = false
    this.c.renderer.restore()
    // 看不见时先不起，等画布回到视口
    if (this.visible) this.resume()
    emit(this.c, 'contextrestored', null)
  }

  /** 停下，摘掉监听：渲染器销毁时会主动丢掉上下文，先摘掉就不会发 contextlost */
  stop() {
    cancelAnimationFrame(this.raf)
    this.observer?.disconnect()
    const el = this.c.renderer.gl.domElement
    el.removeEventListener('webglcontextlost', this.onLost)
    el.removeEventListener('webglcontextrestored', this.onRestored)
  }
}
