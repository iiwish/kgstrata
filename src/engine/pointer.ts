// 指针：画布上的移动、点击、双击 → 指着第几个节点、点了第几个、双击了第几个（-1 = 空白处）。
// 拖动镜头不算点击。哪个节点、接下来做什么（悬停提示、选中、展开）由引擎决定；这里还管节点信息怎么组装。

import { pickText } from '../locale.js'
import { DEFAULT_NODE_STYLES } from '../resolve.js'
import type { Looks, NodeStyle } from '../types.js'
import { dismissOverlap, emit, type Core } from './core.js'
import type { HoverInfo, NodeInfo, OverlapInfo, PointerPosition } from './types.js'

/** 画布：只用到监听和位置 */
type Surface = Pick<HTMLElement, 'addEventListener' | 'removeEventListener' | 'getBoundingClientRect'>

export interface PointerActions {
  /** Drag a node instead of orbiting, if the current view supports it. */
  drag?(at: PointerPosition, touch: boolean, looks: Looks): NodeDrag | undefined
  /** 指着第 i 个节点（-1 = 没有） */
  hover(i: number): void
  /** 点了一下（没有拖动），点中第 i 个节点（-1 = 空白处） */
  click(i: number, touch: boolean): void
  /** 双击了第 i 个节点（空白处不报） */
  double(i: number): void
}

export interface NodeDrag {
  move(at: PointerPosition): void
  /** Without a release point the gesture was cancelled. */
  end(at?: PointerPosition): void
}

export class Pointer {
  /** 指针现在的位置（CSS 像素，相对画布） */
  x = -1
  y = -1
  private down: { x: number; y: number; id: number; touch: boolean } | null = null
  private readonly active = new Set<number>()
  private lastTouch = false
  private drag?: NodeDrag
  private moved = false

  constructor(
    private readonly el: Surface,
    private readonly pick: (x: number, y: number, looks: Looks, touch: boolean) => number,
    private readonly looks: () => Looks | null,
    private readonly actions: PointerActions,
  ) {
    el.addEventListener('pointermove', this.onMove)
    el.addEventListener('pointerdown', this.onDown)
    el.addEventListener('pointerup', this.onUp)
    el.addEventListener('pointercancel', this.onCancel)
    el.addEventListener('pointerleave', this.onLeave)
    el.addEventListener('dblclick', this.onDouble)
  }

  detach() {
    this.drag?.end()
    this.el.removeEventListener('pointermove', this.onMove)
    this.el.removeEventListener('pointerdown', this.onDown)
    this.el.removeEventListener('pointerup', this.onUp)
    this.el.removeEventListener('pointercancel', this.onCancel)
    this.el.removeEventListener('pointerleave', this.onLeave)
    this.el.removeEventListener('dblclick', this.onDouble)
  }

