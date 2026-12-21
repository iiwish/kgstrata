// kgstrata 的核心 Strata。它只做编排：各块的事在旁边的文件里——
//   hero.ts 主次的状态机（纯的）  layers.ts 隐藏层和每层摆在哪  expansion.ts 数据到模型、节点的展开
//   shots.ts 镜头取景  pointer.ts 指针  view.ts 视图状态  plugins.ts 插件宿主和每帧的管线
// 它们共用的那份状态在 core.ts，只在这个目录里流转。

import { DEFAULT_LOCALE, message, type Locale, type MessageKey, type MessageOverrides } from '../locale.js'
import { Emitter, type StrataEvents, type StrataPlugin } from '../plugin.js'
import { StrataRenderer } from '../renderer/index.js'
import { BackgroundLayout, LayoutCancelled } from '../layout/background.js'
import { layoutStrata } from '../layout/index.js'
import { hasLocalizedText, isFatal, normalize, project } from '../resolve.js'
import { createTheme, type DeepPartial, type Theme } from '../theme.js'
import { colorGroupings } from '../model.js'
import { Styler } from '../styler.js'
import type { DataIssue, LabelOptions, Normalized, Resolved, StrataData, StrataLayout } from '../types.js'
import { dismissOverlap, emit, hiddenOf, indexOf, layerIndex, layersOf, on, type Core } from './core.js'
import { isPathBookmark, preparePath, savePath, type PathBookmark } from './bookmark.js'
import { explorationImage } from './exploration-image.js'
import { nodeDetails, type NodeDetails } from './details.js'
import { clearExploration, explore, frameExploration, selectPath, type ExplorationFilter, type NodeExploration } from './explore.js'
import { Expansion, injectedLayout, LAYOUT_WORKER_MIN, layoutDefaults, nodeCount, normalizeOptions, rebuildModel, wantsWorker } from './expansion.js'
import { adoptMix, heroOnLoad, NO_HERO, yieldHero } from './hero.js'
import { followTo, heroNow, heroTo, mixTo, switchTo } from './hero-actions.js'
import { arrange, HiddenLayers, layerInfos } from './layers.js'
import { PluginHost } from './plugins.js'
import { hoverAt, nodeInfo, pickWithOverlap, Pointer } from './pointer.js'
import { FrameLoop } from './loop.js'
import { camera, rememberCamera, worldPoints } from './shots.js'
import { locatePath, searchNodes, type NodeMatch, type NodeSearchOptions } from './search.js'
import { editSubgraph, saveSubgraph, startSubgraph, updateSubgraph, prepareSubgraph, type Subgraph, type SubgraphBookmark, type SubgraphEdit, type SubgraphImageOptions } from './subgraph.js'
import { beginNodeDrag } from './subgraph-drag.js'
import type { HeroInfo, Inset, LayerInfo, LayoutInfo, PointerPosition, SelectSource, ShotName, ShotOptions, StrataOptions, StrataView } from './types.js'
import { applyView, colorByOf, focusOf, groupOf, readView, selectedOf, viewTargetOf, type ViewTarget } from './view.js'

export type { HeroInfo, HoverInfo, Inset, LayerInfo, LayoutInfo, LayoutProvider, NodeInfo, OverlapInfo, PointerPosition, SelectInfo, SelectSource, ShotName, ShotOptions, StrataOptions, StrataView } from './types.js'

// kgstrata 的核心：数据 → 布局 → 样式 → 渲染。管主次、隐藏层、节点的展开、悬停和选中、镜头、事件。
// 路径回放、看变化这些是插件（strata.use），核心不认识它们；每帧的管线见 plugin.ts。
/**
 * A layered 3D view: data → layout → style → render. Handles the hero, hidden layers, expanding,
 * hover and selection, the camera and events. Path replay and version comparison are plugins (`use`).
 */
