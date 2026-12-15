# kgstrata design

[简体中文](design.zh-CN.md)

This page records the design rules behind kgstrata: what it is meant to answer, how layers are aligned, the data contract decisions, the core/plugin split, composition, proportions, hidden layers and the visual rules. Read it before changing how things look.

> Two graphs and a mapping: the ontology layer and the physical layer are each a graph, and between them is where each concept lands in the tables. Each graph gets a plane; the mapping runs in the third direction.

## The three questions

1. **Do they line up?** Which tables each concept lands on, which concepts land nowhere, which tables nobody claims.
2. **Is the structure consistent?** Can a relation in the ontology be walked in the physical layer? Does a foreign key in the physical layer have a matching relation in the ontology?
3. **How do I follow it?** Which join path corresponds to a path in the ontology; which concepts are affected when a table changes.

Aligned layers show where concepts land. Mapping audits check which ontology relations can be followed through joins. Search, neighbourhoods and filtered path comparisons let users trace connections and build annotated subgraphs without changing the original layout.

## Core idea: vertical alignment

The two layers are not laid out independently. The ontology (the anchor layer, force-directed with one sector per domain) is placed first; each table lands below the concepts it maps to. Mappings are many-to-many, so the unit of alignment is a **correspondence block**:

- Each concept picks its heaviest mapping as primary (ties: the one whose other end has fewer mappings, then by id). Tables not picked yet pick one each.
- Nodes joined by primary mappings form a block. A one-to-one table sits right below its concept; one-to-many tables spread around that point; a many-to-one table sits below the centre of its concepts.
- Tables without mappings go to the outer ring, towards their foreign-key neighbours. Concepts without mappings stay where they are (their position in the ontology is information) with no line below.
- Foreign keys between tables do not influence positions. That way a relation in the ontology and the foreign key that implements it end up on top of each other and can be compared in the stack view.

Mapping lines come in three kinds: primary (nearly vertical), other mappings inside a block, and mappings between blocks (fine dashes).

## Data contract

The input is four flat lists: layers, nodes, relations, groupings (`StrataData` in `types.ts`, version 2). Decisions:

- **One kind of relation.** Whether it is inside a layer or across layers depends on where its ends are. Every relation has an id, so it can be selected, annotated, compared, and later carry a gap status.
- **`parent` means containment.** Children are folded into their parent by default; relations on a child roll up to the nearest drawn ancestor, merged by type with weights added. "Mapping weight = number of fields that line up" does not have to be filled in by hand: write the field-level mappings and it follows.
- **Normalizing and rolling up are two steps** (`resolve.ts`). `normalize` only checks and fills defaults and drops nothing: fields and field-level relations stay. `project(data, expanded)` produces the graph to draw. Expanding and collapsing just call `project` with a different set; the layout is computed for the fully collapsed graph and expanded children are added next to their parents (`placeChildren`), so expanding never reshuffles the picture.
- **Expanded children are a card, not a ring.** What people do with an expanded table: find a field by name, see which fields carry mappings and foreign keys, compare neighbouring tables. A ring grew with the number of fields (radius ~ n/2π: 24 world units at 150 fields, on a plate of 30) and swallowed the neighbours; mapped and plain fields looked the same and were mixed. The card keeps names in rows, puts mapped fields first grouped by what they map to (coloured like it), then foreign keys, then the rest in data order. Within a section rows keep data order; the card's shape (rows per column, kept near square) follows the number of children, so adding fields can re-flow the columns and change the side the card is on. It goes on the side with the fewest top-level nodes, chosen against top-level nodes only, so a card never depends on which other nodes are expanded; a card inside a card is also pushed clear of its ancestors' cards. Plain fields beyond `childLimit` (40) stay folded and the parent says how many (`+110`): a wide raw table should not cover the layer, and those fields carry nothing to look at.
- **Semantics and presentation are separate.** Nodes carry a `type`; shape and monospace come from `nodeStyles` per type. Group colours are optional overrides; by default they come from the theme palette. Comparison-only facts ("what absorbed what") are not stored on nodes; they are a parameter of `diff.show`.
- **Groupings have dimensions**, and each layer uses its own. Sectors are only assigned to the groups of the anchor layer's dimension.
- **Every layer is a graph.** Earlier versions had tree, drop-point and outer-ring layouts. The core problem did not need them and they were removed; containment is expressed with `parent` everywhere.
- **Check before use** (`resolve.ts`). `validate` lists problems, `normalize` drops unusable items. Layout, styling and comparison only consume the output of `project` (`Resolved`), where every reference is valid and every relation has an id.
- **The public API speaks ids, not indexes, without exceptions:** shots, hover and select payloads (layer and group ids, with names alongside), diff hunks. Indexes stay inside the plugin-author context (`StrataContext`) and `kgstrata/internals`. Programmatic and pointer selection take the same path (`select` event with a `source`). The view state (hero weights, hidden layers, expanded nodes, selection, emphasized group, focused layer, spacing, camera, plus slots registered by plugins such as the path) is read and restored as a whole with `view` / `setView`.
- **Extra lines in each frame's `Looks` have their own lists.** `edges` matches the base edges one to one; bridges, path segments and kgdiff marks live in `extra.bridges` / `extra.path` / `extra.marks` instead of depending on positions in one array.

