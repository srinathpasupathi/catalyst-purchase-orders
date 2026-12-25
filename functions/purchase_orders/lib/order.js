'use strict';
// The rules of one order. No Catalyst here.
// An order is its first version plus its events, in the order of their numbers.
const { AppError, bad } = require('./errors');
const { text, uuid, whole, amount, stored, parseOrder, parseLines, MAX_QTY, MAX_LINE_AMOUNT } = require('./input');
const { match } = require('./match');

const no = (code, message) => new AppError(409, code, message);
const forbidden = (message) => new AppError(403, 'not_allowed', message);
const totalOf = (order) => order.lines.reduce((n, l) => n + l.qty * l.unitPrice, 0);

function build(head, events) {
  if (!head.details) throw new Error(`Order ${head.id}: the first version cannot be read`);
  const state = {
    id: head.id, number: head.number, requester: { id: head.personId, name: head.personName }, createdAt: head.at,
    revision: 1, order: head.details, approvals: [], rejected: null, cancelled: null, sent: null, lastSentRevision: 0, closed: null, receipts: [], invoices: [], events,
  };
  events.forEach((e, i) => {
    if (e.no !== i + 1) throw new Error(`Order ${head.id}: event ${i + 1} is missing`);
    if (!e.details) throw new Error(`Order ${head.id}: event ${e.no} cannot be read`);
    const entry = { ...e.details, person: { id: e.personId, name: e.personName }, at: e.at };
    if (e.type === 'revise') Object.assign(state, { revision: state.revision + 1, order: e.details.order, approvals: [], rejected: null, sent: null, closed: null });
    else if (e.type === 'approve') state.approvals.push(entry);
    else if (e.type === 'reject') state.rejected = entry;
    else if (e.type === 'cancel') state.cancelled = entry;
    else if (e.type === 'send') Object.assign(state, { sent: entry, lastSentRevision: state.revision });
    else if (e.type === 'receive') { state.receipts.push(entry); state.closed = null; }
    else if (e.type === 'invoice') { state.invoices.push({ ...entry, eventNo: e.no }); state.closed = null; }
    else if (e.type === 'void_invoice') state.invoices.find((x) => x.eventNo === e.details.eventNo).voided = entry;
    else if (e.type === 'close') state.closed = entry;
    else throw new Error(`Order ${head.id}: unknown event ${e.type}`);
  });
  state.total = totalOf(state.order);
  state.approved = state.approvals.some((a) => a.final);
  state.match = match(state.order, state.receipts, state.invoices);
  state.status = statusOf(state);
  return state;
}

function statusOf(s) {
  if (s.cancelled) return 'cancelled';
  if (s.rejected) return 'rejected';
  if (!s.approved) return s.approvals.length ? 'waiting_second' : 'waiting';
  if (!s.sent) return 'approved';
  if (s.closed) return 'closed';
  if (s.match.complete) return 'complete';
  if (s.match.allReceived) return 'received';
  return s.receipts.some((r) => r.lines.some((l) => l.qty)) ? 'part_received' : 'sent';
}
const isWaiting = (s) => s.status === 'waiting' || s.status === 'waiting_second';
const isBooked = (s) => s.receipts.length > 0 || s.invoices.length > 0;

// Why this person cannot approve this order now, or undefined.
function approvalProblem(s, person) {
  const limit = person.approveUpTo[s.order.currency];
  if (limit === undefined) return forbidden(`You cannot approve orders in ${s.order.currency}`);
  if (person.id === s.requester.id) return forbidden('You cannot approve your own request');
  if (!isWaiting(s)) return no('not_waiting', 'This order is not waiting for approval');
  if (s.approvals.some((a) => a.person.id === person.id)) return no('second_person', 'You already approved this order. It needs another person now');
  if (s.approvals.length && limit < s.total) return forbidden('The amount is above what you may approve, and the first approval is already there');
  return undefined;
}

// For each action: who may do it and when. Returns an error, or undefined.
const role = (person, name, what) => (person.roles.includes(name) ? undefined : forbidden(`You need the role "${name}" to ${what}`));
const wasSent = (s) => (s.cancelled ? no('cancelled', 'This order is cancelled') : s.sent ? undefined
  : no('not_sent', s.lastSentRevision ? 'The order was changed. It must be approved and sent again first' : 'The order must be approved and marked as sent first'));
const CHECKS = {
  approve: approvalProblem,
  reject(s, p) {
    if (p.approveUpTo[s.order.currency] === undefined) return forbidden(`You cannot decide on orders in ${s.order.currency}`);
    if (p.id === s.requester.id) return forbidden('This is your own request. Cancel it instead');
    return isWaiting(s) ? undefined : no('not_waiting', 'This order is not waiting for approval');
  },
  revise(s, p) {
    if (p.id !== s.requester.id) return forbidden('Only the person who made the request can change it');
    if (s.cancelled) return no('cancelled', 'This order is cancelled');
    return isBooked(s) ? no('booked', 'There is already a delivery or an invoice, so the order cannot be changed. Make a new order for the difference') : undefined;
  },
  cancel(s, p) {
    if (p.id !== s.requester.id && p.approveUpTo[s.order.currency] === undefined) return forbidden('Only the requester or an approver can cancel an order');
    if (s.cancelled) return no('cancelled', 'This order is cancelled');
    return isBooked(s) ? no('booked', 'There is already a delivery or an invoice. Close the order instead') : undefined;
  },
  send: (s, p) => role(p, 'order', 'send orders') || (s.status === 'approved' ? undefined : no('not_approved', s.sent ? 'This order is already marked as sent' : 'Only an approved order can go to the supplier')),
  receive: (s, p) => role(p, 'receive', 'record deliveries') || wasSent(s),
  invoice: (s, p) => role(p, 'invoice', 'record invoices') || wasSent(s),
  void_invoice: (s, p) => role(p, 'invoice', 'void invoices') || (s.invoices.some((i) => !i.voided) ? undefined : no('no_invoice', 'There is no invoice to void')),
  close: (s, p) => role(p, 'invoice', 'close orders') || wasSent(s) || (s.closed || s.match.complete ? no('closed', 'This order is already closed or complete') : undefined),
};

