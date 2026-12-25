const $ = (id) => document.getElementById(id);
const BASE = `${location.pathname.replace(/\/+$/, '')}/api/`;
const STORED_KEY = 'purchase-orders-key';
let key = sessionStorage.getItem(STORED_KEY) || '';
let me; // the person and the settings of the company
let order; // the order on the screen
let screenNo = 0; // goes up with each change of the screen, so a late answer is not shown
const pendingIds = new Map(); // what is being sent -> its ID, until it worked

const STATUS = {
  waiting: 'Waiting for approval', waiting_second: 'Waiting for a second approval', approved: 'Approved, not sent yet', rejected: 'Rejected', cancelled: 'Cancelled',
  sent: 'Sent to the supplier', part_received: 'Partly delivered', received: 'Delivered, invoice open', complete: 'Complete', closed: 'Closed',
  unreadable: 'This order cannot be read. Its rows in Data Store are damaged or missing',
};
const DID = {
  request: 'made the request', approve: 'approved', reject: 'rejected', revise: 'changed the order', cancel: 'cancelled the order', send: 'marked the order as sent',
  receive: 'recorded a delivery', invoice: 'recorded an invoice', void_invoice: 'voided an invoice', close: 'closed the order',
};
const LABEL = { approve: 'Approve', reject: 'Reject', revise: 'Change the order', send: 'Mark as sent to the supplier', receive: 'Record a delivery', invoice: 'Record an invoice', void_invoice: 'Void an invoice', cancel: 'Cancel the order', close: 'Close the order' };

function say(text, isBad) { $('notice').textContent = text; $('notice').className = `screen${isBad ? ' bad' : ''}`; if (isBad) $('notice').scrollIntoView({ block: 'nearest' }); }
function h(tag, props, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  put(e, ...children);
  return e;
}
// Replaces what is in an element, and leaves out parts that are not needed.
function put(e, ...children) { e.replaceChildren(...children.filter((c) => c || c === 0)); }
const money = (amount, currency) => formatMoney(amount, currency, me.currencies[currency]);
const when = (ms) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: me.zone }).format(ms);
const day = (ms) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: me.zone }).format(ms);

// Tries again when Catalyst is busy. Every call is safe to repeat.
async function call(path, body) {
  for (let tries = 1; ; tries += 1) {
    const usedKey = key;
    const res = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { 'x-access-key': key, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(25000) })
      .catch(() => { throw new Error(body ? 'No answer from the server. Look whether it was saved, then try again.' : 'No answer from the server. Try again.'); });
    const answer = await res.json().catch(() => undefined);
    if (res.ok && answer) return answer;
    if ((res.status === 429 || res.status === 503) && tries < 4) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * tries));
      continue;
    }
    if (answer?.error === 'wrong_key' && usedKey === key) forget();
    throw new Error(answer?.message || 'That did not work. Try again.');
  }
}
// The same content keeps its ID until it worked. So a second click, or a retry after
// a lost answer, cannot save anything twice.
async function save(path, idName, content) {
  const what = path + JSON.stringify(content);
  if (!pendingIds.has(what)) pendingIds.set(what, crypto.randomUUID());
  const answer = await call(path, { [idName]: pendingIds.get(what), ...content });
  pendingIds.delete(what);
  return answer;
}
async function run(form, work) {
  const buttons = form.matches('button') ? [form] : [...form.querySelectorAll('button')];
  if (buttons.some((b) => b.disabled)) return;
  buttons.forEach((b) => { b.disabled = true; });
  try { await work(); } catch (err) { say(err.message, true); } finally { buttons.forEach((b) => { b.disabled = false; }); }
}
function forget() {
  key = '';
  me = order = undefined;
  screenNo += 1;
  sessionStorage.removeItem(STORED_KEY);
  pendingIds.clear();
  $('retry').hidden = true;
  for (const id of ['orders', 'state', 'actions', 'panel', 'sheet', 'match', 'history', 'editor-lines']) $(id).replaceChildren();
  $('editor').reset();
  for (const id of ['who', 'list-view', 'editor', 'order-view']) $(id).hidden = true;
  $('key-form').hidden = false;
}

