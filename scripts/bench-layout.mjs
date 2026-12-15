// pnpm build 后运行。--baseline 指向另一份构建的 dist；同机交错测量，比较完整布局而非只比较耗时。
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { resolve as path } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { panorama, stress } from '../demo/src/data.ts'
import { checkLayout, layoutStrata, layoutToJSON, resolve } from '../dist/headless.js'

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, samples: { type: 'string', default: '5' }, browser: { type: 'boolean' }, metal: { type: 'boolean' }, uploads: { type: 'boolean' },
  idle: { type: 'boolean' },
} })
assert.ok(!values.metal || values.browser, '--metal requires --browser')
assert.ok(!values.uploads || values.browser, '--uploads requires --browser')
assert.ok(!values.idle || (values.browser && !values.uploads), '--idle requires --browser without --uploads')
const samples = Number(values.samples)
assert.ok(Number.isSafeInteger(samples) && samples > 0 && samples % 2 === 1, 'samples must be a positive odd integer')
const before = values.baseline && !values.browser && await import(pathToFileURL(path(values.baseline, 'headless.js')))

function primary(n) {
  const input = stress(n)
  input.layers = input.layers.slice(0, 1)
  input.nodes = input.nodes.filter((p) => p.layer === input.layers[0].id)
  const ids = new Set(input.nodes.map((p) => p.id))
  input.relations = input.relations.filter((r) => ids.has(r.source) && ids.has(r.target))
  return input
}

function graph(anchors, tables, kind = 'fan') {
  const layer = (id) => ({ id, name: id })
  const node = (id, layer) => ({ id, layer, label: id })
  const entities = Array.from({ length: anchors }, (_, i) => node('e' + i, 'o'))
  const targets = Array.from({ length: tables }, (_, i) => node('t' + i, 't'))
  const relations = []
  for (const [i, t] of targets.entries()) {
    if (kind === 'orphans' && i >= tables / 2) break
    relations.push({ source: entities[i % anchors].id, target: t.id })
    if (kind === 'mesh') relations.push({ source: entities[(i + 1) % anchors].id, target: t.id })
  }
  return { version: 2, layers: [layer('o'), layer('t')], nodes: [...entities, ...targets], relations }
}

const median = (ms) => ms.toSorted((a, b) => a - b)[Math.floor(ms.length / 2)]
function measure(name, input) {
  const { resolved, issues } = resolve(input)
  assert.deepEqual(issues, [])
  const most = Math.max(...resolved.layers.map((l) => l.nodes.length))
  const opts = { radius: 26 * Math.max(1, Math.sqrt(most / 110)) }
  const runs = [{ fn: layoutStrata, ms: [] }]
  if (before) runs.push({ fn: before.layoutStrata, ms: [] })
  const [current, baseline] = runs
  let expected
  for (let i = 0; i <= samples; i++) {
    for (const run of runs) {
      const start = performance.now()
      const layout = run.fn(resolved, opts)
      if (i > 0) run.ms.push(performance.now() - start)
      assert.equal(checkLayout(resolved, layout), null)
      const json = layoutToJSON(layout)
      if (expected) assert.deepEqual(json, expected, name + ': layout mismatch')
      else expected = json
    }
    runs.reverse()
  }
  const ms = median(current.ms)
  const old = baseline && median(baseline.ms)
  const round = (n) => Number(n.toFixed(2))
  return {
    name, nodes: expected.nodes.length, ...(baseline && { before: round(old) }),
    ms: round(ms), ...(baseline && { speedup: round(old / ms), savedPct: round(100 * (1 - ms / old)) }),
  }
}

console.log(process.version, process.platform, process.arch, cpus()[0].model, 'median ms, samples:', samples)
if (values.browser) {
  const { measureBrowser } = await import('./bench-browser.mjs')
  const cases = values.idle ? [['stress(3000)', stress(3000)], ['stress(10000)', stress(10000)]]
    : [['100 -> 2000', graph(100, 2000)], ['stress(3000)', stress(3000)]]
  await measureBrowser(cases, values.baseline, samples, values)
} else {
  console.table([
    measure('shop', panorama()),
    measure('one-one', graph(500, 500)),
    ...[500, 1000, 2000].map((n) => measure('100 -> ' + n, graph(100, n))),
    measure('many-many', graph(100, 1000, 'mesh')),
    measure('50% orphans', graph(100, 1000, 'orphans')),
    ...[500, 1000, 3000].map((n) => measure('primary ' + n, primary(n))),
    measure('stress(3000)', stress(3000)),
  ])
}
