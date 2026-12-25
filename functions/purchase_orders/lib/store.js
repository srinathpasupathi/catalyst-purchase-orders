'use strict';
// The only file that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const HEADS = 'PurchaseOrders';
const EVENTS = 'PurchaseEvents';
const PAGE = 300; // the most rows one ZCQL statement reads by default
let uniqueColumnsChecked = false;

async function getStore(req) {
  // Admin scope, because people have an access key and no Catalyst account.
  // Call this only after the key was checked.
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);
  const query = async (table, zcql) => {
    const rows = await datastore.executeZCQLQuery(zcql);
    // No answer is not the same as no rows: an order must never look empty by mistake.
    if (!Array.isArray(rows)) throw new Error('Data Store gave no list of rows');
    return rows.map((row) => row[table]);
  };

  return {
    // Order numbers, approvals and deliveries depend on these columns. Write nothing without them.
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      for (const [table, names] of [[HEADS, ['order_id', 'order_no']], [EVENTS, ['event_key']]]) {
        const columns = await datastore.table(table).getAllColumns();
        for (const name of names) {
          const column = columns.find((c) => c.column_name === name);
          if (!column || String(column.is_unique) !== 'true') throw new Error(`${table}.${name} must exist and have "Is Unique" ticked`);
        }
      }
      uniqueColumnsChecked = true;
    },

    head: async (id) => (await query(HEADS, `SELECT * FROM ${HEADS} WHERE order_id = '${safeId(id)}' LIMIT 1,1`)).map(toHead)[0],
    heads: async (before, count) => (await query(HEADS, `SELECT * FROM ${HEADS}${before === undefined ? '' : ` WHERE order_no < ${safeInt(before)}`} ORDER BY order_no DESC LIMIT 1,${safeInt(count)}`)).map(toHead),
    highestNumber: async () => Number((await query(HEADS, `SELECT order_no FROM ${HEADS} ORDER BY order_no DESC LIMIT 1,1`))[0]?.order_no || 0),

    async events(id) {
      const events = [];
      for (;;) {
        const found = await query(EVENTS, `SELECT * FROM ${EVENTS} WHERE order_id = '${safeId(id)}' AND event_no > ${events.at(-1)?.no || 0} ORDER BY event_no ASC LIMIT 1,${PAGE}`);
        events.push(...found.map(toEvent));
        if (found.length < PAGE) return events;
      }
    },
    // The events of many orders, as a Map from order ID to a sorted list.
    async eventsOf(ids) {
      const byOrder = new Map();
      if (!ids.length) return byOrder;
      const wanted = ids.map((id) => `'${safeId(id)}'`).join(',');
      for (let last = '0'; ;) {
        const found = await query(EVENTS, `SELECT * FROM ${EVENTS} WHERE order_id IN (${wanted}) AND ROWID > ${last} ORDER BY ROWID ASC LIMIT 1,${PAGE}`);
        for (const row of found) byOrder.set(row.order_id, [...(byOrder.get(row.order_id) || []), toEvent(row)]);
        if (found.length < PAGE) break;
        last = String(found.at(-1).ROWID);
        if (!/^\d+$/.test(last)) throw new Error('Unexpected ROWID');
      }
      for (const list of byOrder.values()) list.sort((a, b) => a.no - b.no);
      return byOrder;
    },

    insertHead: (h) => datastore.table(HEADS).insertRow({
      order_id: safeId(h.id), order_no: h.number, person_id: h.personId, person_name: h.personName, at_ms: h.at, details: JSON.stringify(h.details),
    }),
    insertEvent: (id, e) => datastore.table(EVENTS).insertRow({
      event_key: `${safeId(id)}.${e.no}`, order_id: id, event_no: e.no, action_id: e.actionId, asked_hash: e.asked,
      event_type: e.type, person_id: e.personId, person_name: e.personName, at_ms: e.at, details: JSON.stringify(e.details),
    }),
  };
}

// Only checked UUIDs and whole numbers go into a query.
function safeId(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Unsafe value for a ZCQL query');
  return id;
}
function safeInt(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Unsafe value for a ZCQL query');
  return n;
}
// Data Store returns numbers as text, so convert them here.
// Somebody can edit a row in the console. undefined then stands for "cannot be read".
function readDetails(text) {
  try { return JSON.parse(text) || undefined; } catch { return undefined; }
}
const toHead = (r) => ({ id: r.order_id, number: Number(r.order_no), personId: r.person_id, personName: r.person_name, at: Number(r.at_ms), details: readDetails(r.details) });
const toEvent = (r) => ({ no: Number(r.event_no), actionId: r.action_id, asked: r.asked_hash, type: r.event_type, personId: r.person_id, personName: r.person_name, at: Number(r.at_ms), details: readDetails(r.details) });

module.exports = { getStore };