### What goes to kgdiff

`diff/adapter.ts` translates `Resolved` into a kgdiff graph. The rule: lose nothing, and do not borrow another field's meaning.

- A node's `type` is its own type; its layer and group are attributes (`strata.layer` / `strata.group`).
- Relations carry their id (identity is by id) and attributes; the weight goes into `strata.weight`. A changed mapping weight or changed filter both count as changes.
- Children folded into a node are recorded as the attribute `strata.folds`. While collapsed, adding or removing a field shows up as "this table's attributes changed" and "the rolled-up mapping weight changed"; expanded, you see the fields themselves.
- Containment is a hierarchy edge with predicate `strata:parent`. Everything kgstrata adds is prefixed with `strata`, so it cannot clash with your relation types or attributes.

Things that need changes on the kgdiff side before they can go: the layout result is assembled by hand (`as unknown as LayoutResult`); merge arrows and removed-edge ghosts only have plane coordinates, so their layer height is borrowed from the nearest node, and since vertically aligned nodes share plane coordinates it can pick the wrong layer; colours are CSS strings that have to be parsed.

## Core and plugins

The core `Strata` only draws a layered graph: data (normalize / project), layout, model, hero and supporting layers, hidden layers and bridges, expanding nodes, hover and selection, emphasized group, focused layer, camera, the frame loop, events and view state. Path replay and version comparison are plugins (`strata.use(plugin)`); the core does not know about them. This keeps kgdiff and its WebAssembly away from people who only want the 3D view.

**Plugin contract** (`plugin.ts`): a plugin is `{ name, install(ctx): Api }`, and `use()` returns `Api` unchanged. `ctx` is the full list of what the core shares; private state stays private:

- read: the normal model, the current model, who has taken over, renderer, time, reduced motion, hidden layers, expanded nodes, id → index;
- use the core's rules: normalize with the instance options (`normalize`), lay out with them (`layoutOf`);
- change: take over (`takeOver`) and release (`release`), rebuild the normal view for the current expanded set (`rebuild`), follow (`followTo(layerId)`, optionally with a "reframe if the hero changed" callback), release focus, select, frame nodes (`fit(nodeIds)`) or points on the plates (`fitPoints`);
- hooks: overlays (`overlay`), every frame (`onFrame`), state changes (`onChange`: new data, normal view rebuilt, hidden layers changed, a mode took over), expand (`onExpand`: return true to handle it), dispose, view state slots (`registerView`), core events.

**Overlays and modes.** An overlay adds to the normal view. Path replay gives the styler a sequence of nodes to emphasize (`Spotlight`; the styler dims the rest, which has to be combined in order with focus and hero dimming, so it happens in the styler), then writes step numbers, `extra.path` segments and ripples into `Looks` itself. A mode takes over what is drawn. Version comparison swaps in the union of both versions as the base and gets `Looks` from kgdiff; its "quiet background" rule (unchanged nodes lose their labels, unchanged edges dim) is applied in the same step. At most one mode is active at a time; when it takes over, hero weights are carried over by layer id and hidden layers stay hidden. Expanding a node during a comparison is handled by the plugin, which compares again.

**One pipeline per frame** (`pipeline.ts`): ① base style (the core styler, or the active mode) → ② overlays (only without a mode) → ③ core post-processing (hidden layers fade out, for the normal view and modes alike). Each writer owns its part: the styler does not know about paths, the core does not know about kgdiff's quiet rule.

