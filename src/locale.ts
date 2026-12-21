// 给人看的字：数据校验的问题描述、报错、交给 kgdiff 的显示用标签、React 面板的界面文字。机器读的东西（问题的 code、错误的 code、谓词）不在这里。
// 纯数据和一个小函数，不引入 three：不带渲染的入口（validate）也用它。

/** The two built-in languages, with complete compiled-in tables. */
export type BuiltinLocale = 'en' | 'zh-CN'

/** A language. Built in: `'en'`, `'zh-CN'` (literal hints); others work after `registerLocale`. Default `'en'`. */
export type Locale = BuiltinLocale | (string & {})

export const DEFAULT_LOCALE: BuiltinLocale = 'en'

/** The English table is the reference: every key comes from it. */
const EN = {
  // ── validate：DataIssue.message ──
  'issue.version': 'Contract version should be 2, got {got}',
  'issue.invalid-shape': 'Invalid data structure at {path}',
  'issue.duplicate-grouping': 'Grouping {grouping} is duplicated; the later one is ignored',
  'issue.duplicate-group': 'Group {group} in grouping {grouping} is duplicated',
  'issue.duplicate-layer': 'Layer {layer} is duplicated',
  'issue.unknown-grouping': 'Layer {layer} uses grouping {grouping}, which does not exist',
  'issue.duplicate-node': 'Node {node} is duplicated (node ids must be unique across all layers)',
  'issue.unknown-layer': 'Node {node} is in layer {layer}, which does not exist',
  'issue.unknown-group': 'Node {node} refers to group {group} in grouping {grouping}, which does not exist',
  'issue.bad-node-weight': 'Weight of node {node} should be between 0 and 1',
  'issue.bad-importance': 'Importance of node {node} should be between 0 and 1',
  'issue.deprecated-weight': '{count} node(s) (first: {node}) set weight; it is now called importance (weight still works)',
  'issue.unknown-parent': 'Parent {parent} of node {node} does not exist',
  'issue.parent-layer': 'Node {node} and its parent {parent} are not in the same layer',
  'issue.parent-cycle': 'The parent chain of node {node} loops back to itself',
  'issue.dangling-relation': 'Relation {relation} points to a node that does not exist ({node})',
  'issue.duplicate-relation': 'Relation {relation} is duplicated',
  'issue.duplicate-relation-implicit': 'Two identical relations {relation}: give each an explicit id when the same pair of nodes has several relations of the same type',
  'issue.self-relation': 'Relation {relation} connects a node to itself and will not be drawn',
  'issue.bad-relation-weight': 'Weight of relation {relation} should be a positive number; treated as 1',
  'issue.bad-label': 'The name of {item} should be a string or a language → string record such as { en: "…" }; the default is used instead',
  // ── 报错 ──
  'error.plugin-installed': 'Plugin {name} is already installed',
  'error.view-core-key': 'View key {key} belongs to the core; plugins cannot register it',
  'error.view-key-taken': 'View key {key} is already registered by another plugin',
  'error.webgl-unavailable': 'WebGL is not available in this browser or environment, so the 3D view cannot be created',
  'error.locale-builtin': 'Locale {locale} is built in and cannot be registered again; use the messages option to override single texts',
  'error.audit-layers': 'Cannot audit mappings between layers "{upper}" and "{lower}": give two different layers that exist (or leave both out with at least two layers)',
  // ── 布局：注入的布局用不了时的问题（DataIssue.message） ──
  'issue.layout-incomplete': 'The injected layout is missing {count} node(s) (first: {node}) or does not match the layers; the layout was computed instead',
  'issue.layout-invalid': 'The injected layout is invalid or does not match the layers or anchor; the layout was computed instead',
  // ── 开发时的提醒（console.warn） ──
  'warn.canvas-zero-height': 'kgstrata: <StrataCanvas> has zero height, so nothing is visible. Give it (or its parent) a height',
  // ── 交给 kgdiff 的显示用标签（谓词本身不变） ──
  'label.related': 'related to',
  'label.part-of': 'part of',
  // ── React 面板（kgstrata/react*）的界面文字 ──
  'ui.layers': 'Layers',
  'ui.layer-hide': 'Hide {layer}',
  'ui.layer-show': 'Show {layer}',
  'ui.layer-hide-title': 'Hide this layer',
  'ui.layer-show-title': 'Show this layer',
  'ui.layer-changes': '{n} changes in this layer',
  'ui.follow': 'Hero follows',
  'ui.follow-title': 'The hero switches to whichever layer you select a node in, or the path reaches',
  'ui.hero-mix': 'Hero',
  'ui.hero-mix-title': 'Drag for a continuous transition between the two layers (setHeroMix)',
  'ui.spread': 'Spacing',
  'ui.views': 'Camera',
  'ui.overview': 'Overview',
  'ui.overlay': 'Stack',
  'ui.tip-expand': '{n} inside · double-click to expand',
  'ui.lens-title': 'Nearby nodes ({n})',
  'ui.node-search': 'Search nodes',
  'ui.search-layers': 'All layers',
  'ui.search-clear': 'Clear search',
  'ui.search-close': 'Close search',
  'ui.search-back': 'Return to previous view',
  'ui.search-hidden': 'Hidden layer',
  'ui.search-folded': 'Folded node',
  'ui.search-limited': 'Child limit reached',
  'ui.search-count': 'Results: {n}',
  'ui.search-more': 'Show more results',
  'ui.node-details': 'Node details',
  'ui.details-back': 'Back to {name}',
  'ui.details-close': 'Close details',
  'ui.details-links': 'Relations',
  'ui.details-maps': 'Mappings',
  'ui.details-attrs': 'Properties',
  'ui.details-up': 'Incoming',
  'ui.details-down': 'Outgoing',
  'ui.details-parent': 'Parent',
  'ui.details-children': 'Children',
  'ui.details-type': 'Type',
  'ui.details-name': 'Name',
  'ui.details-layer': 'Layer',
  'ui.details-group': 'Group',
  'ui.details-empty': 'No relations',
  'ui.details-filter': 'Filter nodes or relations',
  'ui.details-rolled': '{n} rolled-up relations',
  'ui.details-limited': '{n} children hidden by the display limit',
  'ui.explore': 'Explore connections',
  'ui.print-counts': 'Layers  {layers}     Nodes  {nodes}     Edges  {edges}',
  'ui.explore-all': 'All',
  'ui.explore-one': '1 hop',
  'ui.explore-two': '2 hops',
  'ui.explore-path': 'Find path',
  'ui.explore-target': 'Search visible destinations',
  'ui.explore-retry': 'Change destination',
  'ui.explore-none': 'No matching path to {name}',
  'ui.explore-shortest': 'Shortest path · {n} hops',
  'ui.explore-direct': 'Direct connection · 1 hop',
  'ui.explore-empty': 'No visible neighbours',
  'ui.explore-pick': 'Waiting for a destination',
  'ui.explore-direction': 'Direction',
  'ui.explore-both': 'Either way',
  'ui.explore-out': 'Outgoing only',
  'ui.explore-in': 'Incoming only',
  'ui.explore-types': 'All types',
  'ui.explore-no-types': 'No types',
  'ui.explore-untyped': 'Untyped',
  'ui.explore-contain': 'Containment',
  'ui.explore-option': 'Path {i} · {n} hops',
  'ui.explore-single': 'Path {i} · 1 hop',
  'ui.explore-compare': 'Compare',
  'ui.explore-shared': 'Shared nodes: {nodes} · Edges: {edges}',
  'ui.explore-members': 'On paths: {paths}',
  'ui.saved-paths': 'Saved paths',
  'ui.saved-empty': 'No saved paths',
  'ui.saved-add': 'Save path',
  'ui.saved-remove': 'Remove saved path',
  'ui.saved-copy': 'Copy path link',
  'ui.saved-copied': 'Path link copied',
  'ui.saved-export': 'Export PNG (2560 × 1440)',
  'ui.saved-exporting': 'Rendering image…',
  'ui.saved-failed': 'Could not export image',
  'ui.saved-skipped': 'Damaged or unsupported paths were skipped and kept in storage.',
  'ui.saved-storage': 'Browser storage is unavailable, full or malformed',
  'ui.saved-stale': 'This path is invalid or unavailable in this graph',
  'ui.saved-long': 'This path is too long for a link',
  'ui.saved-full': 'Saved paths limit reached ({n})',
  'ui.saved-close': 'Close',
  'ui.explore-limit': 'Alternative search limit reached',
  'ui.lens-close': 'Close magnifier',
  'ui.lens-search': 'Filter nodes',
  'ui.lens-empty': 'No matching nodes',
  'ui.lens-more': 'Show more ({n} remaining)',
  'ui.lens-expand': 'Expand node',
  'ui.lens-collapse': 'Collapse node',
  'ui.tip-expand-noun': '{n} {noun} · double-click to expand',
  'ui.tip-collapse': 'Double-click to collapse',
  'ui.paths': 'Questions',
  'ui.step-skipped': 'This step is in a hidden layer and was skipped',
  'ui.diff-family.added': 'Added',
  'ui.diff-family.removed': 'Removed',
  'ui.diff-family.content': 'Changed',
  'ui.diff-family.structure': 'Moved',
  'ui.diff-family.identity': 'Merged',
  'ui.diff-layers': 'Version',
  'ui.diff-union': 'Both',
  'ui.diff-before': 'Before',
  'ui.diff-after': 'After',
  'ui.diff-play': 'Replay',
  'ui.diff-pause': 'Pause',
  'ui.diff-timeline': 'Replay position',
  'ui.diff-hunks': 'Changes',
  'ui.audit-summary': 'Audit',
  'ui.audit-relations': '{ok} of {n} relations walk through joins',
  'ui.audit-joins': '{ok} of {n} joins match a relation',
  'ui.audit-group.broken': 'Relations that do not walk',
  'ui.audit-group.unmapped-upper': 'Not mapped to {lower}',
  'ui.audit-group.unmapped-lower': 'Nothing in {upper} maps here',
  'ui.audit-group.unused': 'Unused joins',
  'ui.audit-group.via-path': 'Joins only a path uses',
  'ui.audit-unreachable': 'No join path within {n} hops',
  'ui.audit-blocks': '{n} relations cannot be walked',
  'ui.audit-unused-relation': 'No relation between what maps onto its ends',
  'ui.audit-unused-unmapped': 'An end has nothing mapped onto it',
  'ui.audit-used-by': 'Used by the path of {relation}',
  'ui.audit-used-by-more': 'Used by the paths of {relation} and {n} more',
  'ui.audit-more': '{n} more',
  'ui.audit-clean': 'No gaps',
} as const

