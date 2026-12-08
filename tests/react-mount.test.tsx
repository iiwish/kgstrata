// @vitest-environment happy-dom
// <StrataCanvas> 真的挂到 DOM 上：注入假的 Strata（create 属性），不要 WebGL。
// 测创建和销毁成对、StrictMode 双挂载、options 按值同步到 setter、面板点击调到实例方法。
// 只有这个文件用 happy-dom，其他测试还是 node 环境。

import { StrictMode, act, createRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeroInfo, LayerInfo, Strata, StrataOptions } from '../src/engine'
import { DEFAULT_LOCALE, message } from '../src/locale'
import { Emitter, type StrataEvents } from '../src/plugin'
import { StrataCanvas } from '../src/react/canvas'
import { useStrata } from '../src/react/context'
import { LayerList } from '../src/react/panels'
import { SYNCED_OPTIONS, syncOptions } from '../src/react/store'
import { DARK } from '../src/theme'
import type { StrataData } from '../src/types'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const LAYERS: LayerInfo[] = [
  { id: 'onto', name: 'Ontology', visible: true, count: 9 },
  { id: 'table', name: 'Tables', visible: true, count: 22 },
]
const HERO: HeroInfo = { id: 'onto', follow: false, mix: { onto: 1, table: 0 } }
const DATA = { version: 2, layers: [], nodes: [], relations: [] } as unknown as StrataData

/** 假的 Strata：只有 <StrataCanvas> 和面板用到的成员，方法都是 vi.fn */
function fakeStrata(options: StrataOptions) {
  const events = new Emitter<StrataEvents>()
  const s = {
    options,
    disposed: false,
    on: events.on.bind(events),
    layers: LAYERS,
    hero: HERO,
    expanded: [] as string[],
    focus: null as string | null,
    locale: options.locale ?? DEFAULT_LOCALE,
    messages: {},
    theme: DARK,
    layoutInfo: null,
    text: (key: Parameters<typeof message>[1], vars?: Record<string, string | number>) => message(s.locale, key, vars),
    use: vi.fn(),
    setData: vi.fn(() => []),
    dispose: vi.fn(() => {
      s.disposed = true
    }),
    setLocale: vi.fn(),
    setTheme: vi.fn(),
    setLabels: vi.fn(),
    setColorBy: vi.fn(),
    focusLayer: vi.fn(),
    setLayerVisible: vi.fn(),
  }
  return s
}
type Fake = ReturnType<typeof fakeStrata>

let made: Fake[] = []
const create = vi.fn((_host: HTMLElement, options: StrataOptions) => {
  const s = fakeStrata(options)
  made.push(s)
  return s as unknown as Strata
})
const live = () => made.filter((s) => !s.disposed)
const setters = (s: Fake) => ({ setLocale: s.setLocale.mock.calls, setTheme: s.setTheme.mock.calls, setLabels: s.setLabels.mock.calls, setColorBy: s.setColorBy.mock.calls })
const NONE = { setLocale: [], setTheme: [], setLabels: [], setColorBy: [] }

let container: HTMLDivElement
let root: Root
const render = (el: ReactNode) => act(() => root.render(el))

