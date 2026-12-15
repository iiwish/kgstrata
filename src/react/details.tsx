import { ArrowLeft, ChevronDown, EyeOff, Route, Search, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { NodeRelation } from '../engine/details.js'
import type { NodeExploration } from '../engine/explore.js'
import type { AttrValue } from '../types.js'
import { useStrataEvent, useStrataOr, useText } from './context.js'
import { ExplorationList } from './explore.js'
import type { PanelProps } from './panels.js'
import { cx } from './store.js'

const PAGE = 24
const initial = { tab: -1, query: '', limits: [] as number[] }
const headings = ['ui.details-parent', 'ui.details-children', 'ui.details-up', 'ui.details-down'] as const
type Step = {
  name: string; restore: () => void; view: typeof initial; scroll: number
  scope?: Pick<NodeExploration, 'hops' | 'target' | 'filter' | 'pathIndex'> & { comparing: boolean }
}

function attribute(value: AttrValue) {
  if (typeof value === 'string') return value
  // 极深的外部 JSON 可能超出浏览器的序列化栈。
  try { return JSON.stringify(value) } catch { return '…' }
}

export interface NodeDetailsProps extends PanelProps {
  /** Optional tools shown in the header only for a completed route. */
  pathActions?: ReactNode
}

/** Selected panorama node, its properties, directed relations and cross-layer mappings. */
export function NodeDetails(props: NodeDetailsProps) {
  const s = useStrataOr(props.strata)
  const t = useText(s, props.locale)
  const [revision, setRevision] = useState(0)
  const [trail, setTrail] = useState<Step[]>([])
  const [view, setView] = useState(initial)
  const body = useRef<HTMLDivElement>(null)
  const scroll = useRef(0)
  const moving = useRef(false)
  const refresh = () => setRevision(v => v + 1)
  const reset = () => { setTrail(steps => steps.length ? [] : steps); setView(initial) }
  const info = useMemo(() => s?.nodeDetails(), [s, revision, s?.selected])
  const [links, maps] = useMemo(() => {
    const links: NodeRelation[] = [], maps: NodeRelation[] = []
    for (const r of info?.relations ?? []) (r.kind === 'cross' ? maps : links).push(r)
    return [links, maps]
  }, [info])
  useStrataEvent(s, 'select', e => {
    if (!moving.current && e.node?.id !== info?.id) reset()
    refresh()
  })
  useStrataEvent(s, 'layout', () => { reset(); refresh() })
  useStrataEvent(s, 'layers', () => { if (s?.mode) reset(); refresh() })
  useStrataEvent(s, 'expanded', () => { setView(initial); refresh() })
  useStrataEvent(s, 'colorBy', refresh)
  useStrataEvent(s, 'explore', refresh)
  useStrataEvent(s, 'theme', refresh)
  useStrataEvent(s, 'locale', refresh)
  useLayoutEffect(reset, [s])
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = scroll.current
    scroll.current = 0
  }, [info?.id, info?.expanded, view.tab, view.query])

  if (!s || !info) return null
  const scope = s.exploration
  const defaultTab = links.length || info.limited ? 0 : maps.length ? 1 : 2
  const tab = view.tab >= 0 ? view.tab : defaultTab
  const previous = trail.at(-1)
  const back = previous && t('ui.details-back', { name: previous.name })
  const expanded = info.expanded || info.limited > 0
  const fold = t(expanded ? 'ui.lens-collapse' : 'ui.lens-expand')
  const navigate = (id?: string) => {
    // 定位与恢复都会同步发 select；仅从面板以外选点时清空历史。
    moving.current = true
    try {
      if (id !== undefined) {
        const restore = s.locateNode(id)
        if (!restore) return
        setTrail([...trail.slice(-24), {
          name: info.label, restore, view: { ...view, tab }, scroll: body.current?.scrollTop ?? 0,
          scope: scope ? {
            hops: scope.hops, target: scope.target, filter: scope.filter,
            pathIndex: scope.pathIndex, comparing: !!scope.comparison,
          } : undefined,
        }])
        setView(initial)
      } else if (previous) {
        previous.restore()
        const saved = previous.scope
        if (saved?.hops) s.focusNeighborhood(saved.hops, saved.filter)
        else if (saved) {
          const result = s.findPath(saved.target, saved.filter)
          if (result && saved.comparing) s.comparePaths()
          if (result && saved.pathIndex > 0) s.selectPath(saved.pathIndex)
        }
        scroll.current = previous.scroll
        setTrail(trail.slice(0, -1))
        setView(previous.view)
      }
    } finally {
      moving.current = false
    }
  }

  const rows = tab === 0 ? links : tab === 1 ? maps : []
  const query = view.query.trim().toLowerCase()
  const filtered = !query ? rows : rows.filter(({ node, relation }) =>
    [node.label, node.id, node.layerName, relation?.label, relation?.type].some(v => v?.toLowerCase().includes(query)))
  const groups: NodeRelation[][] = headings.map(() => [])
  for (const r of filtered) groups[(r.kind === 'contain' ? 0 : 2) + (r.incoming ? 0 : 1)].push(r)
  const fields = tab !== 2 ? [] : [
    ['ID', info.id], [t('ui.details-name'), info.label], [t('ui.details-type'), info.type],
    [t('ui.details-layer'), info.layerName], [t('ui.details-group'), info.groupName],
    ...Object.entries(info.attrs ?? {}).map(([k, v]) => [k, attribute(v)]),
  ]
  const capped = tab === 0 && info.limited > 0
  const section = (group: NodeRelation[], i: number) => {
    if (!group.length) return null
    const limit = view.limits[i] ?? PAGE
    const more = () => {
      const limits = view.limits.slice()
      limits[i] = limit + PAGE
      setView({ ...view, limits })
    }
    return (
      <section key={i}>
        <h4>{t(headings[i])} · {group.length}</h4>
        {group.slice(0, limit).map(({ node, relation }, j) => {
          const n = relation?.members?.length ?? 0
          return <button key={j} type="button" className="kgs-details-row" title={node.id} onClick={() => navigate(node.id)}>
            <i style={{ backgroundColor: node.color }} />
            <span>{node.label}</span>
            <small>{[tab === 1 && node.layerName, relation?.label ?? relation?.type].filter(Boolean).join(' · ')}</small>
            {n > 1 && <b title={t('ui.details-rolled', { n })} aria-label={t('ui.details-rolled', { n })}>×{n}</b>}
            {node.hidden && <EyeOff size={14} aria-label={t('ui.search-hidden')} />}
            <ChevronDown size={15} />
          </button>
        })}
        {group.length > limit && <button type="button" className="kgs-details-more" onClick={more}>
          {t('ui.lens-more', { n: group.length - limit })}
        </button>}
      </section>
    )
  }

  return (
    <aside className={cx('kgs-panel kgs-details', props.className)} style={props.style} aria-label={t('ui.node-details')}>
      <div className="kgs-details-head">
        {back && <button type="button" aria-label={back} title={back} onClick={() => navigate()}><ArrowLeft /></button>}
        <i style={{ backgroundColor: info.color }} />
        <div aria-live="polite">
          <strong title={info.label}>{info.label}</strong>
          <small>{[info.layerName, info.groupName].filter(Boolean).join(' · ')}</small>
        </div>
        {scope && scope.pathIndex >= 0 && props.pathActions}
        {(expanded || info.folds > 0) && <button type="button" aria-expanded={expanded} aria-label={fold} title={fold}
          onClick={() => s.expand(info.id, !expanded)}>
          {!expanded && info.folds}<ChevronDown />
        </button>}
        <button type="button" aria-label={t('ui.details-close')} title={t('ui.details-close')} onClick={() => s.select(null)}><X /></button>
      </div>
      {!info.hidden && <div className="kgs-explore" role="group" aria-label={t('ui.explore')}>
        <button type="button" aria-pressed={!scope} onClick={() => s.clearExploration()}>{t('ui.explore-all')}</button>
        <button type="button" aria-pressed={scope?.hops === 1} onClick={() => s.focusNeighborhood(1, scope?.filter)}>{t('ui.explore-one')}</button>
        <button type="button" aria-pressed={scope?.hops === 2} onClick={() => s.focusNeighborhood(2, scope?.filter)}>{t('ui.explore-two')}</button>
        <button type="button" aria-pressed={scope?.hops === null} onClick={() => s.findPath(null, scope?.filter)}><Route size={14} />{t('ui.explore-path')}</button>
      </div>}
      {scope ? <ExplorationList key={JSON.stringify([scope.source, scope.hops, scope.target])}
        strata={s} scope={scope} t={t} navigate={navigate} /> : <>
      <div className="kgs-details-tabs" role="group" aria-label={t('ui.node-details')}>
        {[t('ui.details-links'), t('ui.details-maps'), t('ui.details-attrs')].map((label, i) =>
          <button key={i} type="button" aria-pressed={tab === i} onClick={() => setView({ ...initial, tab: i })}>
            {label}{i < 2 && <span>{i ? maps.length : links.length}</span>}
          </button>)}
      </div>
      <div className="kgs-details-body" ref={body}>
        {(rows.length > 12 || view.query) && <label className="kgs-details-filter">
          <Search size={14} />
          <input type="search" aria-label={t('ui.details-filter')} placeholder={t('ui.details-filter')} value={view.query}
            onChange={e => setView({ ...initial, tab, query: e.target.value })} />
        </label>}
        {capped && <p>{t('ui.details-limited', { n: info.limited })}</p>}
        {tab !== 2 && !filtered.length && (!capped || query) && <p>{t(query ? 'ui.lens-empty' : 'ui.details-empty')}</p>}
        {tab === 2 ? <dl>
          {fields.map(([k, v], i) => v != null && <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl> : groups.map(section)}
      </div>
      </>}
    </aside>
  )
}
