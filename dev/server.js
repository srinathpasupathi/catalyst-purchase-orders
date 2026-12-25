'use strict';
// npm run dev: the function on this computer with a fake Catalyst and made-up people.
const http = require('node:http');
const crypto = require('node:crypto');
const { createFakeCatalyst, CATALYST_HEADERS } = require('./fake-catalyst');
const { TABLES } = require('./tables');
const { createHandler } = require('../functions/purchase_orders/lib/app');
const { readSettings, readPeople } = require('../functions/purchase_orders/lib/settings');
const { getStore } = require('../functions/purchase_orders/lib/store');
const BASE = '/server/purchase_orders';

async function main() {
  const fake = createFakeCatalyst({ tables: TABLES });
  await fake.start();
  const settings = readSettings(require('../functions/purchase_orders/settings.json'));
  const keys = {};
  const people = readPeople(require('../functions/purchase_orders/people.example.json').map((p) => {
    keys[p.id] = `${p.id}-${crypto.randomBytes(9).toString('base64url')}`;
    return { ...p, keyHash: crypto.createHash('sha256').update(keys[p.id]).digest('hex') };
  }), settings);
  const api = createHandler({ getStore, settings, people });
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith(BASE)) return res.writeHead(302, { Location: `${BASE}/` }).end();
    req.url = req.url.slice(BASE.length).replace(/^(?!\/)/, '/');
    Object.assign(req.headers, CATALYST_HEADERS);
    return api(req, res);
  });
  await new Promise((resolve) => server.listen(Number(process.env.PORT || 3000), '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${BASE}/`;

  const post = async (who, path, body) => {
    const res = await fetch(`${url}api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-access-key': keys[who] }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  };
  const request = (order) => post('emma', 'orders', { id: crypto.randomUUID(), order });
  const act = (who, o, type, more) => post(who, `orders/${o.id}/actions`, { actionId: crypto.randomUUID(), type, revision: 1, ...more });
  const chairs = await request({ supplier: 'Sample Furniture Ltd', supplierAddress: '2 Demo Road, Exampletown', currency: 'EUR', reason: 'New meeting room', neededBy: '2027-03-31', lines: [{ item: 'Chair', qty: 8, unitPrice: 11900 }, { item: 'Table', qty: 1, unitPrice: 48050 }] });
  await act('mia', chairs, 'approve');
  await act('max', chairs, 'approve');
  await act('tom', chairs, 'send');
  await act('tom', chairs, 'receive', { lines: [{ no: 1, qty: 5 }, { no: 2, qty: 1 }], note: 'DN-1' });
  await act('ada', chairs, 'invoice', { invoiceNo: 'INV-77', lines: [{ no: 1, qty: 8, unitPrice: 12500 }, { no: 2, qty: 1, unitPrice: 48050 }] });
  await request({ supplier: 'Paper Example GmbH', currency: 'EUR', reason: 'Printer paper', lines: [{ item: 'Paper A4', unit: 'boxes', qty: 10, unitPrice: 2499 }] });
  console.log(`${url}\nThe data is made up and gone when you stop this. Keys:`);
  for (const p of people) console.log(`  ${p.name} (${[...p.roles, Object.keys(p.approveUpTo).length && 'approves'].filter(Boolean).join(', ') || 'requests'}): ${keys[p.id]}`);
}
main();
