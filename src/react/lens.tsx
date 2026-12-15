import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Inset, OverlapInfo, PointerPosition, Strata } from '../engine/index.js'
import { useStrataOr, useText } from './context.js'
import type { PanelProps } from './panels.js'
import { cx } from './store.js'

const ZOOM = 3
const MARGIN = 10

/** Places the chooser near the pointer, above or below on narrow screens, within the canvas. */
export function lensPosition(p: PointerPosition, w: number, h: number, width: number, height: number, inset: Required<Inset>) {
  const bounds = (room: number, start: number, end: number) => {
    if (room < start + end) start = end = 0
    const pad = Math.max(0, Math.min(MARGIN, (room - start - end) / 2))
    return [start + pad, room - end - pad]
  }
  const [left, right] = bounds(w - width, inset.left, inset.right)
  const [top, bottom] = bounds(h - height, inset.top, inset.bottom)
  const next = p.x + 24 <= right, prev = p.x - 24 - width >= left
  const x = next ? p.x + 24 : prev ? p.x - 24 - width : p.x - width / 2
  const above = p.y - top > bottom + height - p.y
  const y = next || prev ? p.y - height / 2 : above ? p.y - height - 24 : p.y + 24
  return { left: Math.max(left, Math.min(right, x)), top: Math.max(top, Math.min(bottom, y)) }
}

/** Optional local magnifier and chooser for ambiguous taps. Render inside StrataCanvas alongside NodeTip. */
export function NodeLens(props: PanelProps) {
  const strata = useStrataOr(props.strata)
  const [info, setInfo] = useState<OverlapInfo | null>(null)
  useEffect(() => {
    if (!strata) return
    let pending: OverlapInfo | null = null
    const off = strata.on('overlap', (v) => {
      pending = v
      setInfo(v)
    })
    return () => {
      off()
      pending?.choose(null)
      setInfo(null)
    }
  }, [strata])
  return info && strata ? <>
    <span className="kgs-lens-source" aria-hidden="true" style={{ left: info.pointer.x, top: info.pointer.y }} />
    <Chooser {...props} strata={strata} info={info} />
  </> : null
}

