<h1 align="center">kgstrata</h1>

<p align="center">A 3D graph library that aligns ontology concepts with the database tables beneath them.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/kgstrata"><img alt="npm" src="https://img.shields.io/npm/v/kgstrata?color=426789"></a>
  <a href="https://github.com/iiwish/kgstrata/blob/main/LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-426789"></a>
  <a href="https://github.com/iiwish/kgstrata/blob/main/docs/getting-started.md"><img alt="TypeScript" src="https://img.shields.io/badge/types-TypeScript-426789"></a>
</p>

<p align="center">
  <strong><a href="https://iiwish.github.io/kgstrata/?lang=en&amp;data=threekingdoms">Live Demo</a></strong> &nbsp;·&nbsp;
  <a href="#documentation">Documentation</a> &nbsp;·&nbsp;
  <a href="https://github.com/iiwish/kgstrata/blob/main/README.md">English</a> · <a href="https://github.com/iiwish/kgstrata/blob/main/README.zh-CN.md">简体中文</a>
</p>

<a href="https://iiwish.github.io/kgstrata/?lang=en&amp;data=threekingdoms">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/three-kingdoms-dark.webp">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/three-kingdoms-light.webp">
    <img src="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/three-kingdoms-dark.webp" width="100%" alt="Three Kingdoms battles, factions and people on three stacked discs, linked by participation and allegiance">
  </picture>
</a>

On a flat graph, business relationships, foreign keys and mappings compete for the same space. In kgstrata, read **across** a layer to follow a relationship and **down** to find the table that implements it.

The deterministic layout groups **1:1, 1:N, N:1 and N:N** mappings into correspondence blocks. Aligned mappings run side by side without crossing. Dashed lines reveal links between blocks.

## Which relationships have a join path?