export class Strata {
  // 渲染器不公开：插件用 ctx.renderer（类型在 kgstrata/internals）
  private readonly renderer: StrataRenderer
  private readonly core: Core
  private readonly plugins: PluginHost
  private readonly pointer: Pointer
  // 调用方给的原始数据
  private source: StrataData | null = null
  private readonly loop: FrameLoop
  // setView 按顺序调的那些动作（见 view.ts）
  private readonly viewTarget: ViewTarget
  // 后台布局：第几次 setData（新的顶掉旧的）、是不是还在算、等着 ready() 的
  private readonly background = new BackgroundLayout()
  private job = 0
  private pending = false
  private lastLayout: LayoutInfo | null = null
  // 后台布局算的时候调的 setView，换上新数据后再恢复
  private queuedView: Partial<StrataView> | null = null
  private waiters: (() => void)[] = []
  // 面板挡住的四边（setInset）
  private _inset: Required<Inset> = { top: 0, right: 0, bottom: 0, left: 0 }
  // 调用方要不要闲置旋转（StrataOptions.idleRotate / setIdleRotate）；减少动态时一律不转
  private _idleRotate: boolean
  /** `prefers-reduced-motion: reduce` at creation: no idle rotation, path replay jumps to the end. */
  readonly reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  /**
   * Creates the WebGL canvas inside `container` and starts the loop. Nothing is drawn until `setData`.
   * Throws `StrataError` (`code: 'webgl-unavailable'`) when no WebGL context can be created; nothing is attached then.
   */
  constructor(container: HTMLElement, options: StrataOptions = {}) {
    const locale = options.locale ?? DEFAULT_LOCALE
    const theme = createTheme(options.theme)
    this.renderer = new StrataRenderer(container, { theme, locale })
    const c: Core = (this.core = {
      invalidate: () => this.loop.request(),
      renderer: this.renderer,
      events: new Emitter<StrataEvents>(),
      passive: new Emitter<StrataEvents>(),
      options,
      hidden: new HiddenLayers(options.hidden),
      expansion: new Expansion(options.expanded, options.childLimit),
      reducedMotion: this.reducedMotion,
      state: { hover: -1, selected: -1, focusLayer: null, stage: null, spot: null, group: -1, time: 0 },
      model: null,
      styler: null,
      active: null,
      modeHover: -1,
      hero: NO_HERO,
      follow: !!options.follow,
      secondaryScale: options.secondaryScale !== undefined ? Math.min(1, Math.max(0.2, options.secondaryScale)) : 0.56,
      spread: 1,
      overlay: false,
      framing: 'overview',
      time: 0,
      looks: null,
      disposed: false,
      locale,
      messages: { ...options.messages },
      theme,
      labels: copyLabels(options.labels),
      colorBy: copyColorBy(options.colorBy),
      stale: false,
    })
    this.renderer.labelLimit = labelLimitOf(c.labels)
    this.renderer.labelMaxWidth = labelWidthOf(c.labels)
    this.plugins = new PluginHost(c, { select: (id) => this.select(id), followTo: (l, r) => followTo(c, l, r), text: (k, v) => this.text(k, v), data: () => this.source })
    const el = this.renderer.gl.domElement
    this.pointer = new Pointer(el, (x, y, l, touch) => this.renderer.pick(x, y, l, touch), () => c.looks, {
      hover: (i) => { if (!c.overlap) hoverAt(c, i, this.pointer) },
      drag: (at, touch, looks) => beginNodeDrag(c, at, touch, looks),
      click: (i, touch) => pickWithOverlap(c, i, touch, this.pointer, (index, at) => this.click(index, at)),
      double: (i) => {
        if (c.overlap || c.subgraph) return
        const info = nodeInfo(c, i, !!c.active)
        if (info.expanded) this.expand(info.id, false)
        else if (info.folds > 0) this.expand(info.id, true)
      },
    })
    this._idleRotate = options.idleRotate ?? true
    this.renderer.rig.idleRotate = this._idleRotate && !this.reducedMotion
    this.renderer.rig.controls.addEventListener('start', () => {
      dismissOverlap(c)
      c.framing = 'manual'
      c.invalidate()
    })
    this.loop = new FrameLoop(c, this.plugins, container)
    this.viewTarget = viewTargetOf(c, this, this.plugins.views, (id) => this.selectIndex(indexOf(c, id), 'api', false))
  }

  /** The instance's current language (`StrataOptions.locale`, default `'en'`; `setLocale` changes it). */
  get locale(): Locale {
    return this.core.locale
  }

  /** The instance's resolved theme: the options applied on top of `DARK` (`setTheme` changes it). One per instance. */
  get theme(): Theme {
    return this.core.theme
  }

  /** Per-instance text overrides (`StrataOptions.messages`; `setLocale` can replace them). */
  get messages(): Readonly<MessageOverrides> {
    return this.core.messages
  }

  /** One text in the instance's language, with its overrides (the React panels use it too). */
  text(key: MessageKey, vars?: Record<string, string | number>): string {
    return message(this.core.locale, key, vars, this.core.messages)
  }

  /**
   * Switches the language; with `messages`, also replaces the text overrides (otherwise they are kept).
   * Later issue messages, errors, tooltip nouns and React panels follow. Names given per language
   * (`LocalizedText`: node labels, layer, group and relation names) are resolved again and redrawn;
   * layout, selection, hidden layers, expanded nodes and camera do not change. When there are such
   * names, plugins get `onChange('model')`, and after `locale` the core emits `layers`, then `hover` and
   * `select` (source `'api'`) again for the hovered and selected node with the new names (not while a
   * mode draws: the next pointer move updates the hover). Emits `locale`. The diff
   * plugin re-compares in the new language unless it was given its own. Issues already returned are not rewritten.
   */
  setLocale(locale: Locale, messages?: MessageOverrides) {
    const c = this.core
    if (c.disposed) return
    c.locale = locale
    if (messages !== undefined) c.messages = { ...messages }
    // 按语言给的名字：重新整理一遍（结构一样，布局照用），按现在的展开状态重建模型
    const renamed = !!this.source && !!c.expansion.baseLayout && hasLocalizedText(this.source)
    if (renamed) {
      this.keepSelected(() => {
        c.expansion.renormalize(normalize(this.source!, normalizeOptions(c)).data)
        rebuildModel(c)
        if (c.model && !c.active) this.renderer.setBase(c.model.renderer)
      })
      arrange(c)
      this.plugins.notify('model')
    }
    emit(c, 'locale', locale)
    if (!renamed) return
    emit(c, 'layers', this.layers)
    // 指着的、选中的节点：名字换了，按新语言再发一次（面板里存着的 NodeInfo 跟着换）。模式接管时由模式自己重画，指针一动再发
    if (c.active || !c.model) return
    if (c.state.hover >= 0) emit(c, 'hover', { ...nodeInfo(c, c.state.hover, false), pointer: { x: this.pointer.x, y: this.pointer.y } })
    if (c.state.selected >= 0) emit(c, 'select', { node: nodeInfo(c, c.state.selected, false), source: 'api', pointer: null })
  }

  /**
   * Replaces the theme. `overrides` apply on top of `DARK`, like the option (so `setTheme({})` returns to
   * `DARK`). Rebuilds the clear colour, backdrop, plates, label atlas and node and line colours; layout,
   * selection, hidden layers, expanded nodes and camera do not change. Plugins get `onChange('theme')`; emits `theme`.
   */
  setTheme(overrides: DeepPartial<Theme> = {}) {
    const c = this.core
    if (c.disposed) return
    c.theme = createTheme(overrides)
    this.renderer.setTheme(c.theme)
    if (this.source && c.expansion.baseLayout) {
      // 色板变了组的颜色就变了：重新整理一遍（结构一样，布局照用），按现在的展开状态重建模型
      this.keepSelected(() => {
        c.expansion.renormalize(normalize(this.source!, normalizeOptions(c)).data)
        rebuildModel(c)
        if (c.model && !c.active) this.renderer.setBase(c.model.renderer)
      })
      arrange(c)
    }
    this.plugins.notify('theme')
    emit(c, 'theme', c.theme)
  }

