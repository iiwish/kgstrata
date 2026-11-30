import { useCallback, useEffect, useMemo, useState } from 'react'
import { inkOf, pickText, type Strata, type StrataOptions } from 'kgstrata'
import { auditPlugin, type AuditApi } from 'kgstrata/audit'
import { diffPlugin, type DiffApi, type StrataDiff } from 'kgstrata/diff'
import { pathPlugin, type PathApi } from 'kgstrata/path'
import { FollowToggle, HeroMixSlider, LayerList, NodeTip, SpreadSlider, StrataCanvas, useStrataState, ViewButtons } from 'kgstrata/react'
import { AuditPanel } from 'kgstrata/react/audit'
import { DiffPanel, changesByLayer } from 'kgstrata/react/diff'
import { PathList } from 'kgstrata/react/path'
import * as shop from './data'
import { stress, type DemoLang } from './data'
import * as threekingdoms from './threekingdoms'
import * as troy from './troy'

type Mode = 'panorama' | 'path' | 'diff' | 'audit'
/** 引擎和装上的两个插件：只画 3D 图的话只要 strata */
type Engine = { strata: Strata; path: PathApi; diff: DiffApi; audit: AuditApi }

// 地址里带 ?stress=3000 时换成合成的大图，看性能
const QUERY = new URLSearchParams(location.search)
const STRESS = Number(QUERY.get('stress')) || 0
// ?hero=person 让人物层当主角（网上商城那份是 ?hero=table）；?follow=1 让主角跟着选中和路径走
// ?hidden=side 一开始就隐藏阵营层（网上商城那份是 ?hidden=onto；多个用逗号隔开）
// 默认三层：事件 / 阵营 / 人物。?layers=2 只留阵营和人物（网上商城那份 ?layers=4 再加一层看板）
const LAYERS = Math.min(4, Math.max(2, Number(QUERY.get('layers')) || 3))
// ?lang=en / ?lang=zh 选演示数据和界面的语言；不写就跟浏览器
const LANG: DemoLang = (QUERY.get('lang') ?? navigator.language).toLowerCase().startsWith('zh') ? 'zh' : 'en'
// 演示数据：中文界面默认三国，英文界面默认特洛伊战争（从上到下都是 事件 / 阵营 / 人物，家族收着成员）；
// ?data=threekingdoms、?data=troy 指定其中一份，?data=shop 是网上商城（本体 / 物理表，上面叠指标、看板）。压力数据沿用网上商城那份的路径和分组
const DATA = QUERY.get('data')
const SAGA = DATA === 'threekingdoms' ? threekingdoms : DATA === 'troy' ? troy : LANG === 'zh' ? threekingdoms : troy
const SET = STRESS || DATA === 'shop' ? shop : SAGA
const { DIFF_REPLACES, diffAfter, groups, layered, layeredPaths, panorama, paths } = SET
const ZH = LANG === 'zh'
document.documentElement.lang = ZH ? 'zh-CN' : 'en'
const GROUPS = groups(LANG)
// 多层数据多一条从指标出发的路径
const ALL_PATHS = STRESS ? paths(LANG) : [...layeredPaths(LAYERS, LANG), ...paths(LANG)]
/** 换语言：带着别的参数重新打开 */
function langHref(lang: DemoLang) {
  const q = new URLSearchParams(location.search)
  q.set('lang', lang)
  return `?${q}`
}
// 节点画成什么样按类型配：数据里只写 type。内置了 relation、table、metric 等几种，这里补上看板
// ?theme=light 用亮色主题打开；右上角的按钮当场切换
const START_LIGHT = QUERY.get('theme') === 'light'
const OPTIONS: StrataOptions = {
  theme: START_LIGHT ? { scheme: 'light' } : undefined,
  hero: QUERY.get('hero') ?? undefined,
  follow: QUERY.get('follow') === '1',
  hidden: (QUERY.get('hidden') ?? '').split(',').filter(Boolean),
  nodeStyles: SET === shop ? { board: { shape: 'page' } } : SAGA.NODE_STYLES,
  locale: ZH ? 'zh-CN' : 'en',
  messages: SET === shop ? undefined : SAGA.messages(LANG),
  // 大图的布局放到 worker 里（要自己打开）：300 个节点起。?worker=0 在主线程算（对比卡顿用），?worker=1 再小的图也放到 worker 里
  layoutWorker: QUERY.get('worker') === '0' ? false : QUERY.get('worker') === '1' ? 0 : true,
}
// 路径回放、看变化、映射审计是插件：不装就只是一张 3D 图
const PLUGINS = [pathPlugin(), diffPlugin(), auditPlugin()] as const

