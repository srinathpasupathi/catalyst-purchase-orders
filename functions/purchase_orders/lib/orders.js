'use strict';
// Saving. Every order has its own numbered list of events, and the key "order ID . number"
// is unique in Data Store. So two people can never both add event 5: one of them is refused,
// reads the order again, and decides again with what the other one did.
const crypto = require('node:crypto');
const { AppError } = require('./errors');
const { uuid, parseOrder } = require('./input');
const { build, decide, view, numberText, approvalProblem } = require('./order');

const MAX_EVENTS = 200; // this example's own limit for one order
const TRY_FOR_MS = 12000;
const PAGE = 20; // orders in one answer
const SCAN = 100; // orders read at once
const MAX_SCAN = 300; // orders looked at for one answer

const FILTERS = {
  all: () => true,
  approve: (s, person) => !approvalProblem(s, person),
  open: (s) => !['complete', 'closed', 'cancelled', 'rejected'].includes(s.status),
  problems: (s) => s.match.problems > 0,
};

function createOrders({ store, settings, people, person, now = Date.now, log = console }) {
  const show = (state) => view(state, person, people, settings);
  const missing = () => new AppError(404, 'not_found', 'No such order');

  // Runs work() again after a clash with another writer or when Data Store is busy.
  async function untilSaved(work) {
    const end = Date.now() + TRY_FOR_MS;
    for (let tries = 1; ; tries += 1) {
      let error;
      try {
        const done = await work();
        if (done) return done;
        continue; // Saved. The next round reads it back.
      } catch (err) {
        if (err?.statusCode !== 429 && err?.code !== 'DUPLICATE_VALUE') throw err;
        error = err;
      }
      if (Date.now() > end) throw error.statusCode === 429 ? error : new AppError(503, 'busy', 'Many people are working on this at the moment. It is safe to try again.');
      await new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(1000, 40 * 2 ** Math.min(tries, 5))));
    }
  }

  async function load(id) {
    const head = await store.head(id);
    if (!head) throw missing();
    return build(head, await store.events(id));
  }

  return {
    async create(body) {
      const id = uuid(body.id, 'The order ID');
      const details = parseOrder(body.order, settings);
      await store.assertUniqueColumns();
      return untilSaved(async () => {
        const saved = await store.head(id);
        if (saved) {
          // The browser makes the ID, so the same request sent twice is one order.
          if (saved.personId !== person.id || JSON.stringify(saved.details) !== JSON.stringify(details)) throw new AppError(409, 'id_used', 'This order ID was already used for something else');
          return show(build(saved, await store.events(id)));
        }
        const number = Math.max(await store.highestNumber() + 1, settings.firstNumber);
        await store.insertHead({ id, number, personId: person.id, personName: person.name, at: now(), details });
        return undefined; // Read it back: the next round finds it.
      });
    },

    async act(id, body) {
      uuid(id, 'The order ID');
      await store.assertUniqueColumns();
      return untilSaved(async () => {
        const state = await load(id);
        const { event, repeated } = decide(state, person, body, settings);
        if (repeated) return show(state);
        if (event.no > MAX_EVENTS) throw new AppError(409, 'too_long', `An order can have at most ${MAX_EVENTS} entries`);
        await store.insertEvent(id, { ...event, at: now() });
        return undefined;
      });
    },

    get: async (id) => show(await load(uuid(id, 'The order ID'))),

    // Newest first. The status always comes from the events, never from a copy that could be old.
    async list(filter, before) {
      if (!Object.hasOwn(FILTERS, filter)) throw new AppError(400, 'invalid_input', 'Unknown filter');
      const orders = [];
      let cursor = before;
      for (let seen = 0; seen < MAX_SCAN;) {
        const heads = await store.heads(cursor, SCAN);
        const events = await store.eventsOf(heads.map((h) => h.id));
        for (const head of heads) {
          let own = events.get(head.id) || [];
          // An event that arrived while we were reading can leave a gap: read that order on its own.
          if (own.some((e, i) => e.no !== i + 1)) own = await store.events(head.id);
          cursor = head.number;
          let s;
          try {
            const state = build(head, own);
            if (!FILTERS[filter](state, person)) continue;
            s = show(state);
          } catch (err) {
            // One damaged order must not hide the others. It is named, without any amounts.
            log.error(`purchase_orders: ${err.message}`);
            if (filter === 'approve') continue;
            orders.push({ id: head.id, numberText: numberText(head.number, settings), status: 'unreadable', requester: head.personName, createdAt: head.at });
          }
          if (s) orders.push({ id: s.id, numberText: s.numberText, supplier: s.order.supplier, currency: s.order.currency, total: s.total, status: s.status, requester: s.requester.name, createdAt: s.createdAt, problems: s.match.problems, waitingFor: s.waitingFor, canApprove: s.can.includes('approve') });
          if (orders.length === PAGE) return { orders, next: cursor };
        }
        seen += heads.length;
        if (heads.length < SCAN) return { orders, next: null };
      }
      return { orders, next: cursor };
    },
  };
}

// Finds the person for a key. Compares all hashes, each in constant time.
function findPerson(key, people) {
  const given = crypto.createHash('sha256').update(String(key || '')).digest();
  let found;
  for (const p of people) if (crypto.timingSafeEqual(given, Buffer.from(p.keyHash, 'hex'))) found = p;
  if (!key || !found) throw new AppError(401, 'wrong_key', 'The key is missing or wrong');
  return found;
}

module.exports = { createOrders, findPerson };
