import { useEffect, useMemo, useRef, useState } from 'react'
import { isSubgraphBookmark, pickText, subgraphColors, type Strata, type Subgraph, type SubgraphBookmark, type SubgraphEdit, type SubgraphGroup, type SubgraphImageOptions } from 'kgstrata'
import { ArrowLeft, Check, CheckSquare, Download, EyeOff, FilePlus2, Flag, Focus, FolderOpen, GitFork, ImageDown, Layers, Link2, LoaderCircle, Network, Pencil, Pin, PinOff, Plus, RefreshCw, RotateCcw, Save, Scan, Search, Square, SquareMinus, Tags, Trash2, Undo2, X, type LucideIcon } from 'lucide-react'
import { subgraphUrl } from './subgraph-link'

interface Props {
  engine: Strata
  graph: Subgraph
  zh: boolean
  storageKey: string
  shareUrl: string
}

type Item = { name: string; snapshot: SubgraphBookmark }
const LIMIT = 30
const MAX_JSON_BYTES = 512 * 1024

function read(key: string) {
  const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
  if (!Array.isArray(data)) throw new Error('Invalid subgraph library')
  const items: Item[] = data.filter(item => typeof item?.name === 'string' && item.name.trim() && isSubgraphBookmark(item.snapshot))
  return { data, items }
}

function Tool({ icon: Icon, name, run, disabled, pressed }: { icon: LucideIcon; name: string; run(): void; disabled?: boolean; pressed?: boolean }) {
  return <button type="button" className="sg-tool" title={name} aria-label={name} aria-pressed={pressed} disabled={disabled} onClick={run}><Icon /></button>
}

function ImagePreview({ engine, zh, hasGroups, close }: Pick<Props, 'engine' | 'zh'> & { hasGroups: boolean; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [options, setOptions] = useState<Required<SubgraphImageOptions>>({
    layout: 'layered', title: '', showStats: true, showLegend: true,
  })
  const [proof, setProof] = useState<{ options: SubgraphImageOptions; url: string }>()
  const { layout, showStats, showLegend } = options
  const title = zh ? '导出子图' : 'Export subgraph'
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    let active = true
    // 合并连续输入；过期的异步编码结果不能覆盖新预览或成为下载目标。
    const timer = setTimeout(async () => {
      try {
        const blob = await engine.exportSubgraphImage(options)
        if (active) setProof({ options, url: blob ? URL.createObjectURL(blob) : '' })
      } catch {
        if (active) setProof({ options, url: '' })
      }
    }, options.title ? 160 : 0)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [engine, options])
  useEffect(() => () => { if (proof?.url) URL.revokeObjectURL(proof.url) }, [proof])
  const pending = proof?.options !== options
  const image = pending ? undefined : proof?.url || undefined
  return <dialog className="sg-preview" ref={dialog} aria-label={title} onCancel={close}>
    <div className="sg-line sg-head">
      <strong>{title}</strong>
      <small>2560 × 1440 · PNG</small>
      <Tool icon={X} name={zh ? '关闭预览' : 'Close preview'} run={close} />
    </div>
    <div className="sg-proof" aria-busy={pending}>
      {proof?.url ? <img src={proof.url} alt={zh ? '子图预览' : 'Subgraph preview'} />
        : pending ? <LoaderCircle />
          : <button onClick={() => setOptions({ ...options })}><RefreshCw />{zh ? '导出失败，重试' : 'Export failed. Retry'}</button>}
    </div>
    <div className="sg-line sg-options">
      <input aria-label={zh ? '图片标题' : 'Image title'} placeholder={zh ? '自动标题' : 'Automatic title'} maxLength={120}
        value={options.title} onChange={e => setOptions({ ...options, title: e.target.value })} />
      <label><input type="checkbox" checked={showStats} onChange={e => setOptions({ ...options, showStats: e.target.checked })} />
        {zh ? '统计' : 'Totals'}</label>
      {hasGroups && <label><input type="checkbox" checked={showLegend} onChange={e => setOptions({ ...options, showLegend: e.target.checked })} />
        {zh ? '分组图例' : 'Legend'}</label>}
    </div>
    <div className="sg-line sg-output">
      <div className="kgs-seg" role="group" aria-label={zh ? '导出布局' : 'Export layout'}>
        <button aria-pressed={layout === 'layered'} onClick={() => setOptions({ ...options, layout: 'layered' })}><Layers />{zh ? '分层图' : 'Layered'}</button>
        <button aria-pressed={layout === 'free'} onClick={() => setOptions({ ...options, layout: 'free' })}><Network />{zh ? '平面图' : 'Flat'}</button>
      </div>
      <a href={image} download={`kgstrata-${layout}.png`} aria-disabled={!image}>
        {pending ? <LoaderCircle /> : <Download />}{zh ? '下载 PNG' : 'Download PNG'}
      </a>
    </div>
  </dialog>
}

