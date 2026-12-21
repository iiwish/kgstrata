import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { inkOf, pickText, type Strata, type StrataOptions, type StrataView } from 'kgstrata'
import { auditPlugin, compareOntologyPath, type AuditApi } from 'kgstrata/audit'
import { diffPlugin, type DiffApi, type StrataDiff } from 'kgstrata/diff'
import { pathPlugin, type PathApi } from 'kgstrata/path'
import { FollowToggle, HeroMixSlider, LayerList, NodeDetails, NodeLens, NodeSearch, NodeTip, SpreadSlider, StrataCanvas, usePathLibrary, useStrataState, ViewButtons } from 'kgstrata/react'
import { AuditPanel } from 'kgstrata/react/audit'
import { DiffPanel, changesByLayer } from 'kgstrata/react/diff'
import { PathList } from 'kgstrata/react/path'
import { SubgraphPanel } from './SubgraphPanel'
import { readSubgraphLink, SUBGRAPH_PREFIX } from './subgraph-link'
import * as shop from './data'
import { stress, stressPaths, type DemoLang } from './data'
import * as threekingdoms from './threekingdoms'
import * as troy from './troy'

type Mode = 'panorama' | 'path' | 'diff' | 'audit' | 'subgraph'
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
// ?data=threekingdoms、?data=troy 指定其中一份，?data=shop 是网上商城（本体 / 物理表，上面叠指标、看板）。
const DATA = QUERY.get('data')
const SAGA = DATA === 'threekingdoms' ? threekingdoms : DATA === 'troy' ? troy : LANG === 'zh' ? threekingdoms : troy
const SET = STRESS || DATA === 'shop' ? shop : SAGA
const GRAPH = SET === shop ? 'shop' : SET === threekingdoms ? 'threekingdoms' : 'troy'
const STORAGE_SCOPE = GRAPH + ':' + (STRESS ? 'stress-' + STRESS : LAYERS)
const { DIFF_REPLACES, diffAfter, groups, layered, layeredPaths, paths } = SET
const ZH = LANG === 'zh'
document.documentElement.lang = ZH ? 'zh-CN' : 'en'
const GROUPS = groups(LANG)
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

function projection(engine: Strata) {
  const { hidden, expanded, heroMix, selected } = engine.view
  return { hidden, expanded, heroMix, selected }
}

