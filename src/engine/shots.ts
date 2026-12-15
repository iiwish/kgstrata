// 镜头取景：每个机位框哪些点、怎么框。算点的部分是纯的（按层的目标高度、目标缩放：层还在缓动时也能对准），
// 交给渲染器的镜头（rig.frame / fit / fly）在后半部分。

import { FLOAT, type StrataRenderer } from '../renderer/index.js'
import type { Point } from './subgraph-layout.js'
import type { Model } from '../model.js'
import type { FitOptions, PlatePoint } from '../plugin.js'
import { emit, currentOf, hiddenOf, type Core } from './core.js'
import { arrange } from './layers.js'
import type { ShotName } from './types.js'

export type Vec3 = [number, number, number]

/** 层现在要去的高度和缩放（渲染器的 goalY / goalScale） */
export interface Goals {
  goalY(layer: number): number
  goalScale(layer: number): number
}

/** 一层盘面的边上的四个点：配角那一层是缩小的，按缩小之后的大小算 */
export function rimPoints(radius: number | undefined, layer: number, g: Goals): Vec3[] {
  const R = (radius ?? 20) * g.goalScale(layer)
  const y = g.goalY(layer)
  return [
    [R, y, 0],
    [-R, y, 0],
    [0, y, R],
    [0, y, -R],
  ]
}

/** 总览只考虑可见的圆盘，配角按目标缩放取景。 */
export function overviewPlates(radii: readonly number[], hidden: ReadonlySet<number>, g: Goals) {
  return radii.flatMap((r, li) => hidden.has(li) ? [] : [{ radius: r * g.goalScale(li), y: g.goalY(li) }])
}

/** 从正上方看（叠看、一张图时的俯视）：y 是看的那一层的高度，R 是最大的盘面半径 */
export function topPose(R: number, y: number, fitAspect = 1, fitHeight = 1) {
  // 俯视时盘面接近正圆，取可用区域的短边，保持与横屏无面板时相同的留白。
  const distance = R * 6.2 / (fitHeight * Math.min(1, fitAspect))
  return { pos: [0, y + distance, 0.01] as Vec3, target: [0, y, 0] as Vec3, fov: 21 }
}

/** 盘面上的点换成世界坐标：按层的目标高度和缩放，浮在盘面上面一点 */
export function worldPoints(points: readonly PlatePoint[], g: Goals): Vec3[] {
  return points.map((p): Vec3 => {
    const sc = g.goalScale(p.layer)
    return [p.x * sc, g.goalY(p.layer) + FLOAT, p.z * sc]
  })
}

/**
 * 节点（id）在盘面上的点：按模型的布局，层是节点画在哪一层。indexOf 把收起的子节点算到画出来的祖先头上；
 * 找不到的节点跳过
 */
export function nodePoints(m: Pick<Model, 'base' | 'layout'>, ids: readonly string[], indexOf: (id: string) => number): PlatePoint[] {
  const out: PlatePoint[] = []
  for (const id of ids) {
    const n = m.base.nodes[indexOf(id)]
    const p = n && m.layout.nodes.get(n.id)
    if (p) out.push({ layer: n.layer, x: p.x, z: p.z })
  }
  return out
}

// 有主角时镜头贴近：主角那一层铺满画面，配角露在它的上方或下方；上面多留一点：弧线和名字会高出盘面
const OVERVIEW = { padX: 0.05, padTop: 0.12, padBottom: 0.05 }
const LAYER_FIT = { elevation: 0.72, margin: 1.02 }

export function isAutoShot(framing: Core['framing']): framing is 'overview' | 'top' {
  return framing === 'overview' || framing === 'top'
}

