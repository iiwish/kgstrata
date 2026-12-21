# API reference

[简体中文](api.zh-CN.md)

This page lists every public member of `Strata`, its options, the view state, the events and the camera shots, as defined in `src/engine/` (`index.ts`, `types.ts`) and `src/plugin.ts`. Plugins are in [plugins.md](plugins.md), React in [react.md](react.md), the data shape in [data.md](data.md).

```ts
import { Strata, StrataError, type StrataOptions, type StrataView } from 'kgstrata'
```

## `new Strata(host, options?)`

```ts
constructor(host: HTMLElement, options?: StrataOptions)
```

Creates the WebGL canvas inside `host` and starts the animation loop. Nothing is drawn until `setData`.

Throws `StrataError` with `code: 'webgl-unavailable'` if no WebGL context can be created. In that case nothing has been attached to the page; the original error is on `cause`.

Once the scene settles and nothing requests continuous rendering, the engine stops requesting frames. Data and style changes, pointer input, camera motion, container resizing and pixel ratio changes wake it. Multiple requests before a frame coalesce. Rotation, visible edge flow, replay and transitions keep drawing. For a static overview, set `idleRotate: false` and avoid continuous `tick` listeners.

Where `IntersectionObserver` is available, the loop also pauses outside the viewport or when the container is `display: none`. No `tick` events fire while paused. Calls such as `setData`, `setView`, `shot` and `select` still take effect. The first frame back draws the current state without advancing animations by the time spent paused.

`options` is read once. `locale`, `messages`, `theme`, `labels`, `colorBy` and `idleRotate` have setters (`setLocale`, `setTheme`, `setLabels`, `setColorBy`, `setIdleRotate`). To change an option that has no setter (`nodeStyles`, `anchor`, `layout`, `layoutWorker`, `secondaryScale`), dispose the instance and create a new one.

## `StrataOptions`

