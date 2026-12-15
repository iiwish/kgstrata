import { ArrowDown, ArrowUp, ChevronDown, GitCompareArrows, RefreshCcw, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ExplorationFilter, ExplorationNode, NodeExploration } from '../engine/explore.js'
import type { Strata } from '../engine/index.js'
import type { TextFn } from './store.js'

const PAGE = 24

interface Props {
  strata: Strata
  scope: NodeExploration
  t: TextFn
  navigate(id: string): void
}

function Filters({ strata, scope, t }: Props) {
  const [open, setOpen] = useState(false)
  const { hops, target, filter } = scope
  const all = !filter.types && filter.containment !== false
  const options = useMemo(() => open || !all ? strata.explorationTypes : new Map<string | null | undefined, string>(), [strata, open, filter, all])
  const selected = new Set<string | null | undefined>(filter.types ?? (all ? [] : options.keys()))
  if (!filter.containment) selected.delete(undefined)
  else if (!all) selected.add(undefined)
  const apply = (next: ExplorationFilter) => hops ? strata.focusNeighborhood(hops, next) : strata.findPath(target, next)
  const toggle = (id: string | null | undefined) => {
    const next = new Set(selected)
    if (!next.delete(id)) next.add(id)
    apply(!next.size ? { direction: filter.direction } :
      { direction: filter.direction, containment: next.has(undefined), types: [...next].filter(v => v !== undefined) })
  }
  const name = (id: string | null | undefined) => id === undefined ? t('ui.explore-contain') :
    id === null ? t('ui.explore-untyped') : options.get(id) || id
  return <>
    <div className="kgs-explore-filters">
      <select aria-label={t('ui.explore-direction')} value={filter.direction ?? 'both'}
        onChange={e => apply({ ...filter, direction: e.target.value as ExplorationFilter['direction'] })}>
        <option value="both">{t('ui.explore-both')}</option>
        <option value="outgoing">{t('ui.explore-out')}</option>
        <option value="incoming">{t('ui.explore-in')}</option>
      </select>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{all ? t('ui.explore-types') : [...selected].map(name).join(' · ') || t('ui.explore-no-types')}</span><ChevronDown size={14} />
      </button>
    </div>
    {open && <div className="kgs-explore-types">
      <button type="button" aria-pressed={all} onClick={() => apply({ direction: filter.direction })}>{t('ui.explore-types')}</button>
      {[...options.keys()].map((id, i) => <label key={i} title={id ?? name(id)}>
        <input type="checkbox" checked={selected.has(id)} onChange={() => toggle(id)} />{name(id)}
      </label>)}
    </div>}
  </>
}