/** 临时取景前记住镜头。自动取景要按返回时的画幅重算，手动镜头恢复原位。 */
export function rememberCamera(c: Core) {
  const { framing, overlay } = c
  const { camera: { position: p, fov }, controls: { target: t } } = c.renderer.rig
  const pos: Vec3 = [p.x, p.y, p.z]
  const target: Vec3 = [t.x, t.y, t.z]
  return (duration: number) => {
    c.framing = framing
    c.overlay = overlay
    arrange(c)
    if (isAutoShot(framing)) camera(c, framing, duration)
    else c.renderer.rig.fly({ pos, target, fov }, duration)
  }
}

/** 从叠看换到别的镜头：先把层距放回去，后面按放回去之后的高度取景 */
function leaveOverlay(c: Core) {
  if (!c.overlay) return
  c.overlay = false
  arrange(c)
}

/** 机位。layer 是 'layer' 机位框的那一层的下标 */
export function camera(c: Core, name: ShotName, duration: number, layer?: number) {
  const r = c.renderer
  const radii = (currentOf(c)?.renderer.plates.plates ?? []).map((p) => p.radius)
  if (!radii.length) return
  c.invalidate()
  c.framing = name === 'layer' ? 'manual' : name
  if (name !== 'top') leaveOverlay(c)
  if (name === 'overview') {
    r.rig.frame(overviewPlates(radii, hiddenOf(c), r), { ...OVERVIEW, elevation: c.hero.hero >= 0 ? 0.5 : 0.55, duration })
    return
  }
  if (name === 'top') return top(c, radii, duration)
  if (layer !== undefined) r.rig.fit(rimPoints(radii[layer], layer, r), { ...LAYER_FIT, duration })
}

/** 叠看：几张图叠在一起对照，层距收到几乎为零，从正上方看。只有一张图时是主图层的地图：其余层收起来 */
function top(c: Core, radii: number[], duration: number) {
  const r = c.renderer
  const m = currentOf(c)
  const prim = m?.renderer.anchor ?? 0
  const R = Math.max(...radii)
  const stack = (m?.data.layers.length ?? 0) >= 2
  if (stack) {
    if (c.state.focusLayer !== null) {
      c.state.focusLayer = null
      emit(c, 'focus', null)
    }
    if (!c.overlay) {
      c.overlay = true
      arrange(c)
    }
  } else if (!c.active && c.state.focusLayer !== prim) {
    c.state.focusLayer = prim
    r.setLayout(prim, c.spread)
    emit(c, 'focus', m?.data.layers[prim]?.id ?? null)
  }
  r.rig.fly(topPose(R, stack ? 0 : r.goalY(prim), r.rig.fitAspect, r.rig.fitHeight), duration)
}

/** 镜头框住盘面上的这些点（给插件用：路径、某一处变化） */
export function fitPoints(c: Core, points: readonly PlatePoint[], opts: FitOptions) {
  if (c.disposed) return
  c.invalidate()
  c.framing = 'plugin'
  leaveOverlay(c)
  c.renderer.rig.fit(worldPoints(points, c.renderer), opts)
}

/** 独立子图的坐标不乘图层比例，实时与离屏使用同一俯视机位。 */
export function fitPlane(renderer: StrataRenderer, points: readonly Point[], duration: number, margin: number) {
  renderer.rig.fit(points.map(([x, z]) => [x, FLOAT, z]), {
    azimuth: 0, elevation: 1.55, margin: Math.max(margin, points.length < 3 ? 1.85 : 1.24), duration,
  })
}

export function framePlane(c: Core, points: readonly Point[], duration: number, margin: number) {
  c.framing = 'plugin'
  leaveOverlay(c)
  fitPlane(c.renderer, points, duration, margin)
  c.invalidate()
}

/**
 * 插件交还镜头：镜头还是插件框的（用户之后没动过）、或者本来就停在总览，就回到总览；
 * 用户自己摆过的镜头不动
 */
export function releaseCamera(c: Core, duration = 1.3) {
  if (c.disposed || (c.framing !== 'overview' && c.framing !== 'plugin')) return
  camera(c, 'overview', duration)
}
