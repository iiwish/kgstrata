import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Box2, BufferAttribute, type InstancedBufferGeometry, type ShaderMaterial, Vector2, type WebGLRenderer } from 'three'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { shareBlurProgram } from '../src/renderer/bloom'
import { Edges } from '../src/renderer/edges'
import { createFog } from '../src/renderer/fog'
import { createInk } from '../src/renderer/ink'
import { Labels, type LabelItem } from '../src/renderer/labels'
import { MARK, Marks } from '../src/renderer/marks'
import { Nodes, screenRadius } from '../src/renderer/nodes'
import { DARK } from '../src/theme'
import type { BaseNode, EdgeLook, Looks, NodeLook } from '../src/types'
import { PICK_PX, overlapPoints, pickGap, pickPoint } from '../src/renderer/index'
import { dynamic, write } from '../src/renderer/upload'

// 渲染器里不碰 WebGL 的几块：指着哪个节点、实例缓冲每帧传多少

describe('泛光着色器', () => {
  it('各级使用同一程序，保留各自的采样次数、偏移和权重', () => {
    const pass = new UnrealBloomPass(new Vector2(320, 240), 0.38, 0.32, 1)
    const levels = pass.separableBlurMaterials
    const kernels = levels.map(({ uniforms: u }) => ({
      offsets: Float32Array.from(u.gaussianOffsets.value),
      weights: Float32Array.from(u.gaussianWeights.value),
      center: u.centerWeight.value,
    }))
    shareBlurProgram(pass)
    for (const [i, m] of levels.entries()) {
      expect(m.fragmentShader).toBe(levels[0].fragmentShader)
      expect(m.defines).toEqual(levels[0].defines)
      const n = kernels[i].offsets.length
      expect(m.uniforms.uPairs.value).toBe(n)
      expect(m.uniforms.centerWeight.value).toBe(kernels[i].center)
      expect(m.uniforms.gaussianOffsets.value.slice(0, n)).toEqual(kernels[i].offsets)
      expect(m.uniforms.gaussianWeights.value.slice(0, n)).toEqual(kernels[i].weights)
      expect(m.uniforms.gaussianWeights.value.length).toBe(m.defines.KERNEL_PAIRS)
    }
    pass.dispose()
  })

  it('遇到不支持的 three 模糊核时，保留整套原生着色器', () => {
    const pass = new UnrealBloomPass(new Vector2(320, 240), 0.38, 0.32, 1)
    const levels = pass.separableBlurMaterials
    delete levels.at(-1)!.uniforms.gaussianOffsets
    const before = levels.map((m) => m.fragmentShader)
    shareBlurProgram(pass)
    expect(levels.map((m) => m.fragmentShader)).toEqual(before)
    expect(levels.every((m) => !m.uniforms.uPairs)).toBe(true)
    pass.dispose()
  })
})

