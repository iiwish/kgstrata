import fuzzysort from 'fuzzysort'
import type { Model } from '../model.js'
import { foldBeyondLimit } from '../resolve.js'
import type { Normalized } from '../types.js'
import type { Core } from './core.js'

/** A panorama search result, including nodes inside collapsed parents and hidden layers. */
export interface NodeMatch {
  id: string
  label: string
  layer: string
  layerName: string
  groupName: string | null
  parentLabel: string | null
  color: string
  hidden: boolean
  folded: boolean
  /** This node or one of its ancestors is excluded by childLimit. */
  limited: boolean
}

export interface NodeSearchOptions {
  /** Only nodes in visible layers. True requires the current projection; 'expandable' also allows folded nodes reachable within childLimit. */
  visibleOnly?: boolean | 'expandable'
  /** Restrict results to this layer id. */
  layer?: string
  /** Maximum results, default 30. */
  limit?: number
}

const normalize = (s: string) => s.normalize('NFKC').toLowerCase()

// 文本和祖先链跟随数据版本，投影只更新可见性、分组和颜色。
const indexes = new WeakMap<Core, ReturnType<typeof buildIndex>>()

function buildIndex(data: Normalized, limit: number, revision: number, locale: string) {
  const byId = new Map(data.nodes.map(n => [n.id, n]))
  const groupIndex = new Map(data.groups.map((g, i) => [g.id, i]))
  const parents = new Set<string>()
  for (const n of data.nodes) if (n.parent !== undefined) parents.add(n.parent)
  const capped = foldBeyondLimit([data], parents, limit)
  const path = (id: string) => {
    const ancestors = []
    for (let n = byId.get(id); n; n = n.parent === undefined ? undefined : byId.get(n.parent)) {
      if (capped.has(n.id)) return null
      if (n.parent !== undefined) ancestors.push(n.parent)
    }
    return ancestors
  }
  const texts = data.nodes.map(n => ({
    name: fuzzysort.prepare(normalize(n.label)),
    id: fuzzysort.prepare(normalize(n.id)),
    parentLabel: n.parent === undefined ? null : byId.get(n.parent)?.label ?? null,
  }))
  const contexts = new Map<string, ReturnType<typeof fuzzysort.prepare>>()
  function project(m: Model) {
    return data.nodes.map((n, order) => {
      const layer = data.layers[n.layer]
      const i = m.index.get(n.id)
      const by = m.coloring[n.layer]
      const key = by === layer.grouping ? n.group : by && n.groups && Object.hasOwn(n.groups, by) ? n.groups[by] : undefined
      const group = i !== undefined ? m.base.nodes[i].group : key === undefined ? -1 : groupIndex.get(key) ?? -1
      const groupName = data.groups[group]?.name ?? null
      const { name, id, parentLabel } = texts[order]
      const result = {
        id: n.id, label: n.label, layer: layer.id, layerName: layer.name, groupName, parentLabel,
        color: m.groupColors[group] ?? m.theme.ungrouped, folded: i === undefined,
      }
      const keyText = normalize([layer.name, groupName, parentLabel].filter(Boolean).join(' '))
      let context = contexts.get(keyText)
      if (!context) {
        context = fuzzysort.prepare(keyText)
        contexts.set(keyText, context)
      }
      return { result, order, name, id, context }
    })
  }
  const projections = new WeakMap<Model, ReturnType<typeof project>>()
  function forModel(m: Model) {
    let rows = projections.get(m)
    if (!rows) {
      rows = project(m)
      projections.set(m, rows)
    }
    return { rows, byId, path }
  }
  return { revision, locale, limit, forModel }
}

function indexOf(c: Core) {
  const m = c.model, data = c.expansion.normal
  if (!m || !data || c.disposed || c.active) return null
  const { childLimit, dataRevision } = c.expansion
  let index = indexes.get(c)
  if (!index || index.revision !== dataRevision || index.locale !== c.locale || index.limit !== childLimit) {
    index = buildIndex(data, childLimit, dataRevision, c.locale)
    indexes.set(c, index)
  }
  return index.forModel(m)
}

export function searchNodes(c: Core, query: string, opts: NodeSearchOptions = {}): NodeMatch[] {
  const q = normalize(query).trim()
  const limit = Math.floor(opts.limit ?? 30)
  if (!q || !(limit > 0)) return []
  const index = indexOf(c)
  if (!index) return []
  const rows = opts.layer === undefined && !opts.visibleOnly ? index.rows : index.rows.filter(({ result }) => {
    if (opts.layer !== undefined && result.layer !== opts.layer) return false
    if (!opts.visibleOnly) return true
    if (c.hidden.has(result.layer)) return false
    return !result.folded || (opts.visibleOnly === 'expandable' && !!index.path(result.id))
  })
  const hits = fuzzysort.go(q, rows, {
    keys: ['name', 'id', 'context'], limit,
    scoreFn(match) {
      const { name, id } = match.obj
      if (name.target === q || id.target === q) return 1
      if (name.target.startsWith(q) || id.target.startsWith(q)) return 0.9 + match.score * 0.09
      return match.score * (match[0].score || match[1].score ? 0.88 : 0.4)
    },
  })
  return [...hits].sort((a, b) => b.score - a.score || a.obj.order - b.obj.order).map(({ obj: { result } }) => ({
    ...result, hidden: c.hidden.has(result.layer), limited: result.folded && !index.path(result.id),
  }))
}

// 定位前确认整条祖先路径可见，不能把超出展开上限的子节点悄悄选成父节点。
export function locatePath(c: Core, id: string) {
  // 顺着图上已有的关系跳转，不需要为整张图建立模糊搜索索引。
  if (!c.model || c.active || c.disposed) return null
  const drawn = c.model.index.get(id)
  if (drawn !== undefined) return { layer: c.model.base.nodes[drawn].layer, ancestors: [] }
  const index = indexOf(c)
  const node = index?.byId.get(id)
  if (!index || !node) return null
  const ancestors = index.path(id)
  return ancestors && { layer: node.layer, ancestors }
}