| Option | Type | Default | Meaning |
|---|---|---|---|
| `hero` | `string` | the anchor layer | Layer id that is the hero: full size, full brightness. The others shrink and dim. Ignored when `heroMix` is given. Without it the hero is the anchor layer (`anchor`, or the layer with the most mappings). |
| `heroMix` | `Record<string, number>` | — | Per-layer hero weight 0..1 (layer id → weight). `1` is full size, `0` is a supporting layer; layers not listed count as 0. The layer with the largest weight is the hero. |
| `follow` | `boolean` | `false` | The hero follows what you ask about: selecting a node makes its layer the hero; plugins can follow too (the path reaching a layer, a selected change). `setFollow` changes it later. |
| `idleRotate` | `boolean` | `true` | In the overview the camera slowly circles the scene after 6 seconds without user input. Always off when `reducedMotion` is on. `setIdleRotate` changes it later. |
| `secondaryScale` | `number` | `0.56` | Size of the layer next to the hero, relative to the hero. Clamped to 0.2..1. Layers further away get smaller (×0.72 per step, at least 0.24). |
| `anchor` | `string` | layer with the most mappings | Layer id used as the layout anchor: it is laid out by force simulation, the others are aligned to it. Same as `LayoutOptions.anchor` and `StrataLayout.anchor` in [headless.md](headless.md). |
| `layout` | `LayoutProvider` | — | Inject a precomputed layout. See [Injecting a layout](#injecting-a-layout). |
| `layoutWorker` | `boolean \| number` | `false` | Opt in to laying out large graphs in a Web Worker. `true`: from 300 top-level nodes (all layers together); a number: your own threshold (`0` = always); `false`: always on the main thread, as in 0.3. With it on, `setData` returns before large data is drawn. See [Large graphs](#large-graphs-layout-in-a-web-worker). |
| `hidden` | `string[]` | `[]` | Layer ids hidden at start. |
| `expanded` | `string[]` | `[]` | Node ids expanded at start (their children are drawn). |
| `colorBy` | `Record<string, string>` | each layer's own grouping | Colour a layer by another grouping than the one it is laid out by (layer id → grouping id); positions stay. `setColorBy` changes it later. See [Colouring by another grouping](#colouring-by-another-grouping). |
| `childLimit` | `number` | `40` | Most children an expanded node draws. Children with a relation are always drawn; those without fill up to the limit in data order and the rest stay folded (the parent's name ends with `+N`). `Infinity` draws all. See [data.md](data.md#containment-and-roll-up). |
| `labels` | `LabelOptions` | `auto` everywhere | Which names are drawn: a mode, overrides per layer, node type and node, a limit per screen and the widest name. `setLabels` changes it later. See [Labels](#labels). |
| `nodeStyles` | `Record<string, NodeStyle>` | built-ins | Node `type` → `{ shape?, mono?, childNoun? }`. Merged over `DEFAULT_NODE_STYLES`. See [data.md](data.md#nodes-nodespec). |
| `locale` | `Locale` (`string`) | `'en'` | Language of issue messages, error messages, panel and plugin text. Built in: `'en'`, `'zh-CN'`; others need `registerLocale` first. Codes do not change. `setLocale` changes it later. |
| `messages` | `Partial<Record<MessageKey, string>>` | — | Overrides single texts for this instance, whatever the language. See [theming-and-i18n.md](theming-and-i18n.md). |
| `theme` | `DeepPartial<Theme>` | `DARK` | Overrides applied on top of the dark theme for this instance. `setTheme` changes it later. See [theming-and-i18n.md](theming-and-i18n.md). |

"Hero" only applies when there are at least two layers. With one layer there is no hero, and `setHero`, `setHeroMix` do nothing (they still return the current `HeroInfo`, with `id: null`).

### Labels

```ts
type LabelMode = 'auto' | 'always' | 'hover'
interface LabelOptions {
  mode?: LabelMode                    // default 'auto'
  layers?: Record<string, LabelMode>  // layer id → mode
  types?: Record<string, LabelMode>   // node type → mode
  nodes?: Record<string, LabelMode>   // node id → mode
  max?: number                        // names on screen at most, default 160
  maxWidth?: number                   // widest name in CSS px, longer ones end in '…'; default 160, 0 = never cut
}
```

What each mode means at rest (pointing at a node always shows its name and its neighbours'):

| Mode | Hero layer | Supporting layers |
|---|---|---|
| `auto` | The 40 to 60 most important names of each layer (60 % of the layer, at least 40, at most about 60); a layer of up to 40 nodes shows every name. Focusing a layer (single layer) shows all its names. | The 8 most important names and the hubs, fainter; the rest fade out. Two steps or more away from the hero: none. |
| `always` | Always. | Always, a little fainter. |
| `hover` | Only while it or a neighbour is pointed at (also on a focused layer). | Same. |

The most specific rule wins: `nodes`, then `types`, then `layers`, then `mode`. Unknown values count as not given. Importance is `NodeSpec.importance`, or the node's rank by degree in its layer (expanded children: among their siblings). Names that would overlap on screen still give way to each other, more important first (`always` names go first), and at most `max` are drawn. Expanded children (fields) follow the same rules; under `auto` their names show while their parent is expanded. Plugin modes that draw their own names (comparing, auditing) keep their own rules.

Labels fit above or below the node, inside the area left by `setInset`. At equal priority, a visible name keeps its place and stays on the same side while it fits. New names need a little extra room, so small changes in zoom do not repeatedly hide and reveal them. A previous name in a comparison stays next to its current name.

Long names are cut to `maxWidth` CSS pixels (measured at the focus distance, so nearer names grow with the rest of the label) and end in an ellipsis: one long table name such as `ods_external_data_procurement_contract_detail` would otherwise span half the screen and push every name around it out. Names are cut between characters as the reader sees them, so CJK text, accents and emoji are never split. The node you point at or select, the neighbours it lights up and the nodes of a played path show their full names; so do the nodes the audit answers with and the pointed-at or selected node while comparing. Collision avoidance uses the width actually drawn. `maxWidth: 0` (or `Infinity`) never cuts.

```ts
new Strata(host, {
  labels: {
    layers: { catalog: 'always' },     // a small catalog layer: every name, also as a supporting layer
    types: { field: 'hover' },         // field names only on hover
    nodes: { 'onto:company': 'always' },
  },
})
strata.setLabels({ mode: 'always', max: 300 })
strata.setLabels({ maxWidth: 240 })     // allow longer names
```

### Colouring by another grouping

A layer's grouping (`LayerSpec.grouping`) does two things: it colours the nodes, and on the anchor layer it divides the plate into sectors that the layout fills. Switching "colour by domain" to "colour by status" by changing the data would lay everything out again, and the picture the reader has learnt is gone. `colorBy` changes only the colour:

```ts
new Strata(host, { colorBy: { table: 'system' } })   // tables coloured by system, still placed by domain
strata.setColorBy({ table: 'status' })                // recolour; nothing moves
strata.setColorBy({})                                 // back to each layer's own grouping
strata.colorBy                                        // { onto: 'domain', table: 'status' }
```

- **Moves nothing.** Positions, territories, selection, hidden layers, expanded nodes and the camera stay. The layout is not recomputed.
- **Follows the colour grouping:** node colours, line ends, halos, the plate's dot grid and wash, group emphasis (`highlightGroup`, pointing at a node), `NodeInfo.group` / `groupName` in hover and select events, and the path plugin's colours. An expanded child with no group of its own there follows the card rule, as without `colorBy`: a mapped child takes the colour its target is drawn with now, a foreign key its parent's, the rest none (grey); any other node with no group in that grouping gets the neutral colour. An emphasized group (`highlightGroup`) that no layer is coloured by any more is cleared.
- **Territories stay where the layout put them.** The group names written on the anchor plate mark the sectors of its layout grouping. While the anchor layer is coloured by another grouping they turn grey: they say *where*, the colour says *what*. The wash under the nodes follows the colour grouping, so it shows where each colour gathers inside the sectors.
- Layers not listed, and unknown layer or grouping ids, use their own grouping. The map is kept across `setData`. `strata.colorBy` lists every layer that has a grouping, with the grouping its colours come from; it is also in `StrataView` and the `colorBy` event, so a legend can follow it.
- Group colours do not depend on `colorBy`: every group of every grouping takes its colour (its own `color`, otherwise the next palette colour in data order) when the data is loaded.
- Plugin modes keep their own colours (comparing and auditing grey most of the map); the audit draws the colours of the layout grouping.

## Properties

| Member | Type | Meaning |
|---|---|---|
| `locale` | `Locale` (getter) | The instance's current language. |
| `messages` | `Partial<Record<MessageKey, string>>` (getter) | The per-instance text overrides. |
| `theme` | `Theme` (getter) | The resolved theme (`createTheme(options.theme)`, or the last `setTheme`). |
| `labels` | `LabelOptions` (getter) | The label rules (`options.labels`, or the last `setLabels`). A copy. |
| `colorBy` | `Record<string, string>` (getter) | The grouping each layer is coloured by (layer id → grouping id), for every layer that has one; empty before `setData`. A new object each time. |
| `reducedMotion` | `boolean` (readonly) | `prefers-reduced-motion: reduce` at creation. The idle rotation is off and path replay jumps to the end. |
| `idleRotate` | `boolean` (getter) | Whether the camera circles the scene when idle (`idleRotate` option or `setIdleRotate`); always `false` with `reducedMotion`. |
| `data` | `StrataData \| null` (getter) | The data drawn now, as passed to `setData`. While a background layout runs it is still the previous data. |
| `layoutInfo` | `LayoutInfo \| null` (getter) | Where the last `setData`'s layout stands (the `layout` event carries the same); `null` before any data. See [Large graphs](#large-graphs-layout-in-a-web-worker). |
| `mode` | `string \| null` (getter) | Name of the plugin whose mode has taken over the frame (`'diff'` while comparing), or `null`. |
| `layers` | `LayerInfo[]` (getter) | Each layer, whether it is visible, and its number of top-level nodes. |
| `hero` | `HeroInfo` (getter) | Current hero, follow flag and weights (the `hero` event carries the same). Not to be confused with the option `hero`, the layer id to start with. |
| `follow` | `boolean` (getter) | Whether the hero follows the selection (`setFollow`). |
| `spread` | `number` (getter) | Layer spacing multiplier (`setSpread`). |
| `inset` | `{ top, right, bottom, left }` (getter) | Space covered by panels, in CSS pixels (`setInset`). A copy. |
| `expanded` | `string[]` (getter) | Expanded nodes that actually have children (the `expanded` event carries the same). |
| `selected` | `string \| null` (getter) | The selected node's id (`select`). |
| `exploration` | `NodeExploration \| null` | Current local exploration (read-only). |
| `explorationTypes` | `ReadonlyMap<string \| null \| undefined, string>` | Type ids and labels in the visible projection. The key `null` denotes untyped relations, `undefined` denotes containment. |
| `focus` | `string \| null` (getter) | The focused layer's id (`focusLayer`; the `focus` event carries the same). Only with one layer; `null` with several. |
| `group` | `string \| null` (getter) | The emphasized group, `"grouping/group"` (`highlightGroup`). |
| `view` | `StrataView` (getter) | Everything needed to restore the current view, by id; a new object each time. See [`StrataView`](#strataview). |

```ts
interface LayerInfo {
  id: string
  name: string
  visible: boolean
  count: number                  // top-level nodes (folded or expanded children not counted)
}
interface HeroInfo {
  id: string | null              // layer with the largest weight; null with a single layer
  follow: boolean
  mix: Record<string, number>    // layer id → weight 0..1
}
```

## Methods

### Data

| Method | Returns | Meaning |
|---|---|---|
| `setData(data: StrataData)` | `DataIssue[]` | Validates, drops broken items, lays out and draws. Returns the issues (empty when clean). Resets selection, focus and any plugin mode; keeps hidden layers and expanded nodes by id. Emits `hero`, `layers`, `expanded`. If the whole input is unusable (wrong version or structure: an `error` without `id`, see `isFatal`), nothing changes: the view and `strata.data` stay as they were and only the issues are returned. An unusable injected layout adds a `layout-incomplete` warning. With `layoutWorker` on, large graphs are laid out in a Web Worker: the issues come back at once, the new data is drawn later (see [Large graphs](#large-graphs-layout-in-a-web-worker)). |
| `ready()` | `Promise<void>` | Resolves once the data last passed to `setData` is drawn: at once when nothing is pending, else when the background layout is done (a newer `setData` replaces the pending one, and the promise waits for that). Also resolves on `dispose`. Never rejects. |

### Plugins

| Method | Returns | Meaning |
|---|---|---|
| `use<Api>(plugin: StrataPlugin<Api>)` | `Api` | Installs a plugin and returns its API. Installing two plugins with the same `name` throws `StrataError('plugin-installed')`. After `dispose`, a plugin with a known name returns the existing API instead of throwing. |

### Hero and layers

| Method | Returns | Meaning |
|---|---|---|
| `setHero(layer: string)` | `HeroInfo` | Makes this layer the hero (weight 1, others 0) and its "home". Ignored for hidden or unknown layers, and with a single layer. Reframes the camera. Returns the hero state after the call: if `id` is not `layer`, nothing changed. |
| `setHeroMix(mix: Record<string, number>)` | `HeroInfo` | Continuous version: sets each layer's weight 0..1 (values are clamped). Missing layers **and hidden layers** count as 0. If every weight ends up 0 (for example only hidden layers got weight), the call is treated as empty and the current hero keeps weight 1. Returns the hero state after the call; its `mix` is what actually applies. |
| `setFollow(on: boolean)` | `HeroInfo` | Turns "the hero follows the selection" on or off. Emits `hero`; returns the hero state after the call. |
| `setIdleRotate(on: boolean)` | `void` | Turns the idle rotation on or off from the next frame (off stops a rotation in progress where it is). No effect while `reducedMotion` is on. Not part of `StrataView`: like the theme, it is a presentation setting rather than what is on screen. |
| `setLayerVisible(layer: string, visible: boolean)` | `LayerInfo \| null` | Shows or hides a layer. Returns that layer's `LayerInfo` after the call, or `null` for an unknown layer. The last visible layer cannot be hidden: then the result still has `visible: true`. Hidden layers fade out; layers they separated get dashed **bridge** lines; a hidden hero hands over to the nearest visible layer. Emits `layers` (and `hero` if the hero changed). |
| `focusLayer(layer: string \| null)` | `void` | With one layer: focuses it (frames it; `strata.focus` and the `focus` event carry its id), `null` releases. With several layers "which layer am I looking at" is the hero, so it is the same as `setHero(layer)`, and `null` returns to the hero's home: nothing is focused, no `focus` event (a `hero` event instead). See [design.md](design.md#clicking-a-layer). |
| `setSpread(s: number)` | `void` | Multiplier for the distance between layers (default 1). Read it back with `spread`. |

### Nodes and groups

| Method | Returns | Meaning |
|---|---|---|
| `select(id: string \| null)` | `void` | Selects a node by id (`null` clears; an unknown id clears too). A folded child selects its drawn ancestor. Takes the same path as a click: emits `select` with `source: 'api'`, and with `follow` on the node's layer becomes the hero (the camera reframes only if the user has not moved it). |
| `nodeDetails(id?)` | `NodeDetails \| null` | Reads the specified node or the selection without changing the view. Returns `NodeInfo` plus `color`, `attrs?`, `limited` (direct children kept folded by the expansion limit) and the projected `relations: NodeRelation[]`. Returns `null` for no selection, a missing or folded node, a pending layout or a takeover mode. |
| `searchNodes(query, { layer?, limit?, visibleOnly? }?)` | `NodeMatch[]` | Fuzzy panorama search by name, id, layer name, group or parent name. Exact and prefix matches rank first. The optional layer id restricts the scope; the default limit is 30. Empty queries return no matches. Includes hidden and folded nodes unless `visibleOnly: true`. Each result has `id`, `label`, `layer`, `layerName`, `groupName`, `parentLabel`, `color`, `hidden`, `folded` and `limited` (blocked by `childLimit`). |
| `focusNeighborhood(hops: 1 \| 2, filter?: ExplorationFilter)` | `NodeExploration \| null` | Frames the selection and all nodes reachable within the given distance, showing only matching edges. |
| `findPath(target?: string \| null, filter?: ExplorationFilter)` | `NodeExploration \| null` | Finds up to three routes and frames the first minimum-hop path. With the target omitted or `null`, the next node hit sets the destination while keeping the source selected. |
| `selectPath(index: number)` | `NodeExploration \| null` | Selects a cached route by zero-based index. Frames it in single-route mode and keeps the camera in comparison mode. Invalid indices return `null` without changing the view. |
| `comparePaths(enabled = true)` | `NodeExploration \| null` | Frames all candidates together. Pass `false` to return to the active route. Returns `null` without changing the view when no path is active or enabling with fewer than two routes. |
| `savePath()` | `PathBookmark \| null` | Returns a detached JSON bookmark, or `null` without an active path. Does not write to storage. |
| `restorePath(value: unknown)` | `NodeExploration \| null` | Validates the bookmark against the current data and restores layer visibility, expansion, endpoints, filters and comparison, then reframes. Invalid or stale bookmarks return `null` without changing the view. |
| `exportPathImage()` | `Promise<Blob \| null>` | Exports the route or comparison on its participating layers with filters, route colours and a step legend as a 2560 × 1440 PNG. Returns `null` without a route or usable image. |
| `clearExploration()` | `void` | Leaves local exploration, restores the camera and keeps the selection. |
| `locateNode(id)` | `(() => void) \| null` | Reveals the layer, expands the ancestors, makes the layer the hero without changing its home, selects the node and centres the camera. Returns a one-shot function to restore the selection, visibility, expansion, hero weights and camera. Unknown and limited nodes return `null`. Both methods are inactive during background layout or a takeover mode. |
| `expand(id: string, on = true)` | `void` | Expands (or with `false` collapses) one node. |
| `setExpanded(ids: Iterable<string>)` | `void` | Sets the full set of expanded nodes; everything else collapses. Top-level positions do not change. Emits `expanded` and `hover(null)`. |
| `highlightGroup(id: string \| null)` | `void` | Emphasizes one group: `"grouping/group"`, or a bare group id (looked up first in groupings chosen with `colorBy`, then in the groupings layers are coloured by, then in any). `null` clears. |
| `setColorBy(colorBy: Record<string, string>)` | `void` | Colours layers by another grouping (layer id → grouping id) without laying out again; replaces the previous map, `{}` returns every layer to its own grouping. Unknown ids are ignored. Plugins get `onChange('model')`; emits `colorBy` when the result changed. See [Colouring by another grouping](#colouring-by-another-grouping). |

Each `NodeRelation` has a `node` at the other end (including its `hidden` flag). `incoming` means the inspected node is the target. Within-layer edges (`kind: 'intra'`) and mappings (`'cross'`) carry a read-only projected `relation`. Parallel edges stay separate; rolled-up relations list their original ids in `members`. Containment (`'contain'`) runs from parent to child with `relation: null`. Follow a row with `strata.locateNode(row.node.id)`.

### Local exploration

Only the current projection participates. Hidden layers and synthetic bridges are excluded. Within-layer edges, mappings and containment each count as one hop. Both queries apply `ExplorationFilter` at every step and return the effective `filter`:

- `direction` defaults to `'both'`. Use `'outgoing'` to follow edges from source to target or `'incoming'` to walk against them. Containment points from parent to child. Directed neighbourhoods show only matching edges to the next ring.
- `types` lists allowed relation type ids. Any listed id matches; `null` matches untyped relations. Omit for all relations or pass an empty array for none. The independent `containment` flag defaults to true only when `types` is omitted.

`nodes` follows distance or active path order. The source has `distance` zero and `via: null`. Each subsequent `via` includes the edge `kind`, projected relation `id`, `type` and `label` when available, and `reversed` for steps against the original direction. A null `hops` denotes path discovery: null `target` means picking, while a target with empty `nodes` means disconnected under the current filter.

`paths` is in ascending hop order, ignoring weights and breaking ties by model edge order. Routes never revisit a node; different parallel edges count as different routes. The active `nodes` is `paths[pathIndex]`; `pathIndex` is -1 when no path is displayed. The shortest route is guaranteed when connected. To bound work on dense graphs, alternative search can stop early with `limited: true`, retaining the routes found.

```ts
const result = strata.findPath(targetId, { direction: 'outgoing', types: ['fk', 'maps-to'] })
if (result?.paths[1]) {
  strata.comparePaths()
  const active = strata.selectPath(1)
  const shared = active?.comparison?.sharedEdges
}
```

During comparison, `comparison: PathComparison` describes every candidate. Exclusive nodes and edges use `colors[i]`; those on at least two routes use `sharedColor`. The distinct `sharedNodes` count includes both endpoints. `sharedEdges` counts actual projected edges, not pairs of endpoints. For each `paths[i][j]`, the `node` and `edge` arrays in `steps[i][j]` list the route indices visiting that node and traversing that step's edge respectively. The source has an empty `edge` list. Only the active route carries step numbers. Filtering the same destination keeps comparison active when at least two routes remain. Outside comparison mode, `comparison` is `undefined`.

Queries return `null` for an unavailable endpoint, no visible selection, a pending layout or a takeover mode. Changing selection, expansion, layer visibility, data, camera shot or entering a takeover ends exploration. This temporary state is not part of `StrataView` and does not require the path replay plugin.

### Saving and sharing paths

Version 1 of `PathBookmark` contains `source`, `target`, `hidden`, `expanded`, `filter`, `paths` and `active`. Each step stores `[next node id, relation id or null, type or null, reversed]`. Single mode saves only the current route. Comparison saves every candidate; `active` is the zero-based index within the bookmark. Bookmarks omit node attributes, display labels and camera coordinates. Identifiers remain visible to link recipients.

`isPathBookmark(value)` checks structure only. Once the data is ready, `restorePath` queries the requested projection and matches actual nodes, relations and directions step by step. A single route must still be a candidate. Comparison requires the same set of candidates and retains their saved order and colour assignments. A missing layer or route never silently selects another route at the same index.

```ts
const saved = strata.savePath()
if (saved) {
  const json = JSON.stringify(saved)
  await strata.ready()
  const result = strata.restorePath(JSON.parse(json))
  if (result) await strata.exportPathImage()
}
```

An offscreen renderer uses the current theme and layout without page controls. The legend includes filters, hop counts, comparison colours and the active route's directed steps. For more than 12 nodes the step list elides the middle; the graph still frames the complete route. See [usePathLibrary](react.md#usepathlibrary) for browser storage, link copying and downloads.

### Free exploration and custom subgraphs

`startSubgraph(ids?)` starts with distinct root ids in the visible projection. Omit the argument to start from the displayed neighbourhood, path or union of compared paths, otherwise the panorama selection or an empty picker. Pass `[]` to start empty. The subgraph includes all projected relations between members, including cross-layer, containment and parallel edges, independent of path filters. Multi-selection does not replace the panorama's `selected` node.

~~~ts
strata.startSubgraph([firstId, secondId])
strata.editSubgraph('expand')
strata.editSubgraph({ select: [branchId] })
strata.editSubgraph('hide')
const saved = strata.saveSubgraph()
strata.clearExploration()
if (saved) strata.restoreSubgraph(saved)
~~~

`strata.subgraph` and the `subgraph` event expose the current `Subgraph`, or `null` after exit. `nodes` and `edgeCount` exclude the surrounding graph shown while picking. `editSubgraph(action)` returns the result or `null` without a session or for unavailable nodes.

| Action | Behaviour |
|---|---|
| `{ toggle: id }` / `{ select: ids }` | Clicks and taps toggle selection. Adding a non-member makes it a root, opening ancestors as needed. Select replaces the selection within the subgraph; an empty array clears it. Search with `visibleOnly: 'expandable'` to include reachable folded nodes but exclude hidden layers and nodes blocked by `childLimit`. |
| `'pick'` / `'isolate'` / `'fit'` | Pick from the full graph, isolate members or reframe the current scope. |
| `'layered'` / `'free'` | New subgraphs use the original layered positions and show only occupied plates. Switch to the independent plane for manual editing. Switching preserves coordinates and pins without changing the full graph. |
| `{ move: id, x, z }` | Move and pin a member on the independent plane. Mouse and single-touch drags preview changes and commit one edit on release. Dragging empty space controls the camera. |
| `{ pin: true, ids? }` / `{ pin: false, ids? }` | Pin or release nodes. Omit `ids` to apply to the current selection. |
| `{ groups: [{ name, note?, color, nodes }] }` | Replace all annotations in one undo step. Use `[]` to clear them. Hiding members prunes their groups and removes empty groups. |
| `'relayout'` | Arrange the induced graph on its own plane. Pins stay in place during rearrangement and expansion. Pruning keeps remaining coordinates. |
| `'expand'` | Add distinct neighbours one step along incoming or outgoing edges of selected nodes. New nodes become the selection. `nextCount` counts available additions. |
| `'hide'` | Hide selected nodes and branches cut off from all remaining roots within the subgraph. If all roots are removed, remaining nodes become roots. Hiding every member is disabled. Nodes in `excluded` stay out of further expansions until explicitly added. |
| `'reset'` / `'undo'` | Start empty or undo an edit (up to 20 steps). Check `canUndo` for availability. |

`Subgraph.groups` holds up to six non-empty, disjoint groups. Each `SubgraphGroup` has a unique name (up to 32 UTF-16 units), an optional note (up to 80), a distinct integer `color` index into `subgraphColors(strata.theme)` (0–5) and an array of member ids. Text must be non-empty, trimmed and single-line. Ungrouped members use the theme's neutral colour while annotations are present. This does not change the source data or the panorama.

`saveSubgraph()` returns a detached `SubgraphBookmark`, or `null` for an empty graph. Version 1 stores `nodes`, `roots`, `selected`, `excluded`, hidden layers (`hidden`), expanded parents (`expanded`), optional `groups` and `placement`, not attributes, camera or undo history. `placement.mode` is `free` or `layered`. Its `positions` array stores one plane coordinate pair `[x, z]` per member in `nodes` order (finite numbers, absolute value at most 10000); `pinned` stores fixed member ids. Bookmarks without `placement` open in layered mode.

`isSubgraphBookmark(value)` checks structure, coordinates and set constraints. `restoreSubgraph(value)` validates nodes and layers in the requested projection, then isolates the members and rebuilds their edges from current data. Invalid input returns `null` without changing the current exploration. Subgraphs are independent of path bookmarks and are not part of `StrataView`.

`await strata.exportSubgraphImage()` returns a 2560 × 1440 PNG `Blob`, or `null` without members. The default (`layout: 'layered'`) prints occupied layers in data order with names and counts, independently of the editing view. Projection and node spacing adapt to the page, so distances are not exact. Annotations appear below the graph. Selection rings, hover and the surrounding picker context are omitted.

`exportSubgraphImage(options?: SubgraphImageOptions)` accepts these optional settings. The demo previews the result before download.

| Option | Meaning |
| --- | --- |
| `layout` | `'layered'` (default) or `'free'` to scale committed plane coordinates uniformly. |
| `title` | Single-line title. Blank or omitted uses root labels. Long titles end with an ellipsis. |
| `showStats` | Defaults to `true`. Controls header totals for layers, nodes and edges, not individual layer captions. |
| `showLegend` | Defaults to `true`. Hide group names, counts and notes without changing group colours. |

These settings apply only to the image, not the live camera, layout, history or bookmark. The demo encodes the bookmark in a `#kg-subgraph=` fragment. Recipients need the same dataset but no local bookmarks. Links expose node and layer identifiers, group names and notes even when the image omits the legend. For URLs over 16,384 characters, choose My subgraphs → Export JSON. The file includes the same IDs, groups and notes plus the dataset and layer scope. Use Import JSON on the same dataset and layer count to resume editing. The import limit is 512 KiB. Import replaces the current view. Save separately to add a local bookmark.

### Camera

| Method | Returns | Meaning |
|---|---|---|
| `shot(name: ShotName, opts?: ShotOptions)` | `void` | Moves the camera. See [Shots](#shots). `opts.layer` is a layer id, used by `'layer'`. `opts.duration` is in seconds (default 1.3); `0` jumps. |
| `setInset(inset: Inset)` | `void` | Space in CSS pixels covered by panels on each side: `{ top?, right?, bottom?, left? }`, missing sides are 0 (`setInset({})` clears). Shots centre the picture in the remaining area. An axis where panels cover 60% or more is ignored. |

```ts
interface ShotOptions { layer?: string; duration?: number }
interface Inset { top?: number; right?: number; bottom?: number; left?: number }
```

### Language, theme and labels

| Method | Returns | Meaning |
|---|---|---|
| `setLocale(locale: Locale, messages?)` | `void` | Switches the language; with `messages`, also replaces the text overrides. Later issue messages, errors, tooltip nouns and React panels follow. Names given per language ([`LocalizedText`](data.md#names-in-several-languages)) are picked again and redrawn without a new layout; selection, expanded nodes and camera stay. Emits `locale`; when there are such names, also `layers`, then `hover` and `select` (source `'api'`) again for the hovered and selected node with the new names (not while a mode draws). The diff plugin re-compares in the new language unless it was given its own `locale`. Issues already returned are not rewritten. |
| `text(key: MessageKey, vars?)` | `string` | One text in the instance's language, with its overrides. |
| `setTheme(overrides: DeepPartial<Theme>)` | `void` | Replaces the theme. `overrides` apply on top of `DARK` (on top of `LIGHT` with `scheme: 'light'`), like the option (so `setTheme({})` returns to `DARK`). Rebuilds the clear colour, backdrop, plates, label atlas and node and line colours (group colours are re-taken from the new palette). Layout, selection, hidden layers, expanded nodes and camera do not change. Plugins get `onChange('theme')`; emits `theme`. |
| `setLabels(labels: LabelOptions)` | `void` | Replaces the label rules (`setLabels({})` returns to `auto` everywhere). Takes effect on the next frame; layout, selection and camera do not change. See [Labels](#labels). |

### View state

| Method | Returns | Meaning |
|---|---|---|
| `setView(view: Partial<StrataView>)` | `void` | Restores a view (read it with the `view` getter). Every field is optional; layers and nodes that no longer exist are skipped. Emits `hero` and `layers`. |

### Events and cleanup

| Method | Returns | Meaning |
|---|---|---|
| `on(event, cb, options?)` | `() => void` | Subscribes to a core event. Returns the unsubscribe function. `{ passive: true }` applies only to `tick`. |
| `dispose()` | `void` | Stops the loop, frees GPU resources, removes the canvas, drops the WebGL context, calls plugin dispose hooks and clears listeners. Safe to call more than once; afterwards every other method is a no-op. |

## `StrataView`

```ts
interface StrataView {
  heroMix: Record<string, number> // layer id → hero weight (as StrataOptions.heroMix / setHeroMix)
  follow: boolean
  hidden: string[]               // hidden layer ids
  expanded: string[]             // expanded node ids
  colorBy: Record<string, string> // layer id → grouping its colours come from (strata.colorBy)
  selected: string | null        // selected node id
  group: string | null           // emphasized group, "grouping/group"
  focus: string | null           // focused layer (single-layer case only)
  spread: number
  camera: { position: [number, number, number]; target: [number, number, number] }
  // plus one field per plugin that registered a view slot, e.g. `path?: string[] | null`
}
```

It is plain JSON. Store it, put it in a URL, restore it elsewhere:

```ts
const view = strata.view
localStorage.setItem('view', JSON.stringify(view))
// later
strata.setView(JSON.parse(localStorage.getItem('view')!))
// or just part of it
strata.setView({ hidden: ['onto'], selected: 'tbl:company' })
```

`setView` applies fields in this order: `follow`, `spread`, `expanded`, `colorBy`, `hidden`, `heroMix`, `focus`, `group`, plugin slots, `selected`, `camera`. If `camera` is missing and the user has not moved the camera, it reframes the overview.

Restoring `selected` emits `select` with `source: 'api'`, but does **not** follow the hero or move the camera: it restores state, it is not the user asking about a node.

The path plugin adds `path`, the diff plugin adds `diff` and the audit plugin adds `audit` (see [plugins.md](plugins.md)). Plugin keys must not clash with the core keys above.

## Events

Subscribe with `strata.on(name, cb)`; the callback receives the value in the second column.

For small nodes the minimum hit radius is 14 CSS pixels with a mouse and 22 with a finger. A direct hit wins (frontmost node first), then a tap on a visible label, then the nearest node edge within reach. Fading-out labels do not take taps. A drag, pinch or cancelled gesture does not select a node.

Subscribing to `overlap` opts into a chooser for multiple direct hits or a near tie between edges. A tap resolved by a label stays a single selection. Without a listener the first hit wins immediately. [NodeLens](react.md#nodelens) handles this in React.

| Event | Payload | Emitted when |
|---|---|---|
| `hover` | `HoverInfo \| null` | The pointer enters a node, moves over it, or leaves (`null`). Also `null` after expand/collapse and when a mode takes over. Only the pointer causes hovers, so there is no `source`. |
| `overlap` | `OverlapInfo \| null` | An ambiguous click awaits a choice; `null` closes the chooser. `pointer` is the original click; `candidates` are ordered nodes with `NodeInfo` fields, `color`, and canvas CSS pixel `x`, `y`, `radius`. Call `choose(id)` to complete the pointer selection or `choose(null)` to cancel. Stale choices are ignored. `preview(canvas, zoom = 3)` copies a label-free crop into a CSS-sized 2D canvas on the next frame. |
| `select` | `SelectInfo` | The selection changed: a click (pointer up without dragging; `source: 'pointer'`), or `select()`, `ctx.select()`, `setView({ selected })` (`source: 'api'`). `node` is `null` when the selection was cleared (empty space, clicking the selected node again, `select(null)`). For pointer selections `pointer.hit` tells the two clicks apart: the node under the pointer, `null` on empty space. |
| `explore` | `NodeExploration \| null` | A local exploration changed; `null` on exit. |
| `subgraph` | `Subgraph \| null` | Custom graph membership, selection, layout or scope changed; `null` on exit. |
| `tick` | `number` | Every rendered frame, with the engine clock in seconds. Subscriptions keep drawing by default. `strata.on('tick', cb, { passive: true })` observes draws without requesting them. |
| `focus` | `string \| null` | The focused layer changed (one layer only): `focusLayer()`, `setView({ focus })`, the top shot (focuses the layer, or clears focus before stacking), a mode taking over while a layer is focused (`null`). The payload is always the new `strata.focus`. |
| `hero` | `HeroInfo` | The hero, its weights or the follow flag change; after `setData` and `setView`. |
| `layers` | `LayerInfo[]` | Visibility changes; after `setData`, `setView`, and when a mode takes over or releases; after `setLocale` when layer names are given per language. |
| `expanded` | `string[]` | The set of expanded nodes changes (the new `strata.expanded`); after `setData`. |
| `contextlost` | `null` | The WebGL context was lost. The loop is paused. |
| `contextrestored` | `null` | The context is back; resources are re-uploaded and the loop resumes. |
| `locale` | `Locale` | `setLocale()` was called. |
| `theme` | `Theme` | `setTheme()` was called; the new full theme. |
| `layout` | `LayoutInfo` | `setData`'s layout started in a Web Worker (`pending: true`), or the new data is drawn (`pending: false`; sync layouts emit only this one, before `setData` returns). |
| `colorBy` | `Record<string, string>` | The grouping a layer is coloured by changed (`setColorBy`, `setView`); after `setData`. The new `strata.colorBy`. |

```ts
interface NodeInfo {
  id: string                 // node id
  label: string              // as drawn, in the current language (a diff mode may show a new name)
  type: string | null        // the node's type (entity, table, field…); null when the data gives none
  layer: string              // layer id
  layerName: string          // layer name, in the current language
  group: string | null       // group id, "grouping/group", in the grouping its layer is coloured by
  groupName: string | null   // group name, in the current language
  folds: number              // number of folded children; > 0 means it can be expanded
  childNoun: string | null   // what those children are called (NodeStyle.childNoun, in the current language)
  expanded: boolean
}
interface HoverInfo extends NodeInfo {
  pointer: { x: number; y: number }  // pointer position in CSS pixels, relative to the canvas
}
interface SelectInfo {
  node: NodeInfo | null      // the selected node; null = selection cleared
  source: 'pointer' | 'api'
  pointer: { x: number; y: number; hit: string | null } | null  // null for 'api'; hit: node under the pointer, null = empty space
}
```

Plugins have their own events on their own API (`path.on('step')`, `diff.on('enter' | 'exit')`, `audit.on('enter' | 'exit' | 'select')`).

## Shots

```ts
type ShotName = 'overview' | 'top' | 'layer'
```

| Call | Result |
|---|---|
| `shot('overview')` | Frames all visible layers. With a hero, the hero fills the view and the supporting layers show above or below it. |
| `shot('top')` | With several layers: the **stack** view. Layers are pressed together (spacing near zero) and seen from straight above, so matching relations overlap. Leaves the stack on the next other shot, `setHeroMix`, `setSpread` or hero change. With one layer: a top-down map of that layer. |
| `shot('layer', { layer: id })` | Frames one layer, by layer id. Unknown ids do nothing. |

The overview and top view reframe when resizing the canvas or changing `setInset` changes the available proportions. The top view fits the largest plate to the shorter available dimension. After a manual camera move, an explicit `setView({ camera })` or a plugin shot, resizing still centres the projection but does not choose a new camera position.

Framing a path or a single change belongs to the plugins (`path.shot(opts?)`, `diff.shot(hunkId, opts?)`, both with `{ duration? }`).

## Errors

`StrataError extends Error` and adds a stable `code`. The `message` follows the instance's `locale`.

| `code` | Thrown by |
|---|---|
| `webgl-unavailable` | `new Strata()` |
| `plugin-installed` | `use()` with a name already installed |
| `view-core-key` | a plugin's `ctx.registerView()` with a core key (`heroMix`, `follow`, …) |
| `view-key-taken` | a plugin's `ctx.registerView()` with a key another plugin registered |
| `locale-builtin` | `registerLocale('en' \| 'zh-CN', …)` |
| `audit-layers` | `auditMappings()` with unknown or equal layers, or data with fewer than two layers (`kgstrata/headless`; the message follows `opts.locale`) |

Data problems are not thrown; they are returned by `setData` / `validate` as `DataIssue` (see [data.md](data.md#validation)).

## Injecting a layout

```ts
type LayoutProvider = (data: Resolved, defaults: LayoutOptions) => StrataLayout | null | undefined
```

The engine asks `options.layout` whenever it lays out a graph: the collapsed normal view on `setData`, and the union of both versions in the diff plugin (`ctx.layoutOf`). Return a `StrataLayout` to use it, or `null` / `undefined` to let the engine compute it. `defaults` is what the engine would pass to `layoutStrata` (plate radius, `anchor`), so `layoutStrata(data, defaults)` reproduces the built-in result.

A returned layout must place every node of `data` on its own layer, with one finite positive radius per layer, valid group and block indexes and a valid anchor matching any explicit selection (see [cache checks](headless.md)). Otherwise `setData` returns a `layout-incomplete` warning (with the first missing node as `id`, if any) and the engine computes the layout itself. Expanded children are always added on top of the given layout with `placeChildren`; top-level positions do not move.

```ts
import { layoutFromJSON } from 'kgstrata/headless'

const cached = layoutFromJSON(await (await fetch('/layout.json')).json()) // written with layoutToJSON on the server
const strata = new Strata(host, { layout: () => cached })
strata.setData(data)
```

### Large graphs: layout in a Web Worker

The layout is the expensive part of `setData`: a few hundred milliseconds from about 300 nodes, seconds for ten thousand, during which the page does not respond. Opt in with `layoutWorker` (`true`: from 300 top-level nodes; a number: your own threshold) and `setData` computes it in a Web Worker instead. It is off by default because `setData` then returns before the data is drawn, which changes what the next line of your code sees:

- `setData` validates and normalizes on the main thread and returns the issues at once (`layout-incomplete` included: the injected layout is checked first).
- The previous picture stays (or nothing, the first time). When the layout is done the new data is drawn in one step: `hero`, `layers`, `expanded`, then `layout` with `pending: false`, then `ready()` resolves.
- **Await `ready()` before mode, path or camera calls** (`diff.show`, `audit.show`, `path.play`, `select`, `shot`, `focusLayer`…). Until then they act on the previous data, and a mode started meanwhile ends when the new data is drawn, like any mode on `setData`. `setView` is the exception: called while a layout is pending, it is kept and applied once the new data is drawn (several calls are merged, later fields win).
- A newer `setData` replaces a pending one (the worker is stopped). `dispose` stops it too, and `ready()` resolves.
- If the layout fails, the previous picture stays and `layout` comes with `pending: false` and `error`; `ready()` resolves (it never rejects).
- Without `Worker` (tests, server rendering), with an injected layout, below the threshold, and when the worker cannot load (blocked by a Content Security Policy, a bundler that left the file out) the layout runs on the main thread. The result is the same; `layoutInfo.worker` says which happened.

```ts
interface LayoutInfo {
  pending: boolean   // true while a worker computes; false once the new data is drawn
  worker: boolean    // the layout ran in a Web Worker
  nodes: number      // top-level nodes laid out, all layers together
  ms: number         // from setData until drawn; 0 while pending
  error?: string     // the layout failed; the previous picture stays
}

const strata = new Strata(host, { layoutWorker: true })
strata.setData(data)            // returns the issues at once
await strata.ready()            // the new data is drawn
strata.select('c:order')
```

The worker is `dist/layout/worker.js` (d3-force bundled in, no imports), referenced as `new Worker(new URL('../layout/worker.js', import.meta.url), { type: 'module' })`, which Vite, webpack 5, Rollup with `@web/rollup-plugin-import-meta-assets`, Parcel and Next.js pick up without configuration. See [Bundlers](getting-started.md#bundlers). Plugins that lay out a graph themselves (`ctx.layoutOf`, used by the diff plugin for the union of two versions) still do it on the main thread.

### Caching a layout

The layout is deterministic: same data, same positions. To skip it on every load, compute it once where blocking does not matter (a build step, a server), store it as JSON and inject it:

```ts
// build step (Node)
import { resolve, layoutStrata, layoutToJSON } from 'kgstrata/headless'
const { resolved } = resolve(data)
// the plate radius the engine uses: 26, grown with the largest layer's node count
const most = Math.max(...resolved.layers.map((l) => l.nodes.length))
const layout = layoutStrata(resolved, { radius: 26 * Math.max(1, Math.sqrt(most / 110)) })
writeFileSync('layout.json', JSON.stringify(layoutToJSON(layout)))

// browser
import { layoutFromJSON } from 'kgstrata/headless'
const cached = layoutFromJSON(await (await fetch('/layout.json')).json())
const strata = new Strata(host, { layout: () => cached })
strata.setData(data) // drawn at once, no layout computed
```

An injected layout is checked against the data (`checkLayout`). When the data has changed since (a node the cached layout does not place), `setData` returns a `layout-incomplete` warning and computes the layout itself (in the worker for large graphs when `layoutWorker` is on); regenerate the cache then. Pass `anchor` to `layoutStrata` if you set the `anchor` option.

## Other exports of `kgstrata`

Besides `Strata` the core entry exports the plugin contract (`Emitter`, `StrataPlugin`, `StrataContext`, `StrataOverlay`, `StrataMode`, `ModeHandle`, `FrameInfo`, `PlatePoint`, `StrataChange`, `StrataEvents`, `ViewSlot`, `Spotlight`), the types `HeroInfo`, `HoverInfo`, `NodeInfo`, `SelectInfo`, `SelectSource`, `LayerInfo`, `LayoutInfo`, `LayoutProvider`, `ShotName`, `ShotOptions`, `Inset`, `PointerPosition`, `StrataOptions`, `StrataView`, `FitOptions`, `LabelOptions`, `LabelMode`, `OverlapInfo`, `NodeMatch`, `NodeSearchOptions`, `NodeDetails`, `NodeRelation`, `NodeExploration`, `ExplorationNode`, `ExplorationFilter`, `PathComparison`, `PathBookmark`, `Subgraph`, `SubgraphBookmark`, `SubgraphEdit`, `SubgraphGroup`, `SubgraphImageOptions`, `SubgraphPlacement`, the functions `isPathBookmark`, `isSubgraphBookmark`, `subgraphColors`, and everything in [`kgstrata/headless`](headless.md).

It does not export the model, the styler, the renderer or the per-frame render types (`Looks`, `NodeLook`, `EdgeLook`, `BaseNode`, …). Those are in `kgstrata/internals`, for plugins that take over the frame, and are **not covered by semver** (see [plugins.md](plugins.md#kgstratainternals)).

## Ontology paths and physical joins

In the shop example, install `auditPlugin()` and use the same upper node IDs for computation and display. The plugin lights each first choice and its mapping bridges. Dashed relations indicate unreachable or unmapped steps. Unknown nodes or fewer than two nodes clear the selection.

```ts
import { auditPlugin } from 'kgstrata/audit'
import { compareOntologyPath } from 'kgstrata/headless'

const audit = strata.use(auditPlugin())
const nodes = ['c:customer', 'c:order', 'c:coupon']
const segments = compareOntologyPath(nodes, audit.show()!)
audit.select({ kind: 'path', nodes })
audit.select(null)
```