function LayoutTools({ engine, graph: q, zh, shareUrl, annotate }: Props & { annotate(): void }) {
  const [notice, setNotice] = useState('')
  const [link, setLink] = useState('')
  const [preview, setPreview] = useState(false)
  useEffect(() => { setLink(''); setNotice('') }, [q])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])
  const free = !q.picking && q.placement.mode === 'free'
  const fixed = new Set(q.placement.pinned)
  const unpin = q.selected.length > 0 && q.selected.every(id => fixed.has(id))
  const share = zh ? '复制子图链接' : 'Copy subgraph link'
  const copy = async () => {
    const snapshot = engine.saveSubgraph()
    if (!snapshot) return
    const url = subgraphUrl(new URL(shareUrl, location.href), snapshot)
    if (!url) return setNotice(zh ? '链接过长，请在「我的子图」导出 JSON。' : 'Link too long. Export JSON in My subgraphs.')
    try {
      await navigator.clipboard.writeText(url)
      setNotice(zh ? '子图链接已复制' : 'Subgraph link copied')
    } catch { setLink(url) }
  }
  const empty = !q.nodes.length
  return <div className="sg-line sg-layout">
    {link || notice ? <>
      {link ? <input autoFocus readOnly aria-label={share} value={link} onFocus={e => e.target.select()} onKeyDown={e => { if (e.key === 'Escape') setLink('') }} />
        : <span role="status">{notice}</span>}
      <Tool icon={X} name={zh ? '关闭' : 'Close'} run={() => { setLink(''); setNotice('') }} />
    </> : <>
      <div className="kgs-seg" role="group" aria-label={zh ? '子图布局' : 'Subgraph layout'}>
        <button aria-pressed={!q.picking && !free} disabled={empty} title={zh ? '分层视图' : 'Layered view'}
          onClick={() => engine.editSubgraph('layered')}>{zh ? '分层' : 'Layers'}</button>
        <button aria-pressed={free} disabled={empty} title={zh ? '平面编辑' : 'Edit on a plane'}
          onClick={() => engine.editSubgraph('free')}>{zh ? '平面' : 'Flat'}</button>
      </div>
      <Tool icon={RefreshCw} name={zh ? '重新排布' : 'Rearrange'} disabled={!free} run={() => engine.editSubgraph('relayout')} />
      <Tool icon={unpin ? PinOff : Pin} name={unpin ? (zh ? '取消固定所选' : 'Unpin selection') : (zh ? '固定所选' : 'Pin selection')}
        disabled={!free || !q.selected.length} run={() => engine.editSubgraph({ pin: !unpin })} />
      <Tool icon={Tags} name={zh ? '分组与标注' : 'Groups and notes'} disabled={!q.selected.length && !q.groups.length} run={annotate} />
      <i />
      <Tool icon={ImageDown} name={zh ? '导出子图高清 PNG' : 'Export subgraph HD PNG'} disabled={empty} run={() => setPreview(true)} />
      <Tool icon={Link2} name={share} disabled={empty} run={copy} />
    </>}
    {preview && <ImagePreview engine={engine} zh={zh} hasGroups={!!q.groups.length} close={() => setPreview(false)} />}
  </div>
}

