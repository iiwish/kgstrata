import { buildModel } from '../model.js'
import type { Core } from './core.js'
import { queryExploration, type ExplorationFilter, type NodeExploration } from './explore.js'

type Step = [node: string, relation: string | null, type: string | null, reversed: boolean]

/** JSON-safe path state. Only the displayed route(s) are included, never node attributes or labels. */
export interface PathBookmark {
  version: 1
  source: string
  target: string
  filter: ExplorationFilter & { direction: NonNullable<ExplorationFilter['direction']>; containment: boolean }
  hidden: string[]
  expanded: string[]
  /** Ordered steps after the source. Two or more routes denote comparison mode. */
  paths: Step[][]
  /** Index in the stored paths, zero for a single route. */
  active: number
}

const string = (v: unknown): v is string => typeof v === 'string'
const nullable = (v: unknown) => v === null || string(v)
function list(v: unknown, check: (item: unknown) => boolean) {
  if (!Array.isArray(v)) return false
  for (const item of v) if (!check(item)) return false
  return true
}

/** Checks a versioned JSON bookmark. Graph membership is checked by restorePath. */
export function isPathBookmark(value: unknown): value is PathBookmark {
  if (!value || typeof value !== 'object') return false
  const { version, source, target, filter, expanded, hidden, paths, active } = value as PathBookmark
  return version === 1 && string(source) && string(target) && list(expanded, string) && list(hidden, string)
    && !!filter && ['both', 'outgoing', 'incoming'].includes(filter.direction) && typeof filter.containment === 'boolean'
    && (filter.types === undefined || list(filter.types, nullable))
    && Array.isArray(paths) && paths.length > 0 && paths.length <= 3
    && Number.isInteger(active) && active >= 0 && active < paths.length
    && list(paths, path => list(path, step => Array.isArray(step) && step.length === 4
      && string(step[0]) && nullable(step[1]) && nullable(step[2]) && typeof step[3] === 'boolean'))
}

function trace(path: NodeExploration['nodes']): Step[] {
  return path.slice(1).map(({ id, via }) => [id, via!.id ?? null, via!.type ?? null, via!.reversed])
}

export function savePath(c: Core): PathBookmark | null {
  const q = c.exploration?.result
  if (!q || q.target === null || q.pathIndex < 0 || !c.model) return null
  const { direction = 'both', types, containment = !types } = q.filter
  return {
    version: 1, source: q.source, target: q.target, filter: { direction, types: types?.slice(), containment },
    hidden: c.hidden.list(c.model.data.layers).sort(), expanded: c.expansion.expanded.sort(),
    paths: q.comparison ? q.paths.map(trace) : [trace(q.nodes)], active: q.comparison ? q.pathIndex : 0,
  }
}

// 先在目标展开状态下查找。过期链接不能改变当前图层、选中或镜头。
export function projectBookmark(c: Core, saved: Pick<PathBookmark, 'hidden' | 'expanded'>) {
  let m = c.model
  if (!m || c.active || c.disposed) return null
  if (saved.hidden.length >= m.data.layers.length || saved.expanded.length > (c.expansion.normal?.nodes.length ?? 0)) return null
  const hidden = new Set<number>()
  for (const id of saved.hidden) {
    const layer = m.data.layers.findIndex(l => l.id === id)
    if (layer < 0) return null
    hidden.add(layer)
  }
  const open = new Set(saved.expanded)
  const current = c.expansion.expanded
  if (open.size !== current.length || current.some(id => !open.has(id))) {
    const parents = new Set(c.expansion.normal?.nodes.map(n => n.parent))
    if (saved.expanded.some(id => !parents.has(id))) return null
    const graph = c.expansion.graph([...open])
    if (!graph) return null
    m = buildModel(graph.data, graph.layout, c.theme, c.colorBy)
  }
  return { m, hidden }
}

export function preparePath(c: Core, saved: PathBookmark) {
  const projection = projectBookmark(c, saved)
  if (!projection) return null
  const { m, hidden } = projection
  const start = m.index.get(saved.source)
  if (start === undefined) return null
  const query = queryExploration(m, hidden, start, null, saved.target, saved.filter)
  if (!query) return null
  const { result, routes } = query
  const keys = result.paths.map(path => JSON.stringify(trace(path)))
  const indices = saved.paths.map(path => keys.indexOf(JSON.stringify(path)))
  if (indices.includes(-1) || new Set(indices).size !== indices.length) return null
  if (indices.length === 1) return { model: m, result, routes, index: indices[0], compare: false }
  // 保留对比时的路径顺序，避免同长路线换序导致颜色、编号互换。
  if (indices.length !== routes.length) return null
  return {
    model: m, result: { ...result, paths: indices.map(i => result.paths[i]) },
    routes: indices.map(i => routes[i]), index: saved.active, compare: true,
  }
}