describe('大图批绘', () => {
  const line: EdgeLook = {
    visible: true, a: { x: 0, z: 0, layer: 0, lift: 0 }, b: { x: 1, z: 0, layer: 1, lift: 0 },
    colorA: '#ff0000', colorB: '#00ff00', alpha: 0.5, width: 1, arc: 0, intensity: 1,
    dash: true, flow: 0.25, phase: 0.75, progress: 0.5, fromTarget: true,
  }

  it('跨行和不满一批的线保留位置、颜色、方向和进度；隐藏线不占位，小图切回实例属性', () => {
    const renderer = new Edges(createFog(1, 2), createInk(DARK), 4096)
    const geo = renderer.mesh.geometry as InstancedBufferGeometry
    const lines = new Array<EdgeLook>(514).fill(line)
    lines[0] = { ...line, visible: false, arc: 2 }
    const ends = Float32Array.from({ length: lines.length * 6 }, (_, i) => i)
    renderer.update(lines, ends, 1)
    expect(geo.instanceCount).toBe(17)
    expect(geo.drawRange.count).toBe(32 * 6)
    expect(renderer.material.uniforms.uCount.value).toBe(513)
    const tex = renderer.material.uniforms.uEdges.value
    const positions = renderer.material.uniforms.uEnds.value
    expect(Array.from(positions.image.data.slice(512 * 8, 513 * 8))).toEqual([3078, 3079, 3080, 0, 3081, 3082, 3083, 0])
    expect(Array.from(tex.image.data.slice(512 * 16, 513 * 16))).toEqual([
      1, 0, 0, 0, 0, 1, 0, 0, 0.5, 1, 1, 1, 0.5, 1, 0.25, 0.75,
    ])
    lines[1] = { ...line, arc: 2 }
    renderer.update(lines, ends, 2)
    expect(geo.drawRange.count).toBe(32 * 24 * 6)
    expect(positions.image.data[3]).toBe(2)
    const release = vi.fn()
    tex.addEventListener('dispose', release)
    positions.addEventListener('dispose', release)
    renderer.update([line], ends, 3)
    expect(release).toHaveBeenCalledTimes(2)
    expect(geo.instanceCount).toBe(1)
    expect(geo.drawRange.count).toBe(6)
    expect(geo.getAttribute('iA').getY(0)).toBe(1)
    expect(renderer.material.defines.EDGE_BATCH).toBeUndefined()
    renderer.update(lines, ends, 4)
    expect(geo.instanceCount).toBe(17)
    renderer.dispose()
  })

  it('时间推进不重传边；端点与样式分别更新，跨行不越界，未绘制的修改不能丢', () => {
    const renderer = new Edges(createFog(1, 2), createInk(DARK), 4096)
    const lines = Array.from({ length: 600 }, () => ({ ...line, alpha: 0.1 }))
    const ends = new Float32Array(3600)
    renderer.update(lines, ends, 0)
    const { uEdges, uEnds, uTime } = renderer.material.uniforms
    const styles = uEdges.value, positions = uEnds.value
    const versions = () => [styles.version, positions.version]
    const [sv, pv] = versions()
    styles.onUpdate()
    positions.onUpdate()
    renderer.update(lines, ends, 1)
    expect(versions()).toEqual([sv, pv])
    expect(uTime.value).toBe(1)
    lines[255].width = 3
    lines[256].phase = 0.2
    renderer.update(lines, ends, 2)
    expect(versions()).toEqual([sv + 1, pv])
    expect(styles.updateRanges).toEqual([{ start: 255 * 16, count: 16 }, { start: 256 * 16, count: 16 }])
    lines[511].alpha = 1
    ends[6] = 3
    renderer.update(lines, ends, 3)
    expect(styles.updateRanges).toEqual([])
    expect(positions.updateRanges).toEqual([{ start: 8, count: 8 }])
    expect(versions()).toEqual([sv + 1, pv + 1])
    renderer.touch()
    expect(positions.updateRanges).toEqual([])
    expect(versions()).toEqual([sv + 2, pv + 2])
    renderer.dispose()
  })

  it('边纹理扩容复用带子几何；大范围变化合并为一次完整上传', () => {
    const renderer = new Edges(createFog(1, 2), createInk(DARK), 4096)
    const geom = renderer.mesh.geometry
    const lines = new Array<EdgeLook>(800).fill(line)
    const ends = new Float32Array(4800)
    renderer.update(lines.slice(0, 512), ends, 0)
    const tex = renderer.material.uniforms.uEnds
    const first = tex.value
    const release = vi.fn()
    geom.addEventListener('dispose', release)
    renderer.update(lines, ends, 1)
    expect(release).not.toHaveBeenCalled()
    expect(tex.value).not.toBe(first)
    tex.value.onUpdate()
    const version = tex.value.version
    renderer.update(lines, ends.fill(2), 2)
    expect(tex.value.version).toBe(version + 1)
    expect(tex.value.updateRanges).toEqual([])
    renderer.dispose()
  })

  it('同一列连续变化跨行合并，保留独立区间，恢复后整张重传', () => {
    const renderer = new Edges(createFog(1, 2), createInk(DARK), 4096)
    const lines = Array.from({ length: 1300 }, () => ({ ...line }))
    const ends = new Float32Array(lines.length * 6)
    const copy = vi.fn((_from, _to, rect: Box2, pos: Vector2) => [rect.min.toArray(), rect.max.toArray(), pos.toArray()])
    const gl = { copyTextureToTexture: copy } as unknown as WebGLRenderer
    const draw = () => renderer.update(lines, ends, 0, gl)
    draw()
    expect(copy).not.toHaveBeenCalled()
    const { uEdges, uEnds } = renderer.material.uniforms
    const styles = uEdges.value, positions = uEnds.value
    styles.onUpdate()
    positions.onUpdate()
    const version = positions.version
    for (const i of [258, 514, 770]) {
      lines[i].width++
      ends[i * 6] = 3
    }
    lines[1027].width++
    draw()
    expect(copy.mock.results.map((r) => r.value)).toEqual([
      [[4, 1], [6, 4], [4, 1]], [[8, 1], [12, 4], [8, 1]],
    ])
    expect(copy.mock.calls[0][0].image.data).toBe(positions.image.data)
    expect(copy.mock.calls[1][1]).toBe(styles)
    expect(positions.version).toBe(version)
    expect(positions.updateRanges).toEqual([])
    expect(styles.updateRanges).toEqual([{ start: 1027 * 16, count: 16 }])
    draw()
    renderer.touch()
    ends[258 * 6] = ends[514 * 6] = 7
    draw()
    expect(copy).toHaveBeenCalledTimes(2)
    expect(positions.version).toBe(version + 1)
    expect(positions.updateRanges).toEqual([])
    renderer.dispose()
  })

  it.each([0, 4096])('平行偏移走曲线几何，清除时回到直线，不重传样式 (%i)', (limit) => {
    const renderer = new Edges(createFog(1, 2), createInk(DARK), limit)
    const lines = new Array<EdgeLook>(512).fill({ ...line, arc: 0 })
    const ends = new Float32Array(512 * 6)
    const geo = renderer.mesh.geometry
    const draw = () => renderer.update(lines, ends, 0)
    draw()
    const straight = geo.drawRange.count
    const { uEnds, uEdges } = renderer.material.uniforms
    const bend = () => limit ? uEnds.value.image.data[11 * 8 + 7] : geo.getAttribute('iArc').getY(11)
    const style = limit ? uEdges.value : geo.getAttribute('iStyle') as BufferAttribute
    const version = style.version
    lines[11] = { ...lines[11], bend: -7 }
    draw()
    expect(bend()).toBe(-7)
    expect(geo.drawRange.count).toBeGreaterThan(straight)
    lines[11] = lines[0]
    draw()
    expect(bend()).toBe(0)
    expect(geo.drawRange.count).toBe(straight)
    expect(style.version).toBe(version)
    renderer.dispose()
  })

  it.each([0, 4096])('流光只在有可见动态线时要求连续绘制 (%i)', (limit) => {
    const renderer = new Edges(createFog(1, 2), createInk(DARK), limit)
    const lines = new Array<EdgeLook>(512).fill({ ...line, flow: 0 })
    const ends = new Float32Array(512 * 6)
    lines[0] = { ...line, visible: false }
    lines[1] = { ...line, alpha: 0 }
    expect(renderer.update(lines, ends, 0)).toBe(false)
    lines[2] = line
    expect(renderer.update(lines, ends, 1)).toBe(true)
    expect(renderer.update([], ends, 2)).toBe(false)
    renderer.dispose()
  })

  it('没有 WebGL 2 时走实例缓冲，空帧不画上一帧的线', () => {
    const renderer = new Edges(createFog(1, 2), createInk(DARK))
    const geo = renderer.mesh.geometry as InstancedBufferGeometry
    renderer.update(new Array(700).fill(line), new Float32Array(4200), 1)
    expect(geo.instanceCount).toBe(700)
    expect(geo.getAttribute('iFlow').getZ(699)).toBe(0.25)
    const flow = geo.getAttribute('iFlow') as BufferAttribute
    flow.onUploadCallback()
    const version = flow.version
    const lines = new Array<EdgeLook>(700).fill(line)
    renderer.update(lines, new Float32Array(4200), 2)
    expect(flow.version).toBe(version)
    lines[695] = { ...line, progress: 0.1 }
    renderer.update(lines, new Float32Array(4200), 3)
    expect(flow.updateRanges).toEqual([{ start: 695 * 4, count: 4 }])
    renderer.update([], new Float32Array(), 2)
    expect(geo.instanceCount).toBe(0)
    renderer.dispose()
  })

  it('原地改节点颜色只上传该节点四个顶点的颜色，隐藏后槽位随可见次序重排', () => {
    const renderer = new Nodes(createFog(1, 2), createInk(DARK))
    const nodes: BaseNode[] = ['a', 'b', 'c'].map((id) => ({ id, layer: 0, shape: 'bead', r: 1, group: -1, mono: false, mag: 1 }))
    const looks = nodes.map(() => ({ visible: true, layer: 0, scale: 1, intensity: 0.8, alpha: 0.9, color: '#3478ad' } as NodeLook))
    const world = Float32Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9)
    renderer.build(nodes)
    const update = () => renderer.update(nodes, looks, world, 600, [1])
    update()
    const geo = renderer.mesh.geometry
    const attrs = ['iCenter', 'iColor', 'iParams', 'iSize'].map((key) => geo.getAttribute(key) as BufferAttribute)
    for (const a of attrs) a.onUploadCallback()
    const versions = attrs.map((a) => a.version)
    update()
    expect(attrs.map((a) => a.version)).toEqual(versions)
    looks[1].color = '#ffffff'
    update()
    expect(attrs.map((a) => a.updateRanges)).toEqual([[], [{ start: 12, count: 12 }], [], []])
    looks[0].visible = false
    update()
    expect(geo.drawRange.count).toBe(12)
    expect(attrs[0].getX(0)).toBe(4)
    expect(attrs[1].getX(0)).toBe(1)
    renderer.dispose()
  })

  it('节点保持可见次序，四个顶点一起更新，大批次索引不截断', () => {
    const renderer = new Nodes(createFog(1, 2), createInk(DARK))
    const n: BaseNode = { id: 'a', layer: 0, shape: 'tablet', r: 1, group: -1, mono: false, mag: 1 }
    const look = { visible: true, layer: 0, scale: 1, intensity: 1, alpha: 1, color: '#ffffff' } as NodeLook
    renderer.build(new Array(17000).fill(n))
    const geo = renderer.mesh.geometry
    expect(geo.index!.getX(17000 * 6 - 2)).toBe(67999)
    renderer.update([n, n, n], [look, { ...look, visible: false }, look], Float32Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9), 600, [1])
    expect(geo.drawRange.count).toBe(12)
    expect(Array.from(geo.getAttribute('iCenter').array.slice(12, 24))).toEqual([7, 8, 9, 7, 8, 9, 7, 8, 9, 7, 8, 9])
    renderer.dispose()
  })

  it('标记脉冲只改参数，移除后不重传空槽位', () => {
    const marks = new Marks(createFog(1, 2), createInk(DARK), 10)
    const attrs = ['iCenter', 'iColor', 'iMark'].map((key) => marks.mesh.geometry.getAttribute(key) as BufferAttribute)
    const draw = (progress: number) => {
      marks.begin()
      marks.push(2, 3, 4, 0.5, '#4060ff', 0.9, MARK.pulse, progress)
      marks.end()
    }
    draw(0.1)
    for (const a of attrs) a.onUploadCallback()
    draw(0.2)
    expect(attrs.map((a) => a.updateRanges)).toEqual([[], [], [{ start: 0, count: 4 }]])
    const version = attrs[2].version
    attrs[2].onUploadCallback()
    marks.begin()
    marks.end()
    expect(marks.mesh.count).toBe(0)
    expect(attrs[2].version).toBe(version)
    marks.dispose()
  })

  it('已上传的图集只复制新增标签矩形，命中缓存不复制，恢复时整张重传', () => {
    const ctx = { fillRect() {}, strokeText() {}, fillText() {}, measureText: () => ({ width: 40 }) }
    vi.stubGlobal('window', { devicePixelRatio: 1.25 })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) })
    try {
      const labels = new Labels(DARK, 10)
      const tex = (labels.mesh.material as ShaderMaterial).uniforms.uAtlas.value
      const copy = vi.fn((_from, _to, rect: Box2, pos: Vector2) => [rect.clone(), pos.clone()] as const)
      const capabilities = { isWebGL2: true }
      const gl = { capabilities, copyTextureToTexture: copy } as unknown as WebGLRenderer
      const item: LabelItem = {
        point: { x: 450, y: 300, depth: 10, radius: 5 }, parent: -1, alpha: 1,
        look: { text: 'a', size: 12, alpha: 1, priority: 0, strike: false, color: '#ffffff', weight: 400 },
      }
      const update = () => {
        labels.update([item], 900, 600, 1)
        labels.upload(gl)
      }
      update()
      expect(copy).not.toHaveBeenCalled()
      tex.onUpdate()
      const version = tex.version
      item.look.text = 'b'
      update()
      const [rect, pos] = copy.mock.results[0].value
      expect(rect.min).toEqual(pos)
      expect(rect.min.x).toBeGreaterThan(0)
      expect(rect.max.x).toBeLessThan(150)
      expect(rect.max.y).toBe(tex.image.height)
      expect(rect.min.y).toBeGreaterThan(tex.image.height - 60)
      expect(Number.isInteger(rect.min.x)).toBe(true)
      item.look.color = '#000000'
      update()
      expect(copy).toHaveBeenCalledOnce()
      expect(tex.version).toBe(version)
      labels.touch()
      item.look.text = 'c'
      update()
      expect(copy).toHaveBeenCalledOnce()
      expect(tex.version).toBe(version + 1)
      tex.onUpdate()
      capabilities.isWebGL2 = false
      item.look.text = 'd'
      update()
      expect(copy).toHaveBeenCalledOnce()
      expect(tex.version).toBe(version + 2)
      const fade = () => labels.update([item], 900, 600, 0.016)
      item.alpha = 0.3
      expect(fade()).toBe(true)
      for (let i = 0; i < 60; i++) fade()
      expect(fade()).toBe(false)
      item.alpha = 0
      expect(fade()).toBe(true)
      for (let i = 0; i < 60; i++) fade()
      expect(fade()).toBe(false)
      expect(labels.mesh.count).toBe(0)
      labels.dispose()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('新增标签扩高图集，已缓存的标签保留原像素位置', () => {
    const drawImage = vi.fn()
    const ctx = { fillRect() {}, strokeText() {}, fillText() {}, measureText: () => ({ width: 140 }), drawImage }
    vi.stubGlobal('window', { devicePixelRatio: 1 })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) })
    try {
      const labels = new Labels(DARK, 160)
      const mat = labels.mesh.material as ShaderMaterial
      // 13 个一排，11 排文字超过初始 256 像素的高度。
      const items: LabelItem[] = Array.from({ length: 143 }, (_, i) => ({
        point: { x: 150 + (i % 13) * 210, y: 900 - Math.floor(i / 13) * 80, depth: 10, radius: 5 }, parent: -1, alpha: 1,
        look: { text: 'item' + i, size: 12, alpha: 1, priority: 0, strike: false, color: '#ffffff', weight: 400 },
      }))
      labels.update(items.slice(0, 1), 3000, 1000, 1)
      const old = mat.uniforms.uAtlas.value.image
      mat.uniforms.uAtlas.value.onUpdate()
      const version = mat.uniforms.uAtlas.value.version
      const uv = labels.mesh.geometry.getAttribute('iUv')
      const bottom = (1 - uv.getY(0)) * old.height
      labels.update(items, 3000, 1000, 1)
      const atlas = mat.uniforms.uAtlas.value.image
      expect(drawImage).toHaveBeenCalledWith(old, 0, 0)
      expect(atlas.height).toBeGreaterThan(old.height)
      expect(mat.uniforms.uAtlas.value.version).toBeGreaterThan(version)
      expect((1 - uv.getY(0)) * atlas.height).toBe(bottom)
      expect(labels.mesh.count).toBe(items.length)
      labels.dispose()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('屏幕空间标签避让', () => {
  let labels: Labels
  const fillText = vi.fn()
  const item = (text: string, x: number, y = 100, priority = 1): LabelItem => ({
    point: { x, y, depth: 10, radius: 4 }, parent: -1, alpha: 1,
    look: { text, size: 12, alpha: 1, priority, strike: false, color: '#ffffff', weight: 400 },
  })
  beforeEach(() => {
    const ctx = { fillRect() {}, strokeText() {}, fillText: fillText.mockClear(), measureText: () => ({ width: 40 }) }
    vi.stubGlobal('window', { devicePixelRatio: 1 })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) })
    labels = new Labels(DARK, 8)
  })
  afterEach(() => {
    labels.dispose()
    vi.unstubAllGlobals()
  })

  it('密集节点上下错开，拉开后保持原侧；命中随文字移动，引线不命中，图集不重画', () => {
    const items = [item('a', 70), item('b', 90)]
    const stem = labels.mesh.geometry.getAttribute('iStem')
    const rect = labels.mesh.geometry.getAttribute('iRect')
    labels.update(items, 300, 200, 1)
    expect(labels.mesh.count).toBe(2)
    expect(stem.getY(0)).toBeGreaterThan(0)
    expect(stem.getY(1)).toBeLessThan(0)
    expect(rect.getW(0)).toBeLessThan(96)
    expect(rect.getY(1)).toBeGreaterThan(104)
    expect(labels.pick(90, 120)).toBe(1)
    expect(labels.pick(90, 108)).toBe(-1)
    items[1].point.x = 180
    labels.update(items, 300, 200, 1, 11)
    expect(stem.getY(1)).toBeLessThan(0)
    expect(labels.pick(90, 120)).toBe(-1)
    expect(labels.pick(180, 120)).toBe(1)
    expect(fillText).toHaveBeenCalledTimes(2)
    labels.resetFades()
    expect(labels.pick(180, 120)).toBe(-1)
  })

  it('同侧的标签在边界小幅往返时不闪烁；真正重叠时立即让位，留出余量再进入', () => {
    const items = [item('a', 70, 180), item('b', 125, 180)]
    const frame = (x: number) => {
      items[1].point.x = x
      labels.update(items, 300, 200, 0.016)
      return labels.mesh.count
    }
    labels.update(items, 300, 200, 1)
    // 含留白的宽度为 46。47 像素能保持，但不足以让已隐藏的标签出现。
    expect([117, 119, 117, 115, 117, 119, 117, 121].map(frame)).toEqual([2, 2, 2, 1, 1, 1, 1, 2])
    items[1].look.priority = 2
    expect(frame(90)).toBe(1)
    expect(labels.pick(90, 155)).toBe(1)
    items[1].look.priority = 1
    expect(frame(90)).toBe(1)
    expect(labels.pick(90, 155)).toBe(1)
  })

  it('淡出文字不可点，不盖住新标签；降到零个时清理命中', () => {
    const items = [item('a', 70, 180), item('b', 70, 180)]
    labels.update(items, 300, 200, 1)
    items[0].look.alpha = items[1].look.alpha = 0
    labels.update(items, 300, 200, 0.016)
    expect(labels.mesh.count).toBe(1)
    expect(labels.pick(70, 155)).toBe(-1)
    items[1].look.alpha = 1
    labels.update(items, 300, 200, 0.016)
    expect(labels.mesh.count).toBe(1)
    labels.update(items, 300, 200, 1)
    expect(labels.pick(70, 155)).toBe(1)
    expect(labels.update(items, 300, 200, 0.016, 0, 0)).toBe(false)
    expect(labels.mesh.count).toBe(0)
    expect(labels.pick(70, 155)).toBe(-1)
  })

  it('面板边缘的主标签向内排，旧名随主标签换侧，不单独出现', () => {
    const main = item('new', 35, 45)
    const old = { ...item('old', 35, 45, 0), parent: 0, point: main.point }
    const update = () => labels.update([main, old], 300, 200, 1, 0, 10, 0, { left: 30, top: 40, right: 30, bottom: 20 })
    update()
    const r = labels.mesh.geometry.getAttribute('iRect')
    expect(labels.mesh.count).toBe(2)
    expect(r.getX(0)).toBe(30)
    expect(r.getY(0)).toBeGreaterThan(45)
    expect(r.getW(1)).toBeGreaterThan(r.getW(0))
    expect(labels.pick(50, 90)).toBe(1)
    main.look.alpha = 0
    update()
    expect(labels.mesh.count).toBe(0)
    main.look.alpha = 1
    main.point.x = 25
    update()
    expect(labels.mesh.count).toBe(0)
  })

  it('低优先级文字不盖住更重要的节点中心', () => {
    const items = [item('focus', 90, 75, 3), item('b', 90, 100)]
    labels.update(items, 300, 200, 1)
    expect(labels.mesh.count).toBe(2)
    expect(labels.pick(90, 75)).toBe(-1)
    expect(labels.pick(90, 120)).toBe(1)
  })
})

