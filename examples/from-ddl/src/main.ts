import { Strata } from 'kgstrata'
import { auditPlugin } from 'kgstrata/audit'
import { auditMappings, compareOntologyPath } from 'kgstrata/headless'
import { data, nodes } from './data'

console.table(compareOntologyPath(nodes, auditMappings(data)))
const light = matchMedia('(prefers-color-scheme: light)')
const theme = () => light.matches ? { scheme: 'light' as const } : {}
const strata = new Strata(document.getElementById('app')!, { theme: theme() })
light.addEventListener('change', () => strata.setTheme(theme()))
strata.setData(data)
await strata.ready()
const audit = strata.use(auditPlugin())
audit.show()
audit.select({ kind: 'path', nodes })