function Groups({ engine, graph: q, zh, close }: Props & { close(): void }) {
  const colors = subgraphColors(engine.theme)
  const [editing, setEditing] = useState<number | 'new' | null>(q.groups.length ? null : 'new')
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [color, setColor] = useState(0)
  const [error, setError] = useState(false)
  const selected = new Set(q.selected)
  const editingGroup = q.groups.find(g => g.color === editing)
  const used = (i: number) => q.groups.some(g => g.color === i && g !== editingGroup)
  const newColor = colors.findIndex((_, i) => !q.groups.some(g => g.color === i))
  const edit = (g?: SubgraphGroup) => {
    setEditing(g?.color ?? 'new')
    setName(g?.name ?? '')
    setNote(g?.note ?? '')
    setColor(g?.color ?? newColor)
    setError(false)
  }
  const apply = (groups: SubgraphGroup[]) => {
    if (engine.editSubgraph({ groups })) close()
    else setError(true)
  }
  // 一个成员只属于一个组。移动时把原组的空缺和目标组的变更作为一次可撤销操作提交。
  const move = (target?: SubgraphGroup) => {
    const groups = q.groups.map(g => ({
      ...g, nodes: g === target ? [...new Set([...g.nodes, ...selected])] : g.nodes.filter(id => !selected.has(id)),
    })).filter(g => g.nodes.length)
    if (target && !q.groups.includes(target)) groups.push({ ...target, nodes: [...selected] })
    apply(groups)
  }
  const title = zh ? '分组与标注' : 'Groups and notes'
  const label = zh ? '分组名称' : 'Group name'
  const detail = zh ? '标注（可选）' : 'Note (optional)'
  const adding = editing === 'new'
  const duplicate = q.groups.some(g => g !== editingGroup && g.name === name.trim())
  const count = selected.size
  return <>
    <div className="sg-line sg-head">
      <Tool icon={ArrowLeft} name={zh ? '返回' : 'Back'} run={() => { if (editing !== null && q.groups.length) setEditing(null); else close() }} />
      <strong>{title}</strong>
      <small>{zh ? `已选 ${count}` : `${count} selected`}</small>
    </div>
    {error && <div role="alert">{zh ? '分组无效，请检查名称和成员。' : 'Check the group name and members.'}</div>}
    {adding || editingGroup ? <form className="sg-editor" onSubmit={e => {
      e.preventDefault()
      const group = { name: name.trim(), color, note: note.trim() || undefined, nodes: editingGroup?.nodes ?? q.selected }
      if (editingGroup) apply(q.groups.map(g => g === editingGroup ? group : g))
      else move(group)
    }}>
      <input autoFocus aria-label={label} placeholder={label} value={name} maxLength={32} onChange={e => setName(e.target.value)} />
      <input aria-label={detail} placeholder={detail} value={note} maxLength={80} onChange={e => setNote(e.target.value)} />
      <div className="sg-line sg-swatches" role="group" aria-label={zh ? '分组颜色' : 'Group colour'}>
        {colors.map((c, i) => {
          const title = (zh ? '颜色 ' : 'Colour ') + (i + 1)
          return <button key={c} type="button" title={title} aria-label={title} aria-pressed={i === color} disabled={used(i)}
            onClick={() => setColor(i)}><i style={{ background: c }} /></button>
        })}
      </div>
      {duplicate && <div role="alert">{zh ? '名称已存在' : 'Name already in use'}</div>}
      <button className="sg-primary" disabled={!name.trim() || duplicate || (adding && !count)}>
        <Check />{adding ? (zh ? '创建分组' : 'Create group') : (zh ? '更新分组' : 'Update group')}
      </button>
    </form> : <>
      <div className="sg-line sg-actions">
        <button disabled={!count || newColor < 0} onClick={() => edit()}><Plus />{zh ? '新建分组' : 'New group'}</button>
        <button disabled={!q.groups.some(g => g.nodes.some(id => selected.has(id)))} onClick={() => move()}>{zh ? '移出分组' : 'Ungroup'}</button>
      </div>
      <div className="sg-list">
        {q.groups.map(g => <div key={g.color} className="sg-line">
          <button className="sg-item" aria-label={(zh ? '选中分组 ' : 'Select group ') + g.name}
            onClick={() => { engine.editSubgraph({ select: g.nodes }); close() }}>
            <i className="sg-dot" style={{ background: colors[g.color] }} />
            <span className="sg-name">{g.name}{g.note && <small>{g.note}</small>}</span>
            <small>{g.nodes.length}</small>
          </button>
          <Tool icon={Plus} name={(zh ? '将所选加入 ' : 'Move selection to ') + g.name} disabled={!count} run={() => move(g)} />
          <Tool icon={Pencil} name={(zh ? '编辑 ' : 'Edit ') + g.name} run={() => edit(g)} />
          <Tool icon={Trash2} name={(zh ? '解散 ' : 'Dissolve ') + g.name} run={() => apply(q.groups.filter(a => a !== g))} />
        </div>)}
      </div>
    </>}
  </>
}

