'use strict';
const { AppError, bad } = require('./errors');
const { createOrders, findPerson } = require('./orders');
const { page, PAGE_HEADERS } = require('./page');

const MAX_BODY_BYTES = 64 * 1024;
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'application/json; charset=utf-8' };

function createHandler({ getStore, settings, people, now, log = console }) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const route = `${req.method} ${url.pathname.replace(/\/+$/, '') || '/'}`;
      if (route === 'GET /') {
        res.writeHead(200, PAGE_HEADERS);
        return res.end(page);
      }
      const person = findPerson(req.headers['x-access-key'], people);
      if (route === 'GET /api/me') {
        const { company, deliverTo, zone, currencies } = settings;
        return send(res, 200, { name: person.name, roles: person.roles, approveUpTo: person.approveUpTo, company, deliverTo, zone, currencies });
      }
      const orders = async () => createOrders({ store: await getStore(req), settings, people, person, now, log });
      if (route === 'GET /api/orders') return send(res, 200, await (await orders()).list(url.searchParams.get('show') || 'all', readBefore(url.searchParams.get('before'))));
      if (route === 'POST /api/orders') return send(res, 200, await (await orders()).create(await readJson(req)));
      const [, method, id, actions] = /^(GET|POST) \/api\/orders\/([^/]+)(\/actions)?$/.exec(route) || [];
      if (method === 'GET' && !actions) return send(res, 200, await (await orders()).get(id));
      if (method === 'POST' && actions) return send(res, 200, await (await orders()).act(id, await readJson(req)));
      throw new AppError(404, 'not_found', 'No such route');
    } catch (err) {
      if (err instanceof AppError) return send(res, err.status, { error: err.code, message: err.message });
      // Chosen fields only: an SDK error can hold the request headers.
      log.error(`purchase_orders failed: ${err?.code || ''} ${err?.message}`);
      if (err?.statusCode === 429) return send(res, 503, { error: 'busy', message: 'Too many requests at the moment. It is safe to try again.' });
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. It is safe to try again.' });
    }
  };
}

function readBefore(value) {
  if (!value) return undefined;
  if (!/^\d{1,15}$/.test(value)) throw bad('before must be an order number');
  return Number(value);
}
async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new AppError(415, 'not_json', 'Send Content-Type: application/json');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new AppError(413, 'too_large', 'Body is too large');
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw bad('Body is not valid JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Body must be a JSON object');
  return body;
}
function send(res, status, body) {
  res.writeHead(status, HEADERS);
  res.end(JSON.stringify(body));
}
module.exports = { createHandler };
