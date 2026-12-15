import type { ShaderMaterial } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import { small } from './fixtures/small'
import { rgb } from '../src/color'
import { Strata } from '../src/engine'
import { layoutStrata } from '../src/layout'
import { StrataError } from '../src/locale'
import { buildModel, nodeColor } from '../src/model'
import { StrataRenderer } from '../src/renderer'
import { Edges } from '../src/renderer/edges'
import { createFog, placeFog, type Fog } from '../src/renderer/fog'
import { Marks } from '../src/renderer/marks'
import { Nodes } from '../src/renderer/nodes'
import { Plates } from '../src/renderer/plates'
import { normalize, project } from '../src/resolve'
import { Styler } from '../src/styler'
import { DARK, LIGHT, backdropOf, createTheme, inkOf } from '../src/theme'
import { createInk } from '../src/renderer/ink'

// 主题按实例：createTheme 的结果互不相干；雾一个渲染器一份。
// 要 WebGL 上下文的部分（整个 StrataRenderer 跑起来、两个实例同时画）在这里测不了，只测不碰上下文的那些零件。

describe('主题', () => {
  it('不写就是 DARK 的一份拷贝：值一样，对象不是同一个', () => {
    const t = createTheme()
    expect(t).toEqual(DARK)
    expect(t).not.toBe(DARK)
    expect(t.palette).not.toBe(DARK.palette)
    expect(t.label).not.toBe(DARK.label)
  })

  it('DARK 是冻住的', () => {
    expect(Object.isFrozen(DARK)).toBe(true)
    expect(Object.isFrozen(DARK.palette)).toBe(true)
    expect(Object.isFrozen(DARK.label)).toBe(true)
  })

  it('覆盖：对象逐层合并，数组整个替换，别的项不动', () => {
    const t = createTheme({ accent: '#ff0000', label: { primary: '#000000' }, palette: ['#111111'], magnitude: [1, 1] })
    expect(t.accent).toBe('#ff0000')
    expect(t.label).toEqual({ ...DARK.label, primary: '#000000' })
    expect(t.palette).toEqual(['#111111'])
    expect(t.magnitude).toEqual([1, 1])
    expect(t.backdrop).toEqual(DARK.backdrop)
    expect(t.fog).toEqual(DARK.fog)
  })

  it('只给 background：背景渐变按它推出来；给了 backdrop 就用给的', () => {
    const white = createTheme({ background: '#ffffff' })
    expect(white.backdrop).toEqual(backdropOf('#ffffff'))
    expect(white.backdrop.mid).toBe('#ffffff')
    expect(white.backdrop).not.toEqual(DARK.backdrop)
    // 亮背景：四周只压暗一点
    expect(white.backdrop.edge).toBe('#f0f0f0')
    // 暗背景：四周压得多，中间提一点
    const dark = backdropOf('#101010')
    expect(dark).toEqual({ center: '#1a1a1a', mid: '#101010', edge: '#070707' })
    expect(createTheme({ background: '#fff', backdrop: { center: '#123456' } }).backdrop).toEqual({ ...DARK.backdrop, center: '#123456' })
    // 认不得的颜色、没给 background：DARK 的渐变
    expect(backdropOf('rgb(0, 0, 0)')).toEqual(DARK.backdrop)
    expect(createTheme({ accent: '#ff0000' }).backdrop).toEqual(DARK.backdrop)
  })

  it('雾的远近是相对镜头距离的：主题里改了每帧都起作用', () => {
    const fog = createFog(0, 0)
    placeFog(fog, 100, createTheme({ fog: { near: 30 } }).fog)
    expect(fog.uFogNear.value).toBe(130)
    expect(fog.uFogFar.value).toBe(100 + DARK.fog.far)
    placeFog(fog, 50, DARK.fog)
    expect([fog.uFogNear.value, fog.uFogFar.value]).toEqual([62, 175])
  })

  it('两个 createTheme 的结果互不影响，也不影响 DARK', () => {
    const over = { palette: ['#111111', '#222222'], label: { primary: '#000000' } }
    const a = createTheme(over)
    const b = createTheme(over)
    ;(a.palette as string[])[0] = '#abcdef'
    ;(a.label as { primary: string }).primary = '#abcdef'
    ;(a.haloSize as number[])[0] = 99
    expect(b.palette[0]).toBe('#111111')
    expect(b.label.primary).toBe('#000000')
    expect(b.haloSize[0]).toBe(DARK.haloSize[0])
    // 覆盖用的对象也没被拿去共用
    expect(over.palette[0]).toBe('#111111')
    expect(DARK.haloSize[0]).toBe(3)
  })

  it('主题一路传下去：色板、点阵色、节点本色、样式都按实例的主题', () => {
    const data = small(2)
    const palette = ['#ff0000', '#00ff00', '#0000ff']
    const t = createTheme({ palette, tone: { primary: '#010203', aligned: '#040506' }, starWhite: 0, accent: '#123456' })
    const r = project(normalize(data, { palette: t.palette }).data)
    const lay = layoutStrata(r, { radius: 26 })
    const m = buildModel(r, lay, t)
    const d = buildModel(project(normalize(data).data), lay)
    const groupsWithoutColor = new Set((data.groupings ?? []).flatMap((g) => g.groups.filter((x) => !x.color).map((x) => `${g.id}/${x.id}`)))
    expect(groupsWithoutColor.size).toBeGreaterThan(0)
    for (const g of r.groups) if (groupsWithoutColor.has(g.id)) expect(palette).toContain(g.color)
    expect(m.renderer.plates.plates.map((p) => p.tone)).toEqual(m.renderer.plates.plates.map((p) => (p.index === m.renderer.anchor ? '#010203' : '#040506')))
    expect(d.renderer.plates.plates.every((p) => p.tone === DARK.tone.primary)).toBe(true)
    // starWhite 0：节点本色就是组的颜色
    const i = m.base.nodes.findIndex((n) => n.group >= 0)
    expect(nodeColor(m, i)).toBe(m.groupColors[m.base.nodes[i].group])
    const looks = new Styler(m).resolve({ hover: -1, selected: -1, focusLayer: null, stage: null, spot: { rank: m.base.nodes.map((_, k) => (k === i ? 1 : 0)) }, group: -1, time: 0 })
    expect(looks.nodes[i].ring?.color).toBe('#123456')
  })
})