export type MessageKey = keyof typeof EN

const ZH_CN: Record<MessageKey, string> = {
  'issue.version': '契约版本应为 2，收到的是 {got}',
  'issue.invalid-shape': '数据结构有误：{path}',
  'issue.duplicate-grouping': '分组维度 {grouping} 重复了，后面的不算',
  'issue.duplicate-group': '分组维度 {grouping} 里的组 {group} 重复了',
  'issue.duplicate-layer': '层 {layer} 重复了',
  'issue.unknown-grouping': '层 {layer} 用的分组维度 {grouping} 不存在',
  'issue.duplicate-node': '节点 {node} 重复了（节点的 id 要全局唯一，跨层也不能重）',
  'issue.unknown-layer': '节点 {node} 所在的层 {layer} 不存在',
  'issue.unknown-group': '节点 {node} 在维度 {grouping} 里的组 {group} 不存在',
  'issue.bad-node-weight': '节点 {node} 的 weight 应在 0 到 1 之间',
  'issue.bad-importance': '节点 {node} 的 importance 应在 0 到 1 之间',
  'issue.deprecated-weight': '有 {count} 个节点（第一个是 {node}）写的是 weight；它改名叫 importance 了（weight 照样能用）',
  'issue.unknown-parent': '节点 {node} 的 parent {parent} 不存在',
  'issue.parent-layer': '节点 {node} 和它的 parent {parent} 不在同一层',
  'issue.parent-cycle': '节点 {node} 的 parent 链绕回了自己',
  'issue.dangling-relation': '关系 {relation} 指向不存在的节点（{node}）',
  'issue.duplicate-relation': '关系 {relation} 重复了',
  'issue.duplicate-relation-implicit': '有两条一样的关系 {relation}：同一对节点之间有几条同类型的关系时要自己写 id',
  'issue.self-relation': '关系 {relation} 两端是同一个节点，不会画出来',
  'issue.bad-relation-weight': '关系 {relation} 的 weight 应是正数，按 1 算',
  'issue.bad-label': '{item} 的名字应是字符串，或者“语言 → 字符串”的对象（如 { en: "…" }）；改用缺省的',
  'error.plugin-installed': '插件 {name} 已经装过了',
  'error.view-core-key': '视图状态的 {key} 是核心的，插件不能登记',
  'error.view-key-taken': '视图状态的 {key} 已经有插件登记了',
  'error.webgl-unavailable': '这个浏览器（或环境）拿不到 WebGL，画不了 3D 图',
  'error.locale-builtin': '语言 {locale} 是内置的，不能再登记；要改个别文案请用 messages 选项',
  'error.audit-layers': '审计不了“{upper}”和“{lower}”这两层之间的映射：要给两个存在而且不同的层（或者都不给，数据里至少要有两层）',
  'issue.layout-incomplete': '注入的布局缺了 {count} 个节点（第一个是 {node}），或者和层对不上；改为自己算布局',
  'issue.layout-invalid': '注入的布局无效，或者和图层、基准层不符；改为自己算布局',
  'warn.canvas-zero-height': 'kgstrata：<StrataCanvas> 的高度是 0，什么都看不见。给它（或它的父元素）一个高度',
  'label.related': '关联',
  'label.part-of': '包含于',
  'ui.layers': '层',
  'ui.layer-hide': '隐藏{layer}',
  'ui.layer-show': '显示{layer}',
  'ui.layer-hide-title': '隐藏这一层',
  'ui.layer-show-title': '显示这一层',
  'ui.layer-changes': '这一层有 {n} 处变化',
  'ui.follow': '主角跟随',
  'ui.follow-title': '选中哪一层的节点、路径走到哪一层，主角就换到哪一层',
  'ui.hero-mix': '主次',
  'ui.hero-mix-title': '拖动看两层之间的连续过渡；接口是 setHeroMix',
  'ui.spread': '层距',
  'ui.views': '镜头',
  'ui.overview': '总览',
  'ui.overlay': '叠看',
  'ui.tip-expand': '内含 {n} 项 · 双击展开',
  'ui.lens-title': '附近节点（{n}）',
  'ui.node-search': '搜索节点',
  'ui.search-layers': '全部图层',
  'ui.search-clear': '清空搜索',
  'ui.search-close': '关闭搜索',
  'ui.search-back': '返回定位前视图',
  'ui.search-hidden': '隐藏图层',
  'ui.search-folded': '收起的节点',
  'ui.search-limited': '超出展开上限',
  'ui.search-count': '{n} 个结果',
  'ui.search-more': '显示更多结果',
  'ui.node-details': '节点详情',
  'ui.details-back': '返回{name}',
  'ui.details-close': '关闭详情',
  'ui.details-links': '关系',
  'ui.details-maps': '跨层映射',
  'ui.details-attrs': '属性',
  'ui.details-up': '上游',
  'ui.details-down': '下游',
  'ui.details-parent': '父节点',
  'ui.details-children': '子节点',
  'ui.details-type': '类型',
  'ui.details-name': '名称',
  'ui.details-layer': '图层',
  'ui.details-group': '分组',
  'ui.details-empty': '暂无关系',
  'ui.details-filter': '筛选节点或关系',
  'ui.details-rolled': '汇总了 {n} 条关系',
  'ui.details-limited': '受展开上限限制，另有 {n} 个子节点未显示',
  'ui.explore': '关系探索',
  'ui.print-counts': '{layers} 个图层     {nodes} 个节点     {edges} 条关系',
  'ui.explore-all': '全图',
  'ui.explore-one': '一跳',
  'ui.explore-two': '两跳',
  'ui.explore-path': '找路径',
  'ui.explore-target': '搜索可见终点',
  'ui.explore-retry': '更换终点',
  'ui.explore-none': '当前条件下没有通往{name}的路径',
  'ui.explore-shortest': '最短路径 · {n} 跳',
  'ui.explore-direct': '直接相连 · 1 跳',
  'ui.explore-empty': '暂无可见邻居',
  'ui.explore-pick': '等待选择终点',
  'ui.explore-direction': '关系方向',
  'ui.explore-both': '不限方向',
  'ui.explore-out': '仅出向',
  'ui.explore-in': '仅入向',
  'ui.explore-types': '全部类型',
  'ui.explore-no-types': '未选类型',
  'ui.explore-untyped': '未指定类型',
  'ui.explore-contain': '父子包含',
  'ui.explore-option': '路径 {i} · {n} 跳',
  'ui.explore-single': '路径 {i} · 1 跳',
  'ui.explore-compare': '对比路径',
  'ui.explore-shared': '共用节点 {nodes} · 共用关系 {edges}',
  'ui.explore-members': '所属路径：{paths}',
  'ui.saved-paths': '路径收藏',
  'ui.saved-empty': '暂无收藏路径',
  'ui.saved-add': '收藏路径',
  'ui.saved-remove': '取消收藏',
  'ui.saved-copy': '复制路径链接',
  'ui.saved-copied': '已复制路径链接',
  'ui.saved-export': '导出高清 PNG（2560 × 1440）',
  'ui.saved-exporting': '正在渲染图片…',
  'ui.saved-failed': '图片导出失败',
  'ui.saved-skipped': '已保留并跳过损坏或版本不支持的路径。',
  'ui.saved-storage': '浏览器存储不可用、空间不足或格式错误',
  'ui.saved-stale': '路径无效或在当前图中已不可用',
  'ui.saved-long': '路径过长，无法生成链接',
  'ui.saved-full': '收藏数量已达上限（{n} 条）',
  'ui.saved-close': '关闭',
  'ui.explore-limit': '备选路径搜索已达上限',
  'ui.lens-close': '关闭放大镜',
  'ui.lens-search': '筛选节点',
  'ui.lens-empty': '没有匹配的节点',
  'ui.lens-more': '显示更多（剩余 {n} 个）',
  'ui.lens-expand': '展开节点',
  'ui.lens-collapse': '收起节点',
  'ui.tip-expand-noun': '{n} 个{noun} · 双击展开',
  'ui.tip-collapse': '双击收起',
  'ui.paths': '问题',
  'ui.step-skipped': '这一步在隐藏的层里，跳过了',
  'ui.diff-family.added': '新增',
  'ui.diff-family.removed': '删除',
  'ui.diff-family.content': '修改',
  'ui.diff-family.structure': '调整',
  'ui.diff-family.identity': '合并',
  'ui.diff-layers': '版本',
  'ui.diff-union': '叠加',
  'ui.diff-before': '之前',
  'ui.diff-after': '之后',
  'ui.diff-play': '回放',
  'ui.diff-pause': '暂停',
  'ui.diff-timeline': '回放进度',
  'ui.diff-hunks': '变化列表',
  'ui.audit-summary': '审计',
  'ui.audit-relations': '关系 {n} 条，走得通 {ok} 条',
  'ui.audit-joins': '外键 {n} 条，有关系直接对应 {ok} 条',
  'ui.audit-group.broken': '走不通的关系',
  'ui.audit-group.unmapped-upper': '没映射到{lower}',
  'ui.audit-group.unmapped-lower': '{upper}里没有对应',
  'ui.audit-group.unused': '没用到的外键',
  'ui.audit-group.via-path': '只被路径用到的外键',
  'ui.audit-unreachable': '两端都有表，{n} 跳内连不上',
  'ui.audit-blocks': '{n} 条关系因此落不了地',
  'ui.audit-unused-relation': '两头对应的本体之间没有关系',
  'ui.audit-unused-unmapped': '有一头没有对应的本体',
  'ui.audit-used-by': '被「{relation}」的路径用到',
  'ui.audit-used-by-more': '被「{relation}」等 {total} 条关系的路径用到',
  'ui.audit-more': '还有 {n} 条',
  'ui.audit-clean': '没有缺口',
}