function Chooser({ info, strata, locale, className, style }: PanelProps & { strata: Strata; info: OverlapInfo }) {
  const { candidates, pointer, choose } = info
  const t = useText(strata, locale)
  const panel = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const [active, setActive] = useState(candidates[0])
  const [limit, setLimit] = useState(40)
  const [search, setSearch] = useState('')
  const duplicates = useMemo(() => {
    const seen = new Set<string>(), repeated = new Set<string>()
    for (const n of candidates) {
      if (seen.has(n.label)) repeated.add(n.label)
      seen.add(n.label)
    }
    return repeated
  }, [candidates])
  const query = search.trim().toLowerCase()
  const list = query ? candidates.filter(n => [n.label, n.layerName, n.groupName, n.id].some(v => v?.toLowerCase().includes(query))) : candidates
  const current = list.includes(active) ? active : list[0]
  const title = t('ui.lens-title', { n: candidates.length })
  const numbered = list.length <= 6

  useLayoutEffect(() => {
    const root = panel.current!, canvas = preview.current!
    const host = root.parentElement!
    const source = host.querySelector<HTMLCanvasElement>(':scope > .kgs-canvas-host > canvas')
    const { clientWidth, clientHeight } = host
    const position = lensPosition(pointer, clientWidth, clientHeight, root.offsetWidth, root.offsetHeight, strata.inset)
    root.style.left = position.left + 'px'
    root.style.top = position.top + 'px'
    const focus = document.activeElement
    root.querySelector<HTMLButtonElement>('.kgs-lens-list button')?.focus({ preventScroll: true })
    info.preview(canvas, ZOOM)
    const close = () => choose(null)
    const outside = (e: PointerEvent) => {
      if (root.contains(e.target as Node)) return
      if (e.target === source) e.stopPropagation()
      close()
    }
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.kgs-lens-list > div > button:first-child'))
      if (!buttons.length || !root.contains(document.activeElement)) return
      e.preventDefault()
      const i = buttons.findIndex(b => b === document.activeElement)
      if (i < 0) return buttons[e.key === 'ArrowDown' ? 0 : buttons.length - 1].focus()
      buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', keys)
    window.addEventListener('resize', close)
    const size = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (host.clientWidth !== clientWidth || host.clientHeight !== clientHeight) close()
    }) : null
    size?.observe(host)
    return () => {
      size?.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', keys)
      window.removeEventListener('resize', close)
      if (root.contains(document.activeElement) && focus instanceof HTMLElement) focus.focus({ preventScroll: true })
    }
  }, [strata, info])

  return (
    <div ref={panel} className={cx('kgs-panel kgs-lens', className)} style={style} role="dialog" aria-label={title}>
      <div className="kgs-lens-head">
        <strong>{title}</strong>
        <button type="button" title={t('ui.lens-close')} aria-label={t('ui.lens-close')} onClick={() => choose(null)}>&times;</button>
      </div>
      <div className="kgs-lens-map">
        <canvas ref={preview} aria-hidden="true" />
        {current && <i style={{ marginLeft: (current.x - pointer.x) * ZOOM, marginTop: (current.y - pointer.y) * ZOOM, color: current.color }} />}
        {numbered && list.map((n, i) => {
          // 编号沿椭圆排开，即使投影完全重合也有独立的触控区域。引线另一端是放大后的真实坐标。
          const angle = Math.PI * (1.5 + (2 * i - 1) / list.length)
          const x = Math.cos(angle) * 86, y = Math.sin(angle) * 44
          const dx = (n.x - pointer.x) * ZOOM - x, dy = (n.y - pointer.y) * ZOOM - y
          return (
            <button type="button" key={n.id} className="kgs-lens-pin" tabIndex={-1} aria-label={n.label} title={n.label}
              style={{ marginLeft: x, marginTop: y }} data-active={current === n} onMouseEnter={() => setActive(n)} onClick={() => choose(n.id)}>
              <i style={{ width: Math.hypot(dx, dy), transform: `rotate(${Math.atan2(dy, dx)}rad)` }} />
              <b>{i + 1}</b>
            </button>
          )
        })}
        <span>{ZOOM}&times;</span>
      </div>
      {candidates.length > 6 && <input type="search" placeholder={t('ui.lens-search')} aria-label={t('ui.lens-search')} value={search} onChange={e => { setSearch(e.target.value); setLimit(40) }} />}
      <div className="kgs-lens-list">
        {list.slice(0, limit).map((n, i) => (
          <div key={n.id} data-active={n === current} onMouseEnter={() => setActive(n)} onFocus={() => setActive(n)}>
            <button type="button" title={n.id} onClick={() => choose(n.id)}>
              {numbered && <b>{i + 1}</b>}
              <span>{n.label}<small><i style={{ background: n.color }} />{n.layerName}{n.groupName && <> &middot; {n.groupName}</>}{duplicates.has(n.label) && <> &middot; {n.id}</>}</small></span>
            </button>
            {!strata.subgraph && (n.expanded || n.folds > 0) && <button type="button" className="kgs-lens-fold" title={t(n.expanded ? 'ui.lens-collapse' : 'ui.lens-expand')}
              aria-label={t(n.expanded ? 'ui.lens-collapse' : 'ui.lens-expand') + ': ' + n.label}
              onClick={() => { choose(null); strata.expand(n.id, !n.expanded) }}>{n.expanded ? <>&minus;</> : '+'}</button>}
          </div>
        ))}
        {list.length > limit && <button type="button" onClick={() => setLimit(limit + 40)}>{t('ui.lens-more', { n: list.length - limit })}</button>}
        {!list.length && <p>{t('ui.lens-empty')}</p>}
      </div>
    </div>
  )
}
