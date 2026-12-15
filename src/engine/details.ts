import type { Attrs, EdgeKind, ResolvedLink } from '../types.js'
import type { Core } from './core.js'
import { nodeInfo } from './pointer.js'
import type { NodeInfo } from './types.js'

/** One incident edge in the panorama, including parallel edges and containment. */
export interface NodeRelation {
  kind: EdgeKind
  /** True when the inspected node is the target. Containment points from parent to child. */
  incoming: boolean
  /** The other end, even if its layer is hidden. */
  node: Pick<NodeInfo, 'id' | 'label' | 'layer' | 'layerName'> & { color: string; hidden: boolean }
  /** Projected edge, with member ids for rolled-up relations. Null for containment. */
  relation: (Readonly<Omit<ResolvedLink, 'members'>> & { readonly members?: readonly string[] }) | null
}

/** A node and its immediate neighbourhood at the current expansion level. */
export interface NodeDetails extends NodeInfo {
  color: string
  hidden: boolean
  attrs?: Attrs
  /** Direct children kept folded by childLimit after expansion. */
  limited: number
  relations: NodeRelation[]
}

export function nodeDetails(c: Core, id: string | null): NodeDetails | null {
  const m = c.model
  if (!m || c.active || c.disposed || id === null) return null
  const i = m.index.get(id)
  if (i === undefined) return null
  const color = (j: number) => m.groupColors[m.base.nodes[j].group] ?? m.theme.ungrouped
  const relations = m.incident[i].map(k => {
    const { s, t, kind } = m.base.edges[k]
    const incoming = t === i
    const j = incoming ? s : t
    const n = m.base.nodes[j]
    const layer = m.data.layers[n.layer]
    return {
      kind, incoming, relation: m.edgeSpec[k],
      node: { id: n.id, label: m.specs[j].label, layer: layer.id, layerName: layer.name, color: color(j), hidden: c.hidden.has(layer.id) },
    }
  })
  const info = nodeInfo(c, i, false)
  return { ...info, color: color(i), hidden: c.hidden.has(info.layer), attrs: m.specs[i].attrs, limited: m.specs[i].more ?? 0, relations }
}
