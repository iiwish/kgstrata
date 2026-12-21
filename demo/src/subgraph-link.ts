import { isSubgraphBookmark, type SubgraphBookmark } from 'kgstrata'

export const SUBGRAPH_PREFIX = '#kg-subgraph='
const MAX_LINK = 16_384

export function subgraphUrl(base: URL, saved: SubgraphBookmark) {
  const url = new URL(base)
  url.hash = SUBGRAPH_PREFIX + encodeURIComponent(JSON.stringify(saved))
  return url.href.length > MAX_LINK ? null : url.href
}

export function readSubgraphLink(hash: string): SubgraphBookmark | null {
  if (!hash.startsWith(SUBGRAPH_PREFIX) || hash.length > MAX_LINK) return null
  try {
    const value: unknown = JSON.parse(decodeURIComponent(hash.slice(SUBGRAPH_PREFIX.length)))
    return isSubgraphBookmark(value) ? value : null
  } catch {
    return null
  }
}
