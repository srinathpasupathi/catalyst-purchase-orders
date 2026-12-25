'use strict';
// Three-way match: what was ordered, what arrived, what was billed. Whole numbers only.

function match(order, receipts, invoices) {
  const valid = invoices.filter((i) => !i.voided);
  const lines = order.lines.map((l) => {
    const received = sum(receipts, l.no, (r) => r.qty);
    const billed = sum(valid, l.no, (r) => r.qty);
    const billedAmount = sum(valid, l.no, (r) => r.qty * r.unitPrice);
    const prices = valid.flatMap((i) => i.lines).filter((r) => r.no === l.no).map((r) => r.unitPrice);
    const findings = [];
    const add = (kind, value) => { if (value > 0) findings.push({ kind, value }); };
    add('over_delivered', received - l.qty);
    add('billed_not_received', billed - received);
    add('billed_over_order', billed - l.qty);
    add('price_above_order', Math.max(0, ...prices) - l.unitPrice);
    // Only goods that were both ordered and received are due, at the price of the order.
    const due = Math.min(l.qty, received) * l.unitPrice;
    return { ...l, received, billed, billedAmount, stillToCome: Math.max(0, l.qty - received), overBilled: Math.max(0, billedAmount - due), findings };
  });
  const total = (read) => lines.reduce((n, l) => n + read(l), 0);
  const extra = valid.reduce((n, i) => n + i.extra, 0);
  return {
    lines,
    extra,
    ordered: total((l) => l.qty * l.unitPrice),
    billed: total((l) => l.billedAmount) + extra,
    // Added line by line: a line that was billed too low does not hide another one.
    overBilled: total((l) => l.overBilled) + extra,
    problems: lines.reduce((n, l) => n + l.findings.length, 0) + (extra > 0 ? 1 : 0),
    allReceived: lines.every((l) => l.received >= l.qty),
    complete: extra === 0 && lines.every((l) => !l.findings.length && l.received === l.qty && l.billed === l.qty),
  };
}
const sum = (entries, no, read) => entries.flatMap((e) => e.lines).filter((r) => r.no === no).reduce((n, r) => n + read(r), 0);

module.exports = { match };
