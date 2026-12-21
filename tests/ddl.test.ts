import { expect, it } from 'vitest'
import { auditMappings, compareOntologyPath, resolve } from '../src/headless'
import { fromDDL } from '../examples/from-ddl/src/fromDDL'
import { data, nodes } from '../examples/from-ddl/src/data'

it('列级与表级外键上卷为可走的两段，字段保留主键标记', () => {
  expect(resolve(data).issues).toEqual([])
  expect(data.nodes.filter(n => n.attrs?.primaryKey).map(n => n.id)).toEqual(['fld:customers.id', 'fld:orders.id', 'fld:payments.id'])
  expect(compareOntologyPath(nodes, auditMappings(data)).map(s => s.selected?.nodes)).toEqual([
    ['tbl:customers', 'tbl:orders'], ['tbl:orders', 'tbl:payments'],
  ])
})

it('前向引用复合主键，标识符不会读到原型', () => {
  const physical = fromDDL(`
    CREATE TABLE child (a INT, b INT, CONSTRAINT parent_fk FOREIGN KEY (a,b) REFERENCES constructor);
    CREATE TABLE constructor (x INT, __proto__ INT, PRIMARY KEY (x,__proto__));`)
  expect(resolve(physical).issues).toEqual([])
  expect(physical.relations.map(r => r.target)).toEqual(['fld:constructor.x', 'fld:constructor.__proto__'])
  expect(() => fromDDL('CREATE TABLE a (id INT REFERENCES b(id))')).toThrow()
  expect(() => fromDDL('CREATE TABLE a (id INT, PRIMARY KEY (other))')).toThrow()
})
