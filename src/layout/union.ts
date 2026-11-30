// 两版合集：看变化时两版的节点、关系并起来，顺序以新版为准
import type { Resolved, ResolvedLayer } from '../types.js'

/** 以 b 的顺序为准，a 独有的项插回它在 a 里前一项之后（前面都没有就放最前） */
function mergeOrdered<T>(a: T[], b: T[], key: (t: T) => string, keep: (t: T) => boolean = () => true): T[] {
  const out: T[] = []
  const seen = new Set<string>()
  for (const t of b) {
    const k = key(t)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(t)
  }
  let prevKey: string | null = null
  for (const t of a) {
    const k = key(t)
    if (seen.has(k)) {
      prevKey = k
      continue
    }
    if (!keep(t)) continue
    const at = prevKey === null ? 0 : out.findIndex((o) => key(o) === prevKey) + 1
    out.splice(at, 0, t)
    seen.add(k)
    prevKey = k
  }
  return out
}

export function unionData(a: Resolved, b: Resolved): Resolved {
  // 节点 id 全局唯一：b 里出现过的（哪怕换了层）就不再收 a 的那份
  const bNodeIds = new Set(b.layers.flatMap((l) => l.nodes.map((n) => n.id)))
  const aLayers = new Map(a.layers.map((l) => [l.id, l]))
  const bIds = new Set(b.layers.map((l) => l.id))
  const merged = mergeOrdered(a.layers, b.layers, (l) => l.id).map((l): ResolvedLayer => {
    if (!bIds.has(l.id)) return { ...l, nodes: l.nodes.filter((n) => !bNodeIds.has(n.id)) }
    const al = aLayers.get(l.id)
    if (!al) return l
    const nodes = mergeOrdered(al.nodes, l.nodes, (n) => n.id, (n) => !bNodeIds.has(n.id))
    const edges = mergeOrdered(al.edges ?? [], l.edges ?? [], (e) => e.id)
    const out: ResolvedLayer = { ...l, nodes }
    if (edges.length > 0 || l.edges || al.edges) out.edges = edges
    return out
  })
  const result: Resolved = {
    groups: mergeOrdered(a.groups, b.groups, (g) => g.id),
    layers: merged,
    links: mergeOrdered(a.links, b.links, (k) => k.id),
  }
  if (a.folded || b.folded) result.folded = { ...a.folded, ...b.folded }
  const title = b.title ?? a.title
  if (title !== undefined) result.title = title
  return result
}
