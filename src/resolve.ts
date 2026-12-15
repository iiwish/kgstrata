// 输入 → 要画的图，分三步：
// validate 查（有问题的项不会悄悄消失，都记在 issues 里）；
// normalize 整理（补缺省、丢掉出错的项，别的什么都不丢）；
// project 按“展开了哪些节点”收起、上卷，按层装好。

import { DEFAULT_LOCALE, isLocalizedText, message, pickText, type Locale, type MessageKey } from './locale.js'
import { DARK } from './theme.js'
import type {
  DataIssue,
  LocalizedText,
  NodeStyle,
  NormalNode,
  NormalRelation,
  Normalized,
  RelationSpec,
  Resolved,
  ResolvedEdge,
  ResolvedGroup,
  ResolvedLayer,
  ResolvedLink,
  ResolvedNode,
  StrataData,
} from './types.js'

/** The built-in node type styles; `nodeStyles` entries with the same name replace them. */
export const DEFAULT_NODE_STYLES: Record<string, NodeStyle> = {
  relation: { shape: 'octa' },
  table: { shape: 'tablet', mono: true, childNoun: { en: 'fields', 'zh-CN': '字段' } },
  field: { shape: 'tablet', mono: true },
  metric: { shape: 'prism' },
  document: { shape: 'page' },
}

export interface ResolveOptions {
  /** Node type → how it is drawn. */
  nodeStyles?: Record<string, NodeStyle>
  /** Groups without a colour take colours from it in order; default: the palette of `DARK`. */
  palette?: readonly string[]
  /** Language of issue messages (`DataIssue.message`) and of the names given per language (`LocalizedText`); default `'en'`. Codes do not change. */
  locale?: Locale
}

export interface ValidateOptions {
  /** Language of issue messages (`DataIssue.message`); default `'en'`. Codes do not change. */
  locale?: Locale
}

const groupKey = (grouping: string, group: string) => `${grouping}/${group}`

/** Whether an issue makes the whole input unusable: an `error` without `id` (wrong version or invalid structure). */
export function isFatal(issue: DataIssue): boolean {
  return issue.level === 'error' && issue.id === undefined
}

/** The id of a relation: its own, or generated as `source|type|target`. */
export function relationId(r: RelationSpec): string {
  return r.id ?? `${r.source}|${r.type ?? ''}|${r.target}`
}

/** 名字给了、但给得不对（没给不算：没给就用 id，和 0.3 一样不报） */
const badText = (value: unknown) => value !== undefined && !isLocalizedText(value)

/** 按语言挑出名字；没给或给得不对是 undefined（调用的地方用缺省的：id、关系的类型）。面板也用 pickText，挑法一样 */
function textIn(value: unknown, locale: Locale | undefined): string | undefined {
  return pickText(value as LocalizedText | undefined, locale) ?? undefined
}

