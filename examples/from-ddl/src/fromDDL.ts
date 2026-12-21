import type { StrataData } from 'kgstrata/headless'

// Split only at the outer level, keeping DECIMAL(12,2) and composite keys intact.
function split(text: string, delimiter: string) {
  let depth = 0
  let start = 0
  const parts: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++
    if (text[i] === ')' && --depth < 0) throw new Error('Unexpected )')
    if (!depth && text[i] === delimiter) {
      parts.push(text.slice(start, i).trim())
      start = i + 1
    }
  }
  if (depth) throw new Error('Unclosed parentheses')
  return [...parts, text.slice(start).trim()]
}

const names = (list: string) => list.split(',').map(s => s.trim())
const field = (table: string, column: string) => `fld:${table}.${column}`

/** Small CREATE TABLE subset with unquoted identifiers. Does not execute SQL. */
export function fromDDL(sql: string): StrataData {
  const data: StrataData = { version: 2, layers: [{ id: 'table', name: 'Tables' }], nodes: [], relations: [] }
  const keys = new Map<string, string[]>()
  const fields = new Set<string>()
  const references: { table: string; columns: string[]; target: string; remote?: string[] }[] = []
  for (const statement of split(sql.replace(/--[^\n]*/g, '').toLowerCase(), ';').filter(Boolean)) {
    const create = /^create\s+table\s+([a-z_]\w*)\s*\((.*)\)$/s.exec(statement)
    if (!create || keys.has(create[1])) throw new Error('Expected a unique CREATE TABLE')
    const table = create[1]
    const parent = 'tbl:' + table
    data.nodes.push({ id: parent, label: table, layer: 'table', type: 'table' })
    const primary: string[] = []
    keys.set(table, primary)
    const columns = new Set<string>()
    for (const definition of split(create[2], ',')) {
      const part = definition.replace(/^constraint\s+\w+\s+/, '')
      const pk = /^primary\s+key\s*\(([^)]+)\)$/.exec(part)
      if (pk) {
        primary.push(...names(pk[1]))
        continue
      }
      const fk = /^foreign\s+key\s*\(([^)]+)\)\s+/.exec(part)
      const ref = /\breferences\s+([a-z_]\w*)\s*(?:\(([^)]+)\))?$/.exec(part)
      if ((fk || /\breferences\b/.test(part)) && !ref) throw new Error('Unsupported reference')
      if (fk && ref) {
        references.push({ table, columns: names(fk[1]), target: ref[1], remote: ref[2] ? names(ref[2]) : undefined })
        continue
      }
      const column = /^([a-z_]\w*)\s+\w+/.exec(part)?.[1]
      if (!column || columns.has(column) || /^(unique|check|foreign)$/.test(column)) throw new Error('Expected a unique column')
      columns.add(column)
      if (/\bprimary\s+key\b/.test(part)) primary.push(column)
      if (ref) references.push({ table, columns: [column], target: ref[1], remote: ref[2] ? names(ref[2]) : undefined })
    }
    if (!columns.size || primary.some(c => !columns.has(c))) throw new Error('Invalid primary key or empty table')
    for (const column of columns) {
      const id = field(table, column)
      fields.add(id)
      data.nodes.push({ id, label: column, parent, layer: 'table', type: 'field', attrs: { primaryKey: primary.includes(column) } })
    }
  }
  // Resolve after collecting all tables so forward references work.
  for (const ref of references) {
    const remote = ref.remote ?? keys.get(ref.target)
    if (!remote || remote.length !== ref.columns.length) throw new Error('Missing or mismatched key')
    ref.columns.forEach((column, i) => {
      const source = field(ref.table, column)
      const target = field(ref.target, remote[i])
      if (!fields.has(source) || !fields.has(target)) throw new Error('Unknown foreign key endpoint')
      data.relations.push({ source, target, type: 'fk' })
    })
  }
  return data
}
