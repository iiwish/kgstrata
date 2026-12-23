<h1 align="center">kgstrata</h1>

<p align="center">三维知识图谱库，将物理表排在对应的本体概念下方。</p>

<p align="center">
  <a href="https://www.npmjs.com/package/kgstrata"><img alt="npm" src="https://img.shields.io/npm/v/kgstrata?color=426789"></a>
  <a href="https://github.com/iiwish/kgstrata/blob/main/LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-426789"></a>
  <a href="https://github.com/iiwish/kgstrata/blob/main/docs/getting-started.zh-CN.md"><img alt="TypeScript" src="https://img.shields.io/badge/types-TypeScript-426789"></a>
</p>

<p align="center">
  <strong><a href="https://iiwish.github.io/kgstrata/?lang=zh&amp;data=threekingdoms">在线演示</a></strong> &nbsp;·&nbsp;
  <a href="#文档">文档</a> &nbsp;·&nbsp;
  <a href="https://github.com/iiwish/kgstrata/blob/main/README.md">English</a> · <a href="https://github.com/iiwish/kgstrata/blob/main/README.zh-CN.md">简体中文</a>
</p>

<a href="https://iiwish.github.io/kgstrata/?lang=zh&amp;data=threekingdoms">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/three-kingdoms-dark.zh-CN.webp">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/three-kingdoms-light.zh-CN.webp">
    <img src="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/three-kingdoms-dark.zh-CN.webp" width="100%" alt="三国战役、势力与人物分布在三层圆盘上，跨层连线显示各方参战与人物归属">
  </picture>
</a>

在一张平面图里，业务关系、外键和映射线挤在一起。用 kgstrata 看图，**横向**读业务关系或外键，**纵向**看概念落在哪些表上。

布局按 **1:1、1:N、N:1、N:N** 映射划分对应块，相同输入得到相同布局。上下对齐的映射互不交叉，跨块映射用虚线标出。

## 本体上的路径，能用外键走通吗？

