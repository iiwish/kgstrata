// 引擎内部各块共用的那一份状态。只在 src/engine/ 里流转：Strata 的公开方法、插件的 ctx 都是包在它外面的一层，
// 使用者和插件都拿不到它。各块（主次、隐藏层、展开、取景、指针、视图状态、插件宿主）读写的是它的不同的几项。

import type { PathOverlay } from '../comparison.js'
import type { Locale, MessageOverrides } from '../locale.js'
import type { Model } from '../model.js'
import type { Emitter, StrataEvents, StrataMode } from '../plugin.js'
import type { StrataRenderer } from '../renderer/index.js'
import type { Styler, StyleState } from '../styler.js'
import type { Theme } from '../theme.js'
import type { LabelOptions, Looks } from '../types.js'
import type { Expansion } from './expansion.js'
import type { NodeExploration } from './explore.js'
import type { SubgraphSession } from './subgraph.js'
import type { HeroState } from './hero.js'
import type { HiddenLayers } from './layers.js'
import type { OverlapInfo, StrataOptions } from './types.js'

/** 正在接管的模式，和它是哪个插件的 */
export interface Active {
  mode: StrataMode
  owner: string
}

export interface Core {
  invalidate(): void
  readonly renderer: StrataRenderer
  readonly events: Emitter<StrataEvents>
  readonly passive: Emitter<StrataEvents>
  readonly options: StrataOptions
  readonly hidden: HiddenLayers
  readonly expansion: Expansion
  readonly reducedMotion: boolean
  /** 核心的样式状态：悬停、选中、聚焦、主次的比例、穿透线……每帧交给 styler */
  state: StyleState
  /** 全景的模型；setData 之前是 null。有模式接管时它不变 */
  model: Model | null
  styler: Styler | null
  /** 正在接管的模式；null = 核心自己画全景 */
  active: Active | null
  /** 接管的模式里指着的节点（模式自己的下标） */
  modeHover: number
  hero: HeroState
  /** 主角是不是跟着你在问的东西走 */
  follow: boolean
  secondaryScale: number
  spread: number
  /** 正在叠看：层距收到了几乎为零 */
  overlay: boolean
  /** 只有自动机位随画幅变化重新取景；插件交还镜头时从 plugin 回到总览。 */
  framing: 'overview' | 'top' | 'plugin' | 'manual'
  time: number
  /** 上一帧画的样子：指针拾取按它 */
  looks: Looks | null
  /** 点击命中多个节点时，等待宿主选定。 */
  overlap?: OverlapInfo
  exploration?: { result: NodeExploration; routes: number[][]; overlay?: PathOverlay; restore: (duration: number) => void }
  subgraph?: SubgraphSession
  disposed: boolean
  locale: Locale
  messages: MessageOverrides
  theme: Theme
  /** 哪些名字出（StrataOptions.labels / setLabels），拷过的 */
  labels: LabelOptions
  /** 按哪个分组着色：层的 id → 分组 id（StrataOptions.colorBy / setColorBy），拷过的。没写的层按自己的分组 */
  colorBy: Record<string, string>
  /** 全景落后于展开状态：展开、收起被插件接手了（模式在画），全景没重建。交还时补上 */
  stale: boolean
}

/** 现在画的模型：有模式接管时是模式的 */
export const currentOf = (c: Core): Model | null => c.active?.mode.model ?? c.model

/** 现在画的那张图的层 */
export const layersOf = (c: Core) => currentOf(c)?.data.layers ?? []

/** 现在画的那张图里隐藏的层（下标） */
export const hiddenOf = (c: Core): Set<number> => c.hidden.indexes(layersOf(c))

/** 层的 id 在现在画的那张图里的下标；没有是 -1 */
export const layerIndex = (c: Core, id: string | null | undefined): number => (id == null ? -1 : layersOf(c).findIndex((l) => l.id === id))

/** 节点现在在全景里的下标；收在父节点里的算在父节点头上。没有就是 -1 */
export function indexOf(c: Core, id: string | null | undefined, m: Model | null = c.model): number {
  if (!id || !m) return -1
  return m.index.get(id) ?? m.index.get(m.data.folded?.[id] ?? '') ?? -1
}

export function dismissOverlap(c: Core) {
  if (!c.overlap) return
  c.overlap = undefined
  c.renderer.preview = null
  c.events.emit('overlap', null)
}

export function emit<K extends keyof StrataEvents>(c: Core, event: K, v: StrataEvents[K]) {
  if (c.overlap && event !== 'tick' && event !== 'hover' && event !== 'overlap') dismissOverlap(c)
  if (event !== 'tick') c.invalidate()
  c.events.emit(event, v)
}

export function on<K extends keyof StrataEvents>(c: Core, event: K, cb: (v: StrataEvents[K]) => void, opts?: { passive?: boolean }) {
  if (event === 'tick' && opts?.passive) return c.passive.on(event, cb)
  if (event === 'tick') c.invalidate()
  const off = c.events.on(event, cb)
  if (event !== 'overlap') return off
  return () => {
    off()
    if (!c.events.has('overlap')) dismissOverlap(c)
  }
}