// ---- The list
let next = null;
async function loadList(older) {
  const screen = screenNo;
  const show = $('show').value;
  const answer = await call(`orders?show=${show}${older ? `&before=${next}` : ''}`);
  if (screen !== screenNo || show !== $('show').value) return;
  next = answer.next;
  const items = answer.orders.map((o) => (o.status === 'unreadable' ? h('li', {},
    h('div', {}, o.numberText),
    h('div', { className: 'late' }, STATUS.unreadable),
    h('div', { className: 'small' }, `Requested by ${o.requester}`)) : h('li', {},
    h('div', { className: 'top' }, h('a', { href: `#o/${o.id}` }, `${o.numberText}, ${o.supplier}`), h('strong', {}, money(o.total, o.currency))),
    h('div', { className: 'small' }, `${STATUS[o.status]}${o.waitingFor.length ? `: ${o.waitingFor.join(' or ')}` : ''}. Requested by ${o.requester}, ${day(o.createdAt)}`),
    o.problems > 0 && h('div', { className: 'late' }, 'Delivery or invoice does not match'),
    o.canApprove && h('div', { className: 'yours' }, 'You can approve this'))));
  if (older) $('orders').append(...items); else $('orders').replaceChildren(...items);
  $('more').hidden = next === null;
  $('list-end').textContent = next === null ? ($('orders').children.length ? 'These are all.' : 'No orders here.') : 'There are older orders that are not shown.';
}

// ---- The form for a request
function lineFields(line = {}) {
  const decimals = me.currencies[$('editor').elements.currency.value];
  const box = h('fieldset', { className: 'line' }, h('legend', {}),
    h('label', { className: 'wide' }, 'Item ', h('input', { name: 'item', maxLength: 100, required: true, value: line.item || '' })),
    h('label', {}, 'Quantity ', h('input', { name: 'qty', inputMode: 'numeric', required: true, value: line.qty ?? '' })),
    h('label', {}, 'Unit ', h('input', { name: 'unit', maxLength: 10, value: line.unit || 'pcs' })),
    h('label', {}, 'Price for one ', h('input', { name: 'price', inputMode: 'decimal', required: true, value: line.unitPrice === undefined ? '' : plain(line.unitPrice, decimals) })),
    h('button', { type: 'button', className: 'plain', onclick: () => { box.remove(); countLines(); } }, 'Remove'));
  $('editor-lines').append(box);
  countLines();
}
const plain = (amount, decimals) => formatMoney(amount, '', decimals).replace(/\s/g, '');
function countLines() {
  const boxes = [...$('editor-lines').children];
  boxes.forEach((box, i) => { box.querySelector('legend').textContent = `Line ${i + 1}`; box.querySelector('button').hidden = boxes.length === 1; });
  $('add-line').hidden = boxes.length >= 30;
  editorTotal();
}
function readLines() {
  const decimals = me.currencies[$('editor').elements.currency.value];
  const field = (box, name) => box.querySelector(`[name=${name}]`).value;
  return [...$('editor-lines').children].map((box) => ({ item: field(box, 'item'), unit: field(box, 'unit'), qty: parseQty(field(box, 'qty')), unitPrice: parseMoney(field(box, 'price'), decimals) }));
}
function editorTotal() {
  const lines = readLines();
  const known = lines.every((l) => l.qty > 0 && l.unitPrice !== undefined);
  $('editor-total').textContent = known ? money(lines.reduce((n, l) => n + l.qty * l.unitPrice, 0), $('editor').elements.currency.value) : 'fill in all quantities and prices';
}
function openEditor(existing) {
  const { elements } = $('editor');
  $('editor').reset();
  elements.currency.replaceChildren(...Object.keys(me.currencies).map((c) => h('option', {}, c)));
  $('editor-lines').replaceChildren();
  for (const name of ['supplier', 'supplierAddress', 'reason', 'currency', 'neededBy']) if (existing) elements[name].value = existing.order[name];
  for (const line of existing ? existing.order.lines : [undefined]) lineFields(line);
  $('editor-title').textContent = existing ? `Change ${existing.numberText}` : 'New request';
  $('editor-hint').textContent = existing ? `This makes version ${existing.revision + 1}. All approvals are gone, and the order must be approved again.` : '';
  $('editor-back').href = existing ? `#o/${existing.id}` : '#';
  $('editor').hidden = false;
}
$('editor').oninput = editorTotal;
$('add-line').onclick = () => lineFields();
$('editor').onsubmit = (e) => {
  e.preventDefault();
  run($('editor'), async () => {
    const { elements } = $('editor');
    const lines = readLines();
    lines.forEach((l, i) => {
      if (!(l.qty > 0)) throw new Error(`Line ${i + 1}: the quantity must be a whole number. For 2.5 kg, use 2500 g.`);
      if (l.unitPrice === undefined) throw new Error(`Line ${i + 1}: write the price like 1234.50, with at most ${me.currencies[elements.currency.value]} decimals.`);
    });
    const content = { ...Object.fromEntries(['supplier', 'supplierAddress', 'reason', 'currency', 'neededBy'].map((n) => [n, elements[n].value])), lines };
    const screen = screenNo;
    const saved = order ? await save(`orders/${order.id}/actions`, 'actionId', { type: 'revise', revision: order.revision, order: content }) : await save('orders', 'id', { order: content });
    if (screen !== screenNo) return;
    say(`${saved.numberText} is waiting for approval.`);
    location.hash = `#o/${saved.id}`;
  });
};

