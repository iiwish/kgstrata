import { afterEach, beforeEach, vi } from 'vitest'
import { small } from './fixtures/small'
import type { Core } from '../src/engine/core'

// 引擎本身（选中、镜头、主次、语言、主题、注入的布局）。渲染器要 WebGL：这里换成一个只记账的假渲染器，
// 引擎的其余部分（整理、布局、模型、样式、事件）都是真的。

/** 假渲染器记下来的调用 */
const calls: { name: string; args: unknown[] }[] = []
const record = (name: string) => (...args: unknown[]) => void calls.push({ name, args })

/** 假的画布：记下监听，测试里直接调 */
class FakeCanvas {
  handlers = new Map<string, (e: unknown) => void>()
  style: Record<string, string> = {}
  addEventListener(type: string, cb: (e: unknown) => void) {
    this.handlers.set(type, cb)
  }
  removeEventListener(type: string) {
    this.handlers.delete(type)
  }
  getBoundingClientRect() {
    return { left: 0, top: 0 }
  }
  fire(type: string, e: Record<string, unknown> = {}) {
    this.handlers.get(type)?.({ clientX: 0, clientY: 0, buttons: 0, preventDefault() {}, ...e })
  }
}

/** pick 返回什么：测试里改 */
const pick = { index: -1 }

vi.mock('../src/renderer/index.js', () => ({
  FLOAT: 0.45,
  StrataRenderer: class {
    gl = { domElement: new FakeCanvas() }
    height = 800
    rig = {
      idleRotate: true,
      fitAspect: 1,
      fitHeight: 1,
      controls: {
        handlers: new Map<string, () => void>(),
        addEventListener(type: string, cb: () => void) {
          this.handlers.set(type, cb)
        },
        target: { x: 0, y: 0, z: 0 },
      },
      camera: { position: { x: 0, y: 0, z: 40 } },
      frame: record('frame'),
      fit: record('fit'),
      fly: record('fly'),
    }
    theme: unknown
    constructor(_host: unknown, opts: { theme: unknown }) {
      this.theme = opts.theme
    }
    setBase = record('setBase')
    setLayout = record('setLayout')
    setInset = record('setInset')
    resize() {}
    restore() {}
    dispose() {}
    goalY = () => 0
    goalScale = () => 1
    pick = (...args: unknown[]) => {
      calls.push({ name: 'pick', args })
      return pick.index
    }
    overlaps = vi.fn()
    frame = record('draw')
    setTheme = (t: unknown) => {
      this.theme = t
      calls.push({ name: 'setTheme', args: [t] })
    }
  },
}))

const { Strata } = await import('../src/engine')

beforeEach(() => {
  calls.length = 0
  pick.index = -1
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => vi.unstubAllGlobals())

const host = {} as HTMLElement
const canvasOf = (s: InstanceType<typeof Strata>) => (s as unknown as { renderer: { gl: { domElement: FakeCanvas } } }).renderer.gl.domElement
/** 引擎画的那一帧的样子：有了它指针才点得中东西 */
const primeLooks = (s: InstanceType<typeof Strata>) => ((s as unknown as { core: { looks: unknown } }).core.looks = { nodes: [] })
/** 用户拖了一下镜头（轨道控制的 start） */
const userMoves = (s: InstanceType<typeof Strata>) =>
  (s as unknown as { renderer: { rig: { controls: { handlers: Map<string, () => void> } } } }).renderer.rig.controls.handlers.get('start')!()
const indexOfNode = (s: InstanceType<typeof Strata>, id: string) => (s as unknown as { core: { model: { index: Map<string, number> } } }).core.model.index.get(id)!

const core = (s: InstanceType<typeof Strata>) => (s as unknown as { core: Core }).core
function drawn(s: InstanceType<typeof Strata>) {
  const c = core(s), m = c.model!
  const looks = c.styler!.resolve(c.state)
  const ids = looks.nodes.flatMap((l, i) => l.visible ? [m.specs[i].id] : [])
  const edges = looks.edges.flatMap((l, i) => l.visible ? [m.base.edges[i]] : [])
  return { ids, edges, looks }
}

function edgeIds(s: InstanceType<typeof Strata>) {
  return drawn(s).looks.edges.flatMap((e, i) => e.visible ? [core(s).model!.edgeId[i]] : [])
}

function branches() {
  const s = new Strata(host)
  const data = small(2)
  data.nodes.push({ id: 'via', layer: 'onto', label: '中转' })
  data.relations = [
    { id: 'ab', source: 'c:customer', target: 'c:order', type: 'a' },
    { id: 'bd', source: 'c:order', target: 'c:product', type: 'a' },
    { id: 'ac', source: 'c:customer', target: 'c:order_line', type: 'b' },
    { id: 'cd', source: 'c:order_line', target: 'c:product', type: 'b' },
    { id: 'bx', source: 'c:order', target: 'via', type: 'a' },
    { id: 'xd', source: 'via', target: 'c:product', type: 'a' },
    { id: 'extra', source: 'via', target: 'c:order_line', type: 'a' },
  ]
  s.setData(data)
  s.select('c:customer')
  s.findPath('c:product', { direction: 'outgoing' })
  return s
}

export { Strata, calls, pick, host, canvasOf, primeLooks, userMoves, indexOfNode, core, drawn, edgeIds, branches }