function Library({ engine, zh, storageKey, graph, saving, close }: Props & { saving: boolean; close(): void }) {
  const [items, setItems] = useState<Item[]>([])
  const [name, setName] = useState('')
  const [remove, setRemove] = useState<Item | null>(null)
  const [error, setError] = useState('')
  const [mixed, setMixed] = useState(false)
  const unavailable = zh ? '无法读写本地子图，请检查存储格式或可用空间。' : 'Cannot access local subgraphs. Check the storage format and available space.'
  useEffect(() => {
    const load = () => {
      try {
        const { data, items } = read(storageKey)
        setItems(items)
        setMixed(data.length !== items.length)
        setError('')
      } catch { setItems([]); setMixed(false); setError(unavailable) }
    }
    const sync = (e: StorageEvent) => { if (!e.key || e.key === storageKey) load() }
    load()
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storageKey, unavailable])

  // 写入时重读，避免覆盖其他标签页中新建的子图。
  const write = (drop?: Item) => {
    try {
      const { data, items: current } = read(storageKey)
      setMixed(data.length !== current.length)
      let next: Item[]
      if (drop) {
        next = current.filter(item => item.name !== drop.name || JSON.stringify(item.snapshot) !== JSON.stringify(drop.snapshot))
      } else {
        const snapshot = engine.saveSubgraph()
        if (!snapshot || !name.trim()) return
        if (current.some(item => item.name === name.trim())) return setError(zh ? '名称已存在，请换一个名称。' : 'This name is already in use.')
        if (current.length >= LIMIT) return setError(zh ? '已保存 30 张子图，请先删除一张。' : 'Remove a saved graph first (limit: 30).')
        next = [{ name: name.trim(), snapshot }, ...current]
      }
      // 仅移除明确识别且被删除的记录，未知版本保留原位置。
      const stored = drop ? data.filter(item => !current.includes(item) || next.includes(item)) : [next[0], ...data]
      localStorage.setItem(storageKey, JSON.stringify(stored))
      setItems(next)
      setRemove(null)
      setError('')
      setName('')
    } catch { setError(unavailable) }
  }
  const input = useRef<HTMLInputElement>(null)
  const dataset = storageKey.replace('kgstrata:subgraphs:v1:', '')
  const download = () => {
    const snapshot = engine.saveSubgraph()
    if (!snapshot) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify({ dataset, ...snapshot }, null, 2)], { type: 'application/json' }))
    link.download = 'kgstrata-subgraph.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  const upload = async (file: File) => {
    const control = input.current
    if (!control) return
    if (file.size > MAX_JSON_BYTES) return setError(zh ? '文件过大，最多可导入 512 KiB。' : 'File too large. Import up to 512 KiB.')
    control.disabled = true
    setError('')
    try {
      const value: unknown = JSON.parse(await file.text())
      if (control !== input.current) return
      const invalid = zh ? '子图书签格式无效。' : 'Invalid subgraph bookmark.'
      if (!value || typeof value !== 'object' || Array.isArray(value) || !('version' in value)) return setError(invalid)
      if (value.version !== 1) return setError(zh ? '不支持此书签版本。' : 'Unsupported bookmark version.')
      if (!isSubgraphBookmark(value)) return setError(invalid)
      if (!('dataset' in value) || value.dataset !== dataset) return setError(zh ? '数据集或层数不匹配。' : 'Dataset or layer count mismatch.')
      if (!engine.restoreSubgraph(value)) return setError(zh ? '当前图中找不到书签中的节点或图层。' : 'Bookmark nodes or layers are unavailable in this graph.')
      close()
    } catch {
      setError(zh ? '无法读取文件或 JSON 已损坏。' : 'Unreadable file or malformed JSON.')
    } finally { control.disabled = false }
  }
  const title = zh ? '我的子图' : 'My subgraphs'
  const placeholder = zh ? '子图名称' : 'Subgraph name'
  return <>
    <div className="sg-line sg-head">
      <Tool icon={ArrowLeft} name={zh ? '返回探索' : 'Back to exploration'} run={close} />
      <strong>{title}</strong>
      <small>{items.length} / {LIMIT}</small>
    </div>
    <div className="sg-line sg-actions">
      <button disabled={!graph.nodes.length} onClick={download}> {zh ? '导出 JSON' : 'Export JSON'}</button>
      <button onClick={() => input.current?.click()}>{zh ? '导入 JSON' : 'Import JSON'}</button>
      <input hidden type="file" accept=".json,application/json" ref={input} onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void upload(file)
      }} />
    </div>
    <small>{zh ? '导出当前子图，含 ID、分组和备注。导入需相同数据集和层数，仅替换当前视图。' : 'Exports the current graph with IDs, groups and notes. Import replaces only the view on the same dataset and layers.'}</small>
    {saving && <form className="sg-line" onSubmit={e => { e.preventDefault(); write() }}>
      <input autoFocus maxLength={64} aria-label={placeholder} placeholder={placeholder} value={name}
        onChange={e => { setName(e.target.value); setError('') }} />
      <button className="sg-primary" disabled={!name.trim()}><Save />{zh ? '保存' : 'Save'}</button>
    </form>}
    {mixed && <div role="status">{zh ? '已保留并跳过损坏或版本不支持的子图。' : 'Damaged or unsupported subgraphs were skipped and kept in storage.'}</div>}
    {error && <div role="alert">{error}</div>}
    <div className="sg-list">
      {items.map(item => <div key={item.name} className="sg-line">
        <button className="sg-item" title={item.name} onClick={() => {
          if (engine.restoreSubgraph(item.snapshot)) close()
          else setError(zh ? '子图与当前数据不匹配，无法打开。' : 'This subgraph does not match the current data.')
        }}>
          <span>{item.name}</span>
          <small>{item.snapshot.nodes.length} {zh ? '节点' : 'nodes'}</small>
        </button>
        {remove === item ? <>
          <button className="sg-delete" onClick={() => write(item)}>{zh ? '确认删除' : 'Delete'}</button>
          <Tool icon={X} name={zh ? '取消' : 'Cancel'} run={() => setRemove(null)} />
        </> : <Tool icon={Trash2} name={(zh ? '删除 ' : 'Delete ') + item.name} run={() => setRemove(item)} />}
      </div>)}
      {!items.length && !error && <p>{zh ? '暂无已保存的子图' : 'No saved subgraphs'}</p>}
    </div>
  </>
}

