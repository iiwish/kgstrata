import {
  AdditiveBlending,
  Box2,
  NormalBlending,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  FloatType,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  RGBAFormat,
  REVISION,
  ShaderMaterial,
  Vector2,
  type WebGLRenderer,
} from 'three'
import { rgb } from '../color.js'
import { dynamic, write } from './upload.js'
import type { Fog } from './fog.js'
import type { Ink } from './ink.js'
import type { EdgeLook } from '../types.js'

// 边：实例化的带子。弧线在顶点着色器里按二次贝塞尔算，宽度按屏幕像素；
// 彗星、虚线、长出 / 收回都在着色器里做，全部边一次绘制
const SEGMENTS = 24
const BATCH = 32
const ROW = 256

// 端点和样式的变化彼此独立：叠看只动端点，高亮通常只动样式。
class EdgeTexture {
  readonly texture: DataTexture
  readonly data: Float32Array
  private source: DataTexture
  private box = new Box2()
  private resident = false
  private changed = 0

  constructor(rows: number, private readonly stride: number) {
    this.data = new Float32Array(ROW * stride * rows * 4)
    this.texture = new DataTexture(this.data, ROW * stride, rows, RGBAFormat, FloatType)
    // 仅作为 CPU 数据视图，与目标共享数组，不分配第二张 GPU 纹理。
    this.source = new DataTexture(this.data, ROW * stride, rows, RGBAFormat, FloatType)
    this.texture.onUpdate = () => { this.resident = true }
    this.touch()
  }

  touch() {
    this.resident = false
    this.texture.clearUpdateRanges?.()
    this.texture.needsUpdate = true
  }

  mark(i: number) {
    this.changed++
    // three 的更新区间以分量计，不能跨行。同一行合并成一段。
    const ranges = this.texture.updateRanges
    if (!this.resident || !ranges || ranges.length > 16) return
    const n = this.stride * 4
    const last = ranges[ranges.length - 1]
    if (last && last.start >= (i - i % ROW) * n) last.count = (i + 1) * n - last.start
    else ranges.push({ start: i * n, count: n })
  }

  commit(visible: number, gl?: WebGLRenderer) {
    if (!this.changed) return
    const ranges = this.texture.updateRanges
    // 首次分配、尚未绘制就再次写入、变化太密或过于分散时，整张传一次。
    if (ranges && (!this.resident || ranges.length > 16 || this.changed * 2 > visible)) ranges.length = 0
    // 同列、同宽的连续行可以精确合并为一个矩形。单行仍交给 three 的 updateRanges。
    if (ranges?.length > 1 && gl && Number.parseInt(REVISION, 10) >= 187) {
      const width = ROW * this.stride
      let keep = 0
      for (let i = 0; i < ranges.length;) {
        const { start, count } = ranges[i]
        let end = i + 1
        while (end < ranges.length && ranges[end].count === count && ranges[end].start === start + (end - i) * width * 4) end++
        if (end === i + 1) ranges[keep++] = ranges[i]
        else {
          const x = start / 4 % width
          const y = Math.floor(start / 4 / width)
          this.box.min.set(x, y)
          this.box.max.set(x + count / 4, y + end - i)
          gl.copyTextureToTexture(this.source, this.texture, this.box, this.box.min)
        }
        i = end
      }
      ranges.length = keep
      if (!keep) {
        this.changed = 0
        return
      }
    }
    if (this.resident) this.texture.needsUpdate = true
    this.resident = false
    this.changed = 0
  }
}

function texel(d: Float32Array, at: number, x: number, y: number, z: number, w: number) {
  if (d[at] === Math.fround(x) && d[at + 1] === Math.fround(y) && d[at + 2] === Math.fround(z) && d[at + 3] === Math.fround(w)) return 0
  d[at] = x
  d[at + 1] = y
  d[at + 2] = z
  d[at + 3] = w
  return 1
}