/** All texts of one language. */
export type Messages = Readonly<Record<MessageKey, string>>

/** The two built-in tables. Registered languages are not here: use `messagesOf` (missing keys already filled). */
export const MESSAGES: Readonly<Record<BuiltinLocale, Messages>> = { en: EN, 'zh-CN': ZH_CN }

/** 登记的语言：自己的那几条，和缺的键回退到哪种语言 */
const REGISTERED = new Map<string, { messages: Partial<Record<MessageKey, string>>; fallback: Locale }>()

const isBuiltin = (locale: string): locale is BuiltinLocale => Object.hasOwn(MESSAGES, locale)

/** Whether the language is known: built in or registered. */
export function hasLocale(locale: string | undefined): boolean {
  return locale !== undefined && (isBuiltin(locale) || REGISTERED.has(locale))
}

/** Registers a language (globally: for instances created later and for `setLocale`). `messages` may be partial: missing keys come from `fallback` (default `'en'`; it may be a registered language, followed along its chain). Registering the same name again replaces it. The built-in `'en'` and `'zh-CN'` cannot be registered (`StrataError('locale-builtin')`); override single texts with `StrataOptions.messages`. */
export function registerLocale(name: string, messages: Partial<Record<MessageKey, string>>, opts: { fallback?: Locale } = {}): void {
  if (isBuiltin(name)) throw new StrataError('locale-builtin', message(DEFAULT_LOCALE, 'error.locale-builtin', { locale: name }))
  REGISTERED.set(name, { messages: { ...messages }, fallback: opts.fallback !== undefined && opts.fallback !== name ? opts.fallback : DEFAULT_LOCALE })
}