export function App() {
  const [kit, setKit] = useState<Engine | null>(null)
  const engine = kit?.strata ?? null
  const [baseMode, setModeState] = useState<Exclude<Mode, 'subgraph'>>('panorama')
  const panorama = useRef<Pick<StrataView, 'hidden' | 'expanded' | 'heroMix' | 'selected'> | null>(null)
  const subgraph = useStrataState(engine, 'subgraph')
  const mode = subgraph ? 'subgraph' : baseMode
  const [showLayers, setShowLayers] = useState(false)
  const panels = useRef<HTMLDivElement>(null)
  const [diff, setDiff] = useState<StrataDiff | null>(null)
  // 布局在后台算的时候标一下；大图算好了标出用了多久
  const layout = useStrataState(engine, 'layout')
  const [selected, setSelected] = useState(false)
  const detail = mode === 'panorama' && selected && !layout?.pending
  useLayoutEffect(() => setSelected(engine?.selected != null), [engine, mode, layout])
  const [light, setLight] = useState(START_LIGHT)
  // 分享链接只携带公开的数据集参数，不复制页面上的任意查询值。
  const shareUrl = '?' + new URLSearchParams({
    data: GRAPH, lang: LANG, theme: light ? 'light' : 'dark', layers: String(LAYERS),
    ...(STRESS ? { stress: String(STRESS) } : {}),
  })
  const saved = usePathLibrary(baseMode === 'panorama' ? engine : null, {
    storageKey: 'kgstrata:paths:v1:' + STORAGE_SCOPE,
    shareUrl,
  })
  const handled = useRef<{ engine: Strata; hash: string } | null>(null)
  const [invalidLink, setInvalidLink] = useState(false)
  useEffect(() => {
    if (!engine || !layout || layout.pending || baseMode !== 'panorama') return
    const restore = () => {
      const hash = location.hash
      if (handled.current?.engine === engine && handled.current.hash === hash) return
      handled.current = { engine, hash }
      setInvalidLink(false)
      if (!hash.startsWith(SUBGRAPH_PREFIX)) return
      const before = engine.subgraph ? panorama.current : projection(engine)
      if (!engine.restoreSubgraph(readSubgraphLink(hash))) return setInvalidLink(true)
      panorama.current = before
      setShowLayers(false)
    }
    restore()
    window.addEventListener('hashchange', restore)
    return () => window.removeEventListener('hashchange', restore)
  }, [engine, layout, baseMode])
  useEffect(() => {
    if (!invalidLink) return
    const timer = setTimeout(() => setInvalidLink(false), 4500)
    return () => clearTimeout(timer)
  }, [invalidLink])
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
  }, [light])
  const toggleTheme = () => {
    engine?.setTheme(light ? {} : { scheme: 'light' })
    setLight(!light)
  }
  const data = useMemo(() => (STRESS ? stress(STRESS, LANG) : layered(LAYERS, LANG)), [])
  const routes = useMemo(() => (STRESS ? stressPaths(data, LANG) : [...layeredPaths(LAYERS, LANG), ...paths(LANG)]), [data])
  // 合成数据只有一版，不拿商城的两版冒充大图比较。
  const after = useMemo(() => (STRESS ? null : diffAfter(data, LANG)), [data])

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
    setShowLayers(false)
    if (!kit || m === mode || layout?.pending || !kit.strata.data) return
    if (mode === 'audit') kit.audit.exit()
    if (m === 'subgraph') {
      kit.path.clear()
      kit.diff.exit()
      panorama.current = projection(kit.strata)
      setModeState('panorama')
      kit.strata.startSubgraph()
      return
    }
    kit.strata.clearExploration()
    // 打开子图或添加折叠节点可能改变投影，切回其他模式时沿用进入探索前的图层与展开状态。
    if (mode === 'subgraph' && panorama.current) {
      kit.strata.setView(panorama.current)
      panorama.current = null
    }
    setModeState(m)
    if (m === 'audit') {
      kit.path.clear()
      kit.diff.exit()
      kit.audit.show(SET === shop ? undefined : SAGA.AUDIT)
      return
    }
    if (m === 'diff' && after) {
      kit.path.clear()
      const d = await kit.diff.show(data, after, { replaces: DIFF_REPLACES })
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

  // 窄屏只有一个展开的面板。路径展开、比较完成、转屏都会改变实际可用的取景区域。
  useLayoutEffect(() => {
    const el = panels.current
    if (!engine || !el) return
    const measure = () => {
      const box = el.getBoundingClientRect()
      if (!box.height) {
        // 桌面容器 display: contents，图层和右侧面板分别定位。
        const side = el.querySelector<HTMLElement>('.side')
        engine.setInset({ top: 60, left: mode === 'subgraph' ? 18 : 198, right: side ? side.offsetWidth + 34 : 0 })
      } else if (box.width < window.innerWidth / 2) {
        engine.setInset({ top: 56, right: window.innerWidth - box.left + 6 })
      } else {
        const top = 104, bottom = window.innerHeight - box.top + 6
        // 短屏也要留出可滚动的关系列表。等量缩减两端的留白，保留可见区中心，避免触发 60% 的取景保护。
        const trim = Math.max(0, (top + bottom - window.innerHeight * 0.59) / 2)
        engine.setInset({ top: top - trim, bottom: bottom - trim })
      }
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [engine, mode, diff, detail])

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
      <StrataCanvas className="stage" data={data} options={OPTIONS} plugins={PLUGINS} onReady={onReady}
        onSelect={({ node }) => {
          setSelected(!!node)
          if (mode === 'panorama' && node) setShowLayers(false)
        }}>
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
              ['subgraph', ZH ? '探索' : 'Explore'],
            ] as const
          ).filter(([m]) => (m !== 'diff' || after !== null) && (m !== 'path' || routes.length > 0)).map(([m, word]) => (
            <button key={m} role="tab" aria-selected={mode === m} disabled={!engine?.data || layout?.pending} onClick={() => setMode(m)}>
              {word}
            </button>
          ))}
        </nav>

        <div ref={panels} className="panels" data-layers={showLayers} data-mode={detail ? 'detail' : mode}>
          {subgraph && engine && <SubgraphPanel engine={engine} graph={subgraph} zh={ZH} shareUrl={shareUrl} storageKey={'kgstrata:subgraphs:v1:' + STORAGE_SCOPE} />}
          {!subgraph && <aside className="layers kgs-panel" id="layer-controls">
            <LayerList badges={badges} />
            <FollowToggle />
            {/* 正好两张图时，「主次」滑杆演示连续过渡：左头第一张图当主角，右头第二张，中间两层一样大 */}
            <HeroMixSlider />
            <SpreadSlider />
          </aside>}

          {detail && <NodeDetails className="side" pathActions={saved.actions} />}
          {mode === 'panorama' && !detail && !STRESS && (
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
              <PathList paths={routes} />
            </aside>
          )}

          {mode === 'audit' && (
            <aside className="side kgs-panel">
              {SET === shop && !STRESS && kit && <ShopComparison api={kit.audit} />}
              <AuditPanel />
            </aside>
          )}

          {mode === 'diff' && diff && (
            <aside className="side kgs-panel">
              <DiffPanel />
            </aside>
          )}

          {!subgraph && <div className="tools">
            <div className="camera-tools">
              <ViewButtons className="cams" />
              {mode === 'panorama' && saved.library}
            </div>
            <button type="button" className="layer-toggle" aria-controls="layer-controls" aria-expanded={showLayers} onClick={() => setShowLayers(!showLayers)}>
              {ZH ? '图层' : 'Layers'}
            </button>
          </div>}
        </div>

        {mode === 'panorama' && <NodeSearch />}
        {invalidLink && <div role="alert" className="kgs-panel sg-warning">{ZH ? '子图链接无效或与当前数据不匹配。' : 'Invalid or outdated subgraph link.'}</div>}
        <NodeTip />
        <NodeLens />
      </StrataCanvas>
    </div>
  )
}