export function App() {
  const [kit, setKit] = useState<Engine | null>(null)
  const engine = kit?.strata ?? null
  const [mode, setModeState] = useState<Mode>('panorama')
  const [diff, setDiff] = useState<StrataDiff | null>(null)
  // 布局在后台算的时候标一下；大图算好了标出用了多久
  const layout = useStrataState(engine, 'layout')
  const [light, setLight] = useState(START_LIGHT)
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
  }, [light])
  const toggleTheme = () => {
    engine?.setTheme(light ? {} : { scheme: 'light' })
    setLight(!light)
  }
  const data = useMemo(() => (STRESS ? stress(STRESS, LANG) : layered(LAYERS, LANG)), [])
  // 看变化：在当前这份数据上做一组改动（大图用两层的那份演示）
  const versions = useMemo(() => {
    const base = STRESS ? panorama(LANG) : data
    return [base, diffAfter(base, LANG)] as const
  }, [data])

  const onReady = useCallback((e: Strata, [p, d, a]: [PathApi, DiffApi, AuditApi]) => {
    setKit({ strata: e, path: p, diff: d, audit: a })
    // 看变化时展开、收起会重新比一遍：差异换成新的
    const offEnter = d.on('enter', setDiff)
    const offExit = d.on('exit', () => setDiff(null))
    // 开发时：控制台里能拿到引擎和两个插件；也能用 strata-debug 事件在页面里求值（s 引擎、p 路径、d 变化），结果写到 body 的 data-debug 上
    let offDebug = () => {}
    if (import.meta.env.DEV) {
      Object.assign(window as unknown as Record<string, unknown>, { strata: e, strataPath: p, strataDiff: d, strataAudit: a })
      const onDebug = (ev: Event) => {
        try {
          document.body.dataset.debug = JSON.stringify(new Function('s', 'p', 'd', String((ev as CustomEvent).detail))(e, p, d))
        } catch (err) {
          document.body.dataset.debug = `ERR ${String(err)}`
        }
      }
      document.addEventListener('strata-debug', onDebug)
      offDebug = () => document.removeEventListener('strata-debug', onDebug)
    }
    return () => {
      offEnter()
      offExit()
      offDebug()
      setKit(null)
      setDiff(null)
    }
  }, [])

  const setMode = async (m: Mode) => {
    if (!kit || m === mode) return
    setModeState(m)
    if (mode === 'audit') kit.audit.exit()
    if (m === 'audit') {
      kit.path.clear()
      kit.diff.exit()
      kit.audit.show(SET === shop ? undefined : SAGA.AUDIT)
      return
    }
    if (m === 'diff') {
      kit.path.clear()
      const d = await kit.diff.show(versions[0], versions[1], { replaces: DIFF_REPLACES })
      // 等的时候切走了：插件已经作废这次请求
      if (!d) return
      kit.diff.update({ layer: 'union', selectedHunk: null, t: 0 })
      kit.strata.shot('overview')
      return
    }
    // 离开变化：在看就交还给全景；还在等 kgdiff 的那次也作废
    kit.diff.exit()
    if (m === 'panorama') kit.path.clear()
  }

  // 右侧面板挡住的宽度：路径、变化模式有宽面板，全景只有窄图例
  useEffect(() => {
    if (!engine) return
    const wide = window.innerWidth > 760
    engine.setInset({ right: !wide ? 0 : mode === 'panorama' ? (STRESS ? 0 : 200) : 350 })
  }, [engine, mode])

  // 图例：数据里不止一个分组时（网上商城的表还按「系统」分），可以换着色的分组。只换颜色，位置不动（setColorBy）
  const [coloring, setColoring] = useState(data.groupings?.[0]?.id ?? '')
  const colorBy = (g: string) => {
    if (!engine) return
    setColoring(g)
    // 节点在这个分组里有组的层按它着色，别的层照旧
    const layers = new Set(data.nodes.filter((n) => n.groups?.[g] !== undefined).map((n) => n.layer))
    engine.setColorBy(Object.fromEntries([...layers].map((l) => [l, g])))
  }
  const legend = data.groupings?.find((g) => g.id === coloring)

  // 每层右边的数是层列表自己数的顶层节点数（LayerInfo.count，表里收着的字段不算）；看变化时，隐藏的层里有几处变化标在徽标上
  const badges = useMemo(() => (mode === 'diff' && diff ? changesByLayer(diff) : undefined), [mode, diff])

  return (
    <div className="app">
      <StrataCanvas className="stage" data={data} options={OPTIONS} plugins={PLUGINS} onReady={onReady}>
        <header className="brand">
          <span className="mark">kgstrata</span>
          <span className="sub">
            {STRESS ? (ZH ? `合成数据 · ${STRESS} 个本体` : `Synthetic data · ${STRESS} concepts`) : `${data.layers.map((l) => l.name).join(' × ')} · ${ZH ? '演示数据' : 'demo data'}`}
          </span>
          {layout && (layout.pending || STRESS > 0) && (
            <span className="sub" data-layout={layout.pending ? 'pending' : 'done'}>
              {layout.pending
                ? ZH
                  ? `正在后台布局 ${layout.nodes} 个节点…`
                  : `Laying out ${layout.nodes} nodes in the background…`
                : ZH
                  ? `布局 ${(layout.ms / 1000).toFixed(1)} 秒（${layout.worker ? '后台' : '主线程'}）`
                  : `Layout ${(layout.ms / 1000).toFixed(1)} s (${layout.worker ? 'worker' : 'main thread'})`}
            </span>
          )}
        </header>

        <nav className="langs" aria-label={ZH ? '语言' : 'Language'}>
          <a href={langHref('zh')} aria-current={ZH ? 'true' : undefined}>中文</a>
          <a href={langHref('en')} aria-current={ZH ? undefined : 'true'}>EN</a>
          <button className="theme-toggle" onClick={toggleTheme} aria-pressed={light}>
            {light ? (ZH ? '夜景' : 'Dark') : ZH ? '亮色' : 'Light'}
          </button>
        </nav>

        <nav className="modes" role="tablist">
          {(
            [
              ['panorama', ZH ? '全景' : 'Overview'],
              ['path', ZH ? '路径' : 'Paths'],
              ['diff', ZH ? '变化' : 'Changes'],
              ['audit', ZH ? '审计' : 'Audit'],
            ] as const
          ).map(([m, word]) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>
              {word}
            </button>
          ))}
        </nav>

        <aside className="layers kgs-panel">
          <LayerList badges={badges} />
          <FollowToggle />
          {/* 正好两张图时，「主次」滑杆演示连续过渡：左头第一张图当主角，右头第二张，中间两层一样大 */}
          <HeroMixSlider />
          <SpreadSlider />
        </aside>

        <ViewButtons className="cams" />

        {mode === 'panorama' && !STRESS && (
          <aside className="side kgs-panel legend">
            {(data.groupings?.length ?? 0) > 1 && (
              <div className="kgs-seg" role="group" aria-label={ZH ? '着色' : 'Colour by'}>
                {data.groupings!.map((g) => (
                  <button key={g.id} type="button" aria-pressed={g.id === coloring} onClick={() => colorBy(g.id)}>
                    {pickText(g.name, ZH ? 'zh-CN' : 'en') ?? g.id}
                  </button>
                ))}
              </div>
            )}
            <ul>
              {(legend?.groups ?? GROUPS).map((g) => (
                <li key={g.id} onMouseEnter={() => engine?.highlightGroup(`${coloring}/${g.id}`)} onMouseLeave={() => engine?.highlightGroup(null)}>
                  {/* 亮色下图里的组色是压深过的（inkOf）：图例跟着 */}
                  <i style={light ? { background: g.color && inkOf(g.color) } : { background: g.color, boxShadow: `0 0 10px ${g.color}` }} />
                  {pickText(g.name, ZH ? 'zh-CN' : 'en') ?? g.id}
                </li>
              ))}
            </ul>
          </aside>
        )}

        {mode === 'path' && (
          <aside className="side kgs-panel">
            <PathList paths={ALL_PATHS} />
          </aside>
        )}

        {mode === 'audit' && (
          <aside className="side kgs-panel">
            <AuditPanel />
          </aside>
        )}

        {mode === 'diff' && diff && (
          <aside className="side kgs-panel">
            <DiffPanel />
          </aside>
        )}

        <NodeTip />
      </StrataCanvas>
    </div>
  )
}