/** Returns a known language as is; anything else (undefined, misspelled, unregistered) falls back to `'en'`. */
export function localeOf(locale: string | undefined): Locale {
  return hasLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE
}

/** A language's fallback chain: itself, its fallback, that one's fallback…, always ending at a built-in language. */
export function fallbackChain(locale: Locale | undefined): Locale[] {
  const out: Locale[] = []
  let cur: Locale = localeOf(locale)
  // 登记时可能绕成环（A 回退 B，再把 B 登记成回退 A）：走过的不再走
  while (!out.includes(cur)) {
    out.push(cur)
    if (isBuiltin(cur)) break
    cur = localeOf(REGISTERED.get(cur)?.fallback)
  }
  if (!isBuiltin(out[out.length - 1])) out.push(DEFAULT_LOCALE)
  return out
}

/** The first built-in language on the fallback chain, for places that only know the built-in ones (kgdiff's descriptions). */
export function builtinLocaleOf(locale: Locale | undefined): BuiltinLocale {
  return fallbackChain(locale).find(isBuiltin) ?? DEFAULT_LOCALE
}

/** All texts of a language; a registered language's missing keys are filled along its fallback chain. */
export function messagesOf(locale: Locale | undefined): Messages {
  const chain = fallbackChain(locale)
  if (chain.length === 1) return MESSAGES[chain[0] as BuiltinLocale]
  const out = {} as Record<MessageKey, string>
  for (const loc of [...chain].reverse()) Object.assign(out, isBuiltin(loc) ? MESSAGES[loc] : REGISTERED.get(loc)?.messages)
  return out
}

