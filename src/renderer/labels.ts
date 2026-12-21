import {
  Box2,
  CanvasTexture,
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  NoColorSpace,
  PlaneGeometry,
  REVISION,
  ShaderMaterial,
  Vector2,
  type WebGLRenderer,
} from 'three'
import { rgb } from '../color.js'
import { dynamic, write } from './upload.js'
import type { Theme } from '../theme.js'
import type { LabelLook } from '../types.js'
import type { ScreenPoint } from './nodes.js'

// 标签：字画进一张图集（R = 字，G = 描边），屏幕上按固定像素大小贴出来。
// 每帧在屏幕空间按优先级避让，压住的淡出。字、描边分通道，颜色在着色器里上，换色不用重画。
const ATLAS = 2048
const STEM = 9 // 节点到标签的短竖线（px）
const PAD = 3
const CELL = 64
const NO_INSET = { top: 0, right: 0, bottom: 0, left: 0 }
/** 一屏最多显示的标签数（缺省；LabelOptions.max 可以改） */
export const MAX_SHOWN = 160
/** 名字最宽多少 CSS 像素，超出的截断加省略号（缺省；LabelOptions.maxWidth 可以改，0 = 不截） */
export const MAX_WIDTH = 160
const ELLIPSIS = '\u2026'

// 按字素切：中日韩、带变音符号的字、emoji 都不会从中间切开。没有 Intl.Segmenter 时按码点切
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
export function graphemes(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text)
}

/**
 * 截到 max 像素以内：放得下原样返回，放不下取最长的前缀加省略号（二分，宽度用 width 量）。
 * tail（标记、徽章）不截，总是留着；宽度算在里面。
 */
export function truncate(text: string, tail: string, max: number, width: (s: string) => number): string {
  if (!(max > 0) || width(text + tail) <= max) return text + tail
  // 前缀末尾的空白去掉，省略号贴着字
  const parts = graphemes(text)
  let lo = 0
  let hi = parts.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (width(parts.slice(0, mid).join('').trimEnd() + ELLIPSIS + tail) <= max) lo = mid
    else hi = mid - 1
  }
  // 一个字都放不下也至少留一个字：只剩省略号认不出是谁
  return parts.slice(0, Math.max(1, lo)).join('').trimEnd() + ELLIPSIS + tail
}

const vertex = /* glsl */ `
  attribute vec4 iRect;   // 文字的屏幕边界，左上到右下
  attribute vec2 iStem;   // 引线的横坐标、有向长度
  attribute vec4 iUv;
  attribute vec3 iColor;
  attribute float iAlpha;
  uniform vec2 uResolution;
  varying vec2 vLine;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 px = mix(iRect.xy, iRect.zw, vec2(position.x + 0.5, 0.5 - position.y));
    px.y += iStem.y * (iStem.y < 0.0 ? 0.5 + position.y : 0.5 - position.y);
    gl_Position = vec4(px / uResolution * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
    vLine = vec2(px.x - iStem.x, iStem.y < 0.0 ? iRect.y - px.y : px.y - iRect.w);
    vUv = mix(iUv.xy, iUv.zw, vec2(position.x + 0.5, (iRect.w - px.y) / (iRect.w - iRect.y)));
    vColor = iColor;
    vAlpha = iAlpha;
  }`