const vertex = /* glsl */ `
  attribute vec2 aT;            // t、哪一侧
  #ifdef EDGE_BATCH
  uniform sampler2D uEnds;
  uniform sampler2D uEdges;
  uniform int uCount;
  #else
  attribute vec3 iA;
  attribute vec3 iB;
  attribute vec3 iColorA;
  attribute vec3 iColorB;
  attribute vec4 iStyle;        // 透明度、宽度(px)、虚线、亮度
  attribute vec4 iFlow;         // 进度、从终点算、彗星强度、相位
  attribute vec2 iArc;          // 世界坐标中的拱高、屏幕上的平行线偏移
  #endif
  uniform vec2 uResolution;
  uniform float uInk;
  varying float vT;
  varying float vSide;
  varying vec3 vColor;
  varying vec4 vStyle;
  varying vec4 vFlow;
  varying float vLen;
  varying float vDepth;
  vec3 bez(float t, vec3 a, vec3 m, vec3 b) {
    float u = 1.0 - t;
    return u * u * a + 2.0 * u * t * m + t * t * b;
  }
  void main() {
    #ifdef EDGE_BATCH
    int id = gl_InstanceID * ${BATCH} + gl_VertexID / ${2 * (SEGMENTS + 1)};
    if (id >= uCount) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    ivec2 uv = ivec2((id % ${ROW}) * 2, id / ${ROW});
    vec4 start = texelFetch(uEnds, uv, 0);
    vec3 iA = start.xyz;
    vec4 end = texelFetch(uEnds, uv + ivec2(1, 0), 0);
    vec2 iArc = vec2(start.w, end.w);
    vec3 iB = end.xyz;
    uv.x *= 2;
    vec3 iColorA = texelFetch(uEdges, uv, 0).xyz;
    vec3 iColorB = texelFetch(uEdges, uv + ivec2(1, 0), 0).xyz;
    vec4 iStyle = texelFetch(uEdges, uv + ivec2(2, 0), 0);
    vec4 iFlow = texelFetch(uEdges, uv + ivec2(3, 0), 0);
    #endif
    float t = aT.x;
    vec3 mid = (iA + iB) * 0.5 + vec3(0.0, iArc.x, 0.0);
    vec3 p = bez(t, iA, mid, iB);
    vec3 q = bez(min(t + 0.01, 1.0), iA, mid, iB);
    vec3 q0 = bez(max(t - 0.01, 0.0), iA, mid, iB);
    vec4 cp = projectionMatrix * viewMatrix * vec4(p, 1.0);
    vec4 cq = projectionMatrix * viewMatrix * vec4(q, 1.0);
    vec4 c0 = projectionMatrix * viewMatrix * vec4(q0, 1.0);
    vec2 sp = cp.xy / cp.w * uResolution;
    vec2 dir = normalize((cq.xy / cq.w - c0.xy / c0.w) * uResolution + vec2(1e-6));
    vec2 nrm = vec2(-dir.y, dir.x);
    // 纸上的线没有光晕撑着，同样的像素宽显得细：加一点
    float wide = iStyle.y + uInk * (0.12 + 0.44 * smoothstep(0.08, 0.46, iStyle.x));
    float w = wide + 1.0; // 多留 1px 做抗锯齿：芯是 iStyle.y 宽，两边各半个像素的过渡
    cp.xy += nrm * (aT.y * w + 8.0 * t * (1.0 - t) * iArc.y) / uResolution * cp.w;
    gl_Position = cp;
    vT = t;
    vSide = aT.y;
    vColor = mix(iColorA, iColorB, t);
    vStyle = iStyle;
    vStyle.y = wide;
    vFlow = iFlow;
    vLen = distance(iA, iB) + abs(iArc.x);
    vDepth = cp.w;
  }`