/** Overrides of single texts (message key → text). */
export type MessageOverrides = Partial<Record<MessageKey, string>>

/** One message, with `{name}` replaced by `vars` (missing variables are left as is). `overrides` (per instance, `StrataOptions.messages`) are used first. */
export function message(locale: Locale | undefined, key: MessageKey, vars: Record<string, string | number> = {}, overrides?: MessageOverrides): string {
  const own = overrides && Object.hasOwn(overrides, key) ? overrides[key] : undefined
  const text = typeof own === 'string' ? own : lookup(locale, key)
  return text.replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(vars, name) ? String(vars[name]) : all))
}

/** 顺着回退链找这一条 */
function lookup(locale: Locale | undefined, key: MessageKey): string {
  for (const loc of fallbackChain(locale)) {
    const table = isBuiltin(loc) ? MESSAGES[loc] : REGISTERED.get(loc)?.messages
    const v = table?.[key]
    if (typeof v === 'string') return v
  }
  return EN[key]
}

/** Whether a value is a usable `LocalizedText`: a string, or a plain record with at least one entry whose values are all strings. */
export function isLocalizedText(value: unknown): value is string | Readonly<Partial<Record<Locale, string>>> {
  if (typeof value === 'string') return true
  // 数据是用户给的：null、数字、数组、值不是字符串的对象都可能出现，不当名字
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const vals = Object.values(value)
  return vals.some((v) => typeof v === 'string') && vals.every((v) => v === undefined || typeof v === 'string')
}

/**
 * Picks a text for a language (`LocalizedText`: node labels, layer, group and relation names,
 * `NodeStyle.childNoun`). A string is used as is. A record is looked up by the language itself (also
 * when it is not registered: `fr` finds `{ fr: … }`), then its base language (`fr` for `fr-CA`), then
 * along the fallback chain, else its first entry. `null` when not given or not usable (`isLocalizedText`).
 */
export function pickText(value: string | Readonly<Partial<Record<Locale, string>>> | null | undefined, locale: Locale | undefined): string | null {
  if (!isLocalizedText(value)) return null
  if (typeof value === 'string') return value
  const keys: string[] = []
  if (locale !== undefined) keys.push(locale, locale.split('-')[0])
  keys.push(...fallbackChain(locale))
  for (const k of keys) if (Object.hasOwn(value, k) && typeof value[k] === 'string') return value[k]!
  return Object.values(value).find((v) => typeof v === 'string') ?? null
}

/** An error with a machine-readable `code`: branch on `code`; `message` is in the instance's language. */
export class StrataError extends Error {
  constructor(
    readonly code: string,
    msg: string,
  ) {
    super(msg)
    this.name = 'StrataError'
  }
}
