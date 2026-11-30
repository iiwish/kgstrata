import { Color } from 'three'
import type { Theme } from '../theme.js'

// 画法：夜景是“暗底上发光”（叠加混合，退后 = 变暗），亮色是“纸上着墨”（普通混合，退后 = 淡进纸里，强调 = 墨更重）。
// 一个渲染器一份，所有材质共用这两个 uniform（同一个对象）：换主题时改值就行，着色器不用重编。
export interface Ink {
  /** 0 夜景，1 亮色 */
  readonly uInk: { value: number }
  /** 纸的颜色（线性 RGB）：亮色下，退后的东西向它靠 */
  readonly uPaper: { value: Color }
}

export function createInk(theme: Theme): Ink {
  const ink: Ink = { uInk: { value: 0 }, uPaper: { value: new Color() } }
  setInk(ink, theme)
  return ink
}

export function setInk(ink: Ink, theme: Theme) {
  ink.uInk.value = theme.scheme === 'light' ? 1 : 0
  ink.uPaper.value.set(theme.background)
}
