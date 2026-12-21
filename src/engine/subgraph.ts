import type { Model } from '../model.js'
import { DARK, LIGHT, type Theme } from '../theme.js'
import { projectBookmark } from './bookmark.js'
import { emit, hiddenOf, type Core } from './core.js'
import { clearExploration, frameExploration } from './explore.js'
import { rememberCamera } from './shots.js'
import { arrangeMembers, copyPlacement, planePositions, validCoordinate, type SubgraphPlacement } from './subgraph-layout.js'

/** A named, disjoint set of members. Colours are slots in subgraphColors(theme). */
export interface SubgraphGroup {
  readonly name: string
  readonly note?: string
  readonly color: number
  readonly nodes: readonly string[]
}

/** Presentation options for a single PNG, independent of the editing view and bookmark. */
export interface SubgraphImageOptions {
  /** Print occupied layers (default) or the committed plane coordinates. */
  layout?: SubgraphPlacement['mode']
  /** Single-line title. Blank or omitted uses the root labels. */
  title?: string
  /** Include totals for layers, nodes and edges. Defaults to true. */
  showStats?: boolean
  /** Include group names, counts and notes. Defaults to true; colours are always preserved. */
  showLegend?: boolean
}

const slots = 6

/** The six annotation colours, with scheme defaults for short palettes. */
export function subgraphColors(theme: Theme): string[] {
  const base = theme.scheme === 'light' ? LIGHT : DARK
  return [...new Set([...theme.palette.slice(0, slots), ...base.palette])].slice(0, slots)
}

interface Members {
  readonly nodes: readonly string[]
  /** Independent starting points kept when pruning a branch. */
  readonly roots: readonly string[]
  readonly selected: readonly string[]
  /** Pruned nodes are skipped by later expansions until explicitly added. */
  readonly excluded: readonly string[]
}

/** An induced subgraph of the projected graph. Selection is independent of Strata.selected. */
export interface Subgraph extends Members {
  readonly groups: readonly SubgraphGroup[]
  readonly placement: SubgraphPlacement
  readonly edgeCount: number
  readonly nextCount: number
  /** Show the surrounding graph for picking additional roots. */
  readonly picking: boolean
  readonly canUndo: boolean
}

/** Portable subgraph membership and layer projection, without labels or attributes. */
export interface SubgraphBookmark extends Members {
  version: 1
  readonly groups?: readonly SubgraphGroup[]
  /** Absent in bookmarks saved without an independent layout. */
  placement?: SubgraphPlacement
  hidden: string[]
  expanded: string[]
}

/** Toggle adds missing nodes as roots; select replaces the selection within the subgraph. */
export type SubgraphEdit = { toggle: string } | { select: readonly string[] }
  | { groups: readonly SubgraphGroup[] }
  | { move: string; x: number; z: number } | { pin: boolean; ids?: readonly string[] }
  | 'free' | 'layered' | 'relayout'
  | 'pick' | 'isolate' | 'expand' | 'hide' | 'undo' | 'reset' | 'fit'

export interface SubgraphSession {
  result: Subgraph
  plates?: { occupied: Set<number>; presence: number[] }
  history: { state: Subgraph; expanded?: string[] }[]
  next: string[]
  restore: (duration: number) => void
}

function unique(ids: readonly string[]) {
  if (!Array.isArray(ids)) return false
  for (const id of ids) if (typeof id !== 'string') return false
  return new Set(ids).size === ids.length
}

function validGroups(groups: readonly SubgraphGroup[], members: Set<string>) {
  if (!Array.isArray(groups) || groups.length > slots) return false
  const colors = new Set<number>(), names = new Set<string>(), assigned = new Set<string>()
  const text = (s: string, max: number) => typeof s === 'string' && s.length <= max && s.trim() === s && !!s && !/[\x00-\x1f\x7f]/.test(s)
  for (const g of groups) {
    if (!g || !text(g.name, 32) || names.has(g.name) || (g.note !== undefined && !text(g.note, 80))
      || !Number.isInteger(g.color) || g.color < 0 || g.color >= slots || colors.has(g.color)
      || !Array.isArray(g.nodes) || !g.nodes.length) return false
    names.add(g.name)
    colors.add(g.color)
    for (const id of g.nodes) {
      if (!members.has(id) || assigned.has(id)) return false
      assigned.add(id)
    }
  }
  return true
}

