# React

[简体中文](react.zh-CN.md)

This page covers `kgstrata/react`: the `<StrataCanvas>` component, the hooks, every panel and its props, the stylesheet and its CSS variables, and server-side rendering.

```sh
npm install kgstrata three react react-dom
```

React 18 and 19 are accepted as peers; 18.3 and 19 have been tested.

| Entry | Contains | Pulls in kgdiff |
|---|---|---|
| `kgstrata/react` | `<StrataCanvas>`, provider, hooks, core panels | no |
| `kgstrata/react/path` | `<PathList>` | no |
| `kgstrata/react/audit` | `<AuditPanel>`, `auditItems` | no |
| `kgstrata/react/diff` | `<DiffPanel>`, `changesByLayer` | yes (via `kgstrata/diff`) |
| `kgstrata/react/styles.css` | optional panel styles | — |

## `<StrataCanvas>`

Creates a `Strata` on mount, calls `setData` when `data` changes, disposes on unmount.

```tsx
import { LayerList, NodeTip, StrataCanvas } from 'kgstrata/react'
import 'kgstrata/react/styles.css'

export function Graph({ data }: { data: StrataData }) {
  return (
    <StrataCanvas data={data} options={{ hero: 'onto' }} style={{ height: 600 }}>
      <aside className="kgs-panel" style={{ position: 'absolute', left: 16, top: 16, width: 200, padding: 8 }}>
        <LayerList />
      </aside>
      <NodeTip />
    </StrataCanvas>
  )
}
```

Layout: the component renders one container, `<div class="kgs-canvas">`, which is a positioning context. Inside it come the canvas host `<div class="kgs-canvas-host">` (absolutely positioned to fill the container) and then the `children`, drawn over the canvas. Panels and `NodeTip` simply use `position: absolute`.

