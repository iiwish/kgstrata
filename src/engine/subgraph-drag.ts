import { Vector3 } from 'three'
import { FLOAT } from '../renderer/index.js'
import type { Looks } from '../types.js'
import type { Core } from './core.js'
import { hoverAt, type NodeDrag } from './pointer.js'
import { editSubgraph } from './subgraph.js'
import { validCoordinate, type Point } from './subgraph-layout.js'
import type { PointerPosition } from './types.js'

export function beginNodeDrag(c: Core, at: PointerPosition, touch: boolean, looks: Looks): NodeDrag | undefined {
  const scope = c.state.scope, plane = scope?.plane
  if (!plane || !looks.flat || !c.model) return
  const r = c.renderer
  const i = r.pick(at.x, at.y, looks, touch)
  const original = plane.get(i)
  if (!original) return
  const id = c.model.base.nodes[i].id
  // 用当前相机反投影（包含面板偏移和缩放），保留按下点相对节点中心的偏移。
  const hit = (p: PointerPosition) => {
    const cam = r.rig.camera
    const ray = new Vector3(2 * p.x / r.width - 1, 1 - 2 * p.y / r.height, 0).unproject(cam).sub(cam.position)
    return ray.multiplyScalar((FLOAT - cam.position.y) / ray.y).add(cam.position)
  }
  const point = (p: PointerPosition): Point => {
    const d = hit(p).sub(hit(at))
    return [original[0] + d.x, original[1] + d.z]
  }
  let preview = false
  return {
    move(p) {
      if (c.state.scope !== scope) return
      const pos = point(p)
      if (!pos.every(validCoordinate)) return
      if (!preview) hoverAt(c, -1, p)
      preview = true
      plane.set(i, pos)
      c.invalidate()
    },
    end(p) {
      if (c.state.scope !== scope) return
      if (preview) {
        plane.set(i, original)
        c.invalidate()
      }
      if (!p) return
      const [x, z] = point(p)
      editSubgraph(c, { move: id, x, z })
    },
  }
}