  /** Which names are drawn (`StrataOptions.labels`; `setLabels` changes it). A copy. */
  get labels(): LabelOptions {
    return copyLabels(this.core.labels)
  }

  /**
   * Replaces the label rules (`setLabels({})` returns to `auto` everywhere). Takes effect on the next
   * frame; layout, selection and camera do not change. Plugin modes that draw their own names (comparing,
   * auditing) keep their rules.
   */
  setLabels(labels: LabelOptions = {}) {
    const c = this.core
    if (c.disposed) return
    c.labels = copyLabels(labels)
    this.renderer.labelLimit = labelLimitOf(c.labels)
    this.renderer.labelMaxWidth = labelWidthOf(c.labels)
    if (c.model) c.styler = new Styler(c.model, c.labels)
    c.invalidate()
  }

  /**
   * The grouping each layer is coloured by (layer id → grouping id), for every layer that has one:
   * `StrataOptions.colorBy` / `setColorBy` where given and known, otherwise the layer's own grouping.
   * Empty before `setData`. A new object each time.
   */
  get colorBy(): Record<string, string> {
    return colorByOf(this.core)
  }

  /**
   * Colours layers by another grouping without laying out again (layer id → grouping id; `setColorBy({})`
   * returns every layer to its own grouping). Replaces the previous call's map, and is kept across
   * `setData`. Positions, the anchor plate's territories, selection, hidden layers, expanded nodes and the
   * camera stay; node, line and plate colours and group emphasis follow the new grouping, and the
   * territory names on the anchor plate turn grey while it is coloured by a grouping other than its own.
   * Unknown layer or grouping ids are ignored. An emphasized group (`highlightGroup`) that no layer is
   * coloured by any more is cleared. Plugins get `onChange('model')`; emits `colorBy` when the result changed.
   */
  setColorBy(colorBy: Record<string, string> = {}) {
    const c = this.core
    if (c.disposed) return
    const before = JSON.stringify(this.colorBy)
    c.colorBy = copyColorBy(colorBy)
    if (!c.model) return
    // 每层着色的分组都没变（恢复视图时常见）：不重建
    const next = colorGroupings(c.model.data, c.colorBy)
    if (next.every((g, i) => g === c.model!.coloring[i])) return
    this.keepSelected(() => rebuildModel(c))
    // 强调着的组不再是哪一层着色的组：清掉，不然整层都被压暗、只剩一个灰的领域名亮着
    const m = c.model
    const g = m && c.state.group >= 0 ? m.data.groups[c.state.group] : undefined
    if (m && g && !m.coloring.includes(g.grouping)) c.state.group = -1
    if (c.model && !c.active) this.renderer.setBase(c.model.renderer)
    arrange(c)
    this.plugins.notify('model')
    if (JSON.stringify(this.colorBy) !== before) emit(c, 'colorBy', this.colorBy)
  }

  /** Installs a plugin and returns its API. Two plugins with the same name throw `StrataError('plugin-installed')`. */
  use<Api>(plugin: StrataPlugin<Api>): Api {
    return this.plugins.use(plugin)
  }

  /** Name of the plugin whose mode has taken over the frame (`'diff'` while comparing), or `null`. */
  get mode(): string | null {
    return this.core.active?.owner ?? null
  }

  /** The data drawn now, as passed to `setData`; `null` before. While a background layout runs (`layoutInfo.pending`) it is still the previous data. */
  get data(): StrataData | null {
    return this.source
  }

  /**
   * Where the last `setData`'s layout stands, as the `layout` event gave it: `pending: true` while a Web
   * Worker computes it (the previous picture, or nothing, is still drawn), then how it went. `null` before
   * any data. See `ready()`.
   */
  get layoutInfo(): LayoutInfo | null {
    return this.lastLayout && { ...this.lastLayout }
  }