// 外部数据只取约定字段；裁剪分支时同步去掉空组。
function copyGroups(groups: readonly SubgraphGroup[], keep?: Set<string>): SubgraphGroup[] {
  return groups.map(({ name, note, color, nodes }) => ({
    name, ...(note && { note }), color, nodes: keep ? nodes.filter(id => keep.has(id)) : nodes.slice(),
  })).filter(g => g.nodes.length)
}

/** Validate JSON shape and set relationships. restoreSubgraph also checks the projected graph. */
export function isSubgraphBookmark(value: unknown): value is SubgraphBookmark {
  if (!value || typeof value !== 'object') return false
  const { version, nodes, roots, selected, excluded, hidden, expanded, placement, groups } = value as SubgraphBookmark
  if (version !== 1 || ![nodes, roots, selected, excluded, hidden, expanded].every(unique) || !roots.length) return false
  const members = new Set(nodes)
  if (groups !== undefined && !validGroups(groups, members)) return false
  if (placement !== undefined) {
    if (!placement || !['free', 'layered'].includes(placement.mode) || !unique(placement.pinned)
      || !placement.pinned.every(id => members.has(id)) || !Array.isArray(placement.positions)
      || placement.positions.length !== nodes.length) return false
    for (const p of placement.positions) {
      if (!Array.isArray(p) || p.length !== 2 || !validCoordinate(p[0]) || !validCoordinate(p[1])) return false
    }
  }
  return roots.every(id => members.has(id)) && selected.every(id => members.has(id)) && excluded.every(id => !members.has(id))
}

function visible(m: Model, hidden: Set<number>, id: string) {
  const i = m.index.get(id)
  return i !== undefined && !hidden.has(m.base.nodes[i].layer)
}

export function prepareSubgraph(c: Core, value: unknown) {
  if (!isSubgraphBookmark(value)) return null
  const projection = projectBookmark(c, value)
  return projection && [value.nodes, value.excluded].every(ids =>
    ids.every(id => visible(projection.m, projection.hidden, id))) ? { value, model: projection.m } : null
}

export function saveSubgraph(c: Core): SubgraphBookmark | null {
  const q = c.subgraph?.result
  if (!q?.nodes.length || !c.model) return null
  return {
    version: 1, nodes: q.nodes.slice(), roots: q.roots.slice(), selected: q.selected.slice(), excluded: q.excluded.slice(),
    placement: copyPlacement(q.placement),
    ...(q.groups.length && { groups: copyGroups(q.groups) }),
    hidden: c.hidden.list(c.model.data.layers).sort(), expanded: c.expansion.expanded.sort(),
  }
}