describe('指着哪个节点', () => {
  it('重叠点按深度排列，排除隐藏和未投影节点；不让邻近热区打断明确点击', () => {
    const points = [20, 5, 10, 0, 3, 2].map(depth => ({ x: 30, y: 20, radius: 3, depth }))
    const looks = { nodes: points.map(() => ({ visible: true, alpha: 1 })) } as Looks
    looks.nodes[4].visible = false
    looks.nodes[5].alpha = 0.1
    const at = () => overlapPoints(points, 30, 20, looks, true, 1)
    const choices = at()
    expect(choices.map(v => v.index)).toEqual([1, 2, 0])
    points[0].x += 4
    points[2].x += 5
    expect(at()).toEqual([])
    expect(choices[2].x).toBe(30)
  })
  it('热区接近时才消歧，手指比鼠标宽容，点到名称则直接选定', () => {
    const points = [40, 63, 74].map(x => ({ x, y: 20, radius: 2, depth: 10 }))
    const looks = { nodes: points.map(() => ({ visible: true, alpha: 1 })) } as Looks
    expect(overlapPoints(points, 50, 20, looks, false, 0)).toEqual([])
    expect(overlapPoints(points, 50, 20, looks, true, 0).map(n => n.index)).toEqual([0, 1])
    expect(overlapPoints(points, 50, 20, looks, true, 1, 1)).toEqual([])
    expect(overlapPoints(points, 51, 20, looks, false, 0)).toHaveLength(2)
  })
  it('使用着色器的最小半径和亮色放大系数，轻点比鼠标多留 8 个 CSS 像素', () => {
    expect(screenRadius(0.2, false)).toBe(1)
    expect(screenRadius(0.2, true)).toBeCloseTo(1.7)
    expect(screenRadius(10, true)).toBeCloseTo(11.8)
    expect(pickGap(18, 2)).toBeNull()
    expect(pickGap(18, 2, true)).toBe(16)
    expect(pickGap(22, 2, true)).toBeNull()
  })
  it('实际点中优先，重叠取前景；触屏先认文字再比边缘距离，隐藏与未投影节点不参与', () => {
    const points = [
      { x: 50, y: 50, radius: 3, depth: 10 },
      { x: 60, y: 50, radius: 9, depth: 5 },
      { x: 100, y: 50, radius: 2, depth: 3 },
    ]
    const looks = { nodes: points.map(() => ({ visible: true, alpha: 1 })) } as Looks
    const pick = (x: number, name = -1) => pickPoint(points, x, 50, looks, true, name)
    expect(pick(52, 2)).toBe(1)
    expect(pick(50, 2)).toBe(0)
    expect(pick(40, 2)).toBe(2)
    expect(pickPoint(points, 40, 50, looks, false, 2)).toBe(0)
    expect(pick(80)).toBe(1)
    looks.nodes[2].visible = false
    expect(pick(40, 2)).toBe(0)
    looks.nodes[0].alpha = 0.1
    expect(pick(40)).toBe(1)
    points[1].depth = 0
    expect(pick(40)).toBe(-1)
  })
  it('小节点：离中心 PICK_PX 以内都算，越近越好', () => {
    expect(pickGap(PICK_PX - 1, 3)).toBe(PICK_PX - 4)
    expect(pickGap(PICK_PX, 3)).toBeNull()
    expect(pickGap(5, 3)!).toBeLessThan(pickGap(9, 3)!)
  })
  it('放大以后的大节点：圆里哪儿都点得中，圆外就不算', () => {
    expect(pickGap(38, 40)).toBe(0)
    expect(pickGap(41, 40)).toBeNull()
  })
  it('落在两个圆里的都是 0：由远近分先后', () => {
    expect(pickGap(2, 20)).toBe(pickGap(18, 20))
  })
})