**View state and camera.** `view` / `setView` cover the core fields; a plugin registers its own slot with `registerView` and it is saved and restored together (the path plugin registers `path`; without the plugin the field does not exist; its type is added to `StrataView` with `declare module`). The core camera shots are `overview` / `top` / `layer`; framing a path or a change belongs to the plugins via `ctx.fit`. Inside the core, `Strata` only orchestrates; each concern is its own module under `src/engine/` (see [Modules](#modules)), and the parts that need no WebGL (the hero state machine, the restore order of `setView`, which points each shot frames, the proportions with hidden layers) are pure and tested on their own. Events follow the same rule: core events are fixed, plugin events live on the plugin API.

## Language, theme and per-instance state

- **Every human-readable string goes through the message table** (`locale.ts`): validation messages, errors, display labels given to kgdiff ("related to", "part of"). Machine-readable things stay out: issue and error `code`s, predicates (`strata:parent`). The default is English; `StrataOptions.locale` / `validate(data, { locale })` switch it; the comparison plugin follows the core unless told otherwise. The table is plain data with no three.js, so the headless entry uses it too.
- **Themes are per instance** (`theme.ts`): `DARK` is the frozen default and `createTheme(overrides)` returns a new object every time. The theme travels down from the engine: model (dot grid colour), styler, every part of the renderer (background, plates, label fonts and outlines), path, comparison (kgdiff's colour scheme). Pure functions take it from options: `normalize` defaults to `DARK.palette`. Every field has an effect at any time: `fog.near` / `fog.far` are distances behind the camera target, applied every frame; giving only `background` derives the `backdrop` gradient from it, so "another background colour" is one line. `<StrataCanvas>` writes the panel colours that differ from `DARK` as `--kgs-*` variables on its container, so panels follow `setTheme`.
- **No mutable module-level state.** Fog uniforms belong to one renderer, and materials reference their own copy. What remains at module level is pure caches (hex → RGB, kgdiff colour parsing) and constant tables.
- **Context loss**: the loop stops and `contextlost` is emitted; when the context comes back three.js rebuilds GL state and re-uploads resources on demand, the renderer restores what three.js does not handle (clear colour, size and post-processing targets, canvas textures), the loop resumes and `contextrestored` is emitted.

## Composition: one hero, one supporting layer

The two graphs matter equally, but they are not shown as equals at the same time. Two plates of the same size split the picture in half: no focal point, twice the information, no hierarchy. That is why earlier versions never looked right however the styling was tuned.

- **The hero layer fills the view** at full size and brightness, with all its labels. By default it is the ontology.
- **Other layers support it**: the layer next to the hero is drawn at 0.56 of the hero's size, one step darker, with only the main labels; layers further away are smaller and darker. With the ontology as hero, the tables show below it; with the tables as hero, the ontology sits smaller above.
- **Which layer is the hero is a parameter**: `new Strata(host, { hero: 'layer id' })`; at runtime `setHero('layer id')` and the `hero` event. Positions and correspondences do not change, only sizes. The size of the next layer is a parameter too (`secondaryScale`, default 0.56); further layers follow the rules below.
- **The hero is continuous**: each layer has a hero weight 0..1 (`setHeroMix({ layerId: weight })`). 1 is full size and brightness, 0 is a supporting layer; size, brightness and number of labels follow the weight. `setHero` sets one layer to 1 and the rest to 0. The heaviest layer is the hero. Two layers at 0.5 are the same size; that is a state you can stop in during a transition, but not the recommended default, since it is the composition without a focal point. Whether to give users a slider is up to the integrator; the demo's slider is only a demonstration.
- **The hero can follow what you ask about** (`follow`, off by default): selecting a node, a path reaching a layer, or looking at a change makes that layer the hero. Only selection counts, not hover; switching on hover would flicker. After the user has moved the camera, a hero change only resizes and does not take the camera away; during path replay the camera belongs to the replay, and it reframes the whole path when the hero changes.
- Once the supporting layer is smaller, mapping lines are no longer vertical but form a cone. The alignment property still holds: matching mapping lines do not cross; crossing ones are the mismatches.
- The **stack** view makes all layers the same size, presses them together and looks from straight above.

### Clicking a layer

"Show me this layer" has one meaning per situation, and the event and the view state always agree:

- **Several layers: clicking a layer makes it the hero.** The hero already is "the layer you are looking at": it fills the view and the others step back. A separate "focused layer" on top of that would be a second, competing answer to the same question (in 0.1 `focusLayer` set the hero but emitted `focus` with a value that `strata.focus` did not have). So with several layers `focusLayer(id)` is the same as `setHero(id)`, `focusLayer(null)` returns to the hero's home, nothing is focused, `strata.focus` stays `null`, and only `hero` is emitted.
- **One layer: there is no hero**, so `focusLayer` keeps its own meaning: frame that layer; `focus` and `strata.focus` carry its id.

The hero setters return what actually applied (`setHero` and `setHeroMix` return `HeroInfo`, `setLayerVisible` the layer's `LayerInfo`), because the engine adjusts requests: hidden layers get weight 0, the last visible layer cannot be hidden, an all-zero mix is ignored. Returning the result is clearer than ignoring silently.

## Proportions with several layers

There is no limit on the number of layers. Whatever the count, three rules set the proportions (`stage.ts`, pure, tested):

**1. Further from the hero is smaller and darker.** The hero is full size. The next layer is 0.56 of the hero, each further layer ×0.72 (0.40, 0.29, …, at least 0.24). Brightness likewise: 0.5, then ×0.8 per layer. The stack narrows towards both ends like a tower in perspective, and the hierarchy is obvious.

Sizes are **relative to the hero**, not to each layer itself. Layers differ in size (ten metrics make a smaller plate than thirty concepts). If each shrank its own plate to 0.56, a big layer in a supporting role could look as big as a small hero, and the hierarchy would be lost. So a supporting layer is drawn at the hero's radius × its factor; a layer that is small to begin with is not enlarged.

**2. Neighbouring layers overlap a little on screen.** The gap is not fixed; it follows the sum of the two scaled radii. Big layers are far apart, small ones close together. Supporting layers do not cover each other, and a stack of small layers does not get long.

**3. The stack has an aspect budget (at least 1.45 wide : 1 high).** When it fits, neighbours overlap less; when it does not, supporting layers tuck further behind the hero, down to a limit. The hero keeps most of the width of the view instead of the camera pulling far back to fit every layer.

| Layers (hero position) | Drawn sizes (hero = 1) | Tightness |
|---|---|---|
| 2 (top) | 1 / 0.56 | 0.84, loose |
| 3 (middle) | 0.56 / 1 / 0.56 | 0.63 |
| 3 (top) | 1 / 0.56 / 0.40 | 0.58 |
| 4 (third) | 0.40 / 0.56 / 1 / 0.56 | 0.5, at the limit |

When the weights change continuously (`setHeroMix`), each layer's size and brightness are interpolated between "supporting" and "full" by its weight, and the gaps are recomputed.

The overview (`CameraRig.frame`) fits the full projected rim of each visible plate. One pass over their target heights and radii gives the distance and target height that satisfy the four edges of the available view. The orbit target sits on the shared axis, so rotating keeps the plates in frame. The top view uses the shorter available dimension. Changing panel insets alone updates the projection without resizing the WebGL drawing buffer.

**The layout anchor and the hero are different things.** The anchor is the graph the others are aligned to: by default the one with the most mappings to other graphs (with metrics / ontology / tables, the ontology), or set with `anchor`. If no hero is given, the hero is the anchor. Nodes in a middle layer belong to a block above and a block below; pointing at one shows both.

## Hidden layers

Layers can be hidden (`setLayerVisible`, the `hidden` option). A layer is either shown or hidden; there is no third state.

- **Positions do not move.** There is no re-layout; the remaining layers stay where they are.
- **Proportions are recomputed.** Hidden layers take no space and do not count when measuring distance from the hero. Hiding layers loosens a crowded stack.
- **Relations pass through** (`bridge.ts`). The layer's own relations and its mappings to neighbours are not drawn; between the two layers it separated, the two halves of each mapping are joined into a dashed line. Hide the ontology and each metric connects straight to the tables it finally lands on, weighted by the number of concepts on the way. Only cross-layer mappings are chained, never relations inside the hidden layer; chains only go downward and never come back to the same layer; several hidden layers in a row chain too. A node that reaches nothing below gets no bridge, so hiding the middle layer is an end-to-end gap check.
- **The hero steps aside.** A hidden hero hands over to the nearest visible layer. The last visible layer cannot be hidden.
- **Paths skip.** A path through a hidden layer skips those steps and draws a dashed segment across the gap.
- **Changes cannot be hidden silently.** While comparing versions no bridges are drawn (kgdiff owns the lines there); the number of changes in a hidden layer is shown by the UI (the demo puts it in the layer list).

## Visual rules

The visuals are checked against a reference image (a panorama screenshot of the prototype). Every change is compared side by side with it instead of being derived from rules. Everything in the reference sits in the middle: there is light, but small and faint; there is a ground, but in one colour; there is atmosphere, but at low amplitude. The detours were all extremes: adding every kind of glow was light pollution; removing all of it gave a wireframe; making all colours saturated and then all grey were both wrong.

| Element | How it is drawn |
|---|---|
| Ground | Concentric rings of dots over a faint wash of domain colours. Dark mode uses brighter dots on the two outer rings to define the edge. Light mode uses a translucent plate with a fine rim and soft, round dots |
| Nodes | A softly glowing bead: saturated domain colour, slightly brighter core, a small faint halo. Smaller than you would expect; the picture needs empty space |
| Relations in a layer | Thin arcs, taking each end node's colour and blending in the middle. Longer arcs rise higher, up to a limit |
| Mapping lines | Hairline straight lines, one step thinner and fainter than in-layer arcs |
| Labels | Clean white text, regular weight, larger near the camera. Small layers show every name; in large ones the long tail shows on hover. Configurable (`labels`) |
| Background | Slightly brighter dark blue in the middle, darker towards the edges |

What to keep:

- **Empty space.** Small nodes and few labels let the lines breathe. A node is drawn at only about seventy percent of its layout radius.
- **Colour in areas.** Each domain occupies an area of the plate, so colour reads as a region rather than scattered dots; the dot grid and wash only echo the domain colour slightly.
- **Dot grid weight depends on on-screen density.** The same grid is ground when the plate fills the view and a blob when the plate is half the size. So the supporting layer's dots are smaller and darker.
- **Bloom belongs to answers.** At rest nothing exceeds brightness 1 (the bloom threshold). A hovered node gets a ring and a slightly brighter halo; its neighbours and the nodes in its correspondence block show up with it; everything else, dot grid included, steps back.
- **Mapping lines must stay thin.** They are long and numerous; slightly thicker and they become a fence.
- **No extra shapes for correspondence blocks.** Cone-shaped light beams were tried and were redundant. The block type is visible from the shape of the mapping lines.
- **Check visuals at real pixel size.** Line widths and brightness cannot be judged on a scaled-down screenshot.

## Other

- Both layers use the same drawing style and differ only in shape: concepts are round, relation concepts are diamonds, tables are dark plates with a bright edge.
- While comparing versions, colour = kgdiff's five change families, and the base turns grey. Hollow shapes are used only for "absent in this version".
- Text laid flat on the plates only shows when looking from above.
- Motion only explains: comets show direction, ripples show "something changed here". `prefers-reduced-motion` is respected.

## Next

1. Paths side by side: the ontology path on top, the matching join path below, connected by mapping lines.

## React wrapper

`kgstrata/react` only connects the engine to React: `<StrataCanvas>` creates and disposes in an effect (each strict-mode mount gets its own instance), calls `setData` only when the `data` reference changes, and passes changes of the options that have a setter (`locale`, `messages`, `theme`, `labels`, `colorBy`, compared by content) to those setters; `useStrataState` turns `layers`, `hero`, `expanded` and the focused layer into React state with `useSyncExternalStore`, keeping the same reference when nothing changed. Panels output only `kgs-` prefixed markup; their look is in the optional `styles.css`, their position is up to you. The boundaries hold: `react/index`, `react/path` and `react/audit` do not import kgdiff; `react/diff` gets it through `kgstrata/diff`.

## Modules

On the first large graph (at least 300 top-level nodes), the renderer submits shader compilation before synchronous layout or during the first visible frame while the Worker is busy. It uses the scene's offscreen target and the labels' screen target without drawing, polling for completion or delaying `ready()` for the GPU. Dark themes also prepare bloom. Compatible blur levels share one program with per-level offsets, weights and sample counts; other versions of three.js use their native blur materials.

The primary layer uses d3-force. At 192 nodes and above, repulsion and collision reuse one quadtree workspace per simulation. Repulsion indexes positions; collision rebuilds the tree for predicted positions. The traversal and random source match d3-force. If subdivision reaches the depth limit, that force runs through d3-force for the tick.

The frame loop coalesces invalidations into a single animation frame. With no rotation, visible flow, transitions or continuous subscribers it sleeps, including while waiting for the first Worker result after prewarming. The host size, pixel ratio and orbit controls are observed independently. A timer handles the idle rotation delay. The first frame back uses a 16 ms step.

The renderer draws visible nodes as indexed quads. It compares the float32 values in each visible slot, including in-place style changes. Edits separated by up to 512 bytes share an upload. Above eight ranges per attribute it merges the closest pair. Older three.js versions with one update range get the enclosing interval. Camera movement alone does not change node or edge data.

WebGL 2 groups 32 edges per instance at 512 edges and switches back below 384. Endpoint and style data use separate float textures. Sparse changes use one interval per affected row. With three.js r187+, identical column intervals in consecutive rows share a single upload rectangle. Dense or heavily fragmented changes, allocation and context restoration use full uploads. Smaller sets and devices without sufficient texture capacity use per-edge instance attributes. Straight-only draws use the endpoints; curves use 24 segments.

The label atlas grows in height on demand. With WebGL 2 and three.js r187+, new labels on an existing atlas share one upload rectangle per frame. Growth, reset, context restoration and older renderers use a full upload. Moving or recolouring a cached label does not redraw its glyphs.

| Module | Input → output |
|---|---|
| `resolve.ts` | `StrataData` → `Normalized` (nothing dropped) → `Resolved` (folded and rolled up for an expanded set) |
| `layout/*` | `Resolved` → `StrataLayout` (positions, blocks, mapping classes; deterministic): `strata.ts` the whole graph, `primary.ts` the anchor layer's force layout, `aligned.ts` the other layers, `ring.ts` the outer ring, `importance.ts`, `children.ts` (`placeChildren`), `union.ts` (`unionData`). `worker.ts` runs `layoutStrata` in a Web Worker; `background.ts` is the engine's side of it |
| `styler.ts` | data + layout + interaction state + spotlight → `Looks` (rest, hover, focus, emphasis) |
| `pipeline.ts` | Per-frame pipeline: ① base style → ② overlays → ③ hidden-layer fade |
| `plugin.ts` | Plugin contract (`StrataPlugin`, `StrataContext`, `StrataOverlay`, `StrataMode`), events, view slots |
| `renderer/*` | `BaseNode[]` / `BaseEdge[]` + `Looks` → pixels (three.js, indexed geometry and instancing) |
| `engine/index.ts` | Core `Strata`: orchestration only; public methods delegate to the modules below |
| `engine/hero.ts` | Hero state machine (pure): layer ids + hidden set + action → weights, hero, home |
| `engine/hero-actions.ts` | Hero actions: the state machine wired to layout, camera and the `hero` event |
| `engine/layers.ts` | Hidden layers (by id, presence fade), proportions with hidden layers, when bridges are computed |
| `engine/expansion.ts` | Data → model: normalized data, collapsed graph and layout cached; expanded set; model rebuilds |
| `engine/shots.ts` | Camera shots: which points each shot frames (pure), and handing them to the camera rig |
| `engine/pointer.ts` | Pointer: hover, click, double-click → node index; node info for events |
| `engine/view.ts` | View state: `view` assembly, `setView` restore order |
| `engine/plugins.ts` | Plugin host: `use`, the `ctx`, take-over and release, overlays, the per-frame pipeline |
| `engine/loop.ts` | The frame loop and WebGL context loss |
| `engine/core.ts`, `engine/types.ts` | Shared internal state of the modules; the public types (`StrataOptions`, `StrataView`, event payloads) |
| `path/` | Path replay plugin: steps → spotlight; numbers, segments and ripples painted after styling |
| `diff/` | Comparison plugin: two `Resolved` + layout → kgdiff scene; per frame → `Looks` (the only place that imports `@kgdiff/*`) |
| `audit/` | Mapping audit: `auditMappings` (plain computation, in headless) and the audit plugin: collapsed model, gaps in the gap colour, the selected item lit on both layers |

Entry points: `index.ts` (core, without kgdiff or the plugins), `path/index.ts`, `diff/index.ts`, `audit/index.ts`, `headless.ts` (no three.js, no kgdiff), and for React `react/index.ts`, `react/path.tsx`, `react/diff.tsx`, `react/audit.tsx`. The contract is in `src/types.ts`. The engine does not depend on React; `demo/` is the demo page.
