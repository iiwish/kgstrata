import { PerspectiveCamera, Vector3 } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

// 镜头：轨道控制 + 平滑飞行。飞行中用户一动就停；俯视时把视角收窄成近似正交（像一张地图）
export interface Shot {
  pos: [number, number, number]
  target: [number, number, number]
  fov?: number
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const FOV = 38
const HALF_TAN = Math.tan((FOV * Math.PI) / 360)

interface FramePlate {
  y: number
  radius: number
}

interface FrameOptions {
  elevation: number
  padX: number
  padTop: number
  padBottom: number
  duration: number
}

/** 从正前方斜看同轴的水平圆盘。相机坐标的上、后两个轴分别为 (0,c,-s)、(0,s,c)。 */
export function plateFrame(plates: readonly FramePlate[], view: { fitAspect: number; fitHeight: number }, opts: FrameOptions): Shot {
  const s = Math.sin(opts.elevation)
  const c = Math.cos(opts.elevation)
  const ty = HALF_TAN * view.fitHeight
  const tx = ty * view.fitAspect * (1 - opts.padX)
  const top = ty * (1 - opts.padTop)
  const bottom = ty * (1 - opts.padBottom)
  // 每个画面边界给出一个半空间。圆盘上 a*x+b*z 的最大值是 R*hypot(a,b)。
  const side = Math.hypot(1 / tx, c)
  let distance = -Infinity, high = -Infinity, low = Infinity
  for (const { y, radius } of plates) {
    distance = Math.max(distance, y * s + radius * side)
    high = Math.max(high, y * (c + top * s) + radius * Math.abs(top * c - s))
    low = Math.min(low, y * (c - bottom * s) - radius * (bottom * c + s))
  }
  // 让上下两侧允许的目标高度区间相交；左右先撑满时取区间中点。
  distance = Math.max(distance, (high - low) / (top + bottom))
  const up = (high + low + (bottom - top) * distance) / 2
  // 轨道中心落在盘的公共轴上，闲置旋转时整圈边界仍在画幅内。
  return {
    pos: [0, up * c + distance * s, distance * c - up * s],
    target: [0, up / c, 0],
  }
}

export class CameraRig {
  readonly camera: PerspectiveCamera
  readonly controls: OrbitControls
  private from = { pos: new Vector3(), target: new Vector3(), fov: FOV }
  private to = { pos: new Vector3(), target: new Vector3(), fov: FOV }
  private t = 1
  private duration = 1.2
  idleRotate = true
  /** 取景用的宽高比：有面板挡着时只算没被挡住的那块 */
  fitAspect = 1
  /** 没被挡住的那块占虚拟画布高度的比例（上下有面板挡着时小于 1）：取景时竖直视角按它收窄 */
  fitHeight = 1
  private idleSince = 0

  constructor(dom: HTMLElement) {
    this.camera = new PerspectiveCamera(FOV, 1, 0.1, 900)
    this.camera.position.set(0, 34, 70)
    this.controls = new OrbitControls(this.camera, dom)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.07
    this.controls.minDistance = 8
    this.controls.maxDistance = 220
    this.controls.maxPolarAngle = Math.PI * 0.495
    this.controls.rotateSpeed = 0.6
    this.controls.autoRotateSpeed = 0.28
    this.controls.addEventListener('start', () => {
      this.t = 1
      this.idleSince = performance.now() + 6000
    })
  }

  fly(shot: Shot, duration = 1.2) {
    // 大图的镜头要退得更远：放宽轨道的最远距离和远裁剪面
    const d = Math.hypot(shot.pos[0] - shot.target[0], shot.pos[1] - shot.target[1], shot.pos[2] - shot.target[2])
    this.controls.maxDistance = Math.max(220, d * 1.6)
    if (this.camera.far < d * 3) {
      this.camera.far = d * 3
      this.camera.updateProjectionMatrix()
    }
    this.from.pos.copy(this.camera.position)
    this.from.target.copy(this.controls.target)
    this.from.fov = this.camera.fov
    this.to.pos.set(...shot.pos)
    this.to.target.set(...shot.target)
    this.to.fov = shot.fov ?? FOV
    this.t = 0
    this.duration = duration
    if (duration <= 0) {
      this.t = 1
      this.camera.position.copy(this.to.pos)
      this.controls.target.copy(this.to.target)
      this.camera.fov = this.to.fov
      this.camera.updateProjectionMatrix()
    }
  }

  /** 让一组点都进画面：按包围球算距离，从当前方位看过去（俯仰保持斜看） */
  fit(points: [number, number, number][], opts: { elevation?: number; margin?: number; azimuth?: number; duration?: number } = {}) {
    if (!points.length) return
    const c = new Vector3()
    for (const p of points) c.add(new Vector3(...p))
    c.divideScalar(points.length)
    let r = 0
    for (const p of points) r = Math.max(r, c.distanceTo(new Vector3(...p)))
    r = Math.max(r, 5) * (opts.margin ?? 1.25)
    const fov = 2 * Math.atan(HALF_TAN * this.fitHeight)
    const aspect = Math.max(this.fitAspect, 0.3)
    // 竖屏时按水平视角算，整组盘才放得下
    const hfov = 2 * Math.atan(Math.tan(fov / 2) * aspect)
    const dist = r / Math.sin(Math.min(fov, hfov) / 2)
    const el = opts.elevation ?? 0.62
    const az = opts.azimuth ?? Math.atan2(this.camera.position.x - this.controls.target.x, this.camera.position.z - this.controls.target.z)
    const pos: [number, number, number] = [c.x + Math.sin(az) * Math.cos(el) * dist, c.y + Math.sin(el) * dist, c.z + Math.cos(az) * Math.cos(el) * dist]
    this.fly({ pos, target: [c.x, c.y, c.z] }, opts.duration ?? 1.2)
  }

  /** 总览：按整圈盘沿取景，不用反复二分距离，也不把透视下最宽的地方当成左右两个端点。 */
  frame(plates: readonly FramePlate[], opts: FrameOptions) {
    if (!plates.length) return
    this.fly(plateFrame(plates, this, opts), opts.duration)
  }

  get flying() {
    return this.t < 1
  }

  get rotateDelay() {
    return Math.max(0, this.idleSince - performance.now())
  }

  update(dt: number, rotate = true) {
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / this.duration)
      const k = ease(this.t)
      this.camera.position.lerpVectors(this.from.pos, this.to.pos, k)
      this.controls.target.lerpVectors(this.from.target, this.to.target, k)
      const fov = this.from.fov + (this.to.fov - this.from.fov) * k
      if (Math.abs(fov - this.camera.fov) > 1e-3) {
        this.camera.fov = fov
        this.camera.updateProjectionMatrix()
      }
    }
    this.controls.autoRotate = rotate && this.idleRotate && this.t >= 1 && performance.now() > this.idleSince
    this.controls.update(dt)
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / Math.max(h, 1)
    this.fitAspect = this.camera.aspect
    this.camera.updateProjectionMatrix()
  }

  dispose() {
    this.controls.dispose()
  }
}