// Reads the input of an action. Returns what is saved with the event.
const READ = {
  approve: (s, p) => ({ limit: p.approveUpTo[s.order.currency], total: s.total, final: p.approveUpTo[s.order.currency] >= s.total }),
  reject: (s, p, b) => ({ reason: reason(b) }),
  cancel: (s, p, b) => ({ reason: reason(b) }),
  close: (s, p, b) => ({ reason: reason(b) }),
  send: () => ({}),
  revise(s, p, b, settings) {
    const order = parseOrder(b.order, settings);
    if (JSON.stringify(order) === JSON.stringify(s.order)) throw bad('Nothing was changed');
    return { order };
  },
  receive(s, p, b) {
    const lines = parseLines(b.lines, 'Delivery', s.order.lines, (l) => ({ qty: whole(l.qty, `Line ${l.no}, quantity`, -MAX_QTY, MAX_QTY) }));
    if (lines.some((l) => l.qty === 0)) throw bad('Leave out lines with nothing in them');
    for (const l of lines) {
      if (s.match.lines.find((m) => m.no === l.no).received + l.qty < 0) throw no('below_zero', `Line ${l.no}: you cannot take back more than was received`);
    }
    return { lines, note: text(b.note, lines.some((l) => l.qty < 0) ? 'A note for a return or a correction' : 'Delivery note', { required: lines.some((l) => l.qty < 0) }) };
  },
  invoice(s, p, b) {
    const invoiceNo = text(b.invoiceNo, 'Invoice number', { max: 50, required: true });
    const same = (a) => a.replace(/\s+/g, '').toLowerCase();
    if (s.invoices.some((i) => !i.voided && same(i.invoiceNo) === same(invoiceNo))) throw no('invoice_exists', `Invoice ${invoiceNo} is already recorded for this order`);
    const lines = parseLines(b.lines, 'Invoice', s.order.lines, (l) => {
      const line = { qty: whole(l.qty, `Line ${l.no}, quantity`, 1, MAX_QTY), unitPrice: whole(l.unitPrice, `Line ${l.no}, price`, 0, MAX_LINE_AMOUNT) };
      amount(line.qty, line.unitPrice);
      return line;
    });
    return { invoiceNo, lines, extra: whole(b.extra ?? 0, 'Other charges', 0, MAX_LINE_AMOUNT) };
  },
  void_invoice(s, p, b) {
    const found = s.invoices.find((i) => i.eventNo === b.eventNo);
    if (!found) throw new AppError(404, 'not_found', 'No such invoice on this order');
    if (found.voided) throw no('voided', 'This invoice is already void');
    return { eventNo: found.eventNo, reason: reason(b) };
  },
};
const reason = (b) => text(b.reason, 'A reason', { max: 300, required: true });

// Decides about one action. Returns { event } to save, or { repeated: true } if it was saved before.
function decide(state, person, body, settings) {
  const actionId = uuid(body.actionId, 'actionId');
  if (typeof body.type !== 'string' || !Object.hasOwn(CHECKS, body.type)) throw bad('Unknown action');
  whole(body.revision, 'revision', 1, 1e6);
  // What was asked, without the parts that depend on the moment. It makes a repeat recognisable.
  const { actionId: _, ...asked } = body;
  const earlier = state.events.find((e) => e.actionId === actionId);
  if (earlier) {
    if (earlier.personId === person.id && earlier.type === body.type && earlier.asked === fingerprint(asked)) return { repeated: true };
    throw no('id_used', 'This action ID was already used for something else');
  }
  // The person decided about the version they saw. Never apply that to another one.
  if (body.revision !== state.revision) throw no('changed', `The order was changed. It is now version ${state.revision}: look at it again`);
  const problem = CHECKS[body.type](state, person);
  if (problem) throw problem;
  const details = stored(READ[body.type](state, person, body, settings));
  return { event: { no: state.events.length + 1, actionId, asked: fingerprint(asked), type: body.type, personId: person.id, personName: person.name, details } };
}
const fingerprint = (value) => require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);

const numberText = (number, { numberPrefix }) => `${numberPrefix}${String(number).padStart(5, '0')}`;

// What the page gets.
function view(state, person, people, settings) {
  const { events, ...rest } = state;
  return {
    ...rest,
    numberText: numberText(state.number, settings),
    can: Object.keys(CHECKS).filter((type) => !CHECKS[type](state, person)),
    waitingFor: isWaiting(state) ? people.filter((p) => !approvalProblem(state, p) && p.approveUpTo[state.order.currency] >= state.total).map((p) => p.name) : [],
    history: [
      { id: state.id, type: 'request', person: state.requester.name, at: state.createdAt, revision: 1 },
      ...events.map((e) => ({ id: e.actionId, type: e.type, person: e.personName, at: e.at, details: e.details })),
    ],
  };
}

module.exports = { build, decide, view, numberText, approvalProblem };