In the [shop demo](https://iiwish.github.io/kgstrata/?lang=en&data=shop&layers=2), open **Audit → Compare ontology and joins**. Follow a customer from an order to a coupon and its promotion. Only the first step has a join.

<a href="https://iiwish.github.io/kgstrata/?lang=en&amp;data=shop&amp;layers=2">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/shop-audit-dark.webp">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/shop-audit-light.webp">
    <img src="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/shop-audit-dark.webp" width="100%" alt="Shop audit highlights the customer-to-order join and marks the missing route to Coupon with a dotted red arc">
  </picture>
</a>

| Ontology | Shortest foreign-key path | Audit result |
| --- | --- | --- |
| Customer → Order | `customers → orders` | `joined` |
| Order → Coupon | No join within three hops | `unreachable` |
| Coupon → Promotion | A mapping is missing | `unmapped` |

`kgstrata/audit` highlights joins and gaps on the graph and lists unaccounted foreign keys. For a report in Node or a Worker, pass an ordered list of concept IDs to `compareOntologyPath`. By default, each step returns up to three equally short join paths. The example below checks the first step using the quick start’s `data.ts`.

```ts
import { auditMappings, compareOntologyPath } from 'kgstrata/headless'
import { data } from './data'

const steps = compareOntologyPath(['customer', 'order'], auditMappings(data))
```

## From the full graph to a single path

In the [Trojan War](https://iiwish.github.io/kgstrata/?lang=en&data=troy) and [Three Kingdoms](https://iiwish.github.io/kgstrata/?lang=en&data=threekingdoms) demos, events sit above factions and people below them. Switch the main layer, let it follow the selection or blend layers by weight. Hide the middle layer to see dashed bridges across it.

- **Explore.** Search a node, expand one or two hops and compare routes by direction and relation type. Save a comparison or export it as a layered PNG.
- **Build a subgraph.** Prune branches, drag and pin nodes on a separate plane, then colour and annotate groups. The [layered export](docs/api.md#free-exploration-and-custom-subgraphs) produces a 2560 × 1440 PNG. The demo saves locally, shares links and reopens editable JSON on the same dataset and layer count.
- **Replay a path.** Use `kgstrata/path` to walk the ontology one step at a time, then follow a mapping down to the tables.
- **Compare versions.** `kgstrata/diff` uses [kgdiff](https://github.com/iiwish/kgdiff) to replay additions, removals, renames, merges and mapping changes. Open **Changes** to compare Homer with the film *Troy*, or the historical record with *Romance of the Three Kingdoms*.

## Quick start

### Start from SQL

Already have a schema? [examples/from-ddl](examples/from-ddl) reads a subset of `CREATE TABLE` with unquoted identifiers, inline `REFERENCES` and table-level `FOREIGN KEY` constraints. It builds tables, fields and joins without executing SQL. Add concepts and mappings in [data.ts](examples/from-ddl/src/data.ts), then inspect the Customer → Order → Payment path.

From the repository root

```sh
pnpm install
pnpm build
pnpm --dir examples/from-ddl dev
```

### Install in your app

```sh
pnpm add kgstrata three
pnpm add -D @types/three
```

Save this two-layer graph as `data.ts`. Both examples below use it.

```ts
import type { StrataData } from 'kgstrata'

export const data: StrataData = {
  version: 2,
  layers: [
    { id: 'onto', name: 'Ontology' },
    { id: 'table', name: 'Tables' },
  ],
  nodes: [
    { id: 'customer', layer: 'onto', label: 'Customer' },
    { id: 'order', layer: 'onto', label: 'Order' },
    { id: 'customers', layer: 'table', label: 'customers', type: 'table' },
    { id: 'orders', layer: 'table', label: 'orders', type: 'table' },
  ],
  relations: [
    { source: 'customer', target: 'order', type: 'places' },
    { source: 'orders', target: 'customers', type: 'fk' },
    { source: 'customer', target: 'customers', type: 'maps-to' },
    { source: 'order', target: 'orders', type: 'maps-to' },
  ],
}
```

<details open>
<summary><strong>Vanilla TypeScript</strong> · main.ts</summary>

Run this module after `document.body` exists. The canvas fills its host.

```ts
import { Strata } from 'kgstrata'
import { data } from './data'

const host = document.body.appendChild(document.createElement('div'))
host.style.height = '600px'
const strata = new Strata(host, { hero: 'onto', locale: 'en' })
const issues = strata.setData(data)
if (issues.length) console.warn(issues)
```

Call `strata.dispose()` when removing the graph.

</details>

<details>
<summary><strong>React 18 / 19</strong> · Graph.tsx</summary>

```sh
pnpm add react react-dom
```

```tsx
import { LayerList, StrataCanvas } from 'kgstrata/react'
import 'kgstrata/react/styles.css'
import { data } from './data'

export function Graph() {
  return (
    <StrataCanvas data={data} options={{ hero: 'onto', locale: 'en' }} style={{ height: 600 }}>
      <aside className="kgs-panel" style={{ position: 'absolute', left: 16, top: 16 }}>
        <LayerList />
      </aside>
    </StrataCanvas>
  )
}
```

</details>

<details>
<summary><strong>Data, layout and view state</strong></summary>

- List `layers` from top to bottom, then supply `nodes`, `relations` and optional `groupings`. A relation across layers is a mapping. `primary` and `weight` guide alignment. `nodeStyles` assigns shapes by `type`.
- Set a field’s `parent` to its table ID. Folded relations roll up to the table and their weights add up. Double-click to expand.
- `validate` and `setData` return issues with stable codes such as `dangling-relation`. With Worker layout enabled, `setData` returns immediately. Await `strata.ready()` for the new layout.
- Save `strata.view` as JSON or encode it in a URL. Restore it with `setView()`. Per-instance `setTheme` and `setLocale` switch colours and multilingual names without recomputing layout. English, Simplified Chinese, dark and light themes are built in.

</details>

## Entry points

`d3-force` is the only direct runtime dependency. Import each plugin separately. Only version comparison loads WebAssembly (three files, about 1.9 MB).

| Import | Purpose | Runtime peers |
| --- | --- | --- |
| `kgstrata` | `Strata`, plugin contract and headless exports | `three` |
| `kgstrata/headless` | Validate, resolve, lay out, audit and compute bridges in Node or Workers | None (no `three`) |
| `kgstrata/path` | `pathPlugin()` | `three` |
| `kgstrata/audit` | `auditPlugin()`, `compareOntologyPath` | `three` |
| `kgstrata/diff` | `diffPlugin()`, kgdiff adapter | `three`, `@kgdiff/*` |
| `kgstrata/react` | `<StrataCanvas>`, hooks, `<LayerList>`, `<HeroMixSlider>` | `three`, `react` |
| `kgstrata/react/path` | `<PathList>` | `three`, `react` |
| `kgstrata/react/audit` | `<AuditPanel>` | `three`, `react` |
| `kgstrata/react/diff` | `<DiffPanel>` | `three`, `react`, `@kgdiff/*` |
| `kgstrata/react/styles.css` | Optional panel styles | — |
| `kgstrata/internals` | Take-over plugin internals, outside semver guarantees | `three` |

For version comparison, install all three kgdiff peers (each `^0.12.3`).

```sh
pnpm add @kgdiff/core@^0.12.3 @kgdiff/scene@^0.12.3 @kgdiff/compute@^0.12.3
```

## Documentation

| Guide | Reference |
| --- | --- |
| [Getting started](docs/getting-started.md) · installation and bundlers | [API](docs/api.md) · options, events and camera |
| [Data contract](docs/data.md) · schema and validation | [Headless](docs/headless.md) · layout and mapping audits |
| [React](docs/react.md) · panels, hooks and SSR | [Plugins](docs/plugins.md) · built-ins and custom plugins |
| [Themes and languages](docs/theming-and-i18n.md) · colours and labels | [Design](docs/design.md) · alignment and composition |

### Compatibility

**v0.6.0** · APIs may change between minor releases. See the [changelog](CHANGELOG.md).

- **WebGL** · Without WebGL, `new Strata()` throws `StrataError` with code `webgl-unavailable`. `<StrataCanvas>` renders a fallback. Safari and Firefox remain untested.
- **Peers** · `three` and optional `@types/three` accept `>=0.154.0 <0.200.0`. Tested with three.js 0.154–0.187 and React 18.3 and 19. Shaders fail on 0.153.
- **TypeScript** · Declarations checked with TypeScript 5.2 / 5.6 / 7.0 × `@types/three` 0.160 / 0.170 / 0.187 (`skipLibCheck: false`).
- **Bundlers** · The vanilla example’s main bundle weighs about 796 kB including three.js (221 kB gzipped). Diff works out of the box with Vite 8, webpack 5 and Next.js 16. See [configuration](docs/getting-started.md#bundlers) for Vite 6 dev, Rollup, esbuild and Parcel 2.

### Run the demo locally

Clone the repository and run `pnpm install && pnpm dev` at the root. Open `http://localhost:5207` and try `?layers=2`, `?data=shop&layers=4` (dashboards and metrics), `?stress=3000`, `?lang=en`, `?lang=zh` or `?theme=light`. The hosted demo builds from `main`.

[Examples](examples) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)