describe('亮色主题', () => {
  it('面板上的正文、辅助文字和强调色在浅底上都有足够的对比度', () => {
    const luminance = (hex: string) => {
      const [r, g, b] = rgb(hex)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    for (const color of [LIGHT.label.primary, LIGHT.label.secondary, LIGHT.plate.caption, LIGHT.accent]) {
      expect((luminance(LIGHT.background) + 0.05) / (luminance(color) + 0.05)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('浅底标签加大、加重，选中时仍有独立的强调层级', () => {
    const data = project(normalize(small(2)).data)
    const layout = layoutStrata(data, { radius: 26 })
    const state = { hover: -1, selected: -1, focusLayer: null, stage: null, spot: null, group: -1, time: 0 }
    const dark = new Styler(buildModel(data, layout, DARK)).resolve(state)
    const light = new Styler(buildModel(data, layout, LIGHT))
    const rest = light.resolve(state).nodes[0].label!
    expect(rest.size).toBeGreaterThan(dark.nodes[0].label!.size)
    expect(rest.weight).toBe(500)
    const selected = light.resolve({ ...state, selected: 0 }).nodes[0]
    expect(selected.label).toMatchObject({ weight: 600, color: LIGHT.highlight, full: true })
    expect(selected.ring?.alpha).toBeGreaterThan(0)
    expect(light.resolve(state).nodes[0].label?.weight).toBe(500)
  })

  it("scheme: 'light' 盖在 LIGHT 上；别的覆盖照常；不写还是 DARK", () => {
    expect(createTheme({ scheme: 'light' })).toEqual(LIGHT)
    expect(Object.isFrozen(LIGHT)).toBe(true)
    const t = createTheme({ scheme: 'light', accent: '#ff0000' })
    expect(t.accent).toBe('#ff0000')
    expect(t.palette).toEqual(LIGHT.palette)
    expect(t.diffScheme).toBe('light')
    // 亮色里只给 background：渐变照样按它推
    expect(createTheme({ scheme: 'light', background: '#ffffff' }).backdrop).toEqual(backdropOf('#ffffff'))
    expect(createTheme().scheme).toBe('dark')
  })

  it('inkOf：为暗底挑的浅色压深、色相不变；够深的原样；认不得的原样', () => {
    const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0) / 255
    for (const c of DARK.palette) {
      const ink = inkOf(c)
      expect(lum(ink)).toBeLessThan(lum(c))
      expect(lum(ink)).toBeLessThan(0.6)
    }
    // 蓝还是蓝
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(inkOf('#58c6ff').slice(i, i + 2), 16))
    expect(b).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(r)
    // 压过的再压一遍不动
    for (const c of LIGHT.palette) expect(inkOf(c)).toBe(c)
    expect(LIGHT.palette).toEqual(DARK.palette.map(inkOf))
    expect(inkOf('#333333')).toBe('#333333')
    expect(inkOf('rgb(1, 2, 3)')).toBe('rgb(1, 2, 3)')
  })

  it('recede：配角层的节点和层内的线再退一步，跨层的线不动；能自己设；夜景不变', () => {
    const r = project(normalize(small(2)).data)
    const lay = layoutStrata(r, { radius: 26 })
    // 第 0 层是主角，第 1 层是配角
    const state = { hover: -1, selected: -1, focusLayer: null, stage: { levels: [1, 0.5], sides: [0, 1] }, spot: null, group: -1, time: 0 }
    const looksOf = (theme: Parameters<typeof buildModel>[2]) => {
      const m = buildModel(r, lay, theme)
      const L = new Styler(m).resolve(state)
      const side = m.base.nodes.findIndex((n) => n.layer === 1)
      const inner = m.base.edges.findIndex((e) => e.kind !== 'cross' && m.base.nodes[e.s].layer === 1)
      const cross = m.base.edges.findIndex((e) => e.kind === 'cross')
      return { node: L.nodes[side].intensity, inner: L.edges[inner].alpha, cross: L.edges[cross].alpha }
    }
    const dark = looksOf(DARK)
    const light = looksOf(LIGHT)
    const mine = looksOf(createTheme({ scheme: 'light', recede: 0.8 }))
    expect(createTheme({ scheme: 'light', recede: 0.8 }).recede).toBe(0.8)
    // recede 0.4、分量 0.5：再乘 0.7
    expect(light.node).toBeCloseTo(dark.node * 0.7, 5)
    expect(light.inner).toBeCloseTo(dark.inner * 0.7, 5)
    expect(light.cross).toBeCloseTo(dark.cross, 5)
    expect(mine.node).toBeCloseTo(dark.node * 0.9, 5)
    expect(looksOf(createTheme({ recede: 1 }))).toEqual(dark)
    // 两层一样重：谁也不是配角，亮色不额外退
    const even = { ...state, stage: { levels: [0.5, 0.5], sides: [0.5, 0.5] } }
    const m0 = buildModel(r, lay, DARK)
    const m1 = buildModel(r, lay, LIGHT)
    const k = m0.base.nodes.findIndex((n) => n.layer === 1)
    expect(new Styler(m1).resolve(even).nodes[k].intensity).toBeCloseTo(new Styler(m0).resolve(even).nodes[k].intensity, 5)
  })

  it('模型里的组色：亮色下压深，夜景原样', () => {
    const r = project(normalize(small(2)).data)
    const lay = layoutStrata(r, { radius: 26 })
    const dark = buildModel(r, lay)
    const light = buildModel(r, lay, LIGHT)
    expect(dark.groupColors).toEqual(r.groups.map((g) => g.color))
    expect(light.groupColors).toEqual(r.groups.map((g) => inkOf(g.color)))
    expect(light.renderer.plates.groups.map((g) => g.color)).toEqual(light.groupColors)
  })
})

describe('雾：一个渲染器一份', () => {
  /** 一个渲染器里挂雾的四样材质 */
  function parts(fog: Fog) {
    const ink = createInk(DARK)
    const nodes = new Nodes(fog, ink)
    const edges = new Edges(fog, ink)
    const marks = new Marks(fog, ink, 16)
    const plates = new Plates(DARK, fog, ink)
    const uniforms = [
      (nodes.mesh.material as ShaderMaterial).uniforms,
      edges.material.uniforms,
      (marks.mesh.material as ShaderMaterial).uniforms,
    ]
    return { nodes, edges, marks, plates, uniforms }
  }

  it('初值原样；按镜头的距离摆；两份互不影响', () => {
    const a = createFog(70, 190)
    const b = createFog(10, 20)
    expect(a.uFogNear.value).toBe(70)
    expect(a.uFogFar.value).toBe(190)
    placeFog(a, 100)
    expect(a.uFogNear.value).toBe(112)
    expect(a.uFogFar.value).toBe(225)
    expect(b.uFogNear.value).toBe(10)
    expect(b.uFogFar.value).toBe(20)
  })

  it('两套材质各挂各的雾：摆一份的雾，另一套不动', () => {
    const fa = createFog(70, 190)
    const fb = createFog(70, 190)
    const pa = parts(fa)
    const pb = parts(fb)
    for (const u of pa.uniforms) {
      expect(u.uFogNear).toBe(fa.uFogNear)
      expect(u.uFogFar).toBe(fa.uFogFar)
    }
    placeFog(fa, 300)
    for (const u of pa.uniforms) expect(u.uFogNear.value).toBe(312)
    for (const u of pb.uniforms) {
      expect(u.uFogNear.value).toBe(70)
      expect(u.uFogFar.value).toBe(190)
    }
    for (const p of [pa, pb]) {
      p.nodes.dispose()
      p.edges.dispose()
      p.marks.dispose()
      p.plates.dispose()
    }
  })
})

describe('拿不到 WebGL', () => {
  const g = globalThis as Record<string, unknown>
  const had = { document: g.document, window: g.window }
  afterEach(() => {
    g.document = had.document
    g.window = had.window
  })

  /** 假的 document：画布能建，但 getContext 一律给 null（像禁用了 WebGL 的浏览器） */
  function noWebGL() {
    const canvas = { style: {}, setAttribute() {}, addEventListener() {}, removeEventListener() {}, getContext: () => null }
    g.document = { createElementNS: () => canvas, createElement: () => canvas }
    g.window = { devicePixelRatio: 1 }
  }

  it('StrataRenderer 抛 StrataError，code 是 webgl-unavailable，消息按语言', () => {
    noWebGL()
    const host = { appendChild: () => expect.unreachable('拿不到上下文时不该往页面上挂东西') } as unknown as HTMLElement
    let caught: unknown
    try {
      new StrataRenderer(host)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(StrataError)
    expect((caught as StrataError).code).toBe('webgl-unavailable')
    expect((caught as StrataError).message).toMatch(/^WebGL is not available/)
    expect((caught as { cause?: unknown }).cause).toBeInstanceOf(Error)
  })

  it('new Strata 也一样，按选项的语言', () => {
    noWebGL()
    const host = { appendChild: () => expect.unreachable() } as unknown as HTMLElement
    expect(() => new Strata(host, { locale: 'zh-CN' })).toThrow('拿不到 WebGL')
    try {
      new Strata(host)
    } catch (e) {
      expect((e as StrataError).code).toBe('webgl-unavailable')
    }
  })
})

describe('主题的每一项都有人读', () => {
  const SOURCES = import.meta.glob<string>('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })
  const code = Object.entries(SOURCES)
    .filter(([f]) => !f.endsWith('/theme.ts'))
    .map(([, c]) => c)
    .join('\n')

  it('没人读的项删掉了（root、label.muted、plate.dot）', () => {
    expect('root' in DARK).toBe(false)
    expect('muted' in DARK.label).toBe(false)
    expect('dot' in DARK.plate).toBe(false)
  })

  it('剩下的每一项（叶子）在库的源码里都读到（.<路径>）', () => {
    const paths: string[] = []
    for (const [k, v] of Object.entries(DARK)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) for (const sub of Object.keys(v)) paths.push(`${k}.${sub}`)
      else paths.push(k)
    }
    const unread = paths.filter((p) => !new RegExp(`\\.${p.replace('.', '\\.')}\\b`).test(code))
    expect(unread).toEqual([])
  })
})