describe('实例缓冲增量上传', () => {
  it('相邻变化合并，远处分段，未绘制前反向覆盖仍保留所有变化', () => {
    const attr = dynamic(new BufferAttribute(new Float32Array(300), 3))
    write(attr, 1, 1)
    write(attr, 2, 1)
    write(attr, 50, 1)
    expect(attr.updateRanges).toEqual([{ start: 3, count: 6 }, { start: 150, count: 3 }])
    write(attr, 48, 1)
    expect(attr.updateRanges[1]).toEqual({ start: 144, count: 9 })
    expect(attr.version).toBe(1)
    attr.onUploadCallback()
    expect(attr.updateRanges).toEqual([])
    write(attr, 48, 1)
    expect(attr.version).toBe(1)
  })
  it('不发送空区间，近邻合为一次上传', () => {
    const attr = dynamic(new BufferAttribute(new Float32Array(1000), 1))
    write(attr, 0, 0)
    expect(attr.version).toBe(0)
    for (let i = 0; i < 1000; i += 20) write(attr, i, 0.1)
    expect(attr.updateRanges).toEqual([{ start: 0, count: 981 }])
  })
  it('稀疏变化保留最大的七处间隙，不把尾部远处的修改连成一整段', () => {
    const attr = dynamic(new BufferAttribute(new Float32Array(10000), 1))
    const ids = [0, 400, 600, 1100, 1300, 2000, 2800, 3800, 5000, 9900]
    for (const i of ids) write(attr, i, 1)
    expect(attr.updateRanges).toEqual([
      { start: 0, count: 1 }, { start: 400, count: 201 }, { start: 1100, count: 201 },
      { start: 2000, count: 1 }, { start: 2800, count: 1 }, { start: 3800, count: 1 },
      { start: 5000, count: 1 }, { start: 9900, count: 1 },
    ])
  })
  it('r159 以前的接口：把多处修改合并到单段 updateRange', () => {
    const old = { array: new Float32Array(400), itemSize: 4, needsUpdate: false, updateRange: { offset: 0, count: -1 } }
    write(old as unknown as BufferAttribute, 7, 2)
    write(old as unknown as BufferAttribute, 2, 3)
    expect(old.updateRange).toEqual({ offset: 8, count: 24 })
    expect(old.needsUpdate).toBe(true)
  })
})