// ---- One order
function table(head, rows, foot) {
  const cells = (tag, values) => values.map((v, i) => h(tag, { className: i ? 'num' : '', ...(tag === 'th' && { scope: 'col' }) }, v));
  return h('table', {}, h('thead', {}, h('tr', {}, ...cells('th', head))), h('tbody', {}, ...rows.map((r) => (r instanceof Node ? r : h('tr', {}, ...cells('td', r))))), foot && h('tfoot', {}, h('tr', {}, ...cells('td', foot))));
}
function findingText(f, line) {
  const { currency } = order.order;
  return {
    over_delivered: `${f.value} ${line.unit} more delivered than ordered`,
    billed_not_received: `${f.value} ${line.unit} billed but not received`,
    billed_over_order: `${f.value} ${line.unit} more billed than ordered`,
    price_above_order: `Billed price is ${money(f.value, currency)} above the price of the order`,
  }[f.kind] || f.kind;
}
function showOrder(o) {
  order = o;
  // What is in the history is saved. The same content sent later is something new.
  for (const [what, id] of pendingIds) if (o.history.some((e) => e.id === id)) pendingIds.delete(what);
  const { currency, lines } = o.order;
  const valid = o.approved && !o.cancelled && !o.rejected;
  const last = o.cancelled || o.rejected || o.closed;
  put($('state'),
    h('strong', {}, `${o.numberText}: ${STATUS[o.status]}`),
    last && h('div', {}, `${last.person.name}: ${last.reason}`),
    ['waiting', 'waiting_second'].includes(o.status) && h('div', { className: o.waitingFor.length ? '' : 'late' }, o.waitingFor.length ? `Can give the final approval: ${o.waitingFor.join(', ')}` : 'Nobody who is left may approve this amount. Change or cancel the order.'),
    !o.sent && o.lastSentRevision > 0 && h('div', { className: 'late' }, `The supplier still has version ${o.lastSentRevision}. ${o.cancelled || o.rejected ? 'Tell them.' : 'Send the new version after the approval.'}`),
    o.cancelled && o.sent && h('div', { className: 'late' }, 'The supplier has this order. Tell them that it is cancelled.'),
    h('div', { className: 'small' }, `Requested by ${o.requester.name} for: ${o.order.reason}`));

  put($('actions'),
    ...o.can.map((type) => h('button', { type: 'button', className: ['approve', 'send', 'receive', 'invoice'].includes(type) ? '' : 'plain', onclick: (e) => start(type, e.target) }, LABEL[type])),
    valid && h('button', { type: 'button', className: 'plain', onclick: () => window.print() }, 'Print the order'));

  $('not-approved').hidden = valid;
  $('sheet').className = valid ? '' : 'screen';
  const final = o.approvals.find((a) => a.final);
  put($('sheet'),
    h('h2', {}, `Purchase order ${o.numberText}${o.revision > 1 ? `, version ${o.revision}` : ''}`),
    o.revision > 1 && h('p', {}, `Replaces version ${o.revision - 1}.`),
    h('div', { className: 'pair' },
      h('div', {}, h('h3', {}, 'Supplier'), h('div', {}, o.order.supplier), h('div', {}, o.order.supplierAddress)),
      h('div', {}, h('h3', {}, 'Deliver to'), h('div', {}, me.company), h('div', {}, me.deliverTo), o.order.neededBy && h('div', {}, `Needed by ${day(Date.parse(`${o.order.neededBy}T12:00:00Z`))}`))),
    table(['Item', 'Quantity', 'Price', 'Amount'], lines.map((l) => [`${l.no}. ${l.item}`, `${l.qty} ${l.unit}`, money(l.unitPrice, currency), money(l.qty * l.unitPrice, currency)]), ['Total without tax', '', '', money(o.total, currency)]),
    h('p', {}, final ? `Approved by ${o.approvals.map((a) => a.person.name).join(' and ')} on ${day(final.at)}. Please put the number ${o.numberText} on the delivery note and the invoice.` : 'Not approved.'));

  const m = o.match;
  const booked = o.receipts.length + o.invoices.length > 0;
  put($('match'), ...(booked ? [
    h('h2', {}, 'Ordered, received, billed'),
    table(['Item', 'Ordered', 'Received', 'Billed'], m.lines.flatMap((l) => [
      h('tr', {}, h('td', {}, `${l.no}. ${l.item} (${l.unit})`), ...[l.qty, l.received, l.billed].map((n) => h('td', { className: 'num' }, String(n)))),
      ...(l.findings.length || l.stillToCome ? [h('tr', { className: 'under' }, h('td', { colSpan: 4 },
        ...l.findings.map((f) => h('div', { className: 'late' }, findingText(f, l))),
        l.stillToCome > 0 && h('div', { className: 'small' }, `${l.stillToCome} ${l.unit} still to come`)))] : [])]),
    ['Amount', money(m.ordered, currency), '', money(m.billed, currency)]),
    m.extra > 0 && h('p', { className: 'late' }, `Other charges that are not on the order: ${money(m.extra, currency)}`),
    m.overBilled > 0 ? h('p', { className: 'alarm' }, `Do not pay in full yet: ${money(m.overBilled, currency)} is billed above what was ordered and received.`)
      : m.problems ? h('p', { className: 'alarm' }, 'Something does not match. See the lines above.') : h('p', {}, 'No difference found so far.'),
  ] : []));
  $('history').replaceChildren(...o.history.map((e) => h('li', {}, h('div', {}, `${e.person} ${DID[e.type]}`), ...eventText(e).map((t) => h('div', {}, t)), h('div', { className: 'small' }, when(e.at)))).reverse());
  $('order-view').hidden = false;
}
function eventText({ type, details: d }) {
  const { currency } = order.order;
  if (type === 'approve') return [`${money(d.total, currency)}. ${d.final ? 'Final approval' : 'First approval: a second person must approve'}`];
  if (type === 'receive') return [...d.lines.map((l) => `Line ${l.no}: ${l.qty > 0 ? '+' : ''}${l.qty}`), d.note].filter(Boolean);
  if (type === 'invoice') return [`Invoice ${d.invoiceNo}`, ...d.lines.map((l) => `Line ${l.no}: ${l.qty} at ${money(l.unitPrice, currency)}`), d.extra && `Other charges: ${money(d.extra, currency)}`].filter(Boolean);
  if (type === 'revise') return [`New total ${money(d.order.lines.reduce((n, l) => n + l.qty * l.unitPrice, 0), d.order.currency)}`];
  return d?.reason ? [d.reason] : [];
}
async function act(content) {
  const screen = screenNo;
  const { id, revision } = order;
  const path = `orders/${id}/actions`;
  const click = { ...content, revision };
  let saved;
  try {
    saved = await save(path, 'actionId', click);
  } catch (err) {
    // Show what is saved now. If this click is in it, only the answer was lost. If not, the form stays as it is.
    const sent = pendingIds.get(path + JSON.stringify(click));
    const now = key && await call(`orders/${id}`).catch(() => undefined);
    if (now && screen === screenNo) showOrder(now);
    if (!now?.history.some((e) => e.id === sent)) throw err;
    saved = now;
  }
  if (screen !== screenNo) return;
  closePanel();
  showOrder(saved);
  say(`Saved. ${saved.numberText}: ${STATUS[saved.status]}.`);
}
function closePanel() { $('panel').hidden = true; $('panel').replaceChildren(); }
function openPanel(title, fields, read) {
  $('panel').replaceChildren(h('h3', {}, title), ...fields, h('div', { className: 'row' }, h('button', {}, 'Save'), h('button', { type: 'button', className: 'plain', onclick: closePanel }, 'Do not save')));
  $('panel').hidden = false;
  $('panel').onsubmit = (e) => { e.preventDefault(); run($('panel'), async () => act(read())); };
  $('panel').querySelector('input, select').focus();
}
function start(type, button) {
  say('');
  const { lines, currency } = order.order;
  if (type === 'approve' || type === 'send') { closePanel(); run(button, () => act({ type })); return; }
  if (type === 'revise') { location.hash = `#e/${order.id}`; return; }
  const input = (name, label, props) => h('label', {}, `${label} `, h('input', { name, ...props }));
  const value = (name) => $('panel').elements[name].value.trim();
  if (type === 'receive') {
    openPanel('What arrived now?', [
      h('p', { className: 'small' }, 'Only this delivery, not the total. For a return or a mistake, write a minus, such as -2, and say why.'),
      ...lines.map((l) => input(`qty${l.no}`, `${l.no}. ${l.item} (${l.unit})`, { inputMode: 'text', autocomplete: 'off' })), input('note', 'Number of the delivery note, or the reason', { maxLength: 100 })],
    () => ({ type, note: value('note'), lines: readQuantities() }));
  } else if (type === 'invoice') {
    openPanel('What does the invoice say?', [
      h('p', { className: 'small' }, 'Copy the numbers from the invoice, not from the order. Prices without tax.'),
      input('invoiceNo', 'Invoice number', { maxLength: 50, required: true, autocomplete: 'off' }),
      ...lines.map((l) => h('fieldset', { className: 'line two' }, h('legend', {}, `${l.no}. ${l.item}`), input(`qty${l.no}`, `Quantity (${l.unit})`, { inputMode: 'numeric', autocomplete: 'off' }), input(`price${l.no}`, 'Price for one', { inputMode: 'decimal', autocomplete: 'off' }))),
      input('extra', `Other charges that are not on the order (${currency})`, { inputMode: 'decimal', autocomplete: 'off' })],
    () => ({ type, invoiceNo: value('invoiceNo'), extra: readMoney(value('extra') || '0', 'Other charges'), lines: readQuantities().map((l) => ({ ...l, unitPrice: readMoney(value(`price${l.no}`), `Line ${l.no}`) })) }));
  } else if (type === 'void_invoice') {
    openPanel('Void an invoice that was entered wrongly', [
      h('label', {}, 'Invoice ', h('select', { name: 'eventNo' }, ...order.invoices.filter((i) => !i.voided).map((i) => h('option', { value: i.eventNo }, i.invoiceNo)))),
      input('reason', 'Reason', { maxLength: 300, required: true })], () => ({ type, eventNo: Number(value('eventNo')), reason: value('reason') }));
  } else {
    openPanel(LABEL[type], [input('reason', 'Reason', { maxLength: 300, required: true })], () => ({ type, reason: value('reason') }));
  }

  function readQuantities() {
    const found = lines.filter((l) => value(`qty${l.no}`) !== '').map((l) => {
      const qty = parseQty(value(`qty${l.no}`));
      if (!qty) throw new Error(`Line ${l.no}: the quantity must be a whole number, or empty.`);
      return { no: l.no, qty };
    });
    if (type === 'invoice') for (const l of lines) if (value(`price${l.no}`) !== '' && value(`qty${l.no}`) === '') throw new Error(`Line ${l.no}: there is a price but no quantity.`);
    if (!found.length) throw new Error('Fill in at least one quantity.');
    return found;
  }
  function readMoney(text, name) {
    const amount = parseMoney(text, me.currencies[currency]);
    if (amount === undefined) throw new Error(`${name}: write the price like 1234.50, with at most ${me.currencies[currency]} decimals.`);
    return amount;
  }
}

