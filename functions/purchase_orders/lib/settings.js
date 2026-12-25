'use strict';
// Checks settings.json and people.json when the function starts.
const ROLES = ['order', 'receive', 'invoice'];

function readSettings({ company, deliverTo, zone, numberPrefix, firstNumber, currencies }) {
  const wrong = (text) => new Error(`settings.json: ${text}`);
  if (typeof company !== 'string' || !company) throw wrong('company is missing');
  if (typeof deliverTo !== 'string' || !deliverTo) throw wrong('deliverTo is missing');
  try { new Intl.DateTimeFormat('en', { timeZone: String(zone) }); } catch { throw wrong('zone must be an IANA time zone such as "Europe/London"'); }
  if (typeof numberPrefix !== 'string' || numberPrefix.length > 10) throw wrong('numberPrefix must be text with at most 10 characters');
  if (!Number.isInteger(firstNumber) || firstNumber < 1 || firstNumber > 1e9) throw wrong('firstNumber must be a whole number from 1');
  const list = Object.entries(currencies || {});
  if (!list.length || list.some(([code, decimals]) => !/^[A-Z]{3}$/.test(code) || !Number.isInteger(decimals) || decimals < 0 || decimals > 4)) {
    throw wrong('currencies must look like { "EUR": 2 }: the code and its number of decimals');
  }
  return { company, deliverTo, zone, numberPrefix, firstNumber, currencies };
}

function readPeople(list, { currencies }) {
  if (!Array.isArray(list) || !list.length) throw new Error('people.json: must be a list with at least one person');
  const seen = new Set();
  return list.map((p, i) => {
    const wrong = (text) => new Error(`people.json, person ${i + 1}: ${text}`);
    if (!/^[a-z0-9._-]{1,30}$/.test(p.id)) throw wrong('id must have 1 to 30 lower-case letters, digits, ".", "_" or "-"');
    if (typeof p.name !== 'string' || !p.name || p.name.length > 100) throw wrong('name must have 1 to 100 characters');
    if (!/^[0-9a-f]{64}$/.test(p.keyHash || '')) throw wrong('keyHash is missing. Run npm run keys');
    for (const value of [`id ${p.id}`, `key ${p.keyHash}`]) {
      if (seen.has(value)) throw wrong('the id or the key is used twice');
      seen.add(value);
    }
    const roles = p.roles || [];
    if (!Array.isArray(roles) || roles.some((r) => !ROLES.includes(r))) throw wrong(`roles can be ${ROLES.join(', ')}`);
    const approveUpTo = p.approveUpTo || {};
    for (const [code, amount] of Object.entries(approveUpTo)) {
      if (!Object.hasOwn(currencies, code)) throw wrong(`${code} is not in the currencies of settings.json`);
      if (!Number.isSafeInteger(amount) || amount < 0) throw wrong('approveUpTo needs whole amounts in the smallest unit, for example cents');
    }
    return { id: p.id, name: p.name, keyHash: p.keyHash, roles, approveUpTo };
  });
}
module.exports = { readSettings, readPeople };