/** Whether any name is given per language (internal: `setLocale` skips re-normalizing without one). */
export function hasLocalizedText(data: StrataData): boolean {
  const rec = (v: unknown) => v !== null && typeof v === 'object'
  return (
    data.layers.some((l) => rec(l.name)) ||
    data.nodes.some((n) => rec(n.label)) ||
    data.relations.some((r) => rec(r.label)) ||
    (data.groupings ?? []).some((g) => rec(g.name) || g.groups.some((x) => rec(x.name)))
  )
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

// 只查读入 JSON 后遍历和引用所需的结构；名字的回退、权重范围、重复和悬空引用仍由语义校验处理。
function invalidPath(input: Record<string, unknown>): string | null {
  if (input.title !== undefined && typeof input.title !== 'string') return 'title'
  if (!Array.isArray(input.layers)) return 'layers'
  if (!Array.isArray(input.nodes)) return 'nodes'
  if (!Array.isArray(input.relations)) return 'relations'
  if (input.groupings !== undefined && !Array.isArray(input.groupings)) return 'groupings'
  for (const [i, g] of (input.groupings ?? []).entries()) {
    if (!record(g)) return `groupings[${i}]`
    if (typeof g.id !== 'string') return `groupings[${i}].id`
    if (!Array.isArray(g.groups)) return `groupings[${i}].groups`
    for (const [j, group] of g.groups.entries()) {
      if (!record(group)) return `groupings[${i}].groups[${j}]`
      if (typeof group.id !== 'string') return `groupings[${i}].groups[${j}].id`
      if (group.color !== undefined && typeof group.color !== 'string') return `groupings[${i}].groups[${j}].color`
    }
  }
  for (const [i, l] of input.layers.entries()) {
    if (!record(l)) return `layers[${i}]`
    if (typeof l.id !== 'string') return `layers[${i}].id`
    if (l.grouping !== undefined && typeof l.grouping !== 'string') return `layers[${i}].grouping`
  }
  for (const [i, n] of input.nodes.entries()) {
    if (!record(n)) return `nodes[${i}]`
    if (typeof n.id !== 'string') return `nodes[${i}].id`
    if (typeof n.layer !== 'string') return `nodes[${i}].layer`
    if (n.type !== undefined && typeof n.type !== 'string') return `nodes[${i}].type`
    if (n.parent !== undefined && typeof n.parent !== 'string') return `nodes[${i}].parent`
    if (n.groups !== undefined && (!record(n.groups) || Object.values(n.groups).some((id) => typeof id !== 'string'))) return `nodes[${i}].groups`
    if (n.importance !== undefined && typeof n.importance !== 'number') return `nodes[${i}].importance`
    if (n.weight !== undefined && typeof n.weight !== 'number') return `nodes[${i}].weight`
    if (n.attrs !== undefined && !record(n.attrs)) return `nodes[${i}].attrs`
  }
  for (const [i, r] of input.relations.entries()) {
    if (!record(r)) return `relations[${i}]`
    if (typeof r.source !== 'string') return `relations[${i}].source`
    if (typeof r.target !== 'string') return `relations[${i}].target`
    if (r.id !== undefined && typeof r.id !== 'string') return `relations[${i}].id`
    if (r.type !== undefined && typeof r.type !== 'string') return `relations[${i}].type`
    if (r.primary !== undefined && typeof r.primary !== 'boolean') return `relations[${i}].primary`
    if (r.weight !== undefined && typeof r.weight !== 'number') return `relations[${i}].weight`
    if (r.attrs !== undefined && !record(r.attrs)) return `relations[${i}].attrs`
  }
  return null
}

/** Checks parsed JSON or typed data. A wrong version or invalid structure returns a fatal error without an id. Item errors and warnings are reported on structurally usable inputs. Does not parse JSON strings. */
export function validate(input: unknown, opts: ValidateOptions = {}): DataIssue[] {
  const locale = opts.locale ?? DEFAULT_LOCALE
  const issues: DataIssue[] = []
  // 消息键缺省就是 issue.<code>；同一个 code 有几种说法的（bad-weight、duplicate-relation）单独给键
  type Vars = Record<string, string | number>
  const text = (code: string, vars: Vars, key?: MessageKey) => message(locale, key ?? (`issue.${code}` as MessageKey), vars)
  const err = (code: string, vars: Vars, id?: string, key?: MessageKey) => issues.push({ level: 'error', code, message: text(code, vars, key), id })
  const warn = (code: string, vars: Vars, id?: string, key?: MessageKey) => issues.push({ level: 'warning', code, message: text(code, vars, key), id })
  if (!record(input)) {
    err('invalid-shape', { path: '$' })
    return issues
  }
  if (input.version !== 2) {
    const v = input.version
    err('version', { got: v !== null && typeof v === 'object' ? (Array.isArray(v) ? 'array' : 'object') : String(v) })
  }
  const path = invalidPath(input)
  if (path) {
    err('invalid-shape', { path })
    return issues
  }
  const data = input as unknown as StrataData

  const groupings = new Map<string, Set<string>>()
  for (const g of data.groupings ?? []) {
    if (groupings.has(g.id)) {
      warn('duplicate-grouping', { grouping: g.id }, g.id)
      continue
    }
    if (badText(g.name)) warn('bad-label', { item: g.id }, g.id)
    const ids = new Set<string>()
    for (const x of g.groups) {
      if (ids.has(x.id)) warn('duplicate-group', { grouping: g.id, group: x.id }, x.id)
      else if (badText(x.name)) warn('bad-label', { item: x.id }, x.id)
      ids.add(x.id)
    }
    groupings.set(g.id, ids)
  }

  const layers = new Set<string>()
  for (const l of data.layers) {
    if (layers.has(l.id)) {
      err('duplicate-layer', { layer: l.id }, l.id)
      continue
    }
    if (l.grouping !== undefined && !groupings.has(l.grouping)) warn('unknown-grouping', { layer: l.id, grouping: l.grouping }, l.id)
    if (badText(l.name)) warn('bad-label', { item: l.id }, l.id)
    layers.add(l.id)
  }

  const nodes = new Map<string, { layer: string; parent?: string }>()
  // 还在用旧名 weight 的节点：最后合成一条提醒，不逐个报
  const oldWeight: string[] = []
  for (const n of data.nodes) {
    if (nodes.has(n.id)) {
      err('duplicate-node', { node: n.id }, n.id)
      continue
    }
    if (!layers.has(n.layer)) {
      err('unknown-layer', { node: n.id, layer: n.layer }, n.id)
      continue
    }
    nodes.set(n.id, { layer: n.layer, parent: n.parent })
    if (badText(n.label)) warn('bad-label', { item: n.id }, n.id)
    for (const [dim, gid] of Object.entries(n.groups ?? {})) {
      if (!groupings.get(dim)?.has(gid)) warn('unknown-group', { node: n.id, grouping: dim, group: gid }, n.id)
    }
    if (typeof n.importance === 'number') {
      if (!(n.importance >= 0 && n.importance <= 1)) warn('bad-importance', { node: n.id }, n.id)
    } else if (typeof n.weight === 'number' && !(n.weight >= 0 && n.weight <= 1)) warn('bad-weight', { node: n.id }, n.id, 'issue.bad-node-weight')
    if (n.weight !== undefined) oldWeight.push(n.id)
  }
  if (oldWeight.length > 0) warn('deprecated-weight', { node: oldWeight[0], count: oldWeight.length }, oldWeight[0])
  for (const [id, n] of nodes) {
    if (n.parent === undefined) continue
    const p = nodes.get(n.parent)
    if (!p) err('unknown-parent', { node: id, parent: n.parent }, id)
    else if (p.layer !== n.layer) err('parent-layer', { node: id, parent: n.parent }, id)
    else {
      // 顺着 parent 往上走，走回自己就是成环了
      const seen = new Set([id])
      let cur: string | undefined = n.parent
      while (cur !== undefined && !seen.has(cur)) {
        seen.add(cur)
        cur = nodes.get(cur)?.parent
      }
      if (cur === id) err('parent-cycle', { node: id }, id)
    }
  }

  const rels = new Set<string>()
  for (const r of data.relations) {
    const id = relationId(r)
    if (!nodes.has(r.source) || !nodes.has(r.target)) {
      err('dangling-relation', { relation: id, node: !nodes.has(r.source) ? r.source : r.target }, id)
      continue
    }
    if (rels.has(id)) {
      if (r.id !== undefined) err('duplicate-relation', { relation: id }, id)
      else warn('duplicate-relation', { relation: id }, id, 'issue.duplicate-relation-implicit')
      continue
    }
    rels.add(id)
    if (badText(r.label)) warn('bad-label', { item: id }, id)
    if (r.source === r.target) warn('self-relation', { relation: id }, id)
    if (r.weight !== undefined && !(Number.isFinite(r.weight) && r.weight > 0)) warn('bad-weight', { relation: id }, id, 'issue.bad-relation-weight')
  }
  return issues
}

/** Normalizes: drops broken items (all in `issues`), fills defaults, keeps everything else, including folded children and their relations. A layer's grouping defaults to the first; missing relation ids are generated and invalid weights count as 1; a `parent` that is missing, in another layer or in a cycle is ignored. */
export function normalize(data: StrataData, opts: ResolveOptions = {}): { data: Normalized; issues: DataIssue[] } {
  const issues = validate(data, { locale: opts.locale })
  // 整份数据用不了：什么都不收，交回一张空图和问题
  if (issues.some(isFatal)) return { data: { groups: [], layers: [], nodes: [], relations: [] }, issues }
  const bad = new Set(issues.filter((i) => i.level === 'error' && i.id !== undefined).map((i) => `${i.code}:${i.id}`))
  const styles = { ...DEFAULT_NODE_STYLES, ...opts.nodeStyles }
  const palette = opts.palette ?? DARK.palette
  // 按语言给的名字在这里挑成字符串：往后（布局、样式、对比、面板）只见字符串。换语言重新整理一遍，布局照用
  const locale = opts.locale

  // ── 分组 ──
  const groups: ResolvedGroup[] = []
  const groupIds = new Set<string>()
  const groupingIds = new Set<string>()
  for (const g of data.groupings ?? []) {
    if (groupingIds.has(g.id)) continue
    groupingIds.add(g.id)
    for (const x of g.groups) {
      const id = groupKey(g.id, x.id)
      if (groupIds.has(id)) continue
      groupIds.add(id)
      groups.push({ id, name: textIn(x.name, locale) ?? x.id, color: x.color ?? palette[groups.length % palette.length], grouping: g.id })
    }
  }
  const firstGrouping = data.groupings?.[0]?.id

  // ── 层 ──
  const layers: Normalized['layers'] = []
  const layerAt = new Map<string, number>()
  for (const l of data.layers) {
    if (layerAt.has(l.id)) continue
    layerAt.set(l.id, layers.length)
    const grouping = l.grouping !== undefined && groupingIds.has(l.grouping) ? l.grouping : firstGrouping
    const name = textIn(l.name, locale) ?? l.id
    layers.push(grouping !== undefined ? { id: l.id, name, grouping } : { id: l.id, name })
  }

  // ── 节点 ──
  const nodes: NormalNode[] = []
  const seen = new Set<string>()
  for (const n of data.nodes) {
    if (seen.has(n.id)) continue
    const li = layerAt.get(n.layer)
    if (li === undefined) continue
    seen.add(n.id)
    const grouping = layers[li].grouping
    // 用户给的字符串当键时只认自己的属性：id 叫 constructor、toString、__proto__ 也是合法的，不能读到原型上去
    const gid = grouping !== undefined && n.groups !== undefined && Object.hasOwn(n.groups, grouping) ? n.groups[grouping] : undefined
    const key = grouping !== undefined && gid !== undefined ? groupKey(grouping, gid) : undefined
    const style = n.type !== undefined && Object.hasOwn(styles, n.type) ? styles[n.type] : undefined
    const node: NormalNode = { id: n.id, layer: li, label: textIn(n.label, locale) ?? n.id }
    if (key !== undefined && groupIds.has(key)) node.group = key
    // 每个分组里各在哪个组：换着色的分组（colorBy）时用，布局只看 group
    let all: Record<string, string> | undefined
    for (const [dim, gid] of Object.entries(n.groups ?? {})) {
      const k = groupKey(dim, gid)
      if (typeof gid === 'string' && groupIds.has(k)) (all ??= Object.create(null) as Record<string, string>)[dim] = k
    }
    if (all) node.groups = all
    if (n.type !== undefined) node.type = n.type
    if (style?.shape !== undefined) node.shape = style.shape
    if (style?.mono !== undefined) node.mono = style.mono
    if (n.parent !== undefined && !bad.has(`unknown-parent:${n.id}`) && !bad.has(`parent-layer:${n.id}`) && !bad.has(`parent-cycle:${n.id}`)) node.parent = n.parent
    // 重要度：importance 优先，旧名 weight 兜底；两个字段都填上同一个值（读 ResolvedNode.weight 的老代码照常）
    const imp = typeof n.importance === 'number' && Number.isFinite(n.importance) ? n.importance : typeof n.weight === 'number' && Number.isFinite(n.weight) ? n.weight : undefined
    if (imp !== undefined) {
      node.importance = imp
      node.weight = imp
    }
    if (n.attrs) node.attrs = n.attrs
    nodes.push(node)
  }

  // ── 关系 ──
  const relations: NormalRelation[] = []
  const seenRel = new Set<string>()
  for (const r of data.relations) {
    const id = relationId(r)
    if (!seen.has(r.source) || !seen.has(r.target) || seenRel.has(id)) continue
    seenRel.add(id)
    const rel: NormalRelation = { id, source: r.source, target: r.target, weight: r.weight !== undefined && Number.isFinite(r.weight) && r.weight > 0 ? r.weight : 1 }
    if (r.type !== undefined) rel.type = r.type
    const label = textIn(r.label, locale)
    if (label !== undefined) rel.label = label
    if (r.primary) rel.primary = true
    if (r.attrs) rel.attrs = r.attrs
    relations.push(rel)
  }

  const out: Normalized = { groups, layers, nodes, relations }
  if (data.title !== undefined) out.title = data.title
  return { data: out, issues }
}

/** How many children an expanded node draws at most, by default (`ProjectOptions.childLimit`). */
export const CHILD_LIMIT = 40

/** Options of `project`. */
export interface ProjectOptions {
  /**
   * Most children drawn per expanded node. Children that carry a relation (they or a descendant) are
   * always drawn; children without any fill up to this number in data order, the rest stay folded
   * (counted in the parent's `more`). Default `CHILD_LIMIT` (40); `Infinity` draws all.
   */
  childLimit?: number
  /** The children to leave folded although their parent is expanded, instead of working it out from `childLimit` (see `foldBeyondLimit`). */
  fold?: ReadonlySet<string>
}

/**
 * The children of expanded nodes that stay folded because of `childLimit`. With several versions of
 * the same data (comparing), the choice is made once over all of them, so a child is drawn in every
 * version or in none: per parent, the children of all versions (in the order they first appear), and
 * a child counts as related when it or a descendant carries a relation in any version.
 */
export function foldBeyondLimit(versions: readonly Normalized[], expanded: Iterable<string>, limit: number = CHILD_LIMIT): Set<string> {
  const open = expanded instanceof Set ? (expanded as Set<string>) : new Set(expanded)
  const capped = new Set<string>()
  if (open.size === 0 || !(limit < Infinity)) return capped
  const kids = new Map<string, Set<string>>()
  for (const v of versions) {
    for (const n of v.nodes) {
      if (n.parent === undefined || !open.has(n.parent)) continue
      const set = kids.get(n.parent)
      if (set) set.add(n.id)
      else kids.set(n.parent, new Set([n.id]))
    }
  }
  if (![...kids.values()].some((k) => k.size > limit)) return capped
  // 自己或者子孙连着关系的节点（哪一版里连着都算）
  const related = new Set<string>()
  for (const v of versions) {
    const byId = new Map(v.nodes.map((n) => [n.id, n]))
    const mark = (id: string) => {
      for (let cur: string | undefined = id; cur !== undefined && !related.has(cur); cur = byId.get(cur)?.parent) related.add(cur)
    }
    for (const r of v.relations) {
      mark(r.source)
      mark(r.target)
    }
  }
  for (const ids of kids.values()) {
    if (ids.size <= limit) continue
    let room = Math.max(0, limit - [...ids].filter((id) => related.has(id)).length)
    for (const id of ids) {
      if (related.has(id)) continue
      if (room > 0) room--
      else capped.add(id)
    }
  }
  return capped
}

/** Builds the graph to draw for the expanded nodes (ids). Top-level nodes are drawn; a child is drawn when its parent is drawn and expanded, unless it is one of the children without relations beyond `childLimit` (or in `fold`). Hidden nodes count as their nearest drawn ancestor: their relations roll up to it, merged per node pair and type with weights added; relations whose ends fold into the same node are dropped. Relations within a layer become its edges, between layers mappings. */
export function project(data: Normalized, expanded: Iterable<string> = [], opts: ProjectOptions = {}): Resolved {
  const open = expanded instanceof Set ? (expanded as Set<string>) : new Set(expanded)
  const byId = new Map(data.nodes.map((n) => [n.id, n]))
  // 展开的节点孩子太多：带关系的孩子都画，不带的按数据顺序补到上限，其余的仍收着
  const capped = opts.fold ?? foldBeyondLimit([data], open, opts.childLimit ?? CHILD_LIMIT)
  const more = new Map<string, number>()
  for (const n of data.nodes) if (n.parent !== undefined && open.has(n.parent) && capped.has(n.id)) more.set(n.parent, (more.get(n.parent) ?? 0) + 1)
  // 每个节点算在谁头上（画出来的节点算在自己头上）
  const shown = new Map<string, string>()
  const topOf = (id: string): string => {
    const hit = shown.get(id)
    if (hit !== undefined) return hit
    const n = byId.get(id)!
    let out = id
    if (n.parent !== undefined) {
      const p = topOf(n.parent)
      // 父节点自己画出来了、而且展开了：它画出来；否则跟着父节点算
      out = p === n.parent && open.has(n.parent) && !capped.has(id) ? id : p
    }
    shown.set(id, out)
    return out
  }
  const layers: ResolvedLayer[] = data.layers.map((l) => ({ ...l, nodes: [], edges: [] }))
  // 没有原型的对象：节点 id 叫 constructor、__proto__ 时也只是普通的键
  const folded: Record<string, string> = Object.create(null)
  const nodeOf = new Map<string, ResolvedNode>()
  for (const n of data.nodes) {
    const top = topOf(n.id)
    if (top !== n.id) {
      folded[n.id] = top
      continue
    }
    const { layer, parent, ...rest } = n
    const node: ResolvedNode = rest
    if (parent !== undefined) node.parent = parent
    const hidden = more.get(n.id)
    if (hidden !== undefined) node.more = hidden
    layers[layer].nodes.push(node)
    nodeOf.set(n.id, node)
  }
  for (const n of data.nodes) {
    const top = folded[n.id]
    if (top === undefined) continue
    const host = nodeOf.get(top)!
    ;(host.folds ??= []).push(n.id)
  }

  const links: ResolvedLink[] = []
  const hasFolded = nodeOf.size < byId.size
  /** 上卷后合在一起的：起点 + 类型 + 终点 → 那一条 */
  const rolled = new Map<string, ResolvedEdge & ResolvedLink>()
  for (const r of data.relations) {
    const s = topOf(r.source)
    const t = topOf(r.target)
    // 两端收进了同一个节点（同一张表的两个字段之间）：平时画不出来
    if (s === t) continue
    const ls = byId.get(s)!.layer
    const lt = byId.get(t)!.layer
    const lifted = s !== r.source || t !== r.target
    const key = hasFolded ? `${s}|${r.type ?? ''}|${t}` : undefined
    const label = ls === lt ? (r.label ?? r.type) || undefined : r.label
    // 表级关系的缺省 id 和字段上卷的 id 相同：两种顺序都要合并。另有 id 的平行边独立保留。
    const mergeable = key !== undefined && (lifted || r.id === key)
    if (mergeable) {
      const hit = rolled.get(key)
      if (hit && hit.source === s && hit.target === t && (hit.type ?? '') === (r.type ?? '')) {
        hit.weight = (hit.weight ?? 1) + r.weight
        ;(hit.members ??= [hit.id]).push(r.id)
        delete hit.attrs
        if (r.primary && ls !== lt) hit.primary = true
        // 同时有直接关系时，沿用它在收起前的名称。
        if (!lifted) {
          if (label !== undefined) hit.label = label
          else delete hit.label
        }
        continue
      }
    }
    const item: ResolvedEdge & ResolvedLink = { id: mergeable ? key : r.id, source: s, target: t, weight: r.weight }
    if (r.type !== undefined) item.type = r.type
    if (label !== undefined) item.label = label
    if (lifted) item.members = [r.id]
    else if (r.attrs) item.attrs = r.attrs
    if (ls === lt) {
      layers[ls].edges!.push(item)
    } else {
      if (r.primary) item.primary = true
      links.push(item)
    }
    if (mergeable) rolled.set(key, item)
  }

  const resolved: Resolved = { groups: data.groups, layers, links, folded }
  if (data.title !== undefined) resolved.title = data.title
  return resolved
}

/** Normalizes and projects with everything collapsed, in one step. */
export function resolve(data: StrataData, opts: ResolveOptions = {}): { resolved: Resolved; issues: DataIssue[] } {
  const n = normalize(data, opts)
  return { resolved: project(n.data), issues: n.issues }
}
