// Web Worker 的入口：收到一张图就跑 layoutStrata，把结果发回去。主线程那一头见 background.ts。
// 布局是纯计算（d3-force，不碰 three.js、DOM），在 worker 里和在主线程里算出来的一模一样。
import type { LayoutOptions, Resolved, StrataLayout } from '../types.js'
import { layoutStrata } from './strata.js'

/** 主线程发来的一件活 */
export interface LayoutRequest {
  id: number
  data: Resolved
  opts: LayoutOptions
}

/** 发回去的结果：layout 或者 error（错误信息） */
export type LayoutReply = { id: number; layout: StrataLayout } | { id: number; error: string }

// tsconfig 的 lib 是 DOM，不是 WebWorker：只用到这两样，自己写个最小的类型
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<LayoutRequest>) => void) | null
  postMessage(reply: LayoutReply): void
}

scope.onmessage = (e) => {
  const { id, data, opts } = e.data
  try {
    scope.postMessage({ id, layout: layoutStrata(data, opts) })
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
