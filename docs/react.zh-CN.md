# React

[English](react.md)

这篇讲 `kgstrata/react`：`<StrataCanvas>` 组件、hooks、每个面板和它的 props、样式表和 CSS 变量，以及服务端渲染。

```sh
npm install kgstrata three react react-dom
```

peer 依赖接受 React 18 和 19，实测过 18.3 和 19。

| 入口 | 里面有什么 | 带不带 kgdiff |
|---|---|---|
| `kgstrata/react` | `<StrataCanvas>`、provider、hooks、核心的面板 | 不带 |
| `kgstrata/react/path` | `<PathList>` | 不带 |
| `kgstrata/react/audit` | `<AuditPanel>`、`auditItems` | 不带 |
| `kgstrata/react/diff` | `<DiffPanel>`、`changesByLayer` | 带（经由 `kgstrata/diff`） |
| `kgstrata/react/styles.css` | 可选的面板样式 | — |

## `<StrataCanvas>`

挂载时创建一个 `Strata`，`data` 变了就 `setData`，卸载时销毁。

```tsx
import { LayerList, NodeTip, StrataCanvas } from 'kgstrata/react'
import 'kgstrata/react/styles.css'

export function Graph({ data }: { data: StrataData }) {
  return (
    <StrataCanvas data={data} options={{ hero: 'onto', locale: 'zh-CN' }} style={{ height: 600 }}>
      <aside className="kgs-panel" style={{ position: 'absolute', left: 16, top: 16, width: 200, padding: 8 }}>
        <LayerList />
      </aside>
      <NodeTip />
    </StrataCanvas>
  )
}
```

结构：组件渲染一个容器 `<div class="kgs-canvas">`，它就是定位容器。里面先是画布的宿主 `<div class="kgs-canvas-host">`（绝对定位铺满容器），再是 `children`，盖在画布上。面板、`NodeTip` 直接 `position: absolute` 就对了。

容器自带缺省规则 `position: relative; width: 100%; height: 100%; min-height: 320px`，写成 `:where(.kgs-canvas){…}`，放在组件自己渲染的一个 `<style>` 里（`CANVAS_CSS`）。不引 `styles.css` 也成立；特异度是 0，你写的任何东西（`className`、`style`、自己的样式表）都盖得过它：固定高度写 `style={{ height: 600 }}`，不要最小高度写 `minHeight: 0`。开发模式下宿主的高度是 0 时，组件在控制台提醒一次（按实例的语言）。

### Props