export function ExplorationList(props: Props) {
  const { strata, scope, t, navigate } = props
  const { nodes, hops, target, source, paths, pathIndex, comparison } = scope
  const steps = comparison?.steps[pathIndex]
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const path = hops === null
  const picking = path && !nodes.length
  const endpoints = paths.length > 1 ? nodes[0].label + ' → ' + nodes[nodes.length - 1].label : undefined
  const q = query.trim().toLowerCase()
  const matches = useMemo(() => !picking || !q ? [] :
    strata.searchNodes(q, { visibleOnly: true, limit: limit + 2 }).filter(n => n.id !== source),
  [strata, scope, picking, q, limit, source])
  // 切到两跳时，先列出新纳入的节点，避免一跳的大列表把它们挤到末尾。
  const [direct, second] = useMemo(() => {
    const direct = [], second = []
    if (!path) for (const n of nodes) {
      if (!n.distance || (q && ![n.label, n.layerName, n.id].some(v => v.toLowerCase().includes(q)))) continue
      if (n.distance === 1) direct.push(n)
      else second.push(n)
    }
    return [direct, second]
  }, [nodes, path, q])
  const filter = t(picking ? 'ui.explore-target' : 'ui.lens-search')
  const count = picking ? matches.length : path ? nodes.length : Math.max(direct.length, second.length)
  const choose = (id: string) => {
    setQuery('')
    strata.findPath(id, scope.filter)
  }
  const members = (owners?: readonly number[]) => {
    if (!owners || !comparison) return null
    const label = t('ui.explore-members', { paths: owners.map(i => i + 1).join(', ') })
    return <span className="kgs-route-members" role="img" aria-label={label} title={label}>
      {owners.map(i => <em key={i} style={{ borderColor: comparison.colors[i] }}>{i + 1}</em>)}
    </span>
  }
  const row = ({ id, color, label, layerName }: Pick<ExplorationNode, 'id' | 'color' | 'label' | 'layerName'>, i: number) =>
    <button type="button" className="kgs-details-row" key={id} title={id} onClick={() => picking ? choose(id) : navigate(id)}>
      {path && !picking ? <b>{i + 1}</b> : <i style={{ backgroundColor: color }} />}
      <span>{label}</span><small>{layerName}</small>{members(steps?.[i].node)}<ChevronDown size={15} />
    </button>
  // 同跳数时优先展示不同的中间节点；平行关系则用关系名称或 id 区分。
  const preview = (steps: NodeExploration['nodes']) => {
    const others = paths.filter(p => p !== steps)
    const mid = steps.find((n, j) => n.id !== target && others.every(p => p[j]?.id !== n.id))
    if (mid) return mid.label
    const same = others.filter(p => steps.every((n, j) => p[j]?.id === n.id))
    const j = steps.findIndex((n, j) => j && same.every(p => p[j].via?.id !== n.via?.id))
    const via = steps[j]?.via
    if (!via || (!same.length && steps.length > 2)) return steps[1].label
    return same.some(p => p[j].via?.label === via.label) ? via.id : via.label || via.id
  }

  return <div className="kgs-details-body kgs-explore-list">
    <Filters {...props} />
    {(picking || (!path && (nodes.length > 13 || query))) && <label className="kgs-details-filter">
      <Search size={14} />
      <input type="search" aria-label={filter} placeholder={filter} value={query} enterKeyHint="search"
        onChange={e => { setQuery(e.target.value); setLimit(PAGE) }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          if (e.key === 'Enter' && matches.length) choose(matches[0].id)
          if (e.key === 'Escape') strata.clearExploration()
        }} />
    </label>}
    {picking && !q && <p role="status">{target === null ? t('ui.explore-pick') :
      t('ui.explore-none', { name: strata.nodeDetails(target)?.label ?? target })}</p>}
    {q && !count && nodes.length !== 1 && <p role="status">{t('ui.lens-empty')}</p>}
    {!path && nodes.length === 1 && <p role="status">{t('ui.explore-empty')}</p>}
    {matches.slice(0, limit).map(row)}
    {!path && [second, direct].map((group, i) => group.length > 0 &&
      <section key={i}>
        <h4>{t(i === 0 ? 'ui.explore-two' : 'ui.explore-one')} · {group.length}</h4>
        {group.slice(0, limit).map(row)}
      </section>)}
    {path && !picking && <>
      <div className="kgs-route-summary">
        <strong role="status" title={endpoints}>{endpoints ??
          t(nodes.length === 2 ? 'ui.explore-direct' : 'ui.explore-shortest', { n: nodes.length - 1 })}</strong>
        {paths.length > 1 && <button className="kgs-route-compare" type="button" aria-pressed={!!comparison}
          onClick={() => strata.comparePaths(!comparison)}>
          <GitCompareArrows size={15} />{t('ui.explore-compare')}
        </button>}
        <button type="button" title={t('ui.explore-retry')} aria-label={t('ui.explore-retry')} onClick={() => strata.findPath(null, scope.filter)}><RefreshCcw size={15} /></button>
      </div>
      {paths.length > 1 && <div className="kgs-route-options">
        {paths.map((route, i) => <button type="button" key={i} aria-pressed={i === pathIndex}
          title={route.map(n => n.label).join(' → ')} onClick={() => strata.selectPath(i)}>
          {comparison && <i style={{ background: comparison.colors[i] }} />}
          {t(route.length === 2 ? 'ui.explore-single' : 'ui.explore-option', { i: i + 1, n: route.length - 1 })}
          <small>{preview(route)}</small>
        </button>)}
      </div>}
      {comparison && <div className="kgs-route-shared" role="status">
        <i style={{ background: comparison.sharedColor }} />
        {t('ui.explore-shared', { nodes: comparison.sharedNodes, edges: comparison.sharedEdges })}
      </div>}
      {scope.limited && <small>{t('ui.explore-limit')}</small>}
      <ol className="kgs-route">
        {nodes.slice(0, limit).map((n, i) => {
          const { via } = n
          return <li key={n.id}>
            {via && <small title={via.id}>{via.reversed ? <ArrowUp size={14} aria-label={t('ui.details-up')} /> : <ArrowDown size={14} aria-label={t('ui.details-down')} />}
              {via.label || (via.kind === 'cross' ? t('ui.details-maps') : via.kind === 'contain' ?
                t(via.reversed ? 'ui.details-parent' : 'ui.details-children') : t('ui.details-links'))}
              {members(steps?.[i].edge)}
            </small>}
            {row(n, i)}
          </li>
        })}
      </ol>
    </>}
    {count > limit && <button type="button" className="kgs-details-more" onClick={() => setLimit(limit + PAGE)}>{t('ui.search-more')}</button>}
  </div>
}