打开[商城演示](https://iiwish.github.io/kgstrata/?lang=zh&data=shop&layers=2)，选择**审计 → 本体路径 ↔ 物理连接**。从顾客查到订单，再追溯优惠券和促销活动，只有第一段能沿外键走通。

<a href="https://iiwish.github.io/kgstrata/?lang=zh&amp;data=shop&amp;layers=2">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/shop-audit-dark.zh-CN.webp">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/shop-audit-light.zh-CN.webp">
    <img src="https://raw.githubusercontent.com/iiwish/kgstrata/main/docs/images/shop-audit-dark.zh-CN.webp" width="100%" alt="商城审计高亮顾客与订单之间的外键路径，红色虚线标出订单到优惠券的缺口">
  </picture>
</a>

| 本体关系 | 最短外键路径 | 审计结果 |
| --- | --- | --- |
| 顾客 → 订单 | `customers → orders` | `joined` |
| 订单 → 优惠券 | 三跳内没有可用的外键路径 | `unreachable` |
| 优惠券 → 促销 | 缺少映射 | `unmapped` |

用 `kgstrata/audit` 在图上标出连接与缺口，找出本体未覆盖的外键。在 Node 或 Worker 中，把概念 ID 按顺序传给 `compareOntologyPath`，就能逐段查看最短外键路径，每段默认最多返回 3 条并列最短路径。下面用快速上手中的 `data.ts` 检查第一段。

```ts
import { auditMappings, compareOntologyPath } from 'kgstrata/headless'
import { data } from './data'

const steps = compareOntologyPath(['customer', 'order'], auditMappings(data))
```

## 从全图到一条路径

在[特洛伊战争](https://iiwish.github.io/kgstrata/?lang=zh&data=troy)和[三国](https://iiwish.github.io/kgstrata/?lang=zh&data=threekingdoms)演示中，事件、阵营、人物自上而下排列。可以切换主层、让主层跟随选中节点，或按权重调整各层占比。隐藏中间层，虚线会直接连起上下两层。

- **探索** · 搜索节点，展开一跳或两跳邻域，按方向和关系类型对比路径。结果可收藏，也可导出分层 PNG。
- **编辑子图** · 裁剪分支，在独立平面拖动、固定节点，给分组配色并加注释。[子图分层导出](docs/api.zh-CN.md#自由探索与自定义子图)生成 2560 × 1440 PNG。演示支持本地收藏、链接分享和可编辑 JSON 导入导出，导入时数据集和层数须一致。
- **回放路径** · 用 `kgstrata/path` 逐步点亮本体路径，再沿映射下探到物理表。
- **对比版本** · `kgstrata/diff` 借助 [kgdiff](https://github.com/iiwish/kgdiff) 回放新增、删除、改名、合并和映射调整。打开「变化」，对比荷马史诗与电影《特洛伊》，或对比正史与《三国演义》。

## 快速上手

### 从建表语句开始

已有表结构可以直接跑 [examples/from-ddl](examples/from-ddl)。示例解析常用的 `CREATE TABLE` 语法，支持无引号标识符、列级 `REFERENCES` 和表级 `FOREIGN KEY`，生成表、字段和外键关系，不执行 SQL。在 [data.ts](examples/from-ddl/src/data.ts) 中补上概念和映射，就能核对「顾客 → 订单 → 支付」这条路径。

在仓库根目录运行

```sh
pnpm install
pnpm build
pnpm --dir examples/from-ddl dev
```

### 接入现有项目

```sh
pnpm add kgstrata three
pnpm add -D @types/three
```

将下面的双层图保存为 `data.ts`，两个示例共用这份数据。

```ts
import type { StrataData } from 'kgstrata'

export const data: StrataData = {
  version: 2,
  layers: [
    { id: 'onto', name: '本体' },
    { id: 'table', name: '物理表' },
  ],
  nodes: [
    { id: 'customer', layer: 'onto', label: '顾客' },
    { id: 'order', layer: 'onto', label: '订单' },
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

在 `document.body` 就绪后加载模块，画布会铺满容器。

```ts
import { Strata } from 'kgstrata'
import { data } from './data'

const host = document.body.appendChild(document.createElement('div'))
host.style.height = '600px'
const strata = new Strata(host, { hero: 'onto', locale: 'zh-CN' })
const issues = strata.setData(data)
if (issues.length) console.warn(issues)
```

移除图谱时调用 `strata.dispose()`。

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
    <StrataCanvas data={data} options={{ hero: 'onto', locale: 'zh-CN' }} style={{ height: 600 }}>
      <aside className="kgs-panel" style={{ position: 'absolute', left: 16, top: 16 }}>
        <LayerList />
      </aside>
    </StrataCanvas>
  )
}
```

</details>

<details>
<summary><strong>数据、布局与视图状态</strong></summary>

- 按从上到下的顺序列出 `layers`，再提供 `nodes`、`relations` 和可选的 `groupings`。跨层关系就是映射，`primary` 和 `weight` 决定对齐依据，`nodeStyles` 按 `type` 指定形状。
- 字段的 `parent` 指向表 ID。收起字段时，关系汇总到表上，权重相加。双击表可展开字段。
- `validate` 和 `setData` 返回带固定问题码（如 `dangling-relation`）的校验结果。启用 Web Worker 布局后，`setData` 立即返回，使用 `await strata.ready()` 等待布局完成。
- 将 `strata.view` 存为 JSON 或编码到 URL，用 `setView()` 恢复。每个实例可用 `setTheme` 和 `setLocale` 切换配色与多语言名称，无需重新布局。内置英文、简体中文和明暗两套主题。

</details>

## 模块入口

唯一的直接运行时依赖是 `d3-force`。插件按需引入，只有版本对比加载 WebAssembly（三个文件，共约 1.9 MB）。

| 入口 | 用途 | 运行时 peer 依赖 |
| --- | --- | --- |
| `kgstrata` | `Strata`、插件接口及全部 headless 导出 | `three` |
| `kgstrata/headless` | 在 Node 或 Worker 中校验、解析、布局、审计和计算跨层连线 | 无（无需 `three`） |
| `kgstrata/path` | `pathPlugin()` | `three` |
| `kgstrata/audit` | `auditPlugin()`, `compareOntologyPath` | `three` |
| `kgstrata/diff` | `diffPlugin()`, kgdiff 适配器 | `three`, `@kgdiff/*` |
| `kgstrata/react` | `<StrataCanvas>`, hooks, `<LayerList>`, `<HeroMixSlider>` | `three`, `react` |
| `kgstrata/react/path` | `<PathList>` | `three`, `react` |
| `kgstrata/react/audit` | `<AuditPanel>` | `three`, `react` |
| `kgstrata/react/diff` | `<DiffPanel>` | `three`, `react`, `@kgdiff/*` |
| `kgstrata/react/styles.css` | 可选面板样式 | — |
| `kgstrata/internals` | 接管模式插件的内部接口，不受 semver 保护 | `three` |

使用版本对比时，另装以下三个 kgdiff 包（版本范围均为 `^0.12.3`）。

```sh
pnpm add @kgdiff/core@^0.12.3 @kgdiff/scene@^0.12.3 @kgdiff/compute@^0.12.3
```

## 文档

| 指南 | 参考 |
| --- | --- |
| [快速上手](docs/getting-started.zh-CN.md) · 安装与打包 | [API](docs/api.zh-CN.md) · 选项、事件与镜头 |
| [数据契约](docs/data.zh-CN.md) · 结构与校验 | [Headless](docs/headless.zh-CN.md) · 布局与映射审计 |
| [React](docs/react.zh-CN.md) · 面板、hooks 与 SSR | [插件](docs/plugins.zh-CN.md) · 内置与自定义插件 |
| [主题与语言](docs/theming-and-i18n.zh-CN.md) · 配色与标签 | [设计](docs/design.zh-CN.md) · 对齐与构图 |

### 兼容性

**v0.6.0** · 0.x 的次版本可能调整 API，详见[更新日志](CHANGELOG.md)。

- **WebGL** · WebGL 不可用时，`new Strata()` 抛出错误码为 `webgl-unavailable` 的 `StrataError`，`<StrataCanvas>` 显示备用内容。尚未测试 Safari 和 Firefox。
- **Peers** · `three` 和可选的 `@types/three` 要求 `>=0.154.0 <0.200.0`。已验证 three.js 0.154–0.187、React 18.3 和 19。0.153 的着色器会报错。
- **TypeScript** · 类型声明已通过 TypeScript 5.2 / 5.6 / 7.0 × `@types/three` 0.160 / 0.170 / 0.187（`skipLibCheck: false`）的组合检查。
- **打包** · 原生示例主包（含 three.js）约 796 kB，gzip 后约 221 kB。版本对比在 Vite 8、webpack 5、Next.js 16 中可直接使用。Vite 6 开发服务器、Rollup、esbuild 和 Parcel 2 见[打包配置](docs/getting-started.zh-CN.md#打包工具)。

### 本地运行演示

克隆仓库，在根目录运行 `pnpm install && pnpm dev`，打开 `http://localhost:5207`。可追加 `?layers=2`、`?data=shop&layers=4`（含看板和指标）、`?stress=3000`、`?lang=en`、`?lang=zh` 或 `?theme=light`。在线演示由 `main` 构建。

[示例](examples) · [贡献指南](CONTRIBUTING.md) · [MIT 许可证](LICENSE)
