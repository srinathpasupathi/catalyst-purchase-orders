'use strict';
// Checks everything that comes from the browser. The limits here are this example's own.
const { bad } = require('./errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_LINES = 30;
const MAX_QTY = 1e6;
const MAX_LINE_AMOUNT = 1e12; // with 30 lines and 200 entries all sums stay below Number.MAX_SAFE_INTEGER
const MAX_DETAILS = 9000; // the Text column takes 10,000 characters

function text(value, name, { max = 100, required = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw bad(`${name} must be text`);
  // Control characters and characters that turn the reading direction around are removed.
  const clean = value.toWellFormed().normalize('NFC').replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\p{Cc}/gu, ' ').trim();
  if (required && !/[^\p{Z}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(clean)) throw bad(`${name} is required`);
  if (clean.length > max) throw bad(`${name} can have at most ${max} characters`);
  return clean;
}
function uuid(value, name) {
  if (typeof value !== 'string' || !UUID.test(value)) throw bad(`${name} must be a lower-case UUID`);
  return value;
}
// Only real JSON integers. "5", 5.5 and 1e30 are refused, never rounded.
function whole(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw bad(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}
function amount(qty, unitPrice) {
  const total = qty * unitPrice;
  if (!Number.isSafeInteger(total) || Math.abs(total) > MAX_LINE_AMOUNT) throw bad('The amount of a line is too large');
  return total;
}
function list(value, name) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_LINES) throw bad(`${name}: send 1 to ${MAX_LINES} lines`);
  if (value.some((line) => !line || typeof line !== 'object')) throw bad(`${name}: each line must be an object`);
  return value;
}
function stored(details) {
  if (JSON.stringify(details).length > MAX_DETAILS) throw bad('This is too long to save. Use shorter texts or two orders');
  return details;
}

function parseOrder(body, { currencies }) {
  if (!body || typeof body !== 'object') throw bad('The order is missing');
  if (typeof body.currency !== 'string' || !Object.hasOwn(currencies, body.currency)) throw bad(`Currency must be one of ${Object.keys(currencies).join(', ')}`);
  const neededBy = text(body.neededBy, 'Needed by', { max: 10 });
  if (neededBy && (!/^\d{4}-\d\d-\d\d$/.test(neededBy) || new Date(`${neededBy}T00:00:00Z`).toJSON()?.slice(0, 10) !== neededBy)) throw bad('Needed by must be a date such as 2027-03-31');
  return stored({
    supplier: text(body.supplier, 'Supplier', { required: true }),
    supplierAddress: text(body.supplierAddress, 'Supplier address', { max: 200 }),
    currency: body.currency,
    neededBy,
    reason: text(body.reason, 'Reason', { max: 300, required: true }),
    lines: list(body.lines, 'Order').map((line, i) => {
      const parsed = {
        no: i + 1,
        item: text(line.item, `Line ${i + 1}, item`, { required: true }),
        unit: text(line.unit, `Line ${i + 1}, unit`, { max: 10 }) || 'pcs',
        qty: whole(line.qty, `Line ${i + 1}, quantity`, 1, MAX_QTY),
        unitPrice: whole(line.unitPrice, `Line ${i + 1}, price`, 0, MAX_LINE_AMOUNT),
      };
      amount(parsed.qty, parsed.unitPrice);
      return parsed;
    }),
  });
}

// Lines of a delivery or an invoice point to a line of the order, each at most once.
function parseLines(value, name, orderLines, read) {
  const seen = new Set();
  return list(value, name).map((line) => {
    if (!orderLines.some((l) => l.no === line.no)) throw bad(`${name}: the order has no line ${String(line.no).slice(0, 20)}`);
    if (seen.has(line.no)) throw bad(`${name}: line ${line.no} is there twice`);
    seen.add(line.no);
    return { no: line.no, ...read(line) };
  });
}

module.exports = { text, uuid, whole, amount, stored, parseOrder, parseLines, MAX_QTY, MAX_LINE_AMOUNT };
