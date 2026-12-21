import { fromDDL } from './fromDDL'

export const data = fromDDL(`
  CREATE TABLE customers (id INT PRIMARY KEY);
  CREATE TABLE orders (
    id INT PRIMARY KEY,
    customer_id INT REFERENCES customers(id),
    amount DECIMAL(12, 2)
  );
  CREATE TABLE payments (
    id INT, order_id INT,
    PRIMARY KEY (id),
    FOREIGN KEY (order_id) REFERENCES orders(id)
  );
`)

export const nodes = ['customer', 'order', 'payment']
data.layers.unshift({ id: 'onto', name: 'Ontology' })
for (const id of nodes) {
  data.nodes.push({ id, label: id, layer: 'onto' })
  data.relations.push({ source: id, target: 'tbl:' + id + 's', type: 'maps-to' })
}
data.relations.push({ source: 'customer', target: 'order' }, { source: 'order', target: 'payment' })