const fragment = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec3 uHalo;
  uniform float uInk;
  varying vec2 vLine;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    if (vLine.y > 0.0) {
      gl_FragColor = vec4(vColor, 0.38 * vAlpha * (1.0 - smoothstep(0.0, 1.0, abs(vLine.x))));
      #include <colorspace_fragment>
      return;
    }
    vec4 t = texture2D(uAtlas, vUv);
    float fill = t.r;
    float halo = t.g;
    float a = max(fill, halo * 0.82) * vAlpha;
    if (a < 0.004) discard;
    // 纸上的深字：收窄图集采样的灰边，白描边遮住穿过文字的细线。
    if (uInk > 0.5) {
      fill = smoothstep(0.0, 0.82, fill);
      a = max(t.r, halo) * (1.0 - pow(1.0 - clamp(vAlpha, 0.0, 1.0), 1.55));
    }
    gl_FragColor = vec4(mix(uHalo, vColor, fill), a);
    #include <colorspace_fragment>
  }`

/**
 * 标签真正画的字：max 是整个标签（含两边的留白）最宽多少，0 = 不截；full 的不截。
 * 再窄的上限也照截（至少留一个字加省略号）：减掉留白后不能掉到 0 以下，0 在 truncate 里是“不截”
 */
export function labelText(l: Pick<LabelLook, 'text' | 'full'>, tail: string, max: number, width: (s: string) => number): string {
  return l.full || !(max > 0) ? l.text + tail : truncate(l.text, tail, Math.max(max - PAD * 2, 1e-6), width)
}

interface Size {
  /** 真正画的字（截过的，含 tail） */
  text: string
  /** 字的宽度（逻辑像素，不含留白） */
  tw: number
  w: number
  h: number
}

interface Entry {
  u0: number
  bottom: number
  u1: number
  top: number
}

export interface LabelItem {
  look: LabelLook
  point: ScreenPoint
  /** 附在哪个主标签上面（旧名），-1 表示自己就是主标签 */
  parent: number
  /** 节点自身的透明度，标签透明度乘它 */
  alpha: number
  /** 接在名字后面、截断时也留着的一段（徽章）；没有是空串 */
  tail?: string
}

export class Labels {
  readonly mesh: InstancedMesh
  private canvas = document.createElement('canvas')
  private ctx: CanvasRenderingContext2D
  private texture: CanvasTexture
  private resident = false
  private dirty = new Box2()
  private source = new CanvasTexture(this.canvas)
  private entries = new Map<string, Entry>()
  private shelfX = 0
  private shelfY = 0
  private shelfH = 0
  private scale: number
  private stem: InstancedBufferAttribute
  private rect: InstancedBufferAttribute
  private uv: InstancedBufferAttribute
  private color: InstancedBufferAttribute
  private alphaAttr: InstancedBufferAttribute
  /** 每个槽位当前显示的透明度（淡入淡出） */
  private shown: Float32Array
  private capacity: number
  private readonly grid = new Map<number, number[]>()
  private rects: Float32Array
  private sizes = new Map<string, Size>()
  /** 1 在上，-1 在下；保留到完全淡出。 */
  private side: Int8Array
  private heights: Float32Array
  private readonly order: number[] = []
  private readonly drawn: number[] = []
  /** 每个标签这一帧的缩放（近大远小） */
  private zoom: Float32Array
  private onScreen: Uint8Array
  private accepted: Uint8Array
  private ent: (Entry | null)[]

  /** theme：字体、描边色按它 */
  constructor(
    private readonly theme: Theme,
    capacity = 6000,
    scale = Math.min(window.devicePixelRatio || 1, 2),
  ) {
    this.capacity = capacity
    this.scale = scale
    this.canvas.width = ATLAS
    this.canvas.height = 256
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false })!
    this.reset()
    this.texture = new CanvasTexture(this.canvas)
    this.texture.onUpdate = () => { this.resident = true }
    this.texture.colorSpace = NoColorSpace
    this.texture.minFilter = LinearFilter
    this.texture.magFilter = LinearFilter
    this.texture.generateMipmaps = false
    const geo = new PlaneGeometry(1, 1)
    const mk = (size: number) => dynamic(new InstancedBufferAttribute(new Float32Array(capacity * size), size))
    this.stem = mk(2)
    this.rect = mk(4)
    this.uv = mk(4)
    this.color = mk(3)
    this.alphaAttr = mk(1)
    geo.setAttribute('iStem', this.stem)
    geo.setAttribute('iRect', this.rect)
    geo.setAttribute('iUv', this.uv)
    geo.setAttribute('iColor', this.color)
    geo.setAttribute('iAlpha', this.alphaAttr)
    const halo = rgb(theme.label.halo)
    const mat = new ShaderMaterial({
      uniforms: { uAtlas: { value: this.texture }, uResolution: { value: new Vector2(1, 1) }, uHalo: { value: new Color().setRGB(halo[0], halo[1], halo[2]) }, uInk: { value: theme.scheme === 'light' ? 1 : 0 } },
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    this.mesh = new InstancedMesh(geo, mat, capacity)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    this.mesh.renderOrder = 10
    this.shown = new Float32Array(capacity)
    this.rects = new Float32Array(capacity * 4)
    this.side = new Int8Array(capacity)
    this.heights = new Float32Array(capacity)
    this.zoom = new Float32Array(capacity).fill(1)
    this.onScreen = new Uint8Array(capacity)
    this.accepted = new Uint8Array(capacity)
    this.ent = new Array(capacity).fill(null)
  }

  /** 上下文丢了又还回来：图集整张重新上传 */
  touch() {
    this.resident = false
    this.dirty.makeEmpty()
    this.texture.needsUpdate = true
  }

  /** 每帧至多提交一个矩形。source 只指向 CPU 画布，不给它分配第二份 GPU 纹理。 */
  upload(gl: WebGLRenderer) {
    if (this.dirty.isEmpty()) return
    // 旧版 three 的 copyTextureToTexture 参数和翻转规则不同。
    if (Number.parseInt(REVISION, 10) < 187 || !gl.capabilities.isWebGL2) {
      this.touch()
      return
    }
    gl.copyTextureToTexture(this.source, this.texture, this.dirty, this.dirty.min)
    this.dirty.makeEmpty()
  }

  get capacityOf() {
    return this.capacity
  }

  setResolution(w: number, h: number) {
    this.grid.clear()
    ;((this.mesh.material as ShaderMaterial).uniforms.uResolution.value as Vector2).set(w, h)
  }

  private reset() {
    const g = this.ctx
    g.globalCompositeOperation = 'source-over'
    g.fillStyle = '#000'
    g.fillRect(0, 0, ATLAS, this.canvas.height)
    this.entries.clear()
    this.shelfX = this.shelfY = this.shelfH = 0
  }

  // 截断的宽度也在键里：同一个名字截与不截是图集里的两格
  private key(l: LabelLook, tail: string, max: number) {
    return `${l.text}|${tail}|${l.size}|${l.weight}|${l.mono ? 1 : 0}|${l.strike ? 1 : 0}|${l.full ? 0 : max}`
  }

  /** 只量尺寸、不画：避让要先知道每个标签多大，画进图集的只是最后显示的那些。text 是截过的、真正要画的字 */
  private measure(l: LabelLook, tail: string, max: number): Size {
    const key = this.key(l, tail, max)
    const hit = this.sizes.get(key)
    if (hit) return hit
    const g = this.ctx
    g.font = `${l.weight} ${l.size * this.scale}px ${l.mono ? this.theme.mono : this.theme.font}`
    const width = (t: string) => g.measureText(t).width / this.scale
    // max 量的是整个标签（含两边的留白）
    const text = labelText(l, tail, max, width)
    const tw = width(text)
    const th = Math.ceil(l.size * 1.35)
    const v = { text, tw, w: Math.ceil(tw + PAD * 2), h: th + PAD * 2 }
    if (this.sizes.size > 20000) this.sizes.clear()
    this.sizes.set(key, v)
    return v
  }

  private entry(l: LabelLook, tail: string, max: number): Entry | null {
    const key = this.key(l, tail, max)
    const hit = this.entries.get(key)
    if (hit) return hit
    const s = this.scale
    const { w, h, text, tw } = this.measure(l, tail, max)
    const th = Math.ceil(l.size * 1.35)
    const pw = w * s
    const ph = h * s
    if (this.shelfX + pw > ATLAS) {
      this.shelfX = 0
      this.shelfY += this.shelfH + 2
      this.shelfH = 0
    }
    if (this.shelfY + ph > ATLAS) return null
    // 按需扩高，旧条目保留像素坐标，不必重画或重新排版。
    if (this.shelfY + ph > this.canvas.height) {
      const old = this.canvas
      this.canvas = document.createElement('canvas')
      this.canvas.width = ATLAS
      this.canvas.height = 2 ** Math.ceil(Math.log2(this.shelfY + ph))
      this.ctx = this.canvas.getContext('2d')!
      this.ctx.fillStyle = '#000'
      this.ctx.fillRect(0, 0, ATLAS, this.canvas.height)
      this.ctx.drawImage(old, 0, 0)
      this.texture.dispose()
      this.texture.image = this.canvas
      this.source.image = this.canvas
      this.touch()
    }
    const g = this.ctx
    g.font = `${l.weight} ${l.size * s}px ${l.mono ? this.theme.mono : this.theme.font}`
    const x = this.shelfX
    const y = this.shelfY
    this.shelfX += pw + 2
    this.shelfH = Math.max(this.shelfH, ph)
    // 描边进 G、字进 R：底是黑的，叠加后两个通道各自就是覆盖率
    const cx = x + pw / 2
    const cy = y + (PAD + th / 2) * s
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.lineJoin = 'round'
    g.globalCompositeOperation = 'lighter'
    g.lineWidth = 3.2 * s
    g.strokeStyle = 'rgb(0,255,0)'
    g.strokeText(text, cx, cy)
    g.fillStyle = 'rgb(255,0,0)'
    g.fillText(text, cx, cy)
    if (l.strike) g.fillRect(x + PAD * s, cy - 0.6 * s, tw * s, 1.3 * s)
    g.globalCompositeOperation = 'source-over'
    const e: Entry = { u0: x / ATLAS, bottom: y + ph, u1: (x + pw) / ATLAS, top: y }
    this.entries.set(key, e)
    if (this.resident) {
      // CanvasTexture 的原点在左下。覆盖分数像素比下的边缘采样，多留一像素。
      const { min, max } = this.dirty
      const height = this.canvas.height
      min.x = Math.max(0, Math.min(min.x, Math.floor(x) - 1))
      min.y = Math.max(0, Math.min(min.y, height - Math.ceil(y + ph) - 1))
      max.x = Math.min(ATLAS, Math.max(max.x, Math.ceil(x + pw) + 1))
      max.y = Math.min(height, Math.max(max.y, height - Math.floor(y) + 1))
    }
    return e
  }

  private reserve(id: number, x0: number, y0: number, x1: number, y1: number) {
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) {
      for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) {
        const key = x * 73856 + y
        const list = this.grid.get(key)
        if (list) list.push(id)
        else this.grid.set(key, [id])
      }
    }
  }

  /** 0 空位，1 可能挡住节点，2 压住文字或更重要的节点。负下标标记节点。 */
  private conflict(items: LabelItem[], i: number, gap: number) {
    const r = this.rects
    const x0 = r[i * 4] - gap, x1 = r[i * 4 + 2] + gap
    const y0 = r[i * 4 + 1] - gap, y1 = r[i * 4 + 3] + gap
    let score = 0
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) {
      for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) {
        const list = this.grid.get(x * 73856 + y)
        if (!list) continue
        // 文字后入格，先查它们，密集处一旦相交就不用扫完同格的节点。
        for (let k = list.length - 1; k >= 0; k--) {
          const j = list[k]
          if (j < 0) {
            const node = items[~j]
            const p = node.point
            if (p === items[i].point || x0 >= p.x + p.radius || x1 <= p.x - p.radius || y0 >= p.y + p.radius || y1 <= p.y - p.radius) continue
            if (this.accepted[~j] && node.look.priority > items[i].look.priority &&
                x0 < p.x && x1 > p.x && y0 < p.y && y1 > p.y) return 2
            score = 1
          } else if (j !== items[i].parent && x0 < r[j * 4 + 2] && x1 > r[j * 4] && y0 < r[j * 4 + 3] && y1 > r[j * 4 + 1]) return 2
        }
      }
    }
    return score
  }

  /** 主标签在节点外，旧名沿主标签向外摞。只移动屏幕矩形，不重画字形。 */
  private position(i: number, it: LabelItem, side: number) {
    const p = it.parent
    const r = this.rects
    const h = this.heights[i]
    const edge = p < 0
      ? it.point.y - side * (it.point.radius + STEM * this.zoom[i])
      : side > 0 ? r[p * 4 + 1] : r[p * 4 + 3]
    r[i * 4 + 1] = side > 0 ? edge - h : edge
    r[i * 4 + 3] = side > 0 ? edge : edge + h
  }

  /** items 的下标是固定槽位，面板内边距与坐标都用 CSS 像素。 */
  update(items: LabelItem[], width: number, height: number, dt: number, focusDist = 0, max = MAX_SHOWN, maxWidth = MAX_WIDTH, inset = NO_INSET) {
    if (max <= 0) {
      this.resetFades()
      return false
    }
    const n = Math.min(items.length, this.capacity)
    const { order, onScreen, accepted, side, rects: r } = this
    const left = inset.left, right = width - inset.right
    const top = inset.top, bottom = height - inset.bottom
    order.length = 0
    // 格子只在画布范围内分配。缩放时复用各格的数组，尺寸改变再释放。
    for (const list of this.grid.values()) list.length = 0
    onScreen.fill(0, 0, n)
    for (let i = 0; i < n; i++) {
      const it = items[i]
      const p = it.point
      if (!p.depth || p.x < left || p.x > right || p.y < top || p.y > bottom) continue
      if (it.parent < 0 && it.alpha > 0.2 && (p.radius >= 2.5 || it.look.full)) {
        const d = Math.min(p.radius, 32)
        this.reserve(~i, p.x - d, p.y - d, p.x + d, p.y + d)
      }
      if (it.look.alpha * it.alpha <= 0.01 && this.shown[i] < 0.01) continue
      const sz = this.measure(it.look, it.tail ?? '', maxWidth)
      const zoom = focusDist > 0 ? Math.min(1.4, Math.max(0.78, focusDist / p.depth)) : 1
      const k = Math.min(zoom, (right - left) / sz.w)
      this.zoom[i] = k
      this.heights[i] = sz.h * k
      const w = sz.w * k
      const x = Math.max(left, Math.min(p.x - w / 2, right - w))
      r[i * 4] = x
      r[i * 4 + 2] = x + w
      onScreen[i] = 1
      if (it.look.alpha * it.alpha > 0.01) order.push(i)
    }
    // 同等优先级让已显示的名字先占位。新名字要有余量才进，已显示的只在真正挤到时让位。
    order.sort((a, b) => items[b].look.priority - items[a].look.priority || accepted[b] - accepted[a] || a - b)
    accepted.fill(0, 0, n)
    let shownCount = 0
    for (const i of order) {
      if (shownCount >= max) break
      const it = items[i]
      const p = it.parent
      if (p >= 0 && !accepted[p]) continue
      const dir = p >= 0 ? side[p] : side[i] || 1
      const gap = side[i] ? 0 : 4
      this.position(i, it, dir)
      let score = r[i * 4 + 1] < top || r[i * 4 + 3] > bottom ? 2 : this.conflict(items, i, gap)
      // 保持可见标签所在的一侧，避免缩放时在节点上下反复跳转。
      let chosen = dir
      if (score && p < 0 && !side[i]) {
        this.position(i, it, -dir)
        const other = r[i * 4 + 3] > bottom ? 2 : this.conflict(items, i, gap)
        if (other < score) {
          chosen = -dir
          score = other
        } else this.position(i, it, dir)
      }
      if (score === 2) continue
      side[i] = chosen
      accepted[i] = 1
      shownCount++
      this.reserve(i, r[i * 4], r[i * 4 + 1], r[i * 4 + 2], r[i * 4 + 3])
    }
    // 只给要显示（含正在淡出）的标签画图集；满了就清空，只重画这一帧要的
    const k = Math.min(1, dt * 9)
    let fading = false
    const ent: (Entry | null)[] = this.ent
    for (let i = 0; i < n; i++) {
      if (!accepted[i] && side[i]) {
        // 淡出时仍参与避让；不能让已让位的旧字盖在新字上。
        const it = items[i]
        const p = it.parent
        this.position(i, it, side[i])
        if (!onScreen[i] || shownCount >= max || (p >= 0 && !accepted[p]) ||
            r[i * 4 + 1] < top || r[i * 4 + 3] > bottom || this.conflict(items, i, 0) === 2) {
          this.shown[i] = 0
        } else {
          this.reserve(i, r[i * 4], r[i * 4 + 1], r[i * 4 + 2], r[i * 4 + 3])
          shownCount++
        }
      }
      const target = accepted[i] ? items[i].look.alpha * items[i].alpha : 0
      const delta = target - this.shown[i]
      if (Math.abs(delta) < 0.001) this.shown[i] = target
      else {
        this.shown[i] += delta * k
        fading = true
      }
      if (!accepted[i] && this.shown[i] < 0.01 && side[i]) {
        side[i] = 0
        fading = true
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      let full = false
      // 先全清：图集满了中途停下时，后面的槽位不能留着上一帧的条目（它指的那块图集已经清空重画了）
      ent.fill(null, 0, n)
      for (let i = 0; i < n; i++) {
        if (this.shown[i] < 0.01 || !onScreen[i]) continue
        const e = this.entry(items[i].look, items[i].tail ?? '', maxWidth)
        if (!e) {
          full = true
          break
        }
        ent[i] = e
      }
      if (!full) break
      this.reset()
      this.touch()
    }
    this.drawn.length = 0
    let m = 0
    for (let i = 0; i < n; i++) {
      const e = ent[i]
      if (!e) continue
      const it = items[i]
      const c = rgb(it.look.color)
      this.drawn.push(i)
      write(this.stem, m, it.point.x, it.parent < 0 ? side[i] * STEM * this.zoom[i] : 0)
      write(this.rect, m, r[i * 4], r[i * 4 + 1], r[i * 4 + 2], r[i * 4 + 3])
      write(this.uv, m, e.u0, 1 - e.bottom / this.canvas.height, e.u1, 1 - e.top / this.canvas.height)
      write(this.color, m, c[0], c[1], c[2])
      write(this.alphaAttr, m, this.shown[i])
      m++
    }
    this.mesh.count = m
    return fading
  }

  /** 轻点只认本帧仍在显示的文字，不认引线和正在退出的标签。 */
  pick(x: number, y: number): number {
    const r = this.rects
    for (const i of this.drawn) {
      if (!this.accepted[i] || this.shown[i] < 0.15) continue
      if (x >= r[i * 4] && x <= r[i * 4 + 2] && y >= r[i * 4 + 1] && y <= r[i * 4 + 3]) return i
    }
    return -1
  }

  /** 换数据时清掉旧槽位的显示、占位和命中状态。 */
  resetFades() {
    this.mesh.count = 0
    this.shown.fill(0)
    this.side.fill(0)
    this.accepted.fill(0)
    this.drawn.length = 0
  }

  dispose() {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as ShaderMaterial).dispose()
    this.texture.dispose()
    this.source.dispose()
  }
}