  /**
   * Resolves once the data last passed to `setData` is drawn: at once when nothing is pending (small
   * graphs are drawn before `setData` returns), else when the background layout is done. A newer
   * `setData` replaces the pending one, and the promise waits for that. Also resolves on `dispose`. Never rejects.
   */
  ready(): Promise<void> {
    if (!this.pending) return Promise.resolve()
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  /** Subscribes to a core event. Passive tick listeners observe draws without requesting them. Returns the unsubscribe function. */
  on<K extends keyof StrataEvents>(event: K, cb: (v: StrataEvents[K]) => void, opts?: { passive?: boolean }): () => void {
    return on(this.core, event, cb, opts)
  }

  /**
   * Validates the data, drops broken items, lays out and draws the rest. Returns the issues (empty when clean).
   * When the whole input is unusable (wrong version or structure: an `error` without `id`, see `isFatal`)
   * nothing changes: the view and `data` stay as they were. An unusable injected layout adds a
   * `'layout-incomplete'` warning and the layout is computed instead.
   *
   * With `StrataOptions.layoutWorker` on, large graphs are laid out in a Web Worker: `setData` returns
   * the issues at once, the previous picture stays until the layout is done, then the new data is drawn
   * in one step (`layout` event with `pending: false`, `ready()` resolves). Await `ready()` before mode,
   * path or camera calls; `setView` called meanwhile is applied after the swap. A newer `setData`
   * replaces a pending one. If the layout fails, the previous picture stays and the `layout` event has `error`.
   */
  setData(input: StrataData): DataIssue[] {
    const c = this.core
    if (c.disposed) return []
    const t0 = performance.now()
    const { data: normal, issues } = normalize(input, normalizeOptions(c))
    if (issues.some(isFatal)) return issues
    clearExploration(c)
    const job = ++this.job
    // 新数据顶掉还在后台算的那一次（停掉 worker，不白算）
    if (this.pending) this.background.cancel()
    const collapsed = project(normal)
    const nodes = nodeCount(collapsed)
    const given = injectedLayout(c, collapsed, issues)
    const background = !given && wantsWorker(c, collapsed) && this.background.available
    this.loop.pendingWarmup = null
    if (!this.source && nodes >= LAYOUT_WORKER_MIN) {
      const edges = collapsed.layers.reduce((n, l) => n + (l.edges?.length ?? 0), collapsed.links.length)
      // 同步布局开始前提交编译；后台布局先发给 worker，空闲的第一帧再预热。
      if (background) this.loop.pendingWarmup = { nodes, edges }
      else if (!this.loop.paused) this.renderer.warmup(nodes, edges)
    }
    if (!background) {
      this.show(input, normal, collapsed, given ?? layoutStrata(collapsed, layoutDefaults(c, collapsed)))
      this.applyQueuedView()
      this.settle({ pending: false, worker: false, nodes, ms: performance.now() - t0 })
      return issues
    }
    // 大图：在 worker 里算，前一张图留着；算好了一步换上（不会画出一半）
    // 整理时用的主题和语言：算的时候换了，换上前要按新的重新整理
    const opts = normalizeOptions(c)
    this.pending = true
    this.lastLayout = { pending: true, worker: true, nodes, ms: 0 }
    emit(c, 'layout', { ...this.lastLayout })
    const local = () => layoutStrata(collapsed, layoutDefaults(c, collapsed))
    this.background
      .run(collapsed, layoutDefaults(c, collapsed))
      .then(
        (layout) => ({ layout, worker: true }),
        // worker 出了问题（起不来、拷不过去）：改在主线程算，结果一样
        (err) => (err instanceof LayoutCancelled || c.disposed || job !== this.job ? null : { layout: local(), worker: false }),
      )
      .then((r) => {
        if (!r || job !== this.job || c.disposed) return
        // 算的时候换了主题或语言：按新的重新整理一遍（组的颜色、名字变了，结构一样，布局照用）
        const now = normalizeOptions(c)
        const same = now.palette === opts.palette && now.locale === opts.locale && now.nodeStyles === opts.nodeStyles
        const n = same ? normal : normalize(input, now).data
        this.show(input, n, n === normal ? collapsed : project(n), r.layout)
        this.applyQueuedView()
        this.settle({ pending: false, worker: r.worker, nodes, ms: performance.now() - t0 })
      })
      .catch((err) => {
        // 主线程上也算不出来（或者换上去时出错）：前一张图留着；发一条带 error 的 layout，等着的放开
        if (job !== this.job || c.disposed) return
        this.queuedView = null
        this.settle({ pending: false, worker: true, nodes, ms: performance.now() - t0, error: err instanceof Error ? err.message : String(err) })
        console.error(err)
      })
    return issues
  }

  // 布局有了：换上新数据，主次、隐藏层、状态按新图重来，镜头回到总览
  private show(input: StrataData, normal: Normalized, collapsed: Resolved, layout: StrataLayout) {
    const c = this.core
    this.source = input
    // 换了数据：接管的模式、插件挂在旧数据上的东西都作废
    this.plugins.dropMode()
    c.expansion.load(normal, collapsed, layout)
    rebuildModel(c)
    const model = c.model!
    const layers = model.data.layers
    // 几张图并存：选项里指定的那一层（不写就是布局的基准层）当主角，其余的缩小、变暗，退成配角
    const wanted = c.options.hero !== undefined ? layers.findIndex((l) => l.id === c.options.hero) : -1
    c.hero = heroOnLoad(layers.length, wanted, model.renderer.anchor)
    if (c.hero.hero >= 0 && c.options.heroMix) c.hero = adoptMix(c.hero, layers.map((l) => l.id), c.options.heroMix, hiddenOf(c))
    // 不能把图全藏了：至少留一张；主角不能是隐藏的
    c.hidden.keepOne(layers, model.renderer.anchor)
    c.hero = yieldHero(c.hero, hiddenOf(c))
    c.hero = { ...c.hero, home: c.hero.hero }
    c.hidden.resetPresence(layers)
    c.overlay = false
    c.state = { hover: -1, selected: -1, focusLayer: null, stage: null, spot: null, group: -1, time: c.time }
    this.renderer.setBase(model.renderer)
    arrange(c)
    this.shot('overview', { duration: 0 })
    emit(c, 'hero', this.hero)
    emit(c, 'layers', this.layers)
    emit(c, 'expanded', this.expanded)
    emit(c, 'colorBy', this.colorBy)
  }

  // 等着的时候调的 setView：新数据画上了，照它恢复
  private applyQueuedView() {
    const view = this.queuedView
    this.queuedView = null
    if (view) applyView(view, this.viewTarget)
  }

  // 这次 setData 画上了（info 为 null：没画上，出错了）：放开等着的 ready()，发 layout 事件
  private settle(info: LayoutInfo | null) {
    this.loop.pendingWarmup = null
    this.pending = false
    const waiters = this.waiters.splice(0)
    if (info) {
      this.lastLayout = info
      emit(this.core, 'layout', { ...info })
    } else if (this.lastLayout?.pending) this.lastLayout = { ...this.lastLayout, pending: false, error: 'disposed' }
    for (const w of waiters) w()
  }

  /** Expanded nodes that actually have children. */
  get expanded(): string[] {
    return this.core.expansion.expanded
  }

  /**
   * Sets the full set of expanded nodes; everything else collapses. An expanded node's children (the
   * fields of a table) are drawn around it and the relations rolled up to it go back to them. Top-level
   * positions do not change. Emits `expanded` and `hover(null)`.
   */
  setExpanded(ids: Iterable<string>) {
    this.changeExpansion(ids, false)
  }

  private changeExpansion(ids: Iterable<string>, subgraphEdit: boolean, prepared?: NonNullable<Core['model']>) {
    const c = this.core
    if (c.disposed || !c.expansion.set(ids) || !c.expansion.normal) return
    const previous = c.model, expanded = c.expansion.ids
    if (!subgraphEdit) clearExploration(c)
    emit(c, 'expanded', this.expanded)
    // 插件可以接手这次展开（看变化时两版按新的展开状态重新比一遍），这时全景不重建
    if (this.plugins.claimExpand()) {
      c.stale = true
      return
    }
    // 事件回调可能同步换图或换主题，此时不能再使用校验阶段的模型。
    const reuse = previous === c.model && expanded === c.expansion.ids
    this.keepSelected(() => rebuildModel(c, reuse ? prepared : undefined), subgraphEdit)
    if (!c.model) return
    this.renderer.setBase(c.model.renderer)
    c.state.hover = -1
    emit(c, 'hover', null)
    this.plugins.notify('model')
    arrange(c)
    if (!subgraphEdit && c.framing === 'overview') this.shot('overview', { duration: 0.6 })
  }

  /** Expands one node, or collapses it with `on = false`. */
  expand(id: string, on = true) {
    this.setExpanded(this.core.expansion.toggled(id, on))
  }

  /** The current view state (hero weights, hidden layers, selection, spacing, camera, plugin slots), by id; a new object each time. Restore it with `setView`. */
  get view(): StrataView {
    return readView(this.core, this.plugins.views.read())
  }

  /**
   * Restores a view state. Every field is optional; layers and nodes that no longer exist are skipped. Emits `hero` and `layers`.
   * Called while a background layout is pending (`layoutInfo.pending`), it is applied once the new data is drawn.
   */
  setView(view: Partial<StrataView>) {
    clearExploration(this.core)
    if (this.core.disposed) return
    // 后台布局还在算：等新数据画上再恢复（几次合在一起，后来的字段盖前面的）
    if (this.pending) this.queuedView = { ...this.queuedView, ...view }
    else applyView(view, this.viewTarget)
  }

  /** Each layer, whether it is visible, and its number of top-level nodes. */
  get layers(): LayerInfo[] {
    return layerInfos(this.core)
  }

  /**
   * Shows or hides a layer (layer id). Remaining layers keep their positions and proportions are
   * recomputed; layers it separated get dashed bridge lines; a hidden hero hands over to the nearest
   * visible layer. The last visible layer cannot be hidden. Returns the layer's `LayerInfo` after the
   * call (`visible` is what applied), or `null` for an unknown layer. Emits `layers` (and `hero` if the hero changed).
   */
  setLayerVisible(layer: string, visible: boolean): LayerInfo | null {
    const c = this.core
    const after = () => this.layers.find((l) => l.id === layer) ?? null
    if (c.disposed || c.hidden.set(layersOf(c), layer, visible) !== 'changed') return after()
    clearExploration(c)
    const before = c.hero.hero
    c.hero = yieldHero(c.hero, hiddenOf(c))
    arrange(c)
    this.plugins.notify('hidden')
    if (c.framing === 'overview') this.shot('overview', { duration: 0.6 })
    emit(c, 'layers', this.layers)
    if (c.hero.hero !== before) emit(c, 'hero', this.hero)
    return after()
  }

  /** The current hero, follow flag and weights. */
  get hero(): HeroInfo {
    return heroNow(this.core)
  }

  /**
   * Continuous hero weights 0..1 per layer (layer id → weight); missing and hidden layers count as 0.
   * The layer with the largest weight is the hero. All zero is treated as empty. No effect with a single
   * layer. Returns the hero state after the call; its `mix` is what applies. Emits `hero`.
   */
  setHeroMix(mix: Record<string, number>): HeroInfo {
    if (!this.core.disposed) mixTo(this.core, mix)
    return this.hero
  }

  /**
   * Makes this layer (layer id) the hero and its "home". Ignored for unknown or hidden layers and with a
   * single layer. Returns the hero state after the call: if its `id` is not `layer`, nothing changed.
   */
  setHero(layer: string): HeroInfo {
    if (!this.core.disposed) heroTo(this.core, layer)
    return this.hero
  }

  /** Whether the hero follows the selection (and what plugins follow: the path, a selected change). */
  get follow(): boolean {
    return this.core.follow
  }

  /** Turns "the hero follows the selection" on or off. Emits `hero`; returns the hero state after the call. */
  setFollow(on: boolean): HeroInfo {
    if (!this.core.disposed) {
      this.core.follow = on
      emit(this.core, 'hero', this.hero)
    }
    return this.hero
  }

  /**
   * Whether the camera circles the scene when idle in the overview: `StrataOptions.idleRotate` or the
   * last `setIdleRotate`, and always `false` when `reducedMotion` is on.
   */
  get idleRotate(): boolean {
    return this._idleRotate && !this.reducedMotion
  }

  /**
   * Turns the idle rotation on or off; takes effect on the next frame (turning it off stops a rotation
   * in progress where it is). Has no effect while `reducedMotion` is on. Not part of `StrataView`: like
   * the theme, it is a presentation setting, not what is on screen.
   */
  setIdleRotate(on: boolean) {
    if (this.core.disposed) return
    this._idleRotate = !!on
    this.renderer.rig.idleRotate = this.idleRotate
    this.core.invalidate()
  }

  /**
   * With a single layer: focuses it (frames it; `strata.focus` and the `focus` event carry its id);
   * `null` releases. With several layers the hero says which layer you look at, so this is `setHero(layer)`
   * and `null` returns to the hero's home: nothing is focused and `hero` is emitted instead of `focus`.
   */
  focusLayer(layer: string | null) {
    const c = this.core
    if (c.disposed) return
    if (c.hero.hero >= 0) {
      if (layer !== null) heroTo(c, layer)
      else switchTo(c, c.hero.home, 'overview')
      return
    }
    const found = layer === null ? -1 : (c.model?.data.layers.findIndex((l) => l.id === layer) ?? -1)
    const i = found >= 0 ? found : null
    c.overlay = false
    c.state.focusLayer = i
    emit(c, 'focus', i === null ? null : layer)
    arrange(c)
    if (i === null) this.shot('overview')
    else camera(c, 'layer', 1.3, i)
  }

  /** Layer spacing multiplier (default 1). */
  get spread(): number {
    return this.core.spread
  }

  /** Sets the layer spacing multiplier (default 1). Leaves the stack view. */
  setSpread(s: number) {
    if (this.core.disposed) return
    this.core.spread = s
    const stacked = this.core.overlay && this.core.framing === 'top'
    this.core.overlay = false
    arrange(this.core)
    if (stacked) this.shot('overview')
    else if (this.core.state.scope && this.core.framing === 'plugin') frameExploration(this.core, this.reducedMotion ? 0 : 0.25)
    this.core.invalidate()
  }

  /** Space covered by panels on each side, in CSS pixels (`setInset`). */
  get inset(): Required<Inset> {
    return { ...this._inset }
  }

  /**
   * Tells the engine which part of the canvas panels cover, in CSS pixels per side (missing sides are 0;
   * `setInset({})` clears). Shots centre the picture in the remaining area. An inset that leaves less
   * than 40% of the width or height is ignored on that axis.
   */
  setInset(inset: Inset) {
    if (this.core.disposed) return
    const side = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
    this._inset = { top: side(inset.top), right: side(inset.right), bottom: side(inset.bottom), left: side(inset.left) }
    this.renderer.setInset(this._inset)
    this.core.invalidate()
  }

  /** The selected node's id (`select`); `null` when nothing is selected. */
  get selected(): string | null {
    return selectedOf(this.core)
  }

  /** The focused layer's id (`focusLayer`, `focus` event). Only with a single layer; `null` with several (the hero says which layer you look at). */
  get focus(): string | null {
    return focusOf(this.core)
  }

  /** The emphasized group, `"grouping/group"` (`highlightGroup`); `null` when none. */
  get group(): string | null {
    return groupOf(this.core)
  }

  /**
   * Emphasizes one group: `"grouping/group"`, or a bare group id (looked up first in groupings chosen with
   * `colorBy`, then in the groupings layers are coloured by, then in any); `null` clears.
   */
  highlightGroup(id: string | null) {
    if (this.core.disposed) return
    const m = this.core.model
    const groups = m?.data.groups ?? []
    const bare = (g: { id: string }) => g.id.slice(g.id.indexOf('/') + 1) === id
    // 裸 id 在几个分组里都有时：先找换上来着色的分组（colorBy 给的），再找各层着色的分组，最后随便哪个
    const swapped = new Set(m?.coloring.filter((g, li) => g !== m.data.layers[li].grouping))
    const shown = new Set(m?.coloring)
    let i = id ? groups.findIndex((g) => g.id === id) : -1
    for (const pick of [swapped, shown, null]) if (id && i < 0) i = groups.findIndex((g) => bare(g) && (!pick || pick.has(g.grouping)))
    this.core.state.group = i
    this.core.invalidate()
  }

  /**
   * Selects a node by id (`null` or an unknown id clears; a folded child selects its drawn ancestor).
   * Same path as a click: emits `select` with `source: 'api'`, and with `follow` on its layer becomes
   * the hero (the camera reframes only if the user has not moved it).
   */
  select(id: string | null) {
    if (this.core.disposed) return
    this.selectIndex(indexOf(this.core, id), 'api', true)
  }

  /** The selected or specified panorama node and its projected relations. Null for folded or unavailable nodes. */
  nodeDetails(id: string | null = this.selected): NodeDetails | null {
    return this.pending ? null : nodeDetails(this.core, id)
  }

  /** Temporary neighbourhood or path discovery, independent of path replay. */
  get exploration(): NodeExploration | null {
    return this.core.exploration?.result ?? null
  }

  /** Available type ids and labels for the visible projection. Null is untyped, undefined is containment. */
  get explorationTypes(): ReadonlyMap<string | null | undefined, string> {
    const c = this.core, m = c.model
    const out = new Map<string | null | undefined, string>()
    if (!m || this.pending || c.active || c.disposed) return out
    const hidden = hiddenOf(c)
    m.edgeSpec.forEach((spec, i) => {
      const { s, t } = m.base.edges[i]
      if (hidden.has(m.base.nodes[s].layer) || hidden.has(m.base.nodes[t].layer)) return
      const type = spec ? spec.type ?? null : undefined
      const label = spec?.label || type || ''
      // 同类型各边可能有各自的名称，避免拿其中一条边的名称代表整个类型。
      out.set(type, type && out.has(type) && out.get(type) !== label ? type : label)
    })
    return out
  }

  /** Frames visible nodes within one or two matching edges of the selection. */
  focusNeighborhood(hops: 1 | 2, filter?: ExplorationFilter): NodeExploration | null {
    return this.pending || (hops !== 1 && hops !== 2) ? null : explore(this.core, hops, null, filter)
  }

  /** Frames the shortest matching path and returns up to three alternatives including it. Omit the target to pick it on the canvas.
   * An empty node list with a target means disconnected; unavailable endpoints return null. */
  findPath(target: string | null = null, filter?: ExplorationFilter): NodeExploration | null {
    return this.pending ? null : explore(this.core, null, target, filter)
  }

  /** Frames a cached route by zero-based index. Invalid indices leave the view unchanged. */
  selectPath(index: number): NodeExploration | null {
    return this.pending ? null : selectPath(this.core, index)
  }

  /** Shows all cached routes together or returns to the active route. Enabling requires at least two routes. */
  comparePaths(enabled = true): NodeExploration | null {
    const result = this.exploration
    if (this.pending || !result || result.pathIndex < 0) return null
    if (!!result.comparison === enabled) return result
    return selectPath(this.core, result.pathIndex, { compare: enabled })
  }

  /** Returns a detached JSON bookmark for the active path or comparison, or null without a result. */
  savePath(): PathBookmark | null {
    return this.pending ? null : savePath(this.core)
  }

  /** Renders the active path or comparison with a legend to a 2560 x 1440 PNG. No path returns null. */
  async exportPathImage(): Promise<Blob | null> {
    if (this.pending || !this.exploration?.nodes.length || this.exploration.pathIndex < 0) return null
    return explorationImage(this.core, this.explorationTypes)
  }

  /** Restores a bookmark on this graph. Invalid or stale paths leave the current view intact. */
  restorePath(value: unknown): NodeExploration | null {
    if (this.pending || !isPathBookmark(value)) return null
    const c = this.core
    const prepared = preparePath(c, value)
    if (!prepared) return null
    this.restoreProjection(value, prepared.model, { selected: value.source, focus: null })
    const { result, routes, index, compare } = prepared
    c.exploration = { result, routes, restore: rememberCamera(c) }
    return selectPath(c, index, { compare })
  }

  /** The current free exploration session, independent of the panorama selection. */
  get subgraph(): Subgraph | null {
    return this.core.subgraph?.result ?? null
  }

  /** Starts with explicit roots, the displayed exploration, the selected node or an empty picker. */
  startSubgraph(ids?: readonly string[]): Subgraph | null {
    return this.pending ? null : startSubgraph(this.core, ids)
  }

  /** Edits membership, selection or framing. Expansion selects the newly added neighbours. */
  editSubgraph(action: SubgraphEdit): Subgraph | null {
    const c = this.core
    if (this.pending || !c.subgraph || !c.model || !action) return null
    // 添加折叠节点和展开祖先算同一步；撤销时按原投影重建一次。
    if (typeof action === 'object' && 'toggle' in action && !c.model.index.has(action.toggle)) {
      const path = locatePath(c, action.toggle)
      if (!path || hiddenOf(c).has(path.layer)) return null
      const expanded = [...c.expansion.ids]
      this.changeExpansion([...expanded, ...path.ancestors], true)
      return editSubgraph(c, action, expanded)
    }
    if (action === 'undo') {
      const expanded = c.subgraph.history.at(-1)?.expanded
      if (expanded) this.changeExpansion(expanded, true)
    }
    return editSubgraph(c, action)
  }

  /** A detached JSON snapshot of the working subgraph, or null when empty. */
  saveSubgraph(): SubgraphBookmark | null {
    return saveSubgraph(this.core)
  }

  /** Exports a layered 2560 x 1440 PNG. Use free to print the edited plane. Returns null when empty. */
  async exportSubgraphImage(options: SubgraphImageOptions = {}): Promise<Blob | null> {
    return this.pending || !this.subgraph?.nodes.length ? null : explorationImage(this.core, undefined, options)
  }

  private restoreProjection(saved: PathBookmark | SubgraphBookmark, model: NonNullable<Core['model']>, view: Partial<StrataView> = {}) {
    const previous = this.core.model
    clearExploration(this.core)
    this.changeExpansion(saved.expanded, false, previous === this.core.model ? model : undefined)
    applyView({ ...view, hidden: saved.hidden }, this.viewTarget)
  }

  /** Restores an isolated subgraph. Invalid or stale bookmarks leave the current view intact. */
  restoreSubgraph(value: unknown): Subgraph | null {
    const prepared = !this.pending && prepareSubgraph(this.core, value)
    if (!prepared) return null
    this.restoreProjection(prepared.value, prepared.model)
    return startSubgraph(this.core, [], prepared.value)
  }

  /** Leaves local exploration and restores the camera without changing the selection. */
  clearExploration() {
    clearExploration(this.core, this.core.reducedMotion ? 0 : 0.45)
  }

  /** Fuzzy search by name, id, layer, group and parent in the panorama. Includes hidden and folded nodes. */
  searchNodes(query: string, options?: NodeSearchOptions): NodeMatch[] {
    return this.pending ? [] : searchNodes(this.core, query, options)
  }

  /**
   * Reveals and selects a panorama node, centring the camera on it. Returns a one-shot restore function,
   * or null for unknown/unavailable nodes, a pending layout or a plugin mode. Does not change hero home.
   */
  locateNode(id: string): (() => void) | null {
    const c = this.core
    const path = !this.pending && locatePath(c, id)
    if (!path || !c.model) return null
    clearExploration(c)
    const job = this.job
    const restoreCamera = rememberCamera(c)
    const { selected, heroMix, hidden } = readView(c, {})
    const expanded = [...c.expansion.ids]
    const duration = c.reducedMotion ? 0 : 0.55
    // 先换可见层与展开状态，再按目标高度和比例取景，避免过渡结束时偏离节点。
    c.framing = 'manual'
    if (c.state.hover >= 0) hoverAt(c, -1, this.pointer)
    this.setLayerVisible(c.model.data.layers[path.layer].id, true)
    if (path.ancestors.length) this.setExpanded([...expanded, ...path.ancestors])
    const index = c.model.index.get(id)
    const p = c.model.layout.nodes.get(id)
    if (index === undefined || !p) return null
    switchTo(c, path.layer, 'none')
    const target = worldPoints([{ layer: path.layer, x: p.x, z: p.z }], c.renderer)
    c.renderer.rig.fit(target, { elevation: 0.72, margin: 2.6, duration })
    this.selectIndex(index, 'api', false)
    let done = false
    return () => {
      if (done || c.disposed || c.active || this.job !== job) return
      done = true
      c.framing = 'manual'
      this.setView({ hidden, expanded, heroMix, selected })
      restoreCamera(duration)
    }
  }

  // 选中全景里的第 i 个节点（-1 清掉）。follow：跟随开着时主角跟不跟过去；hit：指针点中的节点（source 'pointer' 时）
  private selectIndex(i: number, source: SelectSource, follow: boolean, hit = i, at: PointerPosition = this.pointer) {
    const c = this.core
    clearExploration(c)
    c.state.selected = i
    if (follow && i >= 0 && c.model) followTo(c, c.model.base.nodes[i].layer, 'overview')
    const pointer = source === 'pointer' ? { x: at.x, y: at.y, hit: hit >= 0 && c.model ? c.model.base.nodes[hit].id : null } : null
    emit(c, 'select', { node: i >= 0 && c.model ? nodeInfo(c, i, false) : null, source, pointer })
  }

  // 点了一下：接管的模式自己处理；全景里再点一次选中的节点是放开，跟随开着时点中的那层换上来当主角
  private click(i: number, at: PointerPosition) {
    const c = this.core
    if (c.subgraph && c.model) {
      const scope = c.state.scope!
      if (i >= 0 && (scope.rank[i] > 0 || (scope.picking && scope.rank[i] === 0))) this.editSubgraph({ toggle: c.model.base.nodes[i].id })
      return
    }
    const query = c.exploration?.result
    if (!c.active && c.model && i >= 0 && query?.hops === null && !query.nodes.length) {
      this.findPath(c.model.base.nodes[i].id, query.filter)
      return
    }
    if (!c.active) return this.selectIndex(i === c.state.selected ? -1 : i, 'pointer', true, i, at)
    c.active.mode.select?.(i)
    const node = i >= 0 ? nodeInfo(c, i, true) : null
    emit(c, 'select', { node, source: 'pointer', pointer: { x: at.x, y: at.y, hit: node?.id ?? null } })
  }

  // 重建模型的前后，选中按 id 接上（下标会变）
  private keepSelected(rebuild: () => void, subgraphEdit = false) {
    const c = this.core
    const id = c.state.selected >= 0 ? c.model?.base.nodes[c.state.selected]?.id : undefined
    rebuild()
    c.state.selected = indexOf(c, id)
    const query = c.exploration?.result
    if (query) explore(c, query.hops, query.target, query.filter, true)
    if (c.subgraph && !subgraphEdit) updateSubgraph(c, c.subgraph.result)
  }

  /**
   * Moves the camera: `'overview'` frames all visible layers, `'top'` is the stack view (a top-down map
   * with one layer), `'layer'` frames `opts.layer` (unknown ids do nothing). `opts.duration` in seconds
   * (default 1.3; `0` jumps).
   */
  shot(name: ShotName, opts: ShotOptions = {}) {
    if (this.core.disposed) return
    const i = name === 'layer' ? layerIndex(this.core, opts.layer) : undefined
    if (i === -1) return
    clearExploration(this.core)
    dismissOverlap(this.core)
    camera(this.core, name, opts.duration ?? 1.3, i)
  }

  /** Stops the loop, frees GPU resources and removes the canvas. Safe to call more than once; afterwards every other method is a no-op. */
  dispose() {
    if (this.core.disposed) return
    this.core.disposed = true
    this.core.exploration = undefined
    this.core.subgraph = undefined
    this.core.state.scope = undefined
    dismissOverlap(this.core)
    this.background.cancel()
    this.settle(null)
    this.loop.stop()
    this.pointer.detach()
    this.plugins.dispose()
    this.core.events.clear()
    this.core.passive.clear()
    this.renderer.dispose()
  }
}

/** 拷一份标签规则：表各拷一层，不和调用方共用对象；不认得的值留给样式去忽略 */
function copyLabels(o: LabelOptions = {}): LabelOptions {
  const out: LabelOptions = {}
  if (o.mode !== undefined) out.mode = o.mode
  if (o.layers) out.layers = { ...o.layers }
  if (o.types) out.types = { ...o.types }
  if (o.nodes) out.nodes = { ...o.nodes }
  if (o.max !== undefined) out.max = o.max
  if (o.maxWidth !== undefined) out.maxWidth = o.maxWidth
  return out
}

/** 一屏最多几个名字的缺省（和渲染器自己的缺省一样；引擎每次都把算好的数交给渲染器） */
const LABEL_LIMIT = 160

/** 一屏最多几个名字：非负整数，不合法的按缺省 */
function labelLimitOf(o: LabelOptions): number {
  return typeof o.max === 'number' && Number.isFinite(o.max) && o.max >= 0 ? Math.floor(o.max) : LABEL_LIMIT
}

/** 名字最宽的缺省（CSS 像素；和渲染器自己的缺省一样） */
const LABEL_WIDTH = 160

/** 名字最宽多少：非负数，0 = 不截；不合法的按缺省 */
function labelWidthOf(o: LabelOptions): number {
  return typeof o.maxWidth === 'number' && o.maxWidth >= 0 && !Number.isNaN(o.maxWidth) ? (Number.isFinite(o.maxWidth) ? o.maxWidth : 0) : LABEL_WIDTH
}

/** 拷一份着色的分组：只收字符串值，不和调用方共用对象 */
function copyColorBy(o: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(o ?? {})) if (typeof v === 'string') out[k] = v
  return out
}
