// 重要度 0..1：数据里写了就用（importance，旧名 weight），没写就按连接数在一组节点里排名
import type { ResolvedNode } from '../types.js'

/** 数据里给的重要度，夹到 0..1；importance 优先，旧名 weight 兜底；都没写（或不是有限数）是 undefined */
export function givenImportance(n: ResolvedNode): number | undefined {
  const v = typeof n.importance === 'number' && Number.isFinite(n.importance) ? n.importance : typeof n.weight === 'number' && Number.isFinite(n.weight) ? n.weight : undefined
  return v === undefined ? undefined : Math.min(1, Math.max(0, v))
}

/**
 * 一组节点的重要度：按度数取分位（顶层节点在同一层里比，展开出来的子节点在兄弟之间比），数据里给了的照给的。
 * 并列的节点取它们名次的平均，避免同度数的节点亮度不同；只有一个节点时是 1
 */
export function importanceOf(nodes: ResolvedNode[], deg: (id: string) => number): Map<string, number> {
  const out = new Map<string, number>()
  const sorted = nodes.map((n) => deg(n.id)).sort((a, b) => a - b)
  const n = sorted.length
  const rank = new Map<number, number>()
  for (let i = 0; i < n; ) {
    let j = i
    while (j + 1 < n && sorted[j + 1] === sorted[i]) j++
    rank.set(sorted[i], n === 1 ? 1 : (i + j) / 2 / (n - 1))
    i = j + 1
  }
  for (const nd of nodes) out.set(nd.id, givenImportance(nd) ?? rank.get(deg(nd.id))!)
  return out
}
