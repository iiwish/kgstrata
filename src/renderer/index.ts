import { CanvasTexture, Color, HalfFloatType, Mesh, NoToneMapping, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { message, StrataError, type Locale } from '../locale.js'
import { DARK, LAYER_GAP, type Theme } from '../theme.js'
import type { BaseEdge, BaseNode, EdgeLook, LabelLook, Looks } from '../types.js'
import { shareBlurProgram } from './bloom.js'
import { CameraRig } from './camera.js'
import { Edges } from './edges.js'
import { createFog, placeFog, type Fog } from './fog.js'
import { createInk, setInk, type Ink } from './ink.js'
import { Labels, MAX_SHOWN, MAX_WIDTH, type LabelItem } from './labels.js'
import { MARK, Marks } from './marks.js'
import { Nodes, drawnRadius, screenRadius, shrink, type ScreenPoint } from './nodes.js'
import { Plates, type PlatesInput } from './plates.js'

/** 节点中心离盘面的高度：浮在盘面上面一点 */
export const FLOAT = 0.45

export interface RendererBase {
  nodes: BaseNode[]
  edges: BaseEdge[]
  layers: number
  /** 基准层的下标 */
  anchor: number
  plates: PlatesInput
}

/**
 * 拿一个 WebGL 渲染器；拿不到（浏览器不支持、被禁用、显卡黑名单、上下文数到了上限）时抛 StrataError('webgl-unavailable')，
 * 原来的错误放在 cause 里。
 */
function createGL(locale: Locale | undefined): WebGLRenderer {
  try {
    // 不开画布的多重采样：场景先画进后处理的离屏缓冲（没有采样），最后只往画布上贴一张全屏的图和标签的贴图方块，
    // 两样都没有要抗锯齿的几何边。线和节点的边在片元里自己做了柔边
    return new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
  } catch (cause) {
    const err = new StrataError('webgl-unavailable', message(locale, 'error.webgl-unavailable'))
    ;(err as { cause?: unknown }).cause = cause
    throw err
  }
}

export interface RendererOptions {
  /** 离屏导出时的逻辑尺寸和像素比。 */
  fixedSize?: { width: number; height: number; pixel: number }
  /** 这个渲染器用的主题；不写是 DARK */
  theme?: Theme
  /** 报错用的语言；不写是 'en' */
  locale?: Locale
}

type Insets = { top: number; right: number; bottom: number; left: number }
const FLAT: number[] = []

function usableInset(w: number, h: number, inset: Insets) {
  const horizontal = inset.left + inset.right < w * 0.6
  const vertical = inset.top + inset.bottom < h * 0.6
  if (horizontal && vertical) return inset
  return { left: horizontal ? inset.left : 0, right: horizontal ? inset.right : 0, top: vertical ? inset.top : 0, bottom: vertical ? inset.bottom : 0 }
}

/**
 * 四边有面板挡着时镜头怎么设：虚拟画布往一边多出两边之差，只画其中 w × h 的一块，镜头轴线就落在没被挡住那块的正中。
 * 取景只算没被挡住的那块：fitAspect 是它的宽高比，fitHeight 是它占虚拟画布高度的比例（竖直视角按它收窄）。
 * 一个方向上挡掉六成以上就不管那个方向：剩下的太窄，居中也没意义
 */
export function insetView(w: number, h: number, inset: Insets) {
  const { left: l, right: r, top: t, bottom: b } = usableInset(w, h, inset)
  if (!l && !r && !t && !b) return { offset: null, fitAspect: w / h, fitHeight: 1 }
  const dx = r - l
  const dy = b - t
  const fullW = w + Math.abs(dx)
  const fullH = h + Math.abs(dy)
  return {
    offset: { fullW, fullH, x: dx > 0 ? dx : 0, y: dy > 0 ? dy : 0 },
    fitAspect: (w - l - r) / (h - t - b),
    fitHeight: (h - t - b) / fullH,
  }
}

/** 指针离节点中心这么近（CSS 像素）就算指着它；节点画得比这大时按它的半径 */
export const PICK_PX = 14
const TAP_PX = 22

/**
 * 指针离节点边缘还有多远（CSS 像素）：在圆里是 0，够不着是 null。
 * d：指针到节点中心的距离；r：节点画出来的半径，都是屏幕上的像素
 */
export function pickGap(d: number, r: number, touch = false): number | null {
  return d < Math.max(touch ? TAP_PX : PICK_PX, r) ? Math.max(0, d - r) : null
}

/** 实际落在节点上时取最靠前的；手指点中名字优先于附近节点的扩展热区。 */
export function pickPoint(points: readonly ScreenPoint[], x: number, y: number, looks: Looks, touch: boolean, label = -1) {
  const limit = touch ? TAP_PX : PICK_PX
  let best = -1, gap = Infinity, depth = Infinity
  let named = -1
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (!p.depth) continue
    const l = looks.nodes[i]
    if (!l?.visible || l.alpha < 0.12) continue
    if (touch && i === label) named = i
    const dx = p.x - x, dy = p.y - y
    const reach = Math.max(limit, p.radius)
    if (Math.abs(dx) >= reach || Math.abs(dy) >= reach) continue
    const d = pickGap(Math.sqrt(dx * dx + dy * dy), p.radius, touch)
    if (d !== null && (d < gap || (d === gap && p.depth < depth))) {
      best = i
      gap = d
      depth = p.depth
    }
  }
  return gap > 0 && named >= 0 ? named : best
}