beforeEach(() => {
  made = []
  create.mockClear()
  // happy-dom 没有排版，宿主高度总是 0：开发模式的“高度是 0”提醒在这里不看
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

describe('<StrataCanvas> 挂载和卸载', () => {
  it('挂载创建一个实例、给数据、调 onReady；卸载时先清理再 dispose', async () => {
    const order: string[] = []
    const ref = createRef<Strata | null>()
    const onReady = vi.fn(() => () => order.push('cleanup'))
    await render(<StrataCanvas ref={ref} data={DATA} options={{ locale: 'zh-CN' }} create={create} onReady={onReady} />)
    expect(create).toHaveBeenCalledTimes(1)
    const [s] = made
    expect(s.options).toEqual({ locale: 'zh-CN' })
    expect(create.mock.calls[0][0]).toBe(container.querySelector('.kgs-canvas-host'))
    expect(s.setData).toHaveBeenCalledWith(DATA)
    expect(onReady).toHaveBeenCalledWith(s, [])
    expect(ref.current).toBe(s)
    // 首次挂载不重复调 setter：创建时已经给了
    expect(setters(s)).toEqual(NONE)
    s.dispose.mockImplementation(() => void order.push('dispose'))
    await act(() => root.unmount())
    expect(order).toEqual(['cleanup', 'dispose'])
    expect(s.dispose).toHaveBeenCalledTimes(1)
    root = createRoot(container) // afterEach 再卸一次
  })

  it('StrictMode 双挂载：造两次、销毁一次，最后只剩一个活的，children 拿到的就是它', async () => {
    const seen: (Strata | null)[] = []
    function Probe() {
      seen.push(useStrata())
      return null
    }
    await render(
      <StrictMode>
        <StrataCanvas data={DATA} options={{ theme: { background: '#000000' } }} create={create}>
          <Probe />
        </StrataCanvas>
      </StrictMode>,
    )
    expect(create).toHaveBeenCalledTimes(2)
    expect(made[0].dispose).toHaveBeenCalledTimes(1)
    expect(live()).toHaveLength(1)
    const [alive] = live()
    expect(seen.at(-1)).toBe(alive)
    // 双挂载也不额外调 setter
    for (const s of made) expect(setters(s)).toEqual(NONE)
    await act(() => root.unmount())
    expect(live()).toHaveLength(0)
    root = createRoot(container)
  })
})

describe('<StrataCanvas> options 跟着属性走', () => {
  it('内联字面量内容没变：不调 setter；变了的那一项调对应的 setter，不重建', async () => {
    const view = (options: StrataOptions) => render(<StrataCanvas data={DATA} options={options} create={create} />)
    await view({ locale: 'en', theme: { accent: '#ff0000' }, labels: { mode: 'auto' }, colorBy: { table: 'status' }, hero: 'onto' })
    const [s] = made
    // 每次都是新对象、内容一样
    await view({ locale: 'en', theme: { accent: '#ff0000' }, labels: { mode: 'auto' }, colorBy: { table: 'status' }, hero: 'onto' })
    expect(setters(s)).toEqual(NONE)

    await view({ locale: 'en', theme: { accent: '#00ff00' }, labels: { mode: 'auto' }, colorBy: { table: 'status' }, hero: 'onto' })
    expect(setters(s)).toEqual({ ...NONE, setTheme: [[{ accent: '#00ff00' }]] })

    await view({ locale: 'zh-CN', theme: { accent: '#00ff00' }, labels: { mode: 'auto' }, colorBy: { table: 'status' }, hero: 'onto' })
    expect(s.setLocale.mock.calls).toEqual([['zh-CN', undefined]])

    // 去掉的回到缺省
    await view({ locale: 'zh-CN', theme: { accent: '#00ff00' }, hero: 'onto' })
    expect(s.setLabels.mock.calls).toEqual([[{}]])
    expect(s.setColorBy.mock.calls).toEqual([[{}]])

    // 没有 setter 的选项变了：不调、不重建（要靠换 key）
    await view({ locale: 'zh-CN', theme: { accent: '#00ff00' }, hero: 'table' })
    expect(setters(s)).toEqual({ setLocale: [['zh-CN', undefined]], setTheme: [[{ accent: '#00ff00' }]], setLabels: [[{}]], setColorBy: [[{}]] })
    expect(create).toHaveBeenCalledTimes(1)
    expect(s.dispose).not.toHaveBeenCalled()
  })

  it('不给 options 和给 {} 一样，什么都不调', async () => {
    await render(<StrataCanvas data={DATA} create={create} />)
    await render(<StrataCanvas data={DATA} options={{}} create={create} />)
    await render(<StrataCanvas data={DATA} create={create} />)
    expect(setters(made[0])).toEqual(NONE)
  })

  it('换 key 重建：旧的销毁，新的按新选项创建', async () => {
    await render(<StrataCanvas key="a" data={DATA} options={{ hero: 'onto' }} create={create} />)
    await render(<StrataCanvas key="b" data={DATA} options={{ hero: 'table' }} create={create} />)
    expect(made).toHaveLength(2)
    expect(made[0].disposed).toBe(true)
    expect(made[1].options).toEqual({ hero: 'table' })
  })
})

describe('syncOptions', () => {
  it('同步的是这几项', () => {
    expect(SYNCED_OPTIONS).toEqual(['locale', 'messages', 'theme', 'labels', 'colorBy'])
  })

  it('只换文案覆盖：按现在的语言 setLocale 并给新覆盖；覆盖去掉了给 {}', () => {
    const s = fakeStrata({})
    expect(syncOptions(s, { locale: 'zh-CN' }, { locale: 'zh-CN', messages: { 'ui.layers': 'L' } })).toEqual(['locale'])
    expect(syncOptions(s, { messages: { 'ui.layers': 'L' } }, {})).toEqual(['locale'])
    expect(s.setLocale.mock.calls).toEqual([
      ['zh-CN', { 'ui.layers': 'L' }],
      ['en', {}],
    ])
  })

  it('按内容比：嵌套的主题对象换了引用不算变', () => {
    const s = fakeStrata({})
    expect(syncOptions(s, { theme: { label: { primary: '#000' } } }, { theme: { label: { primary: '#000' } } })).toEqual([])
    expect(syncOptions(s, { theme: { label: { primary: '#000' } } }, { theme: { label: { primary: '#111' } } })).toEqual(['theme'])
  })
})

describe('面板点击调到实例方法', () => {
  it('<LayerList>：点一行让它当主角，点眼睛隐藏这一层', async () => {
    await render(
      <StrataCanvas data={DATA} create={create}>
        <LayerList />
      </StrataCanvas>,
    )
    const [s] = made
    const rows = container.querySelectorAll<HTMLButtonElement>('.kgs-layer-main')
    expect([...rows].map((b) => b.textContent)).toEqual(['Ontology9', 'Tables22'])
    await act(() => rows[1].click())
    expect(s.focusLayer).toHaveBeenCalledWith('table')
    const eyes = container.querySelectorAll<HTMLButtonElement>('.kgs-layer-eye')
    await act(() => eyes[0].click())
    expect(s.setLayerVisible).toHaveBeenCalledWith('onto', false)
  })
})