// rank：-1 已隐藏，0 图外，1 成员，2 多选。沿邻接表统计诱导边，重选时复用边数。
export function updateSubgraph(c: Core, state: Members & Pick<Subgraph, 'picking' | 'placement' | 'groups'>, reframe = false): Subgraph {
  const m = c.model!, session = c.subgraph!
  const { nodes, roots, selected, excluded, picking, placement, groups } = state
  const buffer = c.state.scope?.rank
  const rank = buffer?.length === m.base.nodes.length ? buffer.fill(0) : new Int32Array(m.base.nodes.length)
  for (const id of excluded) rank[m.index.get(id)!] = -1
  const plates = !picking && placement.mode === 'layered'
    ? { occupied: new Set<number>(), presence: new Array<number>(m.data.layers.length) } : undefined
  for (const id of nodes) {
    const i = m.index.get(id)!
    rank[i] = 1
    plates?.occupied.add(m.base.nodes[i].layer)
  }
  session.plates = plates
  const hidden = hiddenOf(c), next = new Set<string>()
  for (const id of selected) {
    const i = m.index.get(id)!
    rank[i] = 2
    for (const j of m.adj[i]) {
      const n = m.base.nodes[j]
      if (!rank[j] && !hidden.has(n.layer)) next.add(n.id)
    }
  }
  let edgeCount = session.result.edgeCount
  if (nodes !== session.result.nodes) {
    let ends = 0
    for (const id of nodes) for (const j of m.adj[m.index.get(id)!]) if (rank[j] > 0) ends++
    edgeCount = ends / 2
  }
  session.next = [...next]
  const colors = groups.length ? new Map<number, string>() : undefined
  if (colors) {
    const palette = subgraphColors(c.theme)
    for (const g of groups) for (const id of g.nodes) colors.set(m.index.get(id)!, palette[g.color])
  }
  c.state.scope = { rank, path: null, picking, colors, plane: picking ? undefined : planePositions(m, nodes, placement) }
  session.result = { nodes, roots, selected, excluded, picking, placement, groups, edgeCount, nextCount: next.size, canUndo: !!session.history.length }
  if (reframe) frameExploration(c, c.reducedMotion ? 0 : 0.4)
  emit(c, 'subgraph', session.result)
  return session.result
}

const empty: Subgraph = {
  nodes: [], roots: [], selected: [], excluded: [], picking: true, edgeCount: 0, nextCount: 0, canUndo: false,
  placement: { mode: 'layered', positions: [], pinned: [] }, groups: [],
}

export function startSubgraph(c: Core, ids?: readonly string[], saved?: SubgraphBookmark): Subgraph | null {
  const m = c.model
  if (!m || c.disposed || c.active) return null
  const q = c.exploration?.result, hidden = hiddenOf(c)
  const source = m.base.nodes[c.state.selected]
  const roots = ids ? [...new Set(ids)] : source && !hidden.has(source.layer) ? [source.id] : []
  if (roots.some(id => !visible(m, hidden, id))) return null
  const nodes = !ids && q?.nodes.length
    ? [...new Set((q.comparison ? q.paths.flat() : q.nodes).map(n => n.id))]
    : roots
  clearExploration(c)
  c.subgraph = { result: empty, history: [], next: [], restore: rememberCamera(c) }
  return updateSubgraph(c, saved ? {
    groups: copyGroups(saved.groups ?? []),
    nodes: saved.nodes.slice(), roots: saved.roots.slice(), selected: saved.selected.slice(), excluded: saved.excluded.slice(), picking: false,
    placement: saved.placement ? copyPlacement(saved.placement) : { mode: 'layered', positions: arrangeMembers(m, saved.nodes), pinned: [] },
  } : {
    ...empty, nodes, roots, selected: roots, picking: !nodes.length,
    placement: { ...empty.placement, positions: arrangeMembers(m, nodes) },
  }, true)
}

// 只在当前子图内，从剩下的独立起点找可达节点。经别的分支也能到达的共享节点保留。
function prune(m: Model, q: Subgraph) {
  const remove = new Set(q.selected)
  const left = q.nodes.filter(id => !remove.has(id))
  const roots = q.roots.filter(id => !remove.has(id))
  if (!roots.length) return { nodes: left, roots: left, excluded: [...q.excluded, ...remove] }
  const unseen = new Set(left)
  const queue = [...roots]
  for (const id of roots) unseen.delete(id)
  for (let head = 0; head < queue.length; head++) {
    for (const j of m.adj[m.index.get(queue[head])!]) {
      const id = m.base.nodes[j].id
      if (unseen.delete(id)) queue.push(id)
    }
  }
  return { roots, nodes: left.filter(id => !unseen.has(id)), excluded: [...q.excluded, ...remove, ...unseen] }
}

