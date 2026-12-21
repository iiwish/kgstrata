import { Bookmark, BookmarkCheck, BookmarkMinus, ImageDown, Library, Link2, LoaderCircle, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { isPathBookmark, type PathBookmark } from '../engine/bookmark.js'
import type { Strata } from '../engine/index.js'
import { pickText } from '../locale.js'
import { useStrataEvent, useStrataState, useText } from './context.js'

const PREFIX = '#kg-path='
const MAX_LINK = 16_384
const LIMIT = 50

export interface PathLibraryOptions {
  /** Use a separate localStorage key per graph. */
  storageKey: string
  /** URL opening the same data set. Include only public query parameters. */
  shareUrl: string
}

function read(key: string) {
  const raw = localStorage.getItem(key) ?? '[]'
  const items: unknown = JSON.parse(raw)
  if (!Array.isArray(items)) throw Error('Invalid bookmarks')
  return { all: items, valid: items.filter(isPathBookmark) }
}

// 类型多选是集合。存储和分享保留勾选顺序，但不同勾选顺序不应产生两份收藏。
function identity(item: PathBookmark) {
  const { types, direction, containment } = item.filter
  return JSON.stringify([item.source, item.target, item.paths, item.active, direction, containment,
    types?.map(id => JSON.stringify(id)).sort(), item.expanded, item.hidden])
}

/** Opt-in browser storage and URL fragment handling for a single panorama. */
export function usePathLibrary(s: Strata | null, { storageKey, shareUrl }: PathLibraryOptions) {
  const t = useText(s)
  const layout = useStrataState(s, 'layout')
  const [items, setItems] = useState<PathBookmark[]>([])
  const [mixed, setMixed] = useState(false)
  function loadItems(key: string) {
    const { all, valid } = read(key)
    setItems(valid)
    setMixed(valid.length !== all.length)
  }
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [, refresh] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const handled = useRef<{ s: Strata; hash: string } | null>(null)
  useStrataEvent(s, 'explore', () => refresh(n => n + 1))
  const scope = s?.exploration
  const current = useMemo(() => scope && scope.pathIndex >= 0 ? s?.savePath() : null, [s, scope])
  const key = current && identity(current)
  const saved = useMemo(() => !!key && items.some(item => identity(item) === key), [items, key])
  const close = () => { setOpen(false); setLink(''); setNotice('') }

  useEffect(() => {
    const load = () => {
      try { loadItems(storageKey) } catch { setItems([]); setMixed(false) }
    }
    const sync = (e: StorageEvent) => { if (!e.key || e.key === storageKey) load() }
    load()
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storageKey])
  useEffect(() => {
    if (!s || !layout || layout.pending) return
    const restore = () => {
      const hash = location.hash
      if (handled.current?.s === s && handled.current.hash === hash) return
      handled.current = { s, hash }
      if (!hash.startsWith(PREFIX)) return
      close()
      if (hash.length <= MAX_LINK) {
        try {
          const data: unknown = JSON.parse(decodeURIComponent(hash.slice(PREFIX.length)))
          if (s.restorePath(data)) return
        } catch { /* Invalid URL encoding or JSON. */ }
      }
      setNotice(t('ui.saved-stale'))
    }
    restore()
    window.addEventListener('hashchange', restore)
    return () => window.removeEventListener('hashchange', restore)
  }, [s, layout, t])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!open && !link) return
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) close() }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open, link])

  function change(item: PathBookmark, remove: boolean) {
    setNotice('')
    try {
      const id = identity(item)
      const { all, valid } = read(storageKey)
      const skipped = all.length - valid.length
      setMixed(skipped > 0)
      const next = all.filter(v => !isPathBookmark(v) || identity(v) !== id)
      if (!remove) {
        if (next.length - skipped >= LIMIT) return setNotice(t('ui.saved-full', { n: LIMIT }))
        next.unshift(item)
      }
      localStorage.setItem(storageKey, JSON.stringify(next))
      setItems(next.filter(isPathBookmark))
      if (skipped && !open) setNotice(t('ui.saved-skipped'))
    } catch { setNotice(t('ui.saved-storage')) }
  }
  async function copy() {
    close()
    if (!current) return
    const url = new URL(shareUrl, location.href)
    url.hash = PREFIX + encodeURIComponent(JSON.stringify(current))
    if (url.href.length > MAX_LINK) return setNotice(t('ui.saved-long'))
    try {
      await navigator.clipboard.writeText(url.href)
      setNotice(t('ui.saved-copied'))
    } catch { setLink(url.href) }
  }
  async function download() {
    if (!s || busy) return
    close()
    setBusy(true)
    try {
      const image = await s.exportPathImage()
      if (!image) return setNotice(t('ui.saved-failed'))
      const a = document.createElement('a')
      a.href = URL.createObjectURL(image)
      a.download = 'kgstrata-path.png'
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
      a.click()
    } catch { setNotice(t('ui.saved-failed')) } finally { setBusy(false) }
  }

  const labels = useMemo(() => {
    const map = new Map<string, string>()
    if (s && open) for (const n of s.data?.nodes ?? []) {
      map.set(n.id, pickText(n.label, s.locale) ?? n.id)
    }
    return map
  }, [s, s?.data, s?.locale, open])
  const names = useMemo(() => open ? s?.explorationTypes : undefined, [s, open, s?.locale, s?.data])
  const label = (id: string) => labels.get(id) ?? id
  const bookmark = t(saved ? 'ui.saved-remove' : 'ui.saved-add')
  const share = t('ui.saved-copy')
  const png = t(busy ? 'ui.saved-exporting' : 'ui.saved-export')
  const title = t('ui.saved-paths')
  const actions = current && <span className="kgs-path-actions">
    <button type="button" title={bookmark} aria-label={bookmark} aria-pressed={saved} onClick={() => change(current, saved)}>
      {saved ? <BookmarkCheck /> : <Bookmark />}
    </button>
    <button type="button" title={share} aria-label={share} onClick={copy}><Link2 /></button>
    <button type="button" title={png} aria-label={png} disabled={busy} onClick={download}>
      {busy ? <LoaderCircle /> : <ImageDown />}
    </button>
  </span>
  const library = <div ref={root} className="kgs-path-library">
    <button className="kgs-panel kgs-saved-toggle" type="button" title={title} aria-label={title} aria-expanded={open}
      disabled={!s || !!layout?.pending} onClick={() => {
        close()
        if (!open) {
          try { loadItems(storageKey); setOpen(true) } catch { setNotice(t('ui.saved-storage')) }
        }
      }}>
      <Library size={17} />{items.length > 0 && <span>{items.length}</span>}
    </button>
    {(notice || open || link) && <div className="kgs-panel kgs-saved-popover">
      {open && mixed && <p role="status">{t('ui.saved-skipped')}</p>}
      {notice && <p role="status">{notice}</p>}
      {(open || link) && <div className="kgs-saved-heading">
        <strong>{link ? share : title}</strong>
        <button type="button" aria-label={t('ui.saved-close')} onClick={close}><X size={16} /></button>
      </div>}
      {link && <input aria-label={share} autoFocus readOnly value={link} onFocus={e => e.target.select()} />}
      {open && !items.length && <p>{t('ui.saved-empty')}</p>}
      {open && items.map((item, i) => {
        const path = item.paths[item.active]
        const name = label(item.source) + ' → ' + label(item.target)
        const via = path.slice(0, -1).map(([id]) => label(id)).join(' → ') || path[0]?.[1]
        const direction = item.filter.direction
        const types = item.filter.types?.map(id => id === null ? t('ui.explore-untyped') : names?.get(id) || id)
        if (item.filter.containment) types?.push(t('ui.explore-contain'))
        const detail = [item.paths.length > 1 ? t('ui.explore-compare') : null,
          t(direction === 'outgoing' ? 'ui.explore-out' : direction === 'incoming' ? 'ui.explore-in' : 'ui.explore-both'),
          types?.join(' / '), via].filter(Boolean).join(' · ')
        return <div className="kgs-saved-row" key={i}>
          <button type="button" title={name + ' · ' + detail} onClick={() => {
            if (s?.restorePath(item)) close()
            else setNotice(t('ui.saved-stale'))
          }}><span>{name}</span><small>{detail}</small></button>
          <button type="button" title={t('ui.saved-remove')} aria-label={t('ui.saved-remove') + ' ' + name}
            onClick={() => change(item, true)}><BookmarkMinus size={16} /></button>
        </div>
      })}
    </div>}
  </div>
  return { actions, library }
}
