'use strict';
// The real handler and the real @zcatalyst packages, against a fake Catalyst API.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { createFakeCatalyst, CATALYST_HEADERS } = require('../dev/fake-catalyst');
const { TABLES } = require('../dev/tables');
const { createHandler } = require('../functions/purchase_orders/lib/app');
const { readSettings, readPeople } = require('../functions/purchase_orders/lib/settings');
const STORE = require.resolve('../functions/purchase_orders/lib/store');

const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const settings = readSettings({ ...require('../functions/purchase_orders/settings.json'), firstNumber: 41 });
const person = (id, roles, approveUpTo) => ({ id, name: id.toUpperCase(), roles, approveUpTo, keyHash: hash(`key-${id}`) });
// mia: up to 500.00 EUR. max and eve: up to 50,000.00 EUR. eve also has every role.
const people = readPeople([
  person('emma', []), person('mia', [], { EUR: 50000 }), person('max', [], { EUR: 5000000 }), person('eve', ['order', 'receive', 'invoice'], { EUR: 5000000 }),
  person('tom', ['order', 'receive']), person('ada', ['invoice']), person('jan', [], { JPY: 100 }),
], settings);
const tables = structuredClone(TABLES);
let fake; let server; let base; let logged;
before(async () => {
  fake = createFakeCatalyst({ tables });
  await fake.start();
  server = http.createServer((req, res) => {
    Object.assign(req.headers, CATALYST_HEADERS);
    createHandler({ getStore: require(STORE).getStore, settings, people, log: { error: (t) => logged.push(t) } })(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/`;
});
after(async () => { server.closeAllConnections(); server.close(); await fake.stop(); });
beforeEach(() => { fake.rows.PurchaseOrders = []; fake.rows.PurchaseEvents = []; fake.intercept = async () => undefined; logged = []; });

async function call(who, path, body, headers = {}) {
  const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...(who && { 'x-access-key': `key-${who}` }), ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const ORDER = { supplier: 'Sample Ltd', currency: 'EUR', reason: 'New room', lines: [{ item: 'Chair', qty: 10, unitPrice: 4000 }, { item: 'Table', qty: 1, unitPrice: 10000 }] }; // 500.00 EUR
const BIG = { ...ORDER, lines: [{ item: 'Machine', qty: 1, unitPrice: 50001 }] }; // 500.01 EUR
const post = (who, order = ORDER, id = crypto.randomUUID()) => call(who, 'orders', { id, order });
const act = (who, id, type, more) => call(who, `orders/${id}/actions`, { actionId: crypto.randomUUID(), type, revision: 1, ...more });
async function must(promise) { const r = await promise; assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; }
async function refused(promise, status, error) { const r = await promise; assert.deepEqual([r.status, r.body.error], [status, error], JSON.stringify(r.body)); return r.body; }
async function sentOrder(order) {
  const { id } = await must(post('emma', order));
  await must(act('max', id, 'approve'));
  await must(act('tom', id, 'send'));
  return id;
}
const get = async (id, who = 'emma') => must(call(who, `orders/${id}`));
const kinds = (o) => o.match.lines.flatMap((l) => l.findings.map((f) => `${l.no} ${f.kind} ${f.value}`));
const events = (type) => fake.rows.PurchaseEvents.filter((e) => e.event_type === type);

test('request, approval, order, two deliveries, invoice: complete', async () => {
  const o = await must(post('emma'));
  assert.deepEqual([o.numberText, o.status, o.total], ['PO-00041', 'waiting', 50000]);
  assert.equal((await must(act('mia', o.id, 'approve'))).status, 'approved');
  assert.equal((await must(act('tom', o.id, 'send'))).status, 'sent');
  assert.equal((await must(act('tom', o.id, 'receive', { lines: [{ no: 1, qty: 6 }] }))).status, 'part_received');
  assert.equal((await must(act('tom', o.id, 'receive', { lines: [{ no: 1, qty: 4 }, { no: 2, qty: 1 }] }))).status, 'received');
  const done = await must(act('ada', o.id, 'invoice', { invoiceNo: 'A1', lines: [{ no: 1, qty: 10, unitPrice: 4000 }, { no: 2, qty: 1, unitPrice: 10000 }] }));
  assert.deepEqual([done.status, done.match.overBilled, done.match.billed, done.match.problems], ['complete', 0, 50000, 0]);
});

test('an amount above the own limit needs a second person', async () => {
  const { id } = await must(post('emma', BIG));
  const first = await must(act('mia', id, 'approve'));
  assert.deepEqual([first.status, first.approved, first.waitingFor], ['waiting_second', false, ['MAX', 'EVE']]);
  await refused(act('tom', id, 'send'), 409, 'not_approved');
  await refused(act('mia', id, 'approve'), 409, 'second_person');
  const second = await must(act('max', id, 'approve'));
  assert.deepEqual([second.status, second.approvals.length], ['approved', 2]);
});

test('nobody approves their own request, also as second approver or with every role', async () => {
  const { id } = await must(post('eve', BIG));
  await refused(act('eve', id, 'approve'), 403, 'not_allowed');
  await refused(act('eve', id, 'reject', { reason: 'x' }), 403, 'not_allowed');
  await must(act('mia', id, 'approve'));
  const o = await get(id, 'eve');
  assert.ok(!o.can.includes('approve'));
  assert.deepEqual(o.waitingFor, ['MAX']);
  await refused(act('eve', id, 'approve'), 403, 'not_allowed');
});

test('people without a limit in the currency cannot approve, and each action needs its role', async () => {
  const { id } = await must(post('emma'));
  await refused(act('jan', id, 'approve'), 403, 'not_allowed');
  await refused(act('tom', id, 'approve'), 403, 'not_allowed');
  await refused(act('max', id, 'revise', { order: BIG }), 403, 'not_allowed');
  await must(act('max', id, 'approve'));
  await refused(act('ada', id, 'send'), 403, 'not_allowed');
  await refused(act('tom', id, 'receive', { lines: [{ no: 1, qty: 1 }] }), 409, 'not_sent');
  await must(act('tom', id, 'send'));
  await refused(act('ada', id, 'receive', { lines: [{ no: 1, qty: 1 }] }), 403, 'not_allowed');
  await refused(act('tom', id, 'invoice', { invoiceNo: '1', lines: [{ no: 1, qty: 1, unitPrice: 1 }] }), 403, 'not_allowed');
  await refused(act('tom', id, 'close', { reason: 'x' }), 403, 'not_allowed');
});

test('a changed order loses its approval, and an old version cannot be approved', async () => {
  const id = await sentOrder();
  const o = await must(act('emma', id, 'revise', { order: BIG }));
  assert.deepEqual([o.revision, o.status, o.approved, o.approvals.length, o.lastSentRevision, o.number], [2, 'waiting', false, 0, 1, 41]);
  await refused(act('tom', id, 'receive', { revision: 2, lines: [{ no: 1, qty: 1 }] }), 409, 'not_sent');
  await refused(act('tom', id, 'send', { revision: 2 }), 409, 'not_approved');
  await refused(act('max', id, 'approve', { revision: 1 }), 409, 'changed');
  await must(act('max', id, 'approve', { revision: 2 }));
  assert.equal((await get(id)).status, 'approved');
});

test('approval and change at the same moment: an approval never covers a version it was not for', async () => {
  for (let round = 0; round < 10; round++) {
    const { id } = await must(post('emma'));
    const [approval, change] = await Promise.all([act('mia', id, 'approve'), act('emma', id, 'revise', { order: BIG })]);
    assert.equal(change.status, 200);
    assert.ok(approval.status === 200 || approval.body.error === 'changed');
    const o = await get(id);
    assert.deepEqual([o.revision, o.approved, o.approvals.length], [2, false, 0]);
  }
});

test('after a delivery or an invoice the order cannot be changed or cancelled', async () => {
  const id = await sentOrder();
  await must(act('tom', id, 'receive', { lines: [{ no: 1, qty: 1 }] }));
  await refused(act('emma', id, 'revise', { order: BIG }), 409, 'booked');
  await refused(act('emma', id, 'cancel', { reason: 'x' }), 409, 'booked');
});

test('20 deliveries at once: no quantity is lost', async () => {
  const id = await sentOrder();
  const answers = await Promise.all(Array.from({ length: 20 }, () => act('tom', id, 'receive', { lines: [{ no: 1, qty: 3 }] })));
  assert.deepEqual([...new Set(answers.map((a) => a.status))], [200]);
  const o = await get(id);
  assert.equal(o.match.lines[0].received, 60);
  assert.deepEqual(kinds(o), ['1 over_delivered 50']);
  assert.deepEqual(events('receive').map((e) => Number(e.event_no)).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 3));
});

test('one click sent 20 times is saved once, also when it is an approval or a request', async () => {
  const id = await sentOrder();
  const body = { actionId: crypto.randomUUID(), lines: [{ no: 1, qty: 3 }] };
  for (const a of await Promise.all(Array.from({ length: 20 }, () => act('tom', id, 'receive', body)))) assert.equal(a.status, 200);
  assert.equal(events('receive').length, 1);
  await refused(act('tom', id, 'receive', { ...body, lines: [{ no: 1, qty: 4 }] }), 409, 'id_used');
  await refused(act('eve', id, 'receive', body), 409, 'id_used');

  const orderId = crypto.randomUUID();
  const same = await Promise.all(Array.from({ length: 20 }, () => post('emma', ORDER, orderId)));
  assert.deepEqual([...new Set(same.map((r) => r.body.numberText))], ['PO-00042']);
  await refused(post('emma', BIG, orderId), 409, 'id_used');
  await refused(post('mia', ORDER, orderId), 409, 'id_used');

  const clicks = await Promise.all(Array.from({ length: 10 }, () => act('mia', orderId, 'approve')));
  assert.equal(clicks.filter((c) => c.status === 200).length, 1);
  assert.equal(events('approve').length, 2);
});

test('20 requests at once get 20 numbers without a gap', async () => {
  const made = await Promise.all(Array.from({ length: 20 }, () => post('emma')));
  assert.deepEqual(made.map((r) => r.body.number).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => 41 + i));
});

test('a lost answer: the row is saved once and the caller hears that it worked', async () => {
  const id = await sentOrder();
  for (const table of ['PurchaseEvents', 'PurchaseOrders']) {
    let dropped = 0;
    fake.intercept = async ({ method, path }) => (!dropped && method === 'POST' && path === `/table/${table}/row` ? (dropped += 1, 'drop') : undefined);
    if (table === 'PurchaseEvents') await must(act('tom', id, 'receive', { lines: [{ no: 1, qty: 3 }] }));
    else assert.equal((await must(post('emma'))).number, 42);
    assert.equal(dropped, 1);
  }
  assert.equal((await get(id)).match.lines[0].received, 3);
  assert.equal(fake.rows.PurchaseOrders.length, 2);
});

test('over-delivery, over-billing, price and extra charges are all reported, and never hide each other', async () => {
  const id = await sentOrder();
  await must(act('tom', id, 'receive', { lines: [{ no: 1, qty: 12 }] }));
  const o = await must(act('ada', id, 'invoice', { invoiceNo: 'A1', extra: 500, lines: [{ no: 1, qty: 12, unitPrice: 4100 }, { no: 2, qty: 1, unitPrice: 9000 }] }));
  assert.deepEqual(kinds(o), ['1 over_delivered 2', '1 billed_over_order 2', '1 price_above_order 100', '2 billed_not_received 1']);
  // Line 1: 12 x 41.00 billed, 10 x 40.00 due. Line 2: 90.00 billed, nothing arrived. And 5.00 extra.
  assert.equal(o.match.overBilled, (49200 - 40000) + 9000 + 500);
  assert.equal(o.match.problems, 5);
  // Line 1 is billed too low now. That must not make line 2 look better.
  const other = await sentOrder();
  await must(act('tom', other, 'receive', { lines: [{ no: 1, qty: 10 }, { no: 2, qty: 1 }] }));
  const p = await must(act('ada', other, 'invoice', { invoiceNo: 'A2', lines: [{ no: 1, qty: 10, unitPrice: 3000 }, { no: 2, qty: 1, unitPrice: 12000 }] }));
  assert.deepEqual([p.match.overBilled, p.status], [2000, 'received']);
});

test('one invoice is recorded once, and a void invoice does not count', async () => {
  const id = await sentOrder();
  const invoice = (invoiceNo) => act('ada', id, 'invoice', { invoiceNo, lines: [{ no: 1, qty: 1, unitPrice: 4000 }] });
  const both = await Promise.all([invoice('INV 7'), invoice('inv7')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const { invoices: [saved] } = await get(id);
  const after = await must(act('ada', id, 'void_invoice', { eventNo: saved.eventNo, reason: 'typing mistake' }));
  assert.equal(after.match.billed, 0);
  await refused(act('ada', id, 'void_invoice', { eventNo: saved.eventNo, reason: 'again' }), 409, 'no_invoice');
  await must(invoice('INV 7'));
});

test('a return is a new entry with a reason, and never goes below zero, also at once', async () => {
  const id = await sentOrder();
  await must(act('tom', id, 'receive', { lines: [{ no: 1, qty: 5 }] }));
  await refused(act('tom', id, 'receive', { lines: [{ no: 1, qty: -1 }] }), 400, 'invalid_input');
  const both = await Promise.all([1, 2].map(() => act('tom', id, 'receive', { note: 'broken', lines: [{ no: 1, qty: -3 }] })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await get(id)).match.lines[0].received, 2);
  assert.equal(events('receive').length, 2);
});

test('closing keeps the differences, and a late delivery opens the order again', async () => {
  const id = await sentOrder();
  await must(act('tom', id, 'receive', { lines: [{ no: 1, qty: 11 }] }));
  const closed = await must(act('ada', id, 'close', { reason: 'the table is sold out' }));
  assert.deepEqual([closed.status, closed.match.problems], ['closed', 1]);
  assert.equal((await must(act('tom', id, 'receive', { lines: [{ no: 2, qty: 1 }] }))).status, 'received');
});

test('reject and cancel need a reason and stop the order', async () => {
  const { id } = await must(post('emma'));
  await refused(act('mia', id, 'reject'), 400, 'invalid_input');
  await must(act('mia', id, 'reject', { reason: 'too many chairs' }));
  await refused(act('max', id, 'approve'), 409, 'not_waiting');
  await must(act('emma', id, 'revise', { order: BIG }));
  assert.equal((await must(act('emma', id, 'cancel', { revision: 2, reason: 'not needed' }))).status, 'cancelled');
  for (const [who, type] of [['max', 'approve'], ['tom', 'send'], ['emma', 'revise']]) assert.equal((await act(who, id, type, { revision: 2, order: ORDER })).status, 409);
});

test('money and quantities are whole numbers, other input is refused', async () => {
  const line = (more) => ({ ...ORDER, lines: [{ item: 'Chair', qty: 1, unitPrice: 100, ...more }] });
  const wrong = [line({ unitPrice: 10.5 }), line({ unitPrice: '100' }), line({ unitPrice: -1 }), line({ qty: 0 }), line({ qty: 1.5 }), line({ qty: 1e6, unitPrice: 1e12 }), line({ item: ' ' }),
    { ...ORDER, currency: 'USD' }, { ...ORDER, currency: 'constructor' }, { ...ORDER, supplier: '' }, { ...ORDER, supplier: 5 }, { ...ORDER, neededBy: '2027-02-30' }, { ...ORDER, lines: [] }, { ...ORDER, lines: Array(31).fill(ORDER.lines[0]) },
    { ...ORDER, supplierAddress: '"'.repeat(200), reason: '"'.repeat(300), lines: Array(30).fill({ item: '"'.repeat(100), unit: '"'.repeat(10), qty: 1, unitPrice: 100000 }) }, null];
  for (const order of wrong) await refused(post('emma', order), 400, 'invalid_input');
  for (const id of ["x' OR 1", undefined, crypto.randomUUID().toUpperCase()]) await refused(call('emma', 'orders', { id, order: ORDER }), 400, 'invalid_input');
  assert.equal(fake.rows.PurchaseOrders.length, 0);
  const id = await sentOrder();
  for (const lines of [[], [{ no: 3, qty: 1 }], [{ no: 1, qty: 1 }, { no: 1, qty: 1 }], [{ no: 1, qty: 0 }], [{ no: 1, qty: '2' }], [null], 'x']) await refused(act('tom', id, 'receive', { lines }), 400, 'invalid_input');
  await refused(act('tom', id, 'constructor'), 400, 'invalid_input');
  await refused(act('tom', crypto.randomUUID(), 'send'), 404, 'not_found');
});

test('nothing without a key', async () => {
  const { id } = await must(post('emma'));
  for (const who of [undefined, 'nobody']) {
    for (const [path, body] of [['me'], ['orders'], [`orders/${id}`], ['orders', { id, order: ORDER }], [`orders/${id}/actions`, { type: 'approve' }]]) await refused(call(who, path, body), 401, 'wrong_key');
  }
  assert.equal((await call('emma', 'orders', { id }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.ok(!JSON.stringify([await must(call('emma', 'me')), await get(id)]).includes(hash('key-emma')));
});

test('the list: newest first, complete past 300 rows, filters come from the events', async () => {
  const ids = [];
  for (let i = 0; i < 45; i++) ids.push((await must(post('emma', i % 9 ? ORDER : BIG))).id);
  await must(act('mia', ids[0], 'approve'));
  await must(act('max', ids[1], 'approve'));
  await must(act('tom', ids[1], 'send'));
  for (let i = 0; i < 180; i++) await must(act('tom', ids[1], 'receive', { lines: [{ no: 1, qty: 1 }] }));
  const all = [];
  for (let before = ''; before !== null;) {
    const { orders, next } = await must(call('mia', `orders?show=all${before && `&before=${before}`}`));
    all.push(...orders);
    before = next;
  }
  assert.deepEqual(all.map((o) => o.id), [...ids].reverse());
  const { orders: [bad], next } = await must(call('mia', 'orders?show=problems'));
  assert.deepEqual([bad.id, bad.problems, next], [ids[1], 1, null]);
  assert.equal((await get(ids[1])).match.lines[0].received, 180);
  let mine = 0;
  for (let before = ''; before !== null;) { const r = await must(call('mia', `orders?show=approve${before && `&before=${before}`}`)); mine += r.orders.length; before = r.next; }
  assert.equal(mine, 43);
  assert.equal((await call('mia', 'orders?show=constructor')).status, 400);
  assert.equal((await call('mia', "orders?before=1'")).status, 400);
});

test('a half answer from Data Store is an error, never a smaller order', async () => {
  const id = await sentOrder();
  await must(act('tom', id, 'receive', { lines: [{ no: 1, qty: 5 }] }));
  fake.intercept = async ({ body }) => (/FROM PurchaseEvents/.test(body?.query) ? 'no data' : undefined);
  assert.equal((await call('emma', `orders/${id}`)).status, 500);
  fake.intercept = async () => undefined;
  fake.rows.PurchaseEvents.splice(1, 1); // somebody deleted a row in the console
  assert.equal((await call('emma', `orders/${id}`)).status, 500);
  assert.match(logged.at(-1), /event 2 is missing/);
});

test('busy for a moment is tried again, busy for a read is 503, and a missing unique column stops writing', async () => {
  const id = await sentOrder();
  let busy = 3;
  fake.intercept = async () => (busy-- > 0 ? { status: 429, code: 'TOO_MANY' } : undefined);
  await must(act('tom', id, 'receive', { lines: [{ no: 1, qty: 1 }] }));
  assert.equal(events('receive').length, 1);
  fake.intercept = async () => ({ status: 429, code: 'TOO_MANY' });
  assert.equal((await call('emma', `orders/${id}`)).status, 503);
  fake.intercept = async () => undefined;
  for (const [table, column] of [['PurchaseOrders', 'order_no'], ['PurchaseEvents', 'event_key']]) {
    delete require.cache[STORE];
    tables[table][column].unique = false;
    assert.equal((await post('emma')).status, 500);
    tables[table][column].unique = true;
  }
  assert.equal(fake.rows.PurchaseOrders.length, 1);
  delete require.cache[STORE];
});

test('a closed order that is changed and sent again is open again', async () => {
  const id = await sentOrder();
  await must(act('ada', id, 'close', { reason: 'closed by mistake' }));
  const changed = await must(act('emma', id, 'revise', { order: BIG }));
  assert.equal(changed.closed, null);
  await must(act('max', id, 'approve', { revision: 2 }));
  assert.equal((await must(act('tom', id, 'send', { revision: 2 }))).status, 'sent');
});

test('one order that cannot be read does not hide the others in the list', async () => {
  const good = await sentOrder();
  const gap = await sentOrder();
  const broken = await must(post('emma'));
  fake.rows.PurchaseEvents = fake.rows.PurchaseEvents.filter((e) => e.event_key !== `${gap}.1`); // deleted in the console
  fake.rows.PurchaseOrders.find((o) => o.order_id === broken.id).details = '{"supplier'; // edited in the console
  for (const show of ['all', 'problems']) {
    const { orders } = await must(call('mia', `orders?show=${show}`));
    assert.deepEqual(orders.filter((o) => o.status === 'unreadable').map((o) => [o.id, o.numberText, o.total]), [[broken.id, 'PO-00043', undefined], [gap, 'PO-00042', undefined]]);
    assert.equal(orders.some((o) => o.id === good), show === 'all');
  }
  assert.match(logged.join(), /event 1 is missing/);
  for (const id of [gap, broken.id]) assert.equal((await call('emma', `orders/${id}`)).status, 500);
  await refused(act('tom', gap, 'receive', { lines: [{ no: 1, qty: 1 }] }), 500, 'server_error');
});

test('the history names the ID of each click, so the page can see that a lost answer was saved', async () => {
  const { id } = await must(post('emma'));
  const actionId = crypto.randomUUID();
  await must(act('mia', id, 'approve', { actionId }));
  assert.equal((await get(id)).history[1].id, actionId);
});