/** 只在点击且需要消歧时收集。实际点中的节点之间才竞争；没点到实体时，保留边缘距离接近的候选。 */
export function overlapPoints(points: readonly ScreenPoint[], x: number, y: number, looks: Looks, touch: boolean, best: number, label = -1) {
  const first = points[best]
  if (!first?.depth) return []
  const gap = Math.max(0, Math.hypot(first.x - x, first.y - y) - first.radius)
  if (gap > 0 && touch && best === label) return []
  const tolerance = gap === 0 ? 0 : gap + (touch ? 4 : 1.5)
  const hits: { index: number; gap: number; depth: number }[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (!p.depth || !looks.nodes[i]?.visible || looks.nodes[i].alpha < 0.12) continue
    const dx = p.x - x, dy = p.y - y
    const reach = p.radius + tolerance
    if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue
    const d = pickGap(Math.sqrt(dx * dx + dy * dy), p.radius, touch)
    if (d !== null && d <= tolerance) hits.push({ index: i, gap: d, depth: p.depth })
  }
  if (hits.length < 2) return []
  return hits.sort((a, b) => a.gap - b.gap || a.depth - b.depth || a.index - b.index)
    .map(({ index }) => ({ index, x: points[index].x, y: points[index].y, radius: points[index].radius }))
}

export class StrataRenderer {
  readonly gl: WebGLRenderer
  // 显式标注不带泛型的 Scene：推断出来的 Scene<Object3DEventMap> 写进 .d.ts，@types/three < 0.184 下会报 “Scene is not generic”
  readonly scene: Scene = new Scene()
  private overlay = new Scene()
  readonly rig: CameraRig
  private _theme: Theme
  /** 这个渲染器自己的雾：所有材质挂的是这一份的 uniform，和同一页上别的实例互不相干 */
  readonly fog: Fog
  /** 画法（发光 / 着墨）和纸的颜色：所有材质共用 */
  private readonly ink: Ink
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  private passes: { dispose(): void }[] = []
  private plates: Plates
  private nodes: Nodes
  private marks: Marks
  private edges: Edges
  /** 这一帧要画的所有线：底子里的，加上穿透线、路径、标记。每帧复用 */
  private drawn: EdgeLook[] = []
  private labels: Labels
  /** 一屏最多显示几个名字（LabelOptions.max，引擎给） */
  labelLimit = MAX_SHOWN
  /** 名字最宽多少 CSS 像素（LabelOptions.maxWidth），0 = 不截 */
  labelMaxWidth = MAX_WIDTH
  private base: RendererBase | null = null
  /** 节点世界坐标，每帧更新 */
  world: Float32Array = new Float32Array(0)
  private ends = new Float32Array(0)
  private items: LabelItem[] = []
  private points: ScreenPoint[] = []
  private readonly projected = new Vector3()
  private itemLooks: LabelLook[] = []
  /** 每层当前高度（缓动中）和目标高度 */
  heights: number[] = []
  private heightGoal: number[] = []
  /** 每层当前的缩放（缓动中）和目标：主角 1，配角按比例缩小 */
  scales: number[] = []
  private scaleGoal: number[] = []
  private backdrop: CanvasTexture
  /** dispose 过了：之后的调用什么都不做 */
  private disposed = false
  private warmed = false
  /** 换了主题，盘面还没按新主题建 */
  private platesStale = false
  width = 1
  height = 1
  private pixel = 1
  private readonly fixedSize?: RendererOptions['fixedSize']
  /** 四边被面板挡住的宽度（CSS 像素）：投影中心挪到没被挡住那块的正中 */
  private inset = { top: 0, right: 0, bottom: 0, left: 0 }
  private labelInset = this.inset
  /** 只取下一帧的局部，在文字叠上去之前复制。 */
  preview: { target: HTMLCanvasElement; x: number; y: number; zoom: number } | null = null

