import type { SubgraphBookmark } from 'kgstrata'

export const SUBGRAPH_PREFIX = '#kg-subgraph='
const MAX_LINK = 16_384

export function subgraphUrl(base: URL, saved: SubgraphBookmark) {
  const url = new URL(base)
  url.hash = SUBGRAPH_PREFIX + encodeURIComponent(JSON.stringify(saved))
  return url.href.length > MAX_LINK ? null : url.href
}

export function readSubgraphLink(hash: string): unknown {
  if (!hash.startsWith(SUBGRAPH_PREFIX) || hash.length > MAX_LINK) return null
  try {
    return JSON.parse(decodeURIComponent(hash.slice(SUBGRAPH_PREFIX.length)))
  } catch {
    return null
  }
}
