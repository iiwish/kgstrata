import { ArrowLeft, ChevronDown, CornerDownLeft, EyeOff, Layers, Search, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { NodeMatch } from '../engine/search.js'
import { useStrataEvent, useStrataOr, useStrataState, useText } from './context.js'
import type { PanelProps } from './panels.js'
import { cx } from './store.js'

const PAGE = 30

/** Panorama search and camera navigation, including hidden layers and folded children. */
export function NodeSearch(props: PanelProps) {
  const strata = useStrataOr(props.strata)
  const t = useText(strata, props.locale)
  const layers = useStrataState(strata, 'layers')
  const layout = useStrataState(strata, 'layout')
  const disabled = !strata?.data || !!layout?.pending
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [layer, setLayer] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [active, setActive] = useState(0)
  const [version, setVersion] = useState(0)
  const [location, setLocation] = useState<{ label: string; restore: () => void } | null>(null)
  const show = open && !!query.trim() && !disabled
  const refresh = () => setVersion(v => v + 1)
  useStrataEvent(strata, 'expanded', refresh)
  useStrataEvent(strata, 'colorBy', refresh)
  useStrataEvent(strata, 'theme', refresh)
  useStrataEvent(strata, 'locale', refresh)
  useStrataEvent(strata, 'layout', () => {
    setOpen(false)
    setLayer('')
    setQuery('')
    setLocation(null)
    refresh()
  })
  useStrataEvent(strata, 'select', e => setLocation(prev => prev && { ...prev, label: e.node?.label ?? '' }))
  const matches = useMemo(() => {
    if (!show || !strata) return []
    return strata.searchNodes(query, { layer: layer || undefined, limit: limit + 1 })
  }, [show, strata, query, layer, limit, layers, version])
  const results = matches.slice(0, limit)
  const more = matches.length > limit
  const current = results[active] && !results[active].limited ? active : -1

  const close = () => {
    setOpen(false)
    input.current?.blur()
  }
  const focus = () => {
    setOpen(true)
    input.current?.focus()
    input.current?.select()
  }
  useEffect(() => {
    if (disabled) return
    const shortcut = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey) return
      if (!(e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k'))) return
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input, textarea, select, [role="dialog"]'))) return
      e.preventDefault()
      focus()
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [disabled])
  useEffect(() => {
    if (!open) return
    input.current?.select()
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])

  const update = (text: string, filter: string) => {
    setQuery(text)
    setLayer(filter)
    setLimit(PAGE)
    setActive(0)
  }
  const locate = (node: NodeMatch) => {
    if (node.limited) return
    const restore = strata?.locateNode(node.id)
    if (!restore) return
    setLocation({ label: node.label, restore: location?.restore ?? restore })
    close()
  }
  const keyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (e.key === 'Escape') { close(); return }
    if (!results.length || e.target !== input.current) return
    if (e.key === 'Enter' && current >= 0) {
      e.preventDefault()
      locate(results[current])
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const step = e.key === 'ArrowDown' ? 1 : -1
    let next = active
    for (let i = 0; i < results.length; i++) {
      next = (next + step + results.length) % results.length
      if (!results[next].limited) break
    }
    setActive(next)
    document.getElementById(list + '-' + next)?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div ref={root} className={cx('kgs-search', props.className)} style={props.style} data-open={open} data-located={!!location}
      onKeyDown={keyDown} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close() }}>
      <div className="kgs-search-bar">
        {location && !open && <button type="button" title={t('ui.search-back')} aria-label={t('ui.search-back')}
          onClick={() => { location.restore(); setLocation(null); update('', '') }}><ArrowLeft /></button>}
        <button type="button" title={t('ui.node-search')} aria-label={t('ui.node-search')} disabled={disabled} onClick={focus}><Search /></button>
        <input ref={input} role="combobox" aria-label={t('ui.node-search')} aria-expanded={show} aria-controls={show ? list : undefined}
          aria-autocomplete="list" aria-activedescendant={current >= 0 ? list + '-' + current : undefined}
          autoComplete="off" disabled={disabled} placeholder={t('ui.node-search')} enterKeyHint="search"
          value={open ? query : location?.label ?? ''} onFocus={() => setOpen(true)} onChange={e => update(e.target.value, layer)} />
        {open && <button type="button" aria-label={t(query ? 'ui.search-clear' : 'ui.search-close')} title={t(query ? 'ui.search-clear' : 'ui.search-close')}
          onMouseDown={e => e.preventDefault()} onClick={() => { if (!query) close(); else { update('', ''); focus() } }}><X /></button>}
      </div>
      {show && <div className="kgs-search-popup kgs-panel">
        <div className="kgs-search-filter">
          <label>
            <Layers size={14} />
            <select aria-label={t('ui.search-layers')} value={layer} onChange={e => update(query, e.target.value)}>
              <option value="">{t('ui.search-layers')}</option>
              {layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <ChevronDown size={14} />
          </label>
          <span role="status">{t('ui.search-count', { n: String(results.length) + (more ? '+' : '') })}</span>
        </div>
        <div className="kgs-search-scroll" key={layer + ':' + query}>
          <div id={list} role="listbox" aria-label={t('ui.node-search')}>
            {results.map((n, i) => (
              <div key={n.id} id={list + '-' + i} role="option" aria-selected={current === i} aria-disabled={n.limited}
                title={[n.label, n.id, n.hidden && t('ui.search-hidden'), n.folded && t('ui.search-folded')].filter(Boolean).join(' · ')}
                onMouseEnter={() => { if (!n.limited) setActive(i) }} onMouseDown={e => e.preventDefault()} onClick={() => locate(n)}>
                <i style={{ backgroundColor: n.color }} />
                <div>
                  <strong>{n.label}</strong>
                  <small>{[n.layerName, n.parentLabel ?? n.groupName, n.label !== n.id ? n.id : null].filter(Boolean).join(' · ')}</small>
                </div>
                {n.limited ? <small>{t('ui.search-limited')}</small> : n.hidden ? <EyeOff size={15} aria-label={t('ui.search-hidden')} />
                  : n.folded ? <Layers size={15} aria-label={t('ui.search-folded')} /> : current === i && <CornerDownLeft size={15} />}
              </div>
            ))}
          </div>
          {!results.length && <p>{t('ui.lens-empty')}</p>}
          {more && <button type="button" onClick={() => setLimit(limit + PAGE)}>{t('ui.search-more')}</button>}
        </div>
      </div>}
    </div>
  )
}
