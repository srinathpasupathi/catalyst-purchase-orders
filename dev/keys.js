'use strict';
// npm run keys: gives everybody in people.json who has no keyHash a new key.
// It prints the keys once and saves only their hashes. To replace a key, remove the keyHash and run it again.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const file = process.argv[2] || path.join(__dirname, '..', 'functions', 'purchase_orders', 'people.json');
if (!fs.existsSync(file)) {
  console.error('There is no people.json. Copy people.example.json, put in your people, and run this again.');
  process.exit(1);
}
const people = JSON.parse(fs.readFileSync(file, 'utf8'));
const fresh = [];
for (const person of people) {
  if (person.keyHash) continue;
  const key = crypto.randomBytes(32).toString('base64url');
  person.keyHash = crypto.createHash('sha256').update(key).digest('hex');
  fresh.push(`${person.name}: ${key}`);
}
fs.writeFileSync(file, `[\n${people.map((p) => `  ${JSON.stringify(p)}`).join(',\n')}\n]\n`);
console.log(fresh.length ? `Give each person their own key. It is not shown again.\n${fresh.join('\n')}` : 'Everybody has a key already.');