const fragment = /* glsl */ `
  uniform float uTime;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uInk;
  varying float vT;
  varying float vSide;
  varying vec3 vColor;
  varying vec4 vStyle;
  varying vec4 vFlow;
  varying float vLen;
  varying float vDepth;
  void main() {
    float prog = vFlow.x;
    float t = vFlow.y > 0.5 ? 1.0 - vT : vT;
    if (t > prog) discard;
    if (vStyle.z > 0.5 && fract(vT * vLen / 0.7) > 0.55) discard;
    // 芯占 width / (width + 1)，外面半个像素过渡到 0：细线就是细线，不会被过渡带撑粗
    float core = vStyle.y / (vStyle.y + 1.0);
    float edge = 1.0 - smoothstep(max(0.0, core - 0.28 * uInk), 1.0, abs(vSide));
    float a = vStyle.x * edge;
    vec3 c = vColor * vStyle.w;
    if (uInk > 0.5) {
      // 纸上着墨：颜色不变，轻重都在透明度上；亮度超过 1 的线墨更重。叠加混合里淡淡一条在暗底上看得见，纸上要重一些
      float over = clamp(vStyle.w - 1.0, 0.0, 1.0);
      vec3 ink = vColor * (1.0 - 0.35 * over);
      // 只给线芯做伽马补偿，保留边缘的亚像素覆盖率。
      float al = (1.0 - pow(1.0 - clamp(vStyle.x * min(vStyle.w, 1.0), 0.0, 1.0), 2.25 + smoothstep(0.1, 0.46, vStyle.x))) * edge;
      if (vFlow.z > 0.0) {
        float period = 6.0 + fract(vFlow.w * 7.3) * 5.0;
        float head = fract(uTime / period + vFlow.w) * 3.0 - 1.0;
        float d = vT - head;
        float k = d > 0.0 ? exp(-d * d / 0.0006) : exp(d / 0.09) * 0.75;
        k = clamp(k * vFlow.z, 0.0, 1.0);
        ink = mix(ink, vColor * 0.5, k);
        al = max(al, k * edge);
      }
      if (prog < 0.999) {
        float tip = exp(-pow((t - prog) / 0.025, 2.0));
        ink = mix(ink, vColor * 0.5, tip);
        al = max(al, tip * edge);
      }
      float fogI = smoothstep(uFogNear, uFogFar, vDepth);
      gl_FragColor = vec4(ink, al * (1.0 - fogI * 0.75));
      return;
    }
    // 彗星：大部分时间不在边上，所以是“偶尔滑过一颗”；头亮、尾巴拖在后面
    if (vFlow.z > 0.0) {
      float period = 6.0 + fract(vFlow.w * 7.3) * 5.0;
      float head = fract(uTime / period + vFlow.w) * 3.0 - 1.0;
      float d = vT - head;
      float k = d > 0.0 ? exp(-d * d / 0.0006) : exp(d / 0.09) * 0.75;
      k *= vFlow.z;
      c += mix(vColor, vec3(1.0), 0.55) * k * 2.4;
      a = max(a, k * edge);
    }
    // 长到一半时，笔尖亮一点
    if (prog < 0.999) {
      float tip = exp(-pow((t - prog) / 0.025, 2.0));
      c += mix(vColor, vec3(1.0), 0.6) * tip * 2.0;
      a = max(a, tip * edge);
    }
    float fog = smoothstep(uFogNear, uFogFar, vDepth);
    gl_FragColor = vec4(c * a * (1.0 - fog * 0.75), 1.0);
  }`

export class Edges {
  readonly mesh: Mesh
  private geo: InstancedBufferGeometry
  private a: InstancedBufferAttribute
  private b: InstancedBufferAttribute
  private ca: InstancedBufferAttribute
  private cb: InstancedBufferAttribute
  private style: InstancedBufferAttribute
  private flow: InstancedBufferAttribute
  private arc: InstancedBufferAttribute
  private capacity = 0
  private batch: { ends: EdgeTexture; styles: EdgeTexture } | null = null
  readonly material: ShaderMaterial

