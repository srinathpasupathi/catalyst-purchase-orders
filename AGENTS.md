# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Purchase orders on Catalyst by Zoho. One Advanced I/O function that also serves the page, two Data Store tables.

- `functions/purchase_orders/lib/order.js`: the rules of one order: state from events, who may do what, what is saved
- `functions/purchase_orders/lib/match.js`: ordered, received, billed
- `functions/purchase_orders/lib/orders.js`: saving, repeated requests, the list
- `functions/purchase_orders/lib/input.js`: checks of everything that comes in
- `functions/purchase_orders/lib/store.js`: the only file with Catalyst SDK calls
- `functions/purchase_orders/page/`: the page, put into one HTML answer by `lib/page.js`. `money.js` turns text into whole amounts
- `functions/purchase_orders/settings.json`, `people.json`: company and people. `people.json` is not in git
- `dev/`: fake Catalyst API, local server, key maker. Never deployed

Commands: `npm run setup`, `npm test` (29 tests), `npm run dev`, `npm run keys`. Ask the user before `catalyst deploy --only functions:purchase_orders`.

## Catalyst facts this code relies on

- `@zcatalyst/auth` 1.0.1 and `@zcatalyst/datastore` 1.0.0, exact versions, stack `node24`. On Node 20, an install without a version silently gives 0.0.4.
- Pass `scope` to `zcAuth.init`, and always pass the app to the service class, so calls run with the scope you chose.
- An insert into a unique column is the only claim used here. A second insert with the same value fails with `DUPLICATE_VALUE`. A conditional UPDATE is not a lock; use an insert into a unique column.
- `LIMIT offset,count` counts from 1. By default, one SELECT gives at most 300 rows by default. ROWID order is not the order of insertion: sort events by `event_no`.
- Numbers come back as text. Failed calls reject with `{ statusCode, code, message }`. Log only code and message.

## Do not change

- `event_key` (`order ID.number`), `order_id` and `order_no` stay unique. Approvals, quantities and order numbers depend on them.
- Always read all events, decide, then insert the next number. After `DUPLICATE_VALUE`, read and decide again. Never reuse an old decision.
- Rows are only added. A correction is a new entry.
- Money and quantities are whole numbers everywhere. Never use `parseFloat` or `toFixed` for them.
- The requester never approves, whatever roles or amounts they have.
- `revise` removes all approvals. Every action carries the `revision` the person saw.
- Check for a repeated `actionId` before anything else, or a retry looks like an error.
- An order whose rows are damaged answers with an error. The list names it as `unreadable` and goes on. Never guess its numbers.
- `history[].id` is the ID of the click. The page uses it to see that a click was saved although the answer was lost.
- Do not store the status. If you need a faster list, a stored copy may only help to find orders, never to decide.
- Differences are added up line by line and never netted between lines.
- Only checked UUIDs and whole numbers go into a query. Text goes into the page with `textContent`.
- No keys in the repo. `people.json` holds hashes only.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