// ---- Which screen
async function route() {
  if (!key) return;
  const screen = screenNo += 1;
  $('retry').hidden = true;
  try {
    const mine = me || await call('me');
    if (screen !== screenNo) return;
    me = mine;
    sessionStorage.setItem(STORED_KEY, key);
    $('key-form').hidden = true;
    $('who').hidden = false;
    $('me').textContent = me.name;
    for (const id of ['list-view', 'editor', 'order-view']) $(id).hidden = true;
    closePanel();
    order = undefined;
    const [, view, id] = /^#(o|e)\/([0-9a-f-]{36})$/.exec(location.hash) || [];
    if (location.hash === '#new') openEditor();
    else if (id) {
      const found = await call(`orders/${id}`);
      if (screen !== screenNo) return;
      if (view === 'o' || !found.can.includes('revise')) showOrder(found);
      else { order = found; openEditor(found); }
    } else {
      $('orders').replaceChildren();
      $('more').hidden = true;
      $('list-end').textContent = 'Loading';
      $('list-view').hidden = false;
      await loadList();
    }
  } catch (err) {
    if (screen !== screenNo && key) return;
    say(err.message, true);
    $('list-end').textContent = '';
    $('retry').hidden = !key;
    $('to-list').hidden = !location.hash;
  }
}
$('key-form').onsubmit = (e) => {
  e.preventDefault();
  const form = e.target;
  run(form, async () => {
    key = form.elements.key.value.trim();
    say('');
    await route();
    if (me) form.reset();
  });
};
$('forget').onclick = () => { forget(); say(''); };
$('show').onchange = () => { say(''); route(); };
$('again').onclick = () => { say(''); route(); };
$('more').onclick = (e) => run(e.target, () => loadList(true));
window.onhashchange = () => { if (!location.hash || location.hash === '#new') say(''); route(); };
route();