  private at(e: MouseEvent) {
    const rect = this.el.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  private onMove = (e: PointerEvent) => {
    const p = this.at(e)
    this.x = p.x
    this.y = p.y
    if (this.down?.id === e.pointerId) {
      if (this.drag) {
        // OrbitControls 在按下时接管指针捕获。只拦截单指移动，抬起和双指缩放仍交给它。
        e.stopImmediatePropagation?.()
        if (this.moved || this.dragged(p)) {
          this.moved = true
          this.drag.move(p)
        }
        return
      }
      if (this.dragged(p)) this.down = null
    }
    const looks = this.looks()
    if (!looks || e.buttons || e.pointerType === 'touch') return
    this.actions.hover(this.pick(this.x, this.y, looks, false))
  }

  private dragged(p: { x: number; y: number }) {
    const down = this.down
    return down && Math.hypot(p.x - down.x, p.y - down.y) > (down.touch ? 8 : 4)
  }

  private onDown = (e: PointerEvent) => {
    this.active.add(e.pointerId)
    const p = this.at(e)
    // 第二根手指落下就取消轻点，缩放结束时两根手指抬起都不能触发选中。
    this.lastTouch = e.pointerType === 'touch'
    this.down = this.active.size === 1 && e.isPrimary !== false && (e.button ?? 0) === 0
      ? { ...p, id: e.pointerId, touch: this.lastTouch } : null
    this.drag?.end()
    this.moved = false
    const looks = this.down && this.looks()
    this.drag = looks ? this.actions.drag?.(p, this.lastTouch, looks) : undefined
    // 触屏轻点往往没有 pointermove：位置以按下 / 抬起时为准
    this.x = p.x
    this.y = p.y
  }

  private onUp = (e: PointerEvent) => {
    this.active.delete(e.pointerId)
    const down = this.down
    if (!down || down.id !== e.pointerId) return
    const p = this.at(e)
    const dragged = this.moved || this.dragged(p)
    this.down = null
    this.x = p.x
    this.y = p.y
    this.drag?.end(dragged ? p : undefined)
    this.drag = undefined
    const looks = this.looks()
    if (dragged || !looks) return
    this.actions.click(this.pick(this.x, this.y, looks, down.touch), down.touch)
  }

  private onCancel = (e: PointerEvent) => {
    this.active.delete(e.pointerId)
    if (this.down?.id === e.pointerId) {
      this.drag?.end()
      this.drag = undefined
      this.down = null
    }
  }

  private onLeave = (e: PointerEvent) => {
    this.onCancel(e)
    this.actions.hover(-1)
  }

  private onDouble = (e: MouseEvent) => {
    const looks = this.looks()
    if (!looks) return
    const p = this.at(e)
    // 浏览器合成的 dblclick 是 MouseEvent，未必带 pointerType。
    const i = this.pick(p.x, p.y, looks, this.lastTouch)
    if (i >= 0) this.actions.double(i)
  }
}

/** 有宿主负责消歧才收集候选。选择时沿用原点击的坐标、模式和选中语义，不能拿旧下标选新图。 */
export function pickWithOverlap(c: Core, i: number, touch: boolean, at: PointerPosition, select: (index: number, at: PointerPosition) => void) {
  dismissOverlap(c)
  const { looks, active, model } = c
  const { x, y } = at
  const hits = i >= 0 && looks && c.events.has('overlap') ? c.renderer.overlaps(x, y, looks, touch, i) : []
  if (!looks || hits.length < 2) return select(i, at)
  hoverAt(c, -1, at)
  const candidates = hits.map(({ index, x, y, radius }) => ({
    ...nodeInfo(c, index, !!active), x, y, radius, color: looks.nodes[index].color,
  }))
  const request: OverlapInfo = {
    pointer: { x, y },
    candidates,
    preview(target, zoom = 3) {
      if (c.overlap !== request || !Number.isFinite(zoom) || zoom <= 0) return
      c.renderer.preview = { target, x, y, zoom }
      c.invalidate()
    },
    choose(id) {
      if (c.overlap !== request) return
      dismissOverlap(c)
      if (id === null || c.disposed || c.model !== model || c.active !== active) return
      const match = candidates.findIndex((node) => node.id === id)
      if (match < 0) return
      const index = hits[match].index
      const look = c.looks?.nodes[index]
      if (look?.visible && look.alpha >= 0.12) select(index, { x, y })
    },
  }
  c.overlap = request
  emit(c, 'overlap', request)
}

/** 节点类型 → 收着的子节点叫什么（按现在的语言） */
function childNounOf(c: Core, type: string | undefined): string | null {
  if (type === undefined) return null
  const own = c.options.nodeStyles
  const style: NodeStyle | undefined = own && Object.hasOwn(own, type) ? own[type] : Object.hasOwn(DEFAULT_NODE_STYLES, type) ? DEFAULT_NODE_STYLES[type] : undefined
  return pickText(style?.childNoun, c.locale)
}

/** 第 i 个节点的信息。inMode：i 是接管的模式的下标（指针指着的），否则是全景的 */
export function nodeInfo(c: Core, i: number, inMode: boolean): NodeInfo {
  const a = inMode ? c.active : null
  const model = a ? a.mode.model : c.model!
  const n = (a ? a.mode.base : model.base).nodes[i]
  const look = a ? c.looks?.nodes[i] : undefined
  const index = model.index.get(n.id) ?? -1
  const spec = model.specs[index]
  const layer = model.data.layers[n.layer]
  const group = n.group >= 0 ? model.data.groups[n.group] : undefined
  return {
    id: n.id,
    // 全景里名字就是数据里的；模式画的名字可能不一样（kgdiff 给改名的节点出新名字），按它画的来
    label: look?.label?.text ?? spec?.label ?? n.id,
    type: spec?.type ?? null,
    layer: layer?.id ?? '',
    layerName: layer?.name ?? '',
    group: group?.id ?? null,
    groupName: group?.name ?? null,
    folds: spec?.folds?.length ?? 0,
    childNoun: childNounOf(c, spec?.type),
    expanded: c.expansion.ids.has(n.id) && !!model.incident[index]?.some(k => {
      const edge = model.base.edges[k]
      return edge.kind === 'contain' && edge.s === index
    }),
  }
}

/** 指着第 i 个节点：接管的模式自己记它指着谁，全景记在样式状态里；发 hover（指着同一个节点移动也发，位置变了） */
export function hoverAt(c: Core, i: number, at: { x: number; y: number }) {
  const a = c.active
  const prev = a ? c.modeHover : c.state.hover
  if (a) {
    c.modeHover = i
    a.mode.hover?.(i)
  } else c.state.hover = i
  c.renderer.gl.domElement.style.cursor = i >= 0 ? 'pointer' : ''
  if (prev === i && i < 0) return
  emit(c, 'hover', i >= 0 ? ({ ...nodeInfo(c, i, !!a), pointer: { x: at.x, y: at.y } } satisfies HoverInfo) : null)
}