  /** fog：渲染器那一份雾，材质直接挂它的 uniform */
  constructor(fog: Fog, ink: Ink, private readonly textureLimit = 0) {
    this.geo = new InstancedBufferGeometry()
    this.strips(1)
    this.material = new ShaderMaterial({
      uniforms: {
        uResolution: { value: new Vector2(1, 1) },
        uTime: { value: 0 },
        uEnds: { value: null },
        uEdges: { value: null },
        uCount: { value: 0 },
        uFogNear: fog.uFogNear,
        uFogFar: fog.uFogFar,
        uInk: ink.uInk,
      },
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      blending: ink.uInk.value ? NormalBlending : AdditiveBlending,
      // 带子在屏幕空间里展开，绕向随方向变，两面都画
      side: DoubleSide,
    })
    this.a = this.b = this.ca = this.cb = this.style = this.flow = this.arc = undefined as never
    this.ensure(256)
    this.mesh = new Mesh(this.geo as unknown as BufferGeometry, this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
  }

  private strips(count: number) {
    const ts: number[] = []
    const idx: number[] = []
    const straight: number[] = []
    for (let b = 0; b < count; b++) {
      const first = ts.length / 2
      for (let i = 0; i <= SEGMENTS; i++) {
        const t = i / SEGMENTS
        ts.push(t, -1, t, 1)
        const k = first + i * 2
        if (i < SEGMENTS) idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
        else straight.push(first, first + 1, k, first + 1, k + 1, k)
      }
    }
    this.geo.setAttribute('position', new Float32BufferAttribute(new Float32Array(ts.length / 2 * 3), 3))
    this.geo.setAttribute('aT', new Float32BufferAttribute(ts, 2))
    this.geo.setIndex(idx.concat(straight))
  }

  /** 预编译和正式绘制要用同一种实例属性或纹理变体。 */
  ensure(n: number) {
    // 小图、WebGL 1 或超出纹理尺寸时用实例属性。进出批处理用不同阈值，临时高亮线不致反复切换。
    const packed = n >= (this.batch ? 384 : 512) && this.textureLimit >= ROW * 4 && n <= this.textureLimit * ROW
    const change = packed !== !!this.batch
    const shrink = packed && n * 4 < this.capacity
    if (!change && !shrink && n <= this.capacity) return
    const cap = change || shrink ? Math.max(256, n) : Math.max(n, this.capacity * 2)
    // 换实例缓冲之前让渲染器放掉旧的 GL 缓冲（替换属性不会自动释放）
    if (this.capacity > 0 && (change || !packed)) this.geo.dispose()
    if (packed) {
      if (!this.batch) {
        for (const key of ['iA', 'iB', 'iColorA', 'iColorB', 'iStyle', 'iFlow', 'iArc']) this.geo.deleteAttribute(key)
        this.strips(BATCH)
        this.material.defines.EDGE_BATCH = 1
        this.material.needsUpdate = true
      }
      // 32 条线共用一个实例。每条线 6 个 texel，按原来的顺序排列以保留透明混合顺序。
      this.releaseBatch()
      const rows = Math.min(this.textureLimit, Math.ceil(cap / ROW))
      this.batch = { ends: new EdgeTexture(rows, 2), styles: new EdgeTexture(rows, 4) }
      this.material.uniforms.uEnds.value = this.batch.ends.texture
      this.material.uniforms.uEdges.value = this.batch.styles.texture
      this.capacity = rows * ROW
      return
    }
    if (this.batch) {
      this.releaseBatch()
      delete this.material.defines.EDGE_BATCH
      this.material.needsUpdate = true
      this.strips(1)
    }
    const mk = (size: number) => dynamic(new InstancedBufferAttribute(new Float32Array(cap * size), size))
    this.a = mk(3)
    this.b = mk(3)
    this.ca = mk(3)
    this.cb = mk(3)
    this.style = mk(4)
    this.flow = mk(4)
    this.arc = mk(2)
    this.geo.setAttribute('iA', this.a)
    this.geo.setAttribute('iB', this.b)
    this.geo.setAttribute('iColorA', this.ca)
    this.geo.setAttribute('iColorB', this.cb)
    this.geo.setAttribute('iStyle', this.style)
    this.geo.setAttribute('iFlow', this.flow)
    this.geo.setAttribute('iArc', this.arc)
    this.capacity = cap
  }

  /** 换主题后：混合方式跟着画法走 */
  setInk(ink: Ink) {
    this.material.blending = ink.uInk.value ? NormalBlending : AdditiveBlending
  }

  setResolution(w: number, h: number) {
    ;(this.material.uniforms.uResolution.value as Vector2).set(w, h)
  }

  /** 首次分配或上下文恢复时，不可只提交局部变化。 */
  touch() {
    this.batch?.ends.touch()
    this.batch?.styles.touch()
  }

  /** ends：每条边两端的世界坐标（6 个数），由渲染器按层高和抬升算好 */
  update(looks: EdgeLook[], ends: Float32Array, time: number, gl?: WebGLRenderer) {
    this.ensure(looks.length)
    let k = 0
    let curved = false
    let flowing = false
    for (let i = 0; i < looks.length; i++) {
      const l = looks[i]
      if (!l.visible || l.alpha <= 0.003) continue
      if (l.arc !== 0 || l.bend) curved = true
      if (l.flow > 0) flowing = true
      const ca = rgb(l.colorA)
      const cb = rgb(l.colorB)
      if (this.batch) {
        const positions = this.batch.ends
        const styles = this.batch.styles
        const at = k * 8
        const e = i * 6
        const moved = texel(positions.data, at, ends[e], ends[e + 1], ends[e + 2], l.arc)
          + texel(positions.data, at + 4, ends[e + 3], ends[e + 4], ends[e + 5], l.bend ?? 0)
        if (moved) positions.mark(k)
        const offset = k * 16
        const styled = texel(styles.data, offset, ca[0], ca[1], ca[2], 0)
          + texel(styles.data, offset + 4, cb[0], cb[1], cb[2], 0)
          + texel(styles.data, offset + 8, l.alpha, l.width, l.dash ? 1 : 0, l.intensity)
          + texel(styles.data, offset + 12, l.progress, l.fromTarget ? 1 : 0, l.flow, l.phase)
        if (styled) styles.mark(k)
        k++
        continue
      }
      write(this.a, k, ends[i * 6], ends[i * 6 + 1], ends[i * 6 + 2])
      write(this.b, k, ends[i * 6 + 3], ends[i * 6 + 4], ends[i * 6 + 5])
      write(this.ca, k, ca[0], ca[1], ca[2])
      write(this.cb, k, cb[0], cb[1], cb[2])
      write(this.style, k, l.alpha, l.width, l.dash ? 1 : 0, l.intensity)
      write(this.flow, k, l.progress, l.fromTarget ? 1 : 0, l.flow, l.phase)
      write(this.arc, k, l.arc, l.bend ?? 0)
      k++
    }
    const count = this.batch ? BATCH : 1
    this.geo.instanceCount = Math.ceil(k / count)
    // 只有直线时直接连首尾两对顶点；虚线、方向、进度依然用沿线插值的 t。
    this.geo.setDrawRange(curved ? 0 : count * SEGMENTS * 6, curved ? count * SEGMENTS * 6 : count * 6)
    if (this.batch) {
      this.batch.ends.commit(k, gl)
      this.batch.styles.commit(k, gl)
      this.material.uniforms.uCount.value = k
    }
    this.material.uniforms.uTime.value = time
    return flowing
  }

  private releaseBatch() {
    this.batch?.ends.texture.dispose()
    this.batch?.styles.texture.dispose()
    this.batch = null
    this.material.uniforms.uEnds.value = this.material.uniforms.uEdges.value = null
  }

  dispose() {
    this.releaseBatch()
    this.geo.dispose()
    this.material.dispose()
  }
}