The container comes with default rules, `position: relative; width: 100%; height: 100%; min-height: 320px`, written as `:where(.kgs-canvas){…}` in a `<style>` the component renders itself (`CANVAS_CSS`). They work without `styles.css`, and with zero specificity anything you write (`className`, `style`, your stylesheet) wins: `style={{ height: 600 }}` for a fixed height, `minHeight: 0` to drop the minimum. In development the component warns once in the console (in the instance's language) if the host ends up with zero height.

### Props

| Prop | Type | Meaning |
|---|---|---|
| `data` | `StrataData \| null \| undefined` | Passed to `setData` when the reference changes. Build it once or `useMemo` it; a new object on every render means a new layout on every render. |
| `options` | `StrataOptions` | Read at creation. `locale`, `messages`, `theme`, `labels`, `colorBy` and `idleRotate` then follow the prop (see [Changing options](#changing-options)); the others are read once: change the component's `key` to recreate with them. |
| `plugins` | `readonly StrataPlugin[]` | Installed in order after creation, before the first `setData`. Read once. |
| `onReady` | `(strata, apis) => void \| (() => void)` | Called after creation. `apis` are the plugin APIs, in the order of `plugins`. May return a cleanup function, called before disposal. |
| `onIssues` | `(issues: DataIssue[]) => void` | Called after every `setData`, also with `[]`. |
| `onError` | `(error: unknown) => void` | Creation failed (`StrataError` with `code: 'webgl-unavailable'` when there is no WebGL). |
| `fallback` | `ReactNode \| ((error) => ReactNode)` | Rendered instead of the canvas when creation failed. Default: one line of localized text in `.kgs-fallback`. |
| `className`, `style` | | Applied to the container (`.kgs-canvas`). |
| `children` | `ReactNode` | Rendered inside the container after the canvas host (over the canvas), inside the provider, so `useStrata()` / `usePlugin()` work. |
| `create` | `(host, options) => Strata` | Custom factory; default `new Strata(host, options)`. Useful in tests. |
| `ref` | `Ref<Strata \| null>` | The instance (`null` until created). |
| `onHover` | `(info: HoverInfo \| null) => void` | Core event `hover`. |
| `onSelect` | `(info: SelectInfo) => void` | Core event `select` (`{ node, source, pointer }`; also fires for `select()` and `setView`, with `source: 'api'`). |
| `onFocus` | `(layer: string \| null) => void` | `focus` |
| `onHero` | `(hero: HeroInfo) => void` | `hero` |
| `onLayers` | `(layers: LayerInfo[]) => void` | `layers` |
| `onColorBy` | `(value: StrataEvents['colorBy']) => void` | `colorBy` |
| `onExplore` | `(value: StrataEvents['explore']) => void` | `explore` |
| `onSubgraph` | `(value: StrataEvents['subgraph']) => void` | `subgraph` |
| `onOverlap` | `(value: StrataEvents['overlap']) => void` | `overlap` |
| `onExpanded` | `(ids: string[]) => void` | `expanded` |
| `onContextLost`, `onContextRestored` | `() => void` | `contextlost`, `contextrestored` |
| `onLocale` | `(locale: Locale) => void` | `locale` |
| `onTheme` | `(theme: Theme) => void` | `theme` |
| `onLayout` | `(info: LayoutInfo) => void` | `layout` (with `options.layoutWorker`: the layout of a large graph started in a Web Worker, or the new data is drawn) |

Event callbacks are attached before the first `setData`. Its synchronous events (including the initial `layout` result or the worker's `pending: true`) can arrive before `onReady`. Event callbacks and `onIssues` are read fresh each time, so passing new functions does not resubscribe. Data updates do not require `onIssues`. There is no prop for `tick`; use `useStrataEvent(strata, 'tick', cb)`.

In React strict mode, development mounts twice: the component creates, disposes and creates again. `onReady` runs twice too, which is why it can return a cleanup.

### Changing options

A few options have a setter on the instance. When one of them changes in the `options` prop, `<StrataCanvas>` calls that setter on the same instance; nothing is recreated, and layout, selection and camera stay.

| Option | Applied with | When removed |
|---|---|---|
| `locale`, `messages` | `setLocale(locale, messages)` (`messages` only when it changed; otherwise the overrides are kept) | `'en'`; no overrides |
| `theme` | `setTheme(theme)` | `setTheme({})` (`DARK`) |
| `labels` | `setLabels(labels)` | `setLabels({})` |
| `colorBy` | `setColorBy(colorBy)` | `setColorBy({})` |
| `idleRotate` | `setIdleRotate(idleRotate)` | `setIdleRotate(true)` (always off with `reducedMotion`) |

Values are compared by content, not by reference, so `options={{ theme: { scheme: 'light' } }}` written inline does not call `setTheme` on every render. The first mount does not call them (creation already used the options), and neither do the two mounts of strict mode. A setter runs only when the prop changes: if a panel or `setView` changed the same thing meanwhile (`setLocale` from a language menu, `colorBy` restored from a view), the prop does not undo it until its own value changes again.

Every other option is read once, at creation: `hero`, `heroMix`, `follow`, `hidden`, `expanded` are the starting view, which the panels and the user change afterwards (use `setHero`, `setFollow`, `setLayerVisible`, `setExpanded` or `setView`); `anchor`, `layout`, `layoutWorker`, `childLimit`, `nodeStyles` and `secondaryScale` shape the layout and have no setter. To recreate with new values for them, change the component's `key`. `plugins` and `create` are also read once.

### Plugins with typed APIs

```tsx
import { StrataCanvas } from 'kgstrata/react'
import { pathPlugin, type PathApi } from 'kgstrata/path'

// Keep the array stable (module level or useMemo).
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

| Hook | Returns | Meaning |
|---|---|---|
| `useStrata()` | `Strata \| null` | Instance from the nearest `<StrataCanvas>` / `<StrataProvider>`. `null` until created or when WebGL failed. |
| `usePlugin<Api>(name)` | `Api \| null` | API of an installed plugin by name (`'path'`, `'diff'`, yours). |
| `useStrataEvent(strata, event, cb)` | `void` | Subscribes to a core event. `cb` may change every render. No-op while `strata` is `null`. |
| `useStrataState(strata, key)` | see below | Engine state as React state, via `useSyncExternalStore`. Re-renders only when the content changes. |
| `useStrataOr(strata)` | `Strata \| null` | The given instance, or the context's when `strata` is `undefined`. For writing panels. |
| `useLocale(strata, locale?)` | `Locale` | `locale` if given, else the instance's (re-renders after `setLocale`), else `'en'`. |
| `useText(strata, locale?)` | `(key, vars?) => string` | Text function for panels: the instance's language with its `messages` overrides; with a different `locale`, that language without overrides. Re-renders after `setLocale`. |

`useStrataState` keys:

| Key | Type | Source | Value without an instance |
|---|---|---|---|
| `'layers'` | `LayerInfo[]` | `strata.layers`, `layers` event | `[]` |
| `'hero'` | `HeroInfo \| null` | `strata.hero`, `hero` event | `null` |
| `'expanded'` | `string[]` | `strata.expanded`, `expanded` event | `[]` |
| `'subgraph'` | `Subgraph \| null` | `strata.subgraph`, `subgraph` event; see [Free exploration and custom subgraphs](api.md#free-exploration-and-custom-subgraphs) | `null` |
| `'focus'` | `string \| null` | `strata.focus`, `focus` event (one layer only; `null` with several layers) | `null` |
| `'locale'` | `{ locale, messages }` | `strata.locale`, `strata.messages`, `locale` event | `{ locale: 'en', messages: {} }` |
| `'theme'` | `Theme \| null` | `strata.theme`, `theme` event | `null` |
| `'layout'` | `LayoutInfo \| null` | `strata.layoutInfo`, `layout` event: `pending` while a large graph is laid out in a Web Worker (show a "laying out…" note) | `null` |

With `options={{ layoutWorker: true }}`, `onReady` runs before large data is drawn: start modes and paths after `await strata.ready()` there (`setView` may be called at once; it is applied after the swap). See [api.md](api.md#large-graphs-layout-in-a-web-worker).

`<StrataProvider strata plugins?>` passes an instance to the hooks and panels when you create `Strata` yourself instead of using `<StrataCanvas>`.

## Panels

Panels render plain markup with `kgs-` class names. They have no position of their own; place them yourself. Every panel accepts `PanelProps`:

| Prop | Meaning |
|---|---|
| `strata` | Instance to use. Default: from context. |
| `locale` | Text language. Default: the instance's `locale`. |
| `className`, `style` | On the root element. |

### `<LayerList>`

One row per layer. Clicking a row makes that layer the hero (several layers) or focuses it (one layer; click again to release). The eye button shows or hides the layer.

| Prop | Type | Meaning |
|---|---|---|
| `counts` | `Record<string, number> \| Map<string, number> \| false` | Number shown on the right of each row, by layer id. Default: the layer's top-level node count (`LayerInfo.count`; fields folded in tables are not counted). `false` shows no numbers. |
| `badges` | same | Badge per layer (e.g. number of changes). |
| `badgeWhen` | `'hidden' \| 'always'` | Default `'hidden'`: the badge only shows on hidden layers, so changes cannot be hidden silently. |
| `badgeTitle` | `(n, layer) => string` | Badge tooltip. Default: "n changes in this layer". |
| `layers`, `hero`, `focus` | | Supply state directly instead of reading the instance (SSR, tests). |

### `<FollowToggle>`

Switch for `setFollow`. Renders nothing with a single layer. Prop: `hero?` (supply state directly).

### `<HeroMixSlider>`

A slider for `setHeroMix` between exactly two layers: left end = first layer is hero, right end = second, middle = equal size. Renders nothing unless there are exactly two layers. Props: `hero?`, `layers?`.

### `<SpreadSlider>`

Slider for `setSpread`. Props: `min` (0.4), `max` (1.8), `step` (0.01). The initial value is read from `strata.spread`.

### `<ViewButtons>`

Two buttons: **Overview** (`focusLayer(null)`: with one layer releases focus, with several the hero goes back home; overview shot) and **Stack** (`shot('top')`).

### `<NodeTip>`

Tooltip that follows the `hover` event: name, layer name · group name, and "N fields · double-click to expand" / "Double-click to collapse". The noun comes from the node type's `NodeStyle.childNoun` (the built-in `table` style says fields); without one it reads "N inside · double-click to expand". Absolutely positioned at the pointer (`info.pointer`): put it in `<StrataCanvas>`'s children. `tipLines(info, t)` gives the same lines for a tooltip of your own.

| Prop | Type | Meaning |
|---|---|---|
| `info` | `HoverInfo \| null` | Supply the hover state yourself. |
| `offset` | `[number, number]` | Distance from the pointer in px. Default `[16, 14]`. |

### `<NodeSearch>`

`kgstrata/react` exports `NodeSearchProps` and `NodeLensProps` as aliases of `PanelProps`.

Place `<NodeSearch />` inside `<StrataCanvas>` in the panorama. Search by name, id, layer, group or parent, then filter by layer. Use Ctrl+K, Cmd+K or / to focus the search field, arrow keys to move, Enter to locate, and Escape to dismiss. The back arrow restores the view from before the first lookup. Nodes beyond `childLimit` are marked and cannot be selected. For a custom control, use [searchNodes and locateNode](api.md).

### `<NodeDetails>`

Place `<NodeDetails className="side" />` inside the panorama's `<StrataCanvas>` and set its position, width and maximum height in CSS. The panel appears only with a selection. Relations separates parents and children from incoming and outgoing edges. Mappings groups cross-layer edges by direction and marks hidden layers and rolled-up counts. Properties shows the node id, type, layer, group and original `attrs`. Long lists support filtering by name, id, layer or relation and load in batches.

Select a neighbour to locate it, revealing its layer if needed. The panel's back button restores the view, tab, filter and scroll position one step at a time for the last 25 steps. The search bar's back button returns directly to the pre-search view. Closing the panel clears the selection. For a custom panel, use [nodeDetails and locateNode](api.md).

**1 hop** shows direct neighbours. **2 hops** keeps them and lists the second ring first. Choose **Find path**, then pick a destination on the canvas or search in the panel and press Enter. Compare up to three routes by hop count and distinguishing nodes or relations. Selecting a route updates the graph and step list together. Arrows show original edge directions. Returning from a node along the route restores the active path and filters.

With multiple candidates, **Compare** shows all routes on the same graph. The colour bars on the route buttons identify exclusive branches. The legend gives the colour and counts for shared nodes and edges. Numbers on the right of each step identify the routes it belongs to. Parallel edges fan apart. Switching routes updates the emphasis and step numbers without moving the camera. Toggle **Compare** again to show only the active route.

All three modes share direction and relation type filters. **Outgoing only** or **Incoming only** restricts every step. Selecting multiple types allows any of them. Changing filters reruns the query for the same destination; **All types** resets only the types. Only the visible projection participates, so expand tables first for field-level routes. **All** leaves exploration and restores the camera. See [local exploration](api.md#local-exploration).

### `usePathLibrary`

Mount once in the panorama. Pass `actions` to `NodeDetails` and put `library` in an always-visible bottom toolbar so saved paths remain available without a selection.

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

Use a distinct `storageKey` per graph. The current browser's `localStorage` holds up to 50 removable bookmarks per key. Shared links use a `shareUrl` opening the same graph plus a `#kg-path=` fragment, restored after layout. Include only public parameters. Recipients need access to that graph. Links are limited to 16,384 characters. A selectable URL appears when clipboard access fails. The export button downloads a [high-resolution PNG](api.md#saving-and-sharing-paths).

### `<NodeLens>`

Place `<NodeLens />` inside `<StrataCanvas>` alongside `<NodeTip />` to resolve [overlapping hits](api.md#events). It shows a 3× crop without labels and a list with layer and group names. Choose a numbered marker or a row. More than six candidates get a filter instead of markers. Names, layers, groups and ids are searchable. Escape or a click outside dismisses the chooser without selecting. The main camera stays in place.

### `<PathList>` (`kgstrata/react/path`)

A list of questions; clicking one plays its path and lists the steps, lit as the path reaches them, struck through when skipped in a hidden layer.

```tsx
import { PathList, type PathItem } from 'kgstrata/react/path'

const paths: PathItem[] = [
  { id: 'who-invests', question: 'Who invests in this company?', nodes: ['onto:company', 'onto:investment', 'onto:person', 'tbl:investment'] },
]

<StrataCanvas data={data} plugins={[pathPlugin()]}>
  <PathList paths={paths} />
</StrataCanvas>
```

| Prop | Type | Meaning |
|---|---|---|
| `paths` | `readonly PathItem[]` | `{ id, question, nodes }`. |
| `path` | `PathApi \| null` | Plugin API. Default: the `'path'` plugin from `<StrataCanvas plugins>`. |
| `nodeInfo` | `(id) => { label, layer }` | Name and layer shown for each step. Default: looked up in `strata.data` (`nodeInfoFrom(data, locale)`; names given per language in the panel's language). |
| `active` / `onActiveChange` | `string \| null` / `(id) => void` | Controlled selection. |
| `progress` | `PathProgress` | Supply progress directly (SSR, tests). Repeated visits light up in order. Pass the plugin's `stepIndices` for folded or skipped steps. |

### `<DiffPanel>` (`kgstrata/react/diff`)

Change counts per family, Both / Before / After buttons, replay button and timeline, and the list of changes (click to frame one). Renders nothing until a comparison is on screen.

```tsx
import { diffPlugin } from 'kgstrata/diff'
import { DiffPanel } from 'kgstrata/react/diff'

const PLUGINS = [diffPlugin()] as const

<StrataCanvas data={after} plugins={PLUGINS} onReady={(_, [diff]) => void diff.show(before, after)}>
  <aside className="kgs-panel"><DiffPanel /></aside>
</StrataCanvas>
```

| Prop | Type | Meaning |
|---|---|---|
| `diff` | `DiffApi \| null` | Plugin API. Default: the `'diff'` plugin from context. |
| `colors` | `Partial<Record<ChangeFamily, { base, text }>>` | Override family colours. Default: `familyColors(strata.theme)`, following `theme.diffScheme`. |
| `pollEvery` | `number` | How often (seconds) the timeline follows the replay. Default 0.1. |
| `current` | `StrataDiff \| null` | Supply the comparison directly (SSR, tests). |

`changesByLayer(diff)` counts changes per layer id (each change on `DiffHunk.layer`, the layer most of its nodes are in); pass it to `<LayerList badges>` so hidden layers show how many changes they hide.

### `<AuditPanel>` (`kgstrata/react/audit`)

Two totals (relations that walk, joins a relation matches directly), then the gaps grouped by kind: relations that do not walk, upper nodes not mapped, lower nodes nothing maps onto, unused joins, joins only a path uses. Each group shows its count and colour; each line says why it is a gap. Clicking a line selects it on the map and frames it; clicking it again lets go. Renders nothing until an audit is on screen.

```tsx
import { auditPlugin } from 'kgstrata/audit'
import { AuditPanel } from 'kgstrata/react/audit'

const PLUGINS = [auditPlugin()] as const

<StrataCanvas data={data} plugins={PLUGINS} onReady={(_, [audit]) => void audit.show()}>
  <aside className="kgs-panel"><AuditPanel /></aside>
</StrataCanvas>
```

| Prop | Type | Meaning |
|---|---|---|
| `audit` | `AuditApi \| null` | Plugin API. Default: the `'audit'` plugin from context. |
| `colors` | `Partial<{ gap, weak }>` | Override the gap colours. Default: `auditColors(strata.theme)`. |
| `limit` | `number` | Lines shown per group before "N more". Default 40. |
| `current` | `MappingAudit \| null` | Supply the audit directly (SSR, tests). |

Node names come from `strata.data`. `auditItems(audit, label?, t?)` returns the same lines as data (`{ group, target, title, detail? }`, in display order) for your own panel.

## Styles

`import 'kgstrata/react/styles.css'` is optional. Without it the panels are unstyled markup. The stylesheet does not position anything. `.kgs-panel` is a frosted-glass container you can wrap panels in. `.kgs-canvas` gets its defaults from the component itself (see above), not from this stylesheet.

Colours are CSS custom properties on `:root`. Override them on `:root` or on any ancestor.

The theme feeds them too: `<StrataCanvas>` writes the variables that follow from its instance's theme on its own container, as a zero-specificity rule (`:where([data-kgs-scope="…"]){…}` in its `<style>`), and updates them after `setTheme`. It only writes the ones whose value differs from what `DARK` gives, so with the default theme it writes nothing and your `:root` values apply. When it does write one, it wins over values inherited from ancestors, while a `className` or `style` on the container still wins over it.

`themeVars(theme)` derives `--kgs-bg` and `--kgs-overlay` from `background`, `--kgs-text`, `--kgs-border*` and `--kgs-track` from `label.primary`, `--kgs-text-2` from `label.secondary`, `--kgs-text-3` from `plate.caption` and `--kgs-accent*` from `accent`. Hover and pressed states use `label.primary` in dark mode and `accent` in light mode. Light mode also sets the badge colours, layer marker, control glow, visibility button background and panel shadow. Use `themeRule(selector, vars)` for a container of your own.


| Variable | Default | Used for |
|---|---|---|
| `--kgs-bg` | `#04060a` | Text on the accent-coloured play button |
| `--kgs-overlay` | `rgba(14, 18, 26, 0.72)` | Panel and tooltip background |
| `--kgs-border` | `rgba(255, 255, 255, 0.07)` | Borders |
| `--kgs-border-strong` | `rgba(255, 255, 255, 0.13)` | Hover borders, tooltip border |
| `--kgs-text` | `#e7ebf3` | Primary text |
| `--kgs-text-2` | `#a6afbf` | Secondary text |
| `--kgs-text-3` | `#7a8495` | Muted text |
| `--kgs-accent` | `#9fe6ff` | Focus rings, slider thumbs, step numbers |
| `--kgs-accent-rgb` | `159, 230, 255` | Same colour as RGB components, for translucent fills |
| `--kgs-hover` | `rgba(255, 255, 255, 0.04)` | Row hover |
| `--kgs-pressed` | `rgba(255, 255, 255, 0.07)` | Pressed buttons |
| `--kgs-track` | `rgba(255, 255, 255, 0.14)` | Slider tracks, switch |
| `--kgs-badge-bg` | `rgba(255, 190, 110, 0.18)` | Layer badge background |
| `--kgs-badge-text` | `#ffcf8a` | Layer badge text |
| `--kgs-mark` | `linear-gradient(90deg, #9fb4ff, #9fe6ff)` | Layer marker bar (the light theme sets it to `accent`) |
| `--kgs-glow` | Accent glow per control | Control glow (layer markers, sliders and playback); `none` in light mode |
| `--kgs-eye-bg` | `rgba(var(--kgs-accent-rgb), 0.1)` | Background of the visible layer's eye button; `transparent` in light mode |
| `--kgs-radius` | `12px` | Corner radius of `.kgs-panel` |
| `--kgs-shadow` | `0 8px 32px rgba(0, 0, 0, 0.45), 0 1px 0 rgba(255, 255, 255, 0.04) inset` | Shadow of `.kgs-panel` (the light theme sets a lighter one) |

Transitions are switched off under `prefers-reduced-motion: reduce`.

## Server-side rendering

- Importing `kgstrata/react` on the server is safe: no browser globals are touched at import time. three.js is imported, but not started.
- On the server `<StrataCanvas>` renders the empty host div and its children; the engine is only created in an effect, so it never runs on the server. Panels render with empty state (`useStrataState` returns the empty values listed above).
- On the client the canvas appears after hydration. Panels fill in once the instance exists.
- The four React entries (`kgstrata/react`, `/react/path`, `/react/diff`, `/react/audit`) start with `'use client'`, so in the Next.js App Router a Server Component can import and render `<StrataCanvas>` and the panels directly; no wrapper file of your own is needed. Everything these entries export is then a client reference: call the hooks and the helpers (`themeVars`, `themeRule`, `nodeInfoFrom`, `auditItems`…) from Client Components.
- With Next.js or similar, render the component on the client only if you want to avoid importing three.js on the server (for example with a dynamic import that disables SSR).

`<StrataCanvas>` uses `useLayoutEffect` only in the browser (`useEffect` on the server), so React 18 prints no "useLayoutEffect does nothing on the server" warning (checked with React 18.3.1 and in the tests with `renderToString`).

Checked in the tests (`renderToStaticMarkup`, React 19): `<StrataCanvas data={null}><LayerList /></StrataCanvas>` renders `<div class="kgs-canvas"><style>:where(.kgs-canvas){…}</style><div class="kgs-canvas-host" style="position:absolute;inset:0"></div><ol class="kgs-layer-list" aria-label="Layers"></ol></div>`.

## Without `<StrataCanvas>`

`kgstrata/react` also exports the DOM-free pieces it is built from: `mountStrata` (create, install plugins, set data, clean up on failure), `bindEvents`, `createStateStore`, `EMPTY_STATE`, `canvasFallback`, `textFor`, `tipLines`, `layerCount`, `themeVars`, `themeRule`, `CANVAS_CSS`, `CANVAS_HOST_STYLE`, and their types (`MountResult`, `PluginApis`, `StateStore`, `StrataEventProps`, `StrataFactory`, `StrataSource`, `StrataState`, `StrataStateKey`, `TextFn`).