  constructor(
    private readonly host: HTMLElement,
    opts: RendererOptions = {},
  ) {
    // 先拿上下文：拿不到就在这里抛，后面什么都还没建、没挂到页面上
    this.gl = createGL(opts.locale)
    const theme = (this._theme = opts.theme ?? DARK)
    this.fog = createFog(theme.fog.near, theme.fog.far)
    this.ink = createInk(theme)
    this.plates = new Plates(theme, this.fog, this.ink)
    this.nodes = new Nodes(this.fog, this.ink)
    this.marks = new Marks(this.fog, this.ink, 8192)
    this.edges = new Edges(this.fog, this.ink, this.gl.capabilities.isWebGL2 ? this.gl.capabilities.maxTextureSize : 0)
    this.fixedSize = opts.fixedSize
    this.pixel = this.fixedSize?.pixel ?? Math.min(window.devicePixelRatio || 1, 2)
    this.labels = new Labels(theme, 8000, this.pixel)
    this.backdrop = makeBackdrop(theme)
    this.gl.outputColorSpace = SRGBColorSpace
    this.gl.toneMapping = NoToneMapping
    this.gl.setClearColor(new Color(theme.background), 1)
    this.gl.setPixelRatio(this.pixel)
    host.appendChild(this.gl.domElement)
    this.gl.domElement.style.display = 'block'
    this.gl.domElement.style.touchAction = 'none'
    this.rig = new CameraRig(this.gl.domElement)
    this.scene.background = this.backdrop
    this.scene.add(this.plates.group, this.edges.mesh, this.marks.mesh, this.nodes.mesh)
    this.overlay.add(this.labels.mesh)
    // 泛光只吃亮度 > 1 的东西：半浮点缓冲把超过 1 的亮度留下来
    const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType })
    this.composer = new EffectComposer(this.gl, rt)
    const renderPass = new RenderPass(this.scene, this.rig.camera)
    // 阈值 1：只有亮度超过 1 的才泛光。静止时没有东西超过 1；悬停、选中、路径、变化才会
    this.bloom = new UnrealBloomPass(new Vector2(1, 1), 0.38, 0.32, 1.0)
    shareBlurProgram(this.bloom)
    const output = new OutputPass()
    this.composer.addPass(renderPass)
    this.composer.addPass(this.bloom)
    this.composer.addPass(output)
    this.passes = [renderPass, this.bloom, output]
    // 纸上没有光：亮色不泛光
    this.bloom.enabled = theme.scheme !== 'light'
  }

  /** 这个渲染器现在用的主题 */
  get theme(): Theme {
    return this._theme
  }

  /**
   * 换主题：清屏色、背景贴图、盘面（点阵、底色、层名、领域名）、标签图集按新主题重建。
   * 节点和线的颜色不在这里：它们每帧从 Looks 来（由模型和样式按主题算）。不重新布局。
   */
  setTheme(theme: Theme) {
    if (this.disposed) return
    this._theme = theme
    setInk(this.ink, theme)
    this.edges.setInk(this.ink)
    this.marks.setInk(this.ink)
    this.bloom.enabled = theme.scheme !== 'light'
    this.gl.setClearColor(new Color(theme.background), 1)
    this.backdrop.dispose()
    this.backdrop = makeBackdrop(theme)
    this.scene.background = this.backdrop
    this.plates.setTheme(theme)
    // 盘面等用到时再建：引擎换主题后通常紧跟着 setBase（色板变了，模型要重建），这里先建一遍就白建了
    this.platesStale = true
    this.overlay.remove(this.labels.mesh)
    const cap = this.labels.capacityOf
    this.labels.dispose()
    this.labels = new Labels(theme, cap, this.pixel)
    this.labels.setResolution(this.width, this.height)
    this.overlay.add(this.labels.mesh)
  }

  /** Submit shader compilation for the first large graph without drawing or waiting for the GPU. */
  warmup(nodes: number, edges: number) {
    if (this.warmed || this.base || this.disposed || this.gl.getContext().isContextLost()) return
    this.warmed = true
    this.reserve(nodes)
    this.edges.ensure(edges)
    const gl = this.gl
    const prior = gl.getRenderTarget()
    const camera = this.rig.camera
    // 主场景和泛光在线性离屏目标上，标签在屏幕上。目标不同会编出用不到的颜色空间变体。
    try {
      gl.setRenderTarget(this.composer.readBuffer)
      gl.compile(this.scene, camera)
      const b = this.bloom
      if (b.enabled && b.separableBlurMaterials) {
        // 用与全屏三角形相同的无光照几何特征，不往正式场景里挂对象，也不执行后处理。
        const passes = new Scene()
        const materials = [b.materialHighPassFilter, ...b.separableBlurMaterials, b.compositeMaterial, b.blendMaterial]
        passes.add(new Mesh(this.nodes.mesh.geometry, materials.filter(Boolean)))
        gl.compile(passes, camera)
      }
      gl.setRenderTarget(null)
      gl.compile(this.overlay, camera)
      // 同步布局可能长时间不交还主线程。只提交，不轮询编译状态，也不等 GPU。
      gl.getContext().flush()
    } finally {
      gl.setRenderTarget(prior)
    }
  }

  private reserve(nodes: number) {
    // 标签槽位、标记数量跟着节点数长：每个节点两个标签槽位、最多四个标记
    if (nodes * 2 > this.labels.capacityOf) {
      this.overlay.remove(this.labels.mesh)
      this.labels.dispose()
      this.labels = new Labels(this.theme, nodes * 2 + 512, this.pixel)
      this.labels.setResolution(this.width, this.height)
      this.overlay.add(this.labels.mesh)
    }
    if (nodes * 4 > this.marks.capacity) {
      this.scene.remove(this.marks.mesh)
      this.marks.dispose()
      this.marks = new Marks(this.fog, this.ink, nodes * 4 + 512)
      this.scene.add(this.marks.mesh)
    }
  }

  setBase(base: RendererBase) {
    if (this.disposed) return
    this.base = base
    this.reserve(base.nodes.length)
    this.nodes.build(base.nodes)
    this.plates.build(base.plates, this.pixel)
    this.platesStale = false
    this.world = new Float32Array(base.nodes.length * 3)
    this.items = []
    this.points = base.nodes.map(() => ({ x: 0, y: 0, radius: 0, depth: 0 }))
    this.itemLooks = []
    for (let i = 0; i < base.nodes.length * 2; i++) {
      this.itemLooks.push({ text: '', color: '#ffffff', alpha: 0, size: 12, weight: 400, strike: false, priority: 0 })
      this.items.push({ look: this.itemLooks[i], point: this.points[i >> 1], parent: i % 2 === 1 ? i - 1 : -1, alpha: 0 })
    }
    this.labels.resetFades()
    if (this.heights.length !== base.layers) {
      this.setLayout(null, 1)
      this.heights = [...this.heightGoal]
      this.scales = [...this.scaleGoal]
    }
  }

  /**
   * 层的展开：focus 聚焦的层（null 为不聚焦），spread 整体间距倍数。
   * stage：分主次时由 stage.ts 算好的每层高度和缩放；给了它就不看 focus 和 spread。
   */
  setLayout(focus: number | null, spread: number, stage: { heights: number[]; scales: number[] } | null = null) {
    if (stage) {
      this.heightGoal = [...stage.heights]
      this.scaleGoal = [...stage.scales]
      if (this.scales.length !== this.scaleGoal.length) this.scales = [...this.scaleGoal]
      return
    }
    const L = this.base?.layers ?? 0
    const h = new Array(L).fill(0)
    // 盘面越大层距越大，不然大图的几层挤成一片
    const R = this.base ? Math.max(...this.base.plates.plates.map((p) => p.radius)) : 30
    const scale = Math.pow(Math.max(1, R / 30), 0.6)
    for (let i = L - 2; i >= 0; i--) {
      let gap = LAYER_GAP * spread * scale
      if (focus !== null) gap *= i === focus || i + 1 === focus ? 1.3 : 0.42
      h[i] = h[i + 1] + gap
    }
    const mid = (h[0] + h[L - 1]) / 2
    this.heightGoal = h.map((y) => y - mid)
    this.scaleGoal = h.map(() => 1)
    if (this.scales.length !== L) this.scales = [...this.scaleGoal]
  }

  /** 层的目标缩放（层还在缓动时，镜头按它取景） */
  goalScale(layer: number) {
    return this.scaleGoal[layer] ?? 1
  }

  layerY(layer: number) {
    return this.heights[layer] ?? 0
  }

  /** 层的目标高度（层还在缓动时，镜头按它取景） */
  goalY(layer: number) {
    return this.heightGoal[layer] ?? this.heights[layer] ?? 0
  }

  setInset(inset: Insets) {
    const o = this.inset
    if (o.top === inset.top && o.right === inset.right && o.bottom === inset.bottom && o.left === inset.left) return
    this.inset = { ...inset }
    this.resize(true)
  }

  resize(insetChanged = false) {
    if (this.disposed) return
    const w = this.fixedSize?.width ?? Math.max(1, this.host.clientWidth)
    const h = this.fixedSize?.height ?? Math.max(1, this.host.clientHeight)
    // 拖到另一块屏幕、浏览器缩放：像素比变了要跟着换
    const pixel = this.fixedSize?.pixel ?? Math.min(window.devicePixelRatio || 1, 2)
    if (pixel !== this.pixel) {
      this.pixel = pixel
      this.gl.setPixelRatio(pixel)
      this.plates.setPixel(pixel)
      this.overlay.remove(this.labels.mesh)
      const cap = this.labels.capacityOf
      this.labels.dispose()
      this.labels = new Labels(this.theme, cap, pixel)
      this.overlay.add(this.labels.mesh)
      this.width = 0
    }
    // 面板只改变投影。即使尺寸相同，给 canvas.width 赋值也会清空绘制缓冲。
    if (w !== this.width || h !== this.height) {
      this.width = w
      this.height = h
      this.gl.setSize(w, h, false)
      this.gl.domElement.style.width = `${w}px`
      this.gl.domElement.style.height = `${h}px`
      this.composer.setPixelRatio(this.pixel)
      this.composer.setSize(w, h)
      this.bloom.resolution.set(w, h)
      this.edges.setResolution(w, h)
      this.labels.setResolution(w, h)
    } else if (!insetChanged) return
    this.rig.resize(w, h)
    const cam = this.rig.camera
    this.labelInset = usableInset(w, h, this.inset)
    const v = insetView(w, h, this.labelInset)
    if (v.offset) {
      cam.aspect = v.offset.fullW / v.offset.fullH
      cam.setViewOffset(v.offset.fullW, v.offset.fullH, v.offset.x, v.offset.y, w, h)
    } else cam.clearViewOffset()
    this.rig.fitAspect = v.fitAspect
    this.rig.fitHeight = v.fitHeight
  }

  frame(looks: Looks, dt: number, time: number) {
    const base = this.base
    if (!base || this.disposed || this.gl.getContext().isContextLost()) return
    this.resize()
    if (this.platesStale) {
      // 换了主题、之后没有新的 setBase（比如正由某个模式画着）：按新主题把盘面建回来
      this.plates.build(base.plates, this.pixel)
      this.platesStale = false
    }
    // 收敛时写到准确的终点，静止后再次唤醒不会有残余位移。
    let moving = false
    const k = Math.min(1, dt * 4)
    for (let i = 0; i < this.heights.length; i++) {
      const y = this.heightGoal[i] ?? 0
      const scale = this.scaleGoal[i] ?? 1
      this.heights[i] += (y - this.heights[i]) * k
      this.scales[i] += (scale - this.scales[i]) * k
      if (Math.abs(y - this.heights[i]) < 0.001 && Math.abs(scale - this.scales[i]) < 1e-5) {
        this.heights[i] = y
        this.scales[i] = scale
      } else moving = true
    }
    this.plates.setPose(this.heights, this.scales)
    this.plates.group.visible = !looks.flat
    const S = looks.flat ? FLAT : this.scales
    const Y = looks.flat ? FLAT : this.heights
    // 节点世界坐标
    const W = this.world
    for (let i = 0; i < base.nodes.length; i++) {
      const l = looks.nodes[i]
      if (!l) continue
      const sc = S[l.layer] ?? 1
      W[i * 3] = l.x * sc
      W[i * 3 + 1] = (Y[l.layer] ?? 0) + l.lift + FLOAT
      W[i * 3 + 2] = l.z * sc
    }
    // 边两端
    const drawn = this.drawn
    drawn.length = 0
    for (const e of looks.edges) drawn.push(e)
    for (const e of looks.extra.bridges) drawn.push(e)
    for (const e of looks.extra.path) drawn.push(e)
    for (const e of looks.extra.marks) drawn.push(e)
    if (this.ends.length < drawn.length * 6) this.ends = new Float32Array(drawn.length * 6 + 600)
    for (let i = 0; i < drawn.length; i++) {
      const e = drawn[i]
      const sa = S[e.a.layer] ?? 1
      const sb = S[e.b.layer] ?? 1
      this.ends[i * 6] = e.a.x * sa
      this.ends[i * 6 + 1] = (Y[e.a.layer] ?? 0) + e.a.lift + FLOAT
      this.ends[i * 6 + 2] = e.a.z * sa
      this.ends[i * 6 + 3] = e.b.x * sb
      this.ends[i * 6 + 4] = (Y[e.b.layer] ?? 0) + e.b.lift + FLOAT
      this.ends[i * 6 + 5] = e.b.z * sb
    }
    this.rig.update(dt, !looks.flat)
    // 标签避让要用这一帧的相机矩阵（OrbitControls 只改了朝向，矩阵要到渲染时才更新）
    this.rig.camera.updateMatrixWorld()
    const focusDist = this.rig.camera.position.distanceTo(this.rig.controls.target)
    placeFog(this.fog, focusDist, this._theme.fog)
    const ground = !looks.flat && this.plates.update(looks, this.rig.camera)
    this.nodes.update(base.nodes, looks.nodes, W, this.height, S)
    const flow = this.edges.update(drawn, this.ends, time, this.gl)
    // 标记：光晕、外环、幽灵、脉冲
    this.marks.begin()
    const cam = this.rig.camera
    const toPx = cam.projectionMatrix.elements[5] * this.height * 0.5
    const light = this._theme.scheme === 'light'
    for (let i = 0; i < base.nodes.length; i++) {
      const l = looks.nodes[i]
      const p = this.points[i]
      p.depth = 0
      if (!l || !l.visible) continue
      const r = drawnRadius(base.nodes[i]) * Math.max(l.scale, 0.0001) * shrink(S[l.layer] ?? 1)
      const x = W[i * 3]
      const y = W[i * 3 + 1]
      const z = W[i * 3 + 2]
      if (l.alpha > 0 && l.scale > 0 && r > 0) {
        const v = this.projected.set(x, y, z).applyMatrix4(cam.matrixWorldInverse)
        const depth = -v.z
        v.applyMatrix4(cam.projectionMatrix)
        if (depth > 0 && v.z >= -1 && v.z <= 1) {
          p.x = (v.x * 0.5 + 0.5) * this.width
          p.y = (0.5 - v.y * 0.5) * this.height
          p.radius = screenRadius(r * toPx / depth, light)
          if (p.x >= -p.radius && p.x <= this.width + p.radius && p.y >= -p.radius && p.y <= this.height + p.radius) p.depth = depth
        }
      }
      if (l.halo) this.marks.push(x, y, z, r * l.halo.size * 2, l.halo.color, l.halo.alpha * l.alpha, MARK.halo)
      if (l.ring) this.marks.push(x, y, z, r * 2 * 1.75, l.ring.color, l.ring.alpha * l.alpha, MARK.ring)
      if (l.ghost) this.marks.push(x, y, z, r * 2 * 1.5, l.color, Math.min(1, l.alpha * 1.4), MARK.ghost)
      if (l.pulse > 0 && l.pulse < 1) this.marks.push(x, y, z, r * 2 * 5, l.ring?.color ?? l.color, l.alpha, MARK.pulse, l.pulse)
    }
    this.marks.end()
    // 标签：每个节点两个槽位（主标签、旧名）
    for (let i = 0; i < base.nodes.length; i++) {
      const l = looks.nodes[i]
      const main = this.items[i * 2]
      const old = this.items[i * 2 + 1]
      const vis = !!l && l.visible
      main.alpha = old.alpha = vis ? l.alpha : 0
      copyLabel(this.itemLooks[i * 2], vis ? l.label : null)
      copyLabel(this.itemLooks[i * 2 + 1], vis ? l.label2 : null)
      // 徽章接在名字后面，截断时也留着
      main.tail = vis && l.label && l.badge ? `  ${l.badge}` : ''
    }
    const labels = this.labels.update(this.items, this.width, this.height, dt, focusDist, this.labelLimit, this.labelMaxWidth, this.labelInset)
    this.composer.render(dt)
    if (this.preview) {
      const { target, x, y, zoom } = this.preview
      this.preview = null
      const src = this.gl.domElement
      const ctx = target.getContext('2d')
      if (ctx) {
        const sx = src.width / this.width, sy = src.height / this.height
        target.width = Math.round(target.clientWidth * sx)
        target.height = Math.round(target.clientHeight * sy)
        const w = target.width / zoom, h = target.height / zoom
        if (w && h) ctx.drawImage(src, x * sx - w / 2, y * sy - h / 2, w, h, 0, 0, target.width, target.height)
      }
    }
    this.labels.upload(this.gl)
    this.gl.autoClear = false
    this.gl.clearDepth()
    this.gl.render(this.overlay, this.rig.camera)
    this.gl.autoClear = true
    return moving || this.rig.flying || ground || labels || flow
  }

  pick(sx: number, sy: number, looks: Looks, touch = false): number {
    if (!this.base || this.disposed) return -1
    const slot = touch ? this.labels.pick(sx, sy) : -1
    return pickPoint(this.points, sx, sy, looks, touch, slot >> 1)
  }

  overlaps(x: number, y: number, looks: Looks, touch: boolean, best: number) {
    const slot = touch ? this.labels.pick(x, y) : -1
    return overlapPoints(this.points, x, y, looks, touch, best, slot >> 1)
  }

  /**
   * WebGL 上下文还回来以后：three.js 自己重建了 GL 状态，几何、材质、贴图、渲染目标在下一帧按需重新上传；
   * 这里补上它不管的：清屏色（它的背景对象是新建的）、画布尺寸和后期的渲染目标（强制按现在的大小重设一遍）、
   * 画布贴图（标签图集、盘面上的字、背景，标成要重新上传）。
   */
  restore() {
    if (this.disposed) return
    this.warmed = false
    this.gl.setClearColor(new Color(this.theme.background), 1)
    this.backdrop.needsUpdate = true
    this.plates.touch()
    this.edges.touch()
    this.labels.touch()
    this.width = 0
    this.resize()
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.plates.dispose()
    this.nodes.dispose()
    this.marks.dispose()
    this.edges.dispose()
    this.backdrop.dispose()
    this.labels.dispose()
    this.rig.dispose()
    // EffectComposer.dispose 不管各个 pass：泛光的一串渲染目标要自己放
    for (const p of this.passes) p.dispose()
    this.composer.dispose()
    this.gl.dispose()
    // 开发时双挂载、热更新会反复建上下文，不主动丢弃会撞上浏览器的上下文数上限
    this.gl.forceContextLoss()
    this.gl.domElement.remove()
  }
}

function copyLabel(dst: LabelLook, src: LabelLook | null) {
  if (!src) {
    dst.alpha = 0
    return
  }
  dst.text = src.text
  dst.full = src.full
  dst.color = src.color
  dst.alpha = src.alpha
  dst.size = src.size
  dst.weight = src.weight
  dst.strike = src.strike
  dst.priority = src.priority
  dst.mono = src.mono
}

/** 背景：中间略亮的深蓝，四周暗下去。幅度很低，只是让画面有个纵深，不是一团光 */
function makeBackdrop(theme: Theme) {
  const S = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = S
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(S / 2, S * 0.5, 0, S / 2, S * 0.5, S * 0.75)
  g.addColorStop(0, theme.backdrop.center)
  g.addColorStop(0.6, theme.backdrop.mid)
  g.addColorStop(1, theme.backdrop.edge)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, S, S)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}