export function SubgraphPanel(props: Props) {
  const { engine, graph: q, zh } = props
  const [library, setLibrary] = useState<'save' | 'open' | 'groups' | null>(null)
  const [hidden, setHidden] = useState(false)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(40)
  const searching = !!query.trim()
  const showingHidden = hidden && !!q.excluded.length && !searching
  const selected = useMemo(() => new Set(q.selected), [q.selected])
  const members = useMemo(() => new Set(q.nodes), [q.nodes])
  const roots = useMemo(() => new Set(q.roots), [q.roots])
  const fixed = useMemo(() => new Set(q.placement.pinned), [q.placement.pinned])
  const groups = useMemo(() => {
    const byNode = new Map<string, SubgraphGroup>()
    for (const g of q.groups) for (const id of g.nodes) byNode.set(id, g)
    return byNode
  }, [q.groups])
  const colors = subgraphColors(engine.theme)
  const data = engine.data!
  const labels = useMemo(() => {
    const text = (v: Parameters<typeof pickText>[0]) => pickText(v, zh ? 'zh-CN' : 'en')
    const layers = new Map(data.layers.map(layer => [layer.id, text(layer.name) ?? layer.id]))
    return new Map(data.nodes.map(n => [n.id, { id: n.id, label: text(n.label) ?? n.id, layerName: layers.get(n.layer) }]))
  }, [data, zh])
  const matches = useMemo(() => engine.searchNodes(query, { visibleOnly: 'expandable', limit: limit + 1 }), [engine, query, limit])
  const ids = showingHidden ? q.excluded : q.nodes
  const rows = searching ? matches.slice(0, limit) : ids.slice(0, limit).map(id => labels.get(id)!)
  const edit = (action: SubgraphEdit) => {
    engine.editSubgraph(action)
    setQuery('')
    setHidden(false)
    setLimit(40)
  }
  const search = zh ? '搜索并添加节点' : 'Find and add nodes'
  const all = selected.size === members.size
  const title = zh ? '自由探索' : 'Explore'
  return <aside className="side kgs-panel sg" aria-label={title}>
    {library === 'groups' ? <Groups {...props} close={() => setLibrary(null)} />
      : library ? <Library {...props} saving={library === 'save'} close={() => { setLibrary(null); setQuery(''); setHidden(false) }} /> : <>
      <div className="sg-line sg-head">
        <strong>{title}</strong>
        <Tool icon={FilePlus2} name={zh ? '新建子图' : 'New subgraph'} disabled={!members.size} run={() => edit('reset')} />
        <Tool icon={Undo2} name={zh ? '撤销' : 'Undo'} disabled={!q.canUndo} run={() => edit('undo')} />
        <Tool icon={Scan} name={zh ? '重新取景' : 'Fit view'} run={() => edit('fit')} />
        <Tool icon={Save} name={zh ? '保存子图' : 'Save subgraph'} disabled={!members.size} run={() => setLibrary('save')} />
        <Tool icon={FolderOpen} name={zh ? '我的子图' : 'My subgraphs'} run={() => setLibrary('open')} />
      </div>
      <div className="kgs-seg" role="group" aria-label={zh ? '探索范围' : 'Scope'}>
        <button aria-pressed={q.picking} onClick={() => edit('pick')}>{zh ? '全图选点' : 'Pick nodes'}</button>
        <button aria-pressed={!q.picking} disabled={!members.size} onClick={() => edit('isolate')}>{zh ? '只看子图' : 'Isolate'} · {members.size}</button>
      </div>
      {!searching && <LayoutTools {...props} annotate={() => setLibrary('groups')} />}
      <label className="sg-search">
        <Search />
        <input type="search" value={query} placeholder={search} aria-label={search}
          onChange={e => { setQuery(e.target.value); setLimit(40) }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && searching && rows[0]) edit({ toggle: rows[0].id })
          }} />
      </label>
      {!searching && <>
        <div className="sg-line sg-actions">
          <button className="sg-primary" disabled={!q.nextCount} onClick={() => edit('expand')}>
            <GitFork />{zh ? '扩展一跳' : 'Expand'} +{q.nextCount}
          </button>
          <button disabled={!selected.size || all} onClick={() => edit('hide')}><EyeOff />{zh ? '隐藏分支' : 'Hide branch'}</button>
        </div>
        <div className="sg-line sg-count">
          <Tool icon={!selected.size ? Square : all ? CheckSquare : SquareMinus} name={selected.size ? (zh ? '清空选择' : 'Clear selection') : (zh ? '全选' : 'Select all')}
            disabled={!members.size} run={() => edit({ select: selected.size ? [] : q.nodes })} />
          <span aria-live="polite">{zh ? `已选 ${selected.size} · ${q.edgeCount} 条关系` : `${selected.size} selected · ${q.edgeCount} edges`}</span>
          {q.excluded.length > 0 && <button aria-pressed={showingHidden} onClick={() => { setHidden(!showingHidden); setLimit(40) }}>
            {showingHidden ? (zh ? '返回' : 'Back') : (zh ? '已隐藏 ' : 'Hidden ') + q.excluded.length}
          </button>}
        </div>
      </>}
      <div className="sg-list" key={searching ? query : showingHidden ? 'hidden' : 'nodes'}>
        {rows.map(({ id, label, layerName }) => {
          const checked = selected.has(id)
          const group = groups.get(id)
          const Icon = showingHidden ? RotateCcw : !members.has(id) ? Plus : checked ? Check : Square
          return <div className="sg-line" key={id}>
            <button className="sg-item" title={id} aria-pressed={checked} onClick={() => edit({ toggle: id })}>
              <Icon />{group && <i className="sg-dot" title={group.name} aria-label={group.name} style={{ background: colors[group.color] }} />}<span>{label}</span>
              {roots.has(id) && <Flag aria-label={zh ? '起点' : 'Root'} className="sg-root" />}
              <small>{layerName}</small>
            </button>
            {!searching && !showingHidden && <>
              <Tool icon={Focus} name={(zh ? '只选 ' : 'Select only ') + label} run={() => edit({ select: [id] })} />
              {!q.picking && q.placement.mode === 'free' && <Tool icon={Pin} pressed={fixed.has(id)}
                name={(fixed.has(id) ? (zh ? '取消固定 ' : 'Unpin ') : (zh ? '固定 ' : 'Pin ')) + label}
                run={() => edit({ pin: !fixed.has(id), ids: [id] })} />}
            </>}
          </div>
        })}
        {(searching ? matches : ids).length > limit && <button className="sg-more" onClick={() => setLimit(limit + 40)}>{zh ? '显示更多' : 'Show more'}</button>}
        {!rows.length && <p>{searching ? (zh ? '没有匹配的节点' : 'No matching nodes') : (zh ? '子图中还没有节点' : 'No nodes in this subgraph')}</p>}
      </div>
    </>}
  </aside>
}
