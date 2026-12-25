'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseMoney, formatMoney, parseQty } = require('../functions/purchase_orders/page/money');
const { readSettings, readPeople } = require('../functions/purchase_orders/lib/settings');
const { page, PAGE_HEADERS } = require('../functions/purchase_orders/lib/page');
const settings = readSettings(require('../functions/purchase_orders/settings.json'));
const example = require('../functions/purchase_orders/people.example.json');

test('money text becomes the smallest unit, and unclear text is refused', () => {
  for (const [text, decimals, wanted] of [['0.29', 2, 29], ['1,1', 2, 110], ['1 234,50', 2, 123450], ['1234.5', 2, 123450], ['8.115', 3, 8115], ['500', 0, 500], ['1234567890123', 2, 123456789012300]]) assert.equal(parseMoney(text, decimals), wanted, text);
  for (const [text, decimals] of [['1.234', 2], ['1,234.50', 2], ['5.5', 0], ['-1', 2], ['', 2], ['1e3', 2], ['.5', 2], ['5.', 2]]) assert.equal(parseMoney(text, decimals), undefined, text);
  for (const n of [0, 5, 29, 100, 123456789]) assert.equal(parseMoney(formatMoney(n, '', 2), 2), n);
  assert.equal(formatMoney(123450, 'EUR', 2), 'EUR\u00a01\u00a0234.50');
  assert.equal(formatMoney(5, 'EUR', 2), 'EUR\u00a00.05');
  assert.equal(formatMoney(-1500, 'JPY', 0), '-JPY\u00a01\u00a0500');
  assert.deepEqual([parseQty('-2'), parseQty('1 000'), parseQty('1.5'), parseQty('')], [-2, 1000, undefined, undefined]);
});

test('settings.json and people.json are checked', () => {
  const people = (more) => [{ id: 'mia', name: 'Mia', keyHash: 'a'.repeat(64), roles: [], ...more }];
  readPeople(people({ approveUpTo: { EUR: 1 } }), settings);
  for (const more of [{ keyHash: undefined }, { id: 'Mia' }, { roles: ['admin'] }, { approveUpTo: { USD: 1 } }, { approveUpTo: { EUR: 10.5 } }, { approveUpTo: { EUR: '100' } }]) assert.throws(() => readPeople(people(more), settings));
  assert.throws(() => readPeople([...people(), ...people({ id: 'max' })], settings), /used twice/);
  assert.throws(() => readPeople(example, settings), /npm run keys/);
  for (const more of [{ zone: 'Nowhere' }, { currencies: {} }, { firstNumber: 0 }]) assert.throws(() => readSettings({ ...settings, ...more }));
});

test('npm run keys saves only hashes and keeps existing ones', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'));
  const file = path.join(dir, 'people.json');
  try {
    fs.writeFileSync(file, JSON.stringify(example));
    const run = () => execFileSync(process.execPath, [path.join(__dirname, '..', 'dev', 'keys.js'), file], { encoding: 'utf8' });
    const key = /^Mia Muster: (.+)$/m.exec(run())[1];
    const saved = fs.readFileSync(file, 'utf8');
    assert.equal(readPeople(JSON.parse(saved), settings)[1].keyHash, crypto.createHash('sha256').update(key).digest('hex'));
    assert.ok(!saved.includes(key));
    run();
    assert.equal(fs.readFileSync(file, 'utf8'), saved);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('the page is put together, its script is valid and only it may run', () => {
  const script = /<script>([\s\S]*)<\/script>/.exec(page)[1];
  new (require('node:vm').Script)(script);
  assert.ok(PAGE_HEADERS['Content-Security-Policy'].includes(crypto.createHash('sha256').update(script).digest('base64')));
  assert.ok(!page.includes('/*script*/') && !page.includes('/*style*/'));
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(script));
});

test('store.js always passes the scope and the app', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'functions', 'purchase_orders', 'lib', 'store.js'), 'utf8');
  assert.match(code, /zcAuth\.init\(req, \{ scope: 'admin' \}\)/);
  assert.deepEqual(code.match(/new Datastore\([^)]*\)/g), ['new Datastore(app)']);
});