| Prop | 类型 | 含义 |
|---|---|---|
| `data` | `StrataData \| null \| undefined` | 引用变了才交给 `setData`。只建一次或者用 `useMemo`；每次渲染都新造一个对象，就每次渲染都重新布局。 |
| `options` | `StrataOptions` | 创建时读。之后 `locale`、`messages`、`theme`、`labels`、`colorBy`、`idleRotate` 跟着属性走（见[改选项](#改选项)）；其他的只读一次，要换就换组件的 `key` 重建。 |
| `plugins` | `readonly StrataPlugin[]` | 创建后、第一次 `setData` 之前按顺序装上。也只读一次。 |
| `onReady` | `(strata, apis) => void \| (() => void)` | 创建好以后调。`apis` 是各插件的接口，顺序和 `plugins` 一样。可以返回一个清理函数，销毁前调。 |
| `onIssues` | `(issues: DataIssue[]) => void` | 每次 `setData` 之后调，没有问题也调（给空数组）。 |
| `onError` | `(error: unknown) => void` | 创建失败（没有 WebGL 时是 `StrataError`，`code: 'webgl-unavailable'`）。 |
| `fallback` | `ReactNode \| ((error) => ReactNode)` | 创建失败时代替画布渲染的东西。缺省是一行按语言的说明，类名 `.kgs-fallback`。 |
| `className`、`style` | | 作用在容器（`.kgs-canvas`）上。 |
| `children` | `ReactNode` | 渲染在容器里、画布宿主的后面（盖在画布上），在 provider 里面，所以能用 `useStrata()` / `usePlugin()`。 |
| `create` | `(host, options) => Strata` | 自定义怎么造引擎，缺省 `new Strata(host, options)`。测试里有用。 |
| `ref` | `Ref<Strata \| null>` | 实例（创建好之前是 `null`）。 |
| `onHover` | `(info: HoverInfo \| null) => void` | 核心事件 `hover`。 |
| `onSelect` | `(info: SelectInfo) => void` | 核心事件 `select`（`{ node, source, pointer }`；`select()`、`setView` 也发，`source: 'api'`）。 |
| `onFocus` | `(layer: string \| null) => void` | `focus` |
| `onHero` | `(hero: HeroInfo) => void` | `hero` |
| `onLayers` | `(layers: LayerInfo[]) => void` | `layers` |
| `onColorBy` | `(value: StrataEvents['colorBy']) => void` | `colorBy` |
| `onExplore` | `(value: StrataEvents['explore']) => void` | `explore` |
| `onSubgraph` | `(value: StrataEvents['subgraph']) => void` | `subgraph` |
| `onOverlap` | `(value: StrataEvents['overlap']) => void` | `overlap` |
| `onExpanded` | `(ids: string[]) => void` | `expanded` |
| `onContextLost`、`onContextRestored` | `() => void` | `contextlost`、`contextrestored` |
| `onLocale` | `(locale: Locale) => void` | `locale` |
| `onTheme` | `(theme: Theme) => void` | `theme` |
| `onLayout` | `(info: LayoutInfo) => void` | `layout`（打开了 `options.layoutWorker` 时：大图的布局开始在 Web Worker 里算，或者新数据画上了） |

事件回调在首次 `setData` 前订阅。同步事件（包括首次 `layout` 结果或 Worker 的 `pending: true`）可能先于 `onReady` 到达。事件回调和 `onIssues` 每次都现取，换了新函数不会重新订阅。数据更新不依赖 `onIssues`。`tick` 没有对应的 prop，用 `useStrataEvent(strata, 'tick', cb)`。

React 严格模式下，开发时会挂载两次：组件创建、销毁、再创建。`onReady` 也会调两次，所以它可以返回清理函数。

### 改选项

有几项选项在实例上有 setter。`options` 属性里这几项变了，`<StrataCanvas>` 就在同一个实例上调对应的 setter，不重建，布局、选中、镜头都不动。

| 选项 | 怎么生效 | 去掉以后 |
|---|---|---|
| `locale`、`messages` | `setLocale(locale, messages)`（`messages` 变了才给，没变就保留原来的覆盖） | `'en'`，没有覆盖 |
| `theme` | `setTheme(theme)` | `setTheme({})`（`DARK`） |
| `labels` | `setLabels(labels)` | `setLabels({})` |
| `colorBy` | `setColorBy(colorBy)` | `setColorBy({})` |
| `idleRotate` | `setIdleRotate(idleRotate)` | `setIdleRotate(true)`（`reducedMotion` 开启时始终停转） |

按内容比，不按引用：内联写 `options={{ theme: { scheme: 'light' } }}` 不会每次渲染都调 `setTheme`。首次挂载不调（创建时已经用了这些选项），严格模式的两次挂载也不调。只有属性变了才调：如果面板或 `setView` 中间改过同一样东西（语言菜单调了 `setLocale`、恢复视图带回了 `colorBy`），属性不会把它改回去，直到属性自己的值再变。

其他选项只在创建时读一次：`hero`、`heroMix`、`follow`、`hidden`、`expanded` 是起始的视图，之后由面板和使用者改（用 `setHero`、`setFollow`、`setLayerVisible`、`setExpanded` 或 `setView`）；`anchor`、`layout`、`layoutWorker`、`childLimit`、`nodeStyles`、`secondaryScale` 决定布局，没有 setter。要按新值重建，换组件的 `key`。`plugins`、`create` 也只读一次。

### 带类型的插件接口

```tsx
import { StrataCanvas } from 'kgstrata/react'
import { pathPlugin, type PathApi } from 'kgstrata/path'

// 数组要稳定（放在模块顶层，或者 useMemo）
const PLUGINS = [pathPlugin()] as const

<StrataCanvas
  data={data}
  plugins={PLUGINS}
  onReady={(strata, [path]: [PathApi]) => {
    path.play(['onto:person', 'tbl:person'])
  }}
/>
```

## Hooks

| Hook | 返回 | 含义 |
|---|---|---|
| `useStrata()` | `Strata \| null` | 最近的 `<StrataCanvas>` / `<StrataProvider>` 的实例。还没创建好、或者拿不到 WebGL 时是 `null`。 |
| `usePlugin<Api>(name)` | `Api \| null` | 按名字取装上的插件的接口（`'path'`、`'diff'`、你自己的）。 |
| `useStrataEvent(strata, event, cb)` | `void` | 订阅一个核心事件。`cb` 每次渲染可以是新函数。`strata` 是 `null` 时什么也不做。 |
| `useStrataState(strata, key)` | 见下 | 把引擎的一项状态变成 React 状态（`useSyncExternalStore`）。内容真的变了才重画。 |
| `useStrataOr(strata)` | `Strata \| null` | 给了就用给的，`strata` 是 `undefined` 时用上下文里的。写面板用。 |
| `useLocale(strata, locale?)` | `Locale` | 给了 `locale` 用它，否则用实例的（`setLocale` 以后重画），再否则 `'en'`。 |
| `useText(strata, locale?)` | `(key, vars?) => string` | 面板的取字函数：实例的语言，带上它的 `messages` 覆盖；给了别的 `locale` 就按那种语言、不带覆盖。`setLocale` 以后重画。 |

`useStrataState` 的 key：

| Key | 类型 | 来源 | 没有实例时 |
|---|---|---|---|
| `'layers'` | `LayerInfo[]` | `strata.layers`、`layers` 事件 | `[]` |
| `'hero'` | `HeroInfo \| null` | `strata.hero`、`hero` 事件 | `null` |
| `'expanded'` | `string[]` | `strata.expanded`、`expanded` 事件 | `[]` |
| `'subgraph'` | `Subgraph \| null` | `strata.subgraph`、`subgraph` 事件，见[自由探索与自定义子图](api.zh-CN.md#自由探索与自定义子图) | `null` |
| `'focus'` | `string \| null` | `strata.focus`、`focus` 事件（只在一层时；几层并存时是 `null`） | `null` |
| `'locale'` | `{ locale, messages }` | `strata.locale`、`strata.messages`，`locale` 事件 | `{ locale: 'en', messages: {} }` |
| `'theme'` | `Theme \| null` | `strata.theme`，`theme` 事件 | `null` |
| `'layout'` | `LayoutInfo \| null` | `strata.layoutInfo`，`layout` 事件：大图在 Web Worker 里布局时 `pending` 是 true（可以显示一句“正在布局…”） | `null` |

`options={{ layoutWorker: true }}` 时，`onReady` 在大图画上之前就会调：在里面先 `await strata.ready()` 再开模式、放路径（`setView` 可以马上调，它等换上新数据再生效）。见 [api.zh-CN.md](api.zh-CN.md#大图在-web-worker-里布局)。

自己 `new Strata`、不用 `<StrataCanvas>` 时，用 `<StrataProvider strata plugins?>` 把实例交给 hooks 和面板。

## 面板

面板只输出带 `kgs-` 前缀的结构，自己不定位，放在哪儿由你定。每个面板都认 `PanelProps`：

| Prop | 含义 |
|---|---|
| `strata` | 用哪个实例，缺省取上下文里的。 |
| `locale` | 界面文字的语言，缺省跟实例的 `locale`。 |
| `className`、`style` | 作用在根元素上。 |

### `<LayerList>`

每层一行。点一行：几层并存时让它当主角，只有一层时聚焦它（再点一次放开）。眼睛按钮显示、隐藏这一层。

| Prop | 类型 | 含义 |
|---|---|---|
| `counts` | `Record<string, number> \| Map<string, number> \| false` | 每行右边的数，按层的 id。缺省是这一层的顶层节点数（`LayerInfo.count`，表里收着的字段不算）；`false` 不出数。 |
| `badges` | 同上 | 每层的徽标（比如有几处变化）。 |
| `badgeWhen` | `'hidden' \| 'always'` | 缺省 `'hidden'`：只在层隐藏着时显示，变化不能悄悄藏掉。 |
| `badgeTitle` | `(n, layer) => string` | 徽标的提示，缺省“这一层有 n 处变化”。 |
| `layers`、`hero`、`focus` | | 不看实例，直接给状态（服务端渲染、测试）。 |

### `<FollowToggle>`

`setFollow` 的开关。只有一层时不渲染。Prop：`hero?`（直接给状态）。

### `<HeroMixSlider>`

正好两层时的 `setHeroMix` 滑杆：左头第一层当主角，右头第二层，中间两层一样大。不是正好两层时不渲染。Props：`hero?`、`layers?`。

### `<SpreadSlider>`

`setSpread` 的滑杆。Props：`min`（0.4）、`max`（1.8）、`step`（0.01）。初值从 `strata.spread` 读。

### `<ViewButtons>`

两个按钮：**总览**（`focusLayer(null)`：一层时放开聚焦，几层时主角回家；取总览）和**叠看**（`shot('top')`）。

### `<NodeTip>`

跟着 `hover` 事件的提示：名字、层名 · 组名，以及“N 个字段 · 双击展开” / “双击收起”。名词按节点类型的 `NodeStyle.childNoun`（内置的 `table` 样式是“字段”）；没配时是“内含 N 项 · 双击展开”。按指针位置（`info.pointer`）绝对定位：放在 `<StrataCanvas>` 的 children 里就对了。自己做提示时，`tipLines(info, t)` 给出同样的几行。

| Prop | 类型 | 含义 |
|---|---|---|
| `info` | `HoverInfo \| null` | 自己给悬停状态。 |
| `offset` | `[number, number]` | 离指针多远（px），缺省 `[16, 14]`。 |

### `<NodeSearch>`

`kgstrata/react` 导出 `NodeSearchProps` 和 `NodeLensProps`，两者都是 `PanelProps` 的别名。

在全景的 `<StrataCanvas>` 中放入 `<NodeSearch />`。可按名称、id、图层、分组或父节点搜索，再按层筛选。按 Ctrl+K、Cmd+K 或 / 聚焦搜索框，上下键选择，Enter 定位，Escape 关闭。连续定位后，返回箭头恢复第一次定位前的视图。超过 `childLimit` 的结果标明原因且不可选。自定义控件可调用 [searchNodes 和 locateNode](api.zh-CN.md)。

### `<NodeDetails>`

在全景的 `<StrataCanvas>` 中放入 `<NodeDetails className="side" />`，用 CSS 指定位置、宽度和最大高度。面板只在选中节点时显示。关系页分列父子、上游（指向本节点）和下游（从本节点出发）；跨层映射页按相同方向分组，标出隐藏层及合并条数。属性页展示节点标识、类型、图层、分组和原始 `attrs`。长列表可按名称、id、图层或关系筛选，也可分批加载。

点关联节点即可定位，必要时自动显示所在层。面板返回键逐步恢复视图、页签、筛选和滚动位置，保留最近 25 步。搜索框的返回键直接恢复搜索前视图。关闭面板会取消选中。自定义面板可调用 [nodeDetails 和 locateNode](api.zh-CN.md)。

「一跳」展示直接邻居，「两跳」保留直接邻居并优先列出距离为两跳的节点。「找路径」支持在图中点选终点，或在面板搜索终点并按 Enter。面板按跳数列出至多 3 条路径，标出不同的中间节点或关系。点选路径会同步更新图和步骤列表，箭头表示原始关系方向。沿途查看节点后返回会恢复所选路径和筛选条件。

有多条候选时，「对比路径」把它们叠在同一张图上。路径按钮上的色条对应独有分支，图例标出共用节点和关系的颜色与数量。步骤右侧的数字是所属路径编号；两端相同但关系不同的线会错开。切换候选只更新当前路线的强调和步骤编号，镜头保持不动。再次点「对比路径」只看当前路线。

三种模式共用方向和关系类型筛选。选「仅出向」或「仅入向」可限制每一步的方向，勾选多种类型可保留其中任一种。修改条件会重新查询同一终点；「全部类型」只重置类型。只在当前可见的投影图中查找，字段级路径需要先展开对应的表。「全图」退出探索并恢复镜头。详见[局部探索](api.zh-CN.md#局部探索)。

### `usePathLibrary`

在全景中挂载一次。将 `actions` 交给 `NodeDetails`，将 `library` 放在始终可访问的底部工具栏，即使没有选中节点也能打开收藏。

```tsx
function PathTools() {
  const strata = useStrata()
  const { actions, library } = usePathLibrary(strata, {
    storageKey: 'shop:paths:v1',
    shareUrl: '/graph?data=shop',
  })
  return <>
    <NodeDetails pathActions={actions} />
    <div className="bottom-tools">{library}</div>
  </>
}
```

每份数据使用独立的 `storageKey`。收藏存于当前浏览器的 `localStorage`，每个键最多 50 条，可取消收藏。分享地址由指向同一份数据的 `shareUrl` 和 `#kg-path=` 片段组成，布局完成后自动恢复。地址只应包含可公开的参数；接收方需要能访问该图。链接长度上限为 16,384 个字符，无法写入剪贴板时显示可复制的地址。导出按钮下载 [高清 PNG](api.zh-CN.md#保存与分享路径)。

### `<NodeLens>`

在 `<StrataCanvas>` 内与 `<NodeTip />` 并列放一个 `<NodeLens />`，即可处理[重叠节点的选择](api.zh-CN.md#事件)。局部图放大三倍，不叠文字。点编号或带图层和分组的列表项即可选中。候选超过六个时，用筛选框代替编号，可按名称、图层、分组或 id 查找。按 Escape 或点外侧取消，主图镜头保持原位。

### `<PathList>`（`kgstrata/react/path`）

一列问题：点一个就走它的路径，下面列出每一步，走到的点亮，在隐藏层里跳过的划掉。

```tsx
import { PathList, type PathItem } from 'kgstrata/react/path'

const paths: PathItem[] = [
  { id: 'who-invests', question: '谁投资了这家企业？', nodes: ['onto:company', 'onto:investment', 'onto:person', 'tbl:investment'] },
]

<StrataCanvas data={data} plugins={[pathPlugin()]}>
  <PathList paths={paths} />
</StrataCanvas>
```

| Prop | 类型 | 含义 |
|---|---|---|
| `paths` | `readonly PathItem[]` | `{ id, question, nodes }`。 |
| `path` | `PathApi \| null` | 插件的接口，缺省用 `<StrataCanvas plugins>` 里装的 `'path'`。 |
| `nodeInfo` | `(id) => { label, layer }` | 每一步显示的名字和层，缺省从 `strata.data` 里查（`nodeInfoFrom(data, locale)`；按语言给的名字按面板的语言挑）。 |
| `active` / `onActiveChange` | `string \| null` / `(id) => void` | 受控的选中。 |
| `progress` | `PathProgress` | 直接给进度（服务端渲染、测试）。重复访问同一节点按顺序点亮。有折叠或跳步时带上插件的 `stepIndices`。 |

### `<DiffPanel>`（`kgstrata/react/diff`）

每类变化的计数、叠加 / 之前 / 之后、回放按钮和进度条、变化列表（点一处，镜头框住它）。没在看对比时不渲染。

```tsx
import { diffPlugin } from 'kgstrata/diff'
import { DiffPanel } from 'kgstrata/react/diff'

const PLUGINS = [diffPlugin()] as const

<StrataCanvas data={after} plugins={PLUGINS} onReady={(_, [diff]) => void diff.show(before, after)}>
  <aside className="kgs-panel"><DiffPanel /></aside>
</StrataCanvas>
```

| Prop | 类型 | 含义 |
|---|---|---|
| `diff` | `DiffApi \| null` | 插件的接口，缺省用上下文里的 `'diff'`。 |
| `colors` | `Partial<Record<ChangeFamily, { base, text }>>` | 覆盖每类变化的颜色，缺省 `familyColors(strata.theme)`，跟着 `theme.diffScheme`。 |
| `pollEvery` | `number` | 进度条多久（秒）跟一次回放，缺省 0.1。 |
| `current` | `StrataDiff \| null` | 直接给对比结果（服务端渲染、测试）。 |

`changesByLayer(diff)` 按层的 id 数变化（每处变化算在 `DiffHunk.layer`，它的节点大多所在的那层）；交给 `<LayerList badges>`，隐藏的层就会显示它藏着几处变化。

### `<AuditPanel>`（`kgstrata/react/audit`）

先是两行总数（走得通的关系、有关系直接对应的外键），再按缺口分组：走不通的关系、没映射的上层节点、上层里没有对应的下层节点、没用到的外键、只被路径用到的外键。每组标数目和颜色，每一条写着为什么是缺口。点一条就在图上选中它、镜头框住，再点一次放开。没在审计时不渲染。

```tsx
import { auditPlugin } from 'kgstrata/audit'
import { AuditPanel } from 'kgstrata/react/audit'

const PLUGINS = [auditPlugin()] as const

<StrataCanvas data={data} plugins={PLUGINS} onReady={(_, [audit]) => void audit.show()}>
  <aside className="kgs-panel"><AuditPanel /></aside>
</StrataCanvas>
```

| Prop | 类型 | 含义 |
|---|---|---|
| `audit` | `AuditApi \| null` | 插件的接口。缺省：上下文里名为 `'audit'` 的插件。 |
| `colors` | `Partial<{ gap, weak }>` | 换缺口的颜色。缺省是 `auditColors(strata.theme)`。 |
| `limit` | `number` | 每组先列多少条，多出来的显示成“还有 N 条”。缺省 40。 |
| `current` | `MappingAudit \| null` | 直接给审计结果（SSR、测试）。 |

节点的名字取自 `strata.data`。`auditItems(audit, label?, t?)` 把同样的条目当数据返回（`{ group, target, title, detail? }`，按显示的顺序），自己写面板时用。

## 样式

`import 'kgstrata/react/styles.css'` 是可选的，不引入时面板就是没有样式的结构。样式表不管位置。`.kgs-panel` 是一块毛玻璃底子，可以套在面板外面。`.kgs-canvas` 的缺省规则由组件自己带（见上），不在这个样式表里。

颜色、面板的圆角和投影都是 `:root` 上的 CSS 变量，在 `:root` 或任意外层容器上改。

主题也会设它们：`<StrataCanvas>` 把能从实例的主题推出来的变量写在自己的容器上，是一条特异度为 0 的规则（它自己的 `<style>` 里的 `:where([data-kgs-scope="…"]){…}`），`setTheme` 以后跟着换。只写和 `DARK` 推出来的值不一样的那几个：用缺省主题时一个都不写，你在 `:root` 上设的照样生效；写了的，盖得过从外层继承来的值，而你写在容器上的 `className`、`style` 仍然盖得过它。

`themeVars(theme)` 给出同一张表。`--kgs-bg`、`--kgs-overlay` 来自 `background`；`--kgs-text`、`--kgs-border*`、`--kgs-track` 来自 `label.primary`；`--kgs-text-2` 来自 `label.secondary`；`--kgs-text-3` 来自 `plate.caption`；`--kgs-accent*` 来自 `accent`。`--kgs-hover` 和 `--kgs-pressed` 在夜景下取 `label.primary`，亮色下取 `accent`。亮色还设置徽标配色、层标记、控件光晕、显隐按钮底色和面板投影。自己的容器可以用 `themeRule(选择器, 变量)` 生成 CSS。


| 变量 | 缺省 | 用在 |
|---|---|---|
| `--kgs-bg` | `#04060a` | 强调色播放按钮上的字 |
| `--kgs-overlay` | `rgba(14, 18, 26, 0.72)` | 面板、提示的底色 |
| `--kgs-border` | `rgba(255, 255, 255, 0.07)` | 边框 |
| `--kgs-border-strong` | `rgba(255, 255, 255, 0.13)` | 悬停时的边框、提示的边框 |
| `--kgs-text` | `#e7ebf3` | 主要文字 |
| `--kgs-text-2` | `#a6afbf` | 次要文字 |
| `--kgs-text-3` | `#7a8495` | 弱化的文字 |
| `--kgs-accent` | `#9fe6ff` | 焦点框、滑块、步骤序号 |
| `--kgs-accent-rgb` | `159, 230, 255` | 同一个颜色的 RGB 分量，做半透明填充用 |
| `--kgs-hover` | `rgba(255, 255, 255, 0.04)` | 行悬停 |
| `--kgs-pressed` | `rgba(255, 255, 255, 0.07)` | 按下的按钮 |
| `--kgs-track` | `rgba(255, 255, 255, 0.14)` | 滑杆轨道、开关 |
| `--kgs-badge-bg` | `rgba(255, 190, 110, 0.18)` | 层徽标的底色 |
| `--kgs-badge-text` | `#ffcf8a` | 层徽标的字 |
| `--kgs-mark` | `linear-gradient(90deg, #9fb4ff, #9fe6ff)` | 层前面的小条（亮色主题下设成 `accent`） |
| `--kgs-glow` | 各控件的强调色光晕 | 层标记、滑块和播放按钮的光晕，亮色为 `none` |
| `--kgs-eye-bg` | `rgba(var(--kgs-accent-rgb), 0.1)` | 层可见时显隐按钮的底色，亮色为 `transparent` |
| `--kgs-radius` | `12px` | `.kgs-panel` 的圆角 |
| `--kgs-shadow` | `0 8px 32px rgba(0, 0, 0, 0.45), 0 1px 0 rgba(255, 255, 255, 0.04) inset` | `.kgs-panel` 的投影（亮色主题下换成一层淡影） |

系统开着“减少动态效果”时，过渡动画都关掉。

## 服务端渲染

- 在服务端引入 `kgstrata/react` 是安全的：引入时不碰浏览器的全局对象。three.js 会被引入，但不会启动。
- 服务端上 `<StrataCanvas>` 只渲染空的宿主 div 和 children；引擎在 effect 里创建，所以不会在服务端跑。面板按空状态渲染（`useStrataState` 返回上表里的空值）。
- 客户端在 hydrate 之后才出现画布，实例建好以后面板才有内容。
- React 的四个入口（`kgstrata/react`、`/react/path`、`/react/diff`、`/react/audit`）第一行是 `'use client'`：在 Next.js 的 App Router 里，服务端组件可以直接引入并渲染 `<StrataCanvas>` 和面板，不用自己再包一个文件。这些入口导出的东西因此都是客户端引用：hooks 和辅助函数（`themeVars`、`themeRule`、`nodeInfoFrom`、`auditItems`……）要在客户端组件里调。
- 用 Next.js 之类的框架时，如果不想在服务端引入 three.js，就让这个组件只在客户端渲染（比如用关掉 SSR 的动态引入）。

`<StrataCanvas>` 只在浏览器里用 `useLayoutEffect`（服务端换成 `useEffect`），所以 React 18 不会打“useLayoutEffect does nothing on the server”的警告（用 React 18.3.1 实测过，测试里用 `renderToString` 查着）。

测试里查过（`renderToStaticMarkup`，React 19）：`<StrataCanvas data={null}><LayerList /></StrataCanvas>` 渲染成 `<div class="kgs-canvas"><style>:where(.kgs-canvas){…}</style><div class="kgs-canvas-host" style="position:absolute;inset:0"></div><ol class="kgs-layer-list" aria-label="Layers"></ol></div>`。

## 不用 `<StrataCanvas>`

`kgstrata/react` 还导出了它用到的、不碰 DOM 的部件：`mountStrata`（创建、装插件、给数据，失败时清理）、`bindEvents`、`createStateStore`、`EMPTY_STATE`、`canvasFallback`、`textFor`、`tipLines`、`layerCount`、`themeVars`、`themeRule`、`CANVAS_CSS`、`CANVAS_HOST_STYLE`，以及它们的类型（`MountResult`、`PluginApis`、`StateStore`、`StrataEventProps`、`StrataFactory`、`StrataSource`、`StrataState`、`StrataStateKey`、`TextFn`）。
