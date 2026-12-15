import { Strata, StrataError } from 'kgstrata'
import { data } from './data'

const host = document.getElementById('app')!

// Follow the system colour scheme: `scheme: 'light'` is the built-in light theme, `{}` the dark one.
const light = matchMedia('(prefers-color-scheme: light)')
const themeOf = (isLight: boolean) => (isLight ? { scheme: 'light' as const } : {})

try {
  const strata = new Strata(host, { hero: 'onto', theme: themeOf(light.matches) })
  // setTheme swaps colours in place: layout, selection and camera stay.
  light.addEventListener('change', (e) => strata.setTheme(themeOf(e.matches)))

  // setData drops broken items, draws the rest, and returns what it found.
  const issues = strata.setData(data)
  for (const issue of issues) console.warn(`[${issue.code}] ${issue.message}`)

  // Click a node to select it; double-click a table to show its fields.
  // `select` also fires for strata.select(id) and setView (source: 'api').
  strata.on('select', ({ node, source }) => console.log('selected', node?.id ?? null, `(${source})`))
  strata.on('expanded', (ids) => console.log('expanded', ids))

  const subgraph = new URLSearchParams(location.search).get('subgraph')
  if (subgraph !== null) {
    const roots = ['onto:investment', 'tbl:investment']
    strata.startSubgraph(roots)
    strata.editSubgraph('expand')
    strata.editSubgraph({ groups: [
      { name: 'Investment', color: 1, nodes: roots, note: 'Concept and physical table' },
      { name: 'Neighbours', color: 3, nodes: strata.subgraph!.selected },
    ] })
    strata.editSubgraph({ select: [] })
    if (subgraph === 'free') strata.editSubgraph('free')
  }

  // Free the WebGL context when Vite hot-reloads this module.
  import.meta.hot?.dispose(() => strata.dispose())
} catch (error) {
  // Thrown before anything is attached to the page.
  if (error instanceof StrataError && error.code === 'webgl-unavailable') host.textContent = error.message
  else throw error
}