export function editSubgraph(c: Core, action: SubgraphEdit, expanded?: string[]): Subgraph | null {
  const session = c.subgraph, m = c.model
  if (!session || !m) return null
  const { result: q, history, next } = session
  const placement = q.placement
  let state = q
  if (action === 'fit') {
    frameExploration(c, c.reducedMotion ? 0 : 0.4)
    return q
  }
  if (action === 'undo') {
    const old = history.pop()
    if (!old) return q
    state = old.state
  } else if (action === 'reset') {
    state = empty
  } else if (action === 'free' || action === 'layered' || action === 'relayout') {
    if (!q.nodes.length || (!q.picking && action === placement.mode)) return q
    state = { ...q, picking: false, placement: { ...placement, mode: action === 'layered' ? 'layered' : 'free' } }
  } else if (action === 'pick' || action === 'isolate') {
    if (!q.nodes.length || q.picking === (action === 'pick')) return q
    state = { ...q, picking: !q.picking }
  } else if (action === 'expand') {
    if (!next.length) return q
    state = { ...q, nodes: [...q.nodes, ...next], selected: next, picking: false }
  } else if (action === 'hide') {
    if (!q.selected.length || q.selected.length === q.nodes.length) return q
    state = { ...q, ...prune(m, q), selected: [], picking: false }
  } else if (typeof action !== 'object') {
    return null
  } else if ('groups' in action) {
    if (!validGroups(action.groups, new Set(q.nodes))) return null
    state = { ...q, groups: copyGroups(action.groups) }
  } else if ('move' in action) {
    const i = q.nodes.indexOf(action.move)
    if (i < 0 || q.picking || placement.mode !== 'free' || !validCoordinate(action.x) || !validCoordinate(action.z)) return null
    const positions = placement.positions.slice()
    positions[i] = [action.x, action.z]
    const pinned = [...new Set([...placement.pinned, action.move])]
    state = { ...q, placement: { ...placement, positions, pinned } }
  } else if ('pin' in action) {
    if (typeof action.pin !== 'boolean' || (action.ids !== undefined && !Array.isArray(action.ids))) return null
    const pins = new Set(placement.pinned), members = new Set(q.nodes)
    for (const id of action.ids ?? q.selected) {
      if (!members.has(id)) return null
      if (action.pin) pins.add(id)
      else pins.delete(id)
    }
    if (pins.size === placement.pinned.length) return q
    state = { ...q, placement: { ...placement, pinned: [...pins] } }
  } else if ('select' in action) {
    const members = new Set(q.nodes)
    if (!Array.isArray(action.select) || action.select.some(id => !members.has(id))) return null
    state = { ...q, selected: [...new Set(action.select)] }
  } else {
    const id = action.toggle
    if (!visible(m, hiddenOf(c), id)) return null
    const selected = new Set(q.selected)
    if (!selected.delete(id)) selected.add(id)
    state = { ...q, selected: [...selected] }
    if (!q.nodes.includes(id)) {
      state = { ...state, nodes: [...q.nodes, id], roots: [...q.roots, id], excluded: q.excluded.filter(x => x !== id) }
    }
  }
  if (action !== 'undo') {
    if (action === 'relayout' || state.nodes !== q.nodes) {
      const old = new Map(q.nodes.map((id, i) => [id, placement.positions[i]]))
      const members = new Set(state.nodes)
      if (action === 'hide') state = { ...state, groups: copyGroups(q.groups, members) }
      const pinned = placement.pinned.filter(id => members.has(id))
      const positions = action === 'hide' ? state.nodes.map(id => old.get(id)!) : arrangeMembers(m, state.nodes, old, pinned)
      state = { ...state, placement: { ...state.placement, positions, pinned } }
    }
    history.push({ state: q, expanded })
    if (history.length > 20) history.shift()
  }
  return updateSubgraph(c, state, state.picking !== q.picking || (!state.picking &&
    (state.nodes !== q.nodes || action === 'relayout' || state.placement.mode !== placement.mode)))
}