const shopPath = ['c:customer', 'c:order', 'c:coupon', 'c:promotion']
function ShopComparison({ api }: { api: AuditApi }) {
  const [active, setActive] = useState(false)
  useEffect(() => {
    const sync = () => setActive(api.selected?.kind === 'path')
    sync()
    const off = [api.on('select', sync), api.on('enter', sync), api.on('exit', sync)]
    return () => off.forEach(fn => fn())
  }, [api])
  const labels = ZH ? ['顾客', '订单', '优惠券', '促销'] : ['Customer', 'Order', 'Coupon', 'Promotion']
  const gaps = ZH ? { unreachable: '不连通', unmapped: '未映射', missing: '缺少关系' }
    : { unreachable: 'Unreachable', unmapped: 'Unmapped', missing: 'Missing relation' }
  return <div className="shop-path">
    <button aria-pressed={active} onClick={() => api.select(active ? null : { kind: 'path', nodes: shopPath })}>
      {ZH ? '本体路径 ↔ 物理连接' : 'Compare ontology and joins'}
    </button>
    {active && api.current && <ol>{compareOntologyPath(shopPath, api.current).map((s, i) =>
      <li key={`${i}:${s.source}`}>{labels[i]} → {labels[i + 1]} · {s.status === 'joined'
        ? s.selected?.nodes.map(id => id.slice(4)).join(' → ') : <strong>{gaps[s.status]}</strong>}</li>)}</ol>}
  </div>
}
