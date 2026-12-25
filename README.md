# Purchase orders on Catalyst by Zoho

A purchasing app for a small company on Catalyst by Zoho. It takes a purchase from the request through approval, order and part deliveries to the invoice, and shows where the invoice does not match what was ordered and received (three-way match).

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

- **Approval limits.** Each approver has an amount for each currency. Above it, their approval is only the first one, and another person with a high enough amount must approve too. Nobody approves their own request.
- **A change needs a new approval.** It makes a new version and removes all approvals. An approval that was meant for the old version is refused.
- **Part deliveries.** Each delivery is a new entry that is never changed. Two people can record deliveries at the same moment and both count.
- **A clear comparison.** Too much delivered, billed but not received, more billed than ordered, a higher price, and charges that nobody ordered are each shown, with the amount to question.
- **Clicking twice does nothing twice.** Each click carries an ID, so a repeated request is recognised.
- **An order to print.** The page prints the order for the supplier. Without a valid approval it prints a warning instead.

```
browser                          the function serves the page itself
   |  x-access-key: one key for each person
   v
purchase_orders (functions/)     Advanced I/O function, Node 24
   |                             people.json: names, roles, amounts, key hashes
   v
PurchaseOrders                   Data Store: one row for each request, with its number
PurchaseEvents                   Data Store: every later step, only ever added
```

The status of an order is not stored. It is always worked out from its entries. Each entry has the next number of its order, and a unique column lets only one entry have that number. If two people act at once, one of them is refused, reads the order again and decides again.

## Status

Run live on 25 December 2026 in the Development environment, with made-up people and orders:

- one order from the request to the invoice, with approval limits, two approvers, returns, a voided invoice and the amounts of the comparison;
- 20 deliveries at once on one order, over HTTP and inside one function: none lost and none counted twice, also when every request was sent again with the same ID;
- 20 requests at once: 20 different order numbers each time;
- an approval and a change at the same moment, 100 times: the approval never covered the new version;
- texts with quotes, accents and emoji up to the longest order this app saves, the list with 840 orders, wrong keys and bad input.

[RESULTS.md](RESULTS.md) has the numbers. **Not tested live:** the page after entering a key (it was used on a local copy at 375 and 1280 pixels, in light and dark mode), a connection that breaks while saving, rows that were deleted or edited by hand, the console steps for tables and permissions (they were set through the API), and the Production environment. Nothing was printed on paper.

Also tested locally with 29 automated tests on Node.js 24. They run the real function and the real `@zcatalyst` packages against a small fake of the Catalyst API (`dev/fake-catalyst.js`), and include lost answers and damaged rows.

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` serves the app on `http://127.0.0.1:3000` with made-up orders in memory, and prints a key for each of five made-up people.

## Set it up yourself

### 1. Tables

Create two tables in Data Store. Tick Is Unique when you create the column: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). The function checks these columns and saves nothing if one of them is not unique.

`PurchaseOrders`

| Column | Type | Settings |
|---|---|---|
| `order_id` | VarChar, 36 | **Is Unique**, mandatory |
| `order_no` | BigInt | **Is Unique**, mandatory. The order number |
| `person_id` | VarChar, 30 | who made the request |
| `person_name` | VarChar, 100 | |
| `at_ms` | BigInt | when |
| `details` | Text | the first version of the order, as JSON |

`PurchaseEvents`

| Column | Type | Settings |
|---|---|---|
| `event_key` | VarChar, 45 | **Is Unique**, mandatory. Order ID and number of the entry |
| `order_id` | VarChar, 36 | |
| `event_no` | Int | 1, 2, 3 for each order |
| `action_id` | VarChar, 36 | the ID of the click |
| `asked_hash` | VarChar, 32 | recognises a repeated click |
| `event_type` | VarChar, 20 | `approve`, `receive`, `invoice` and so on |
| `person_id` | VarChar, 30 | who did it |
| `person_name` | VarChar, 100 | |
| `at_ms` | BigInt | when |
| `details` | Text | quantities, prices and reasons, as JSON |

In both tables, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. A new table can have Select switched on for that role.

### 2. Your company

Edit `functions/purchase_orders/settings.json`:

- `company` and `deliverTo`: printed on the order
- `zone`: an [IANA time zone](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones) such as `Asia/Kolkata`
- `numberPrefix` and `firstNumber`: to continue the numbers of your spreadsheet
- `currencies`: each code with its number of decimals, such as `"EUR": 2` or `"JPY": 0`. **Never change the decimals of a currency that is in use, and never remove it.**

### 3. Your people

```bash
cp functions/purchase_orders/people.example.json functions/purchase_orders/people.json
```

Replace the made-up people with yours:

| Field | Meaning |
|---|---|
| `id` | short, lower case, never changed and never given to somebody else. "Not your own request" compares this ID |
| `name` | saved with everything this person does |
| `roles` | `order`: mark orders as sent. `receive`: record deliveries. `invoice`: record invoices and close orders |
| `approveUpTo` | for approvers, an amount for each currency **in the smallest unit**: `{ "EUR": 50000 }` is 500.00 EUR |

Everybody can make requests and see all orders. For the largest orders you need two approvers with a high enough amount, or one of them cannot get their own requests approved.

```bash
npm run keys
```

This prints a key for each person, once, and saves only its hash in `people.json`. Give each person their own key in a safe way. Git ignores `people.json`: keep a copy of it.

### 4. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only functions:purchase_orders
```

`init` may reformat `catalyst.json`. The content must stay the same. `people.json` is uploaded with the function although Git ignores it. The app is at `https://YOUR_APP_DOMAIN/server/purchase_orders/`.

Before you rely on it, play one order through with two people: a request, an approval, two deliveries and an invoice with a wrong price.

To add or remove a person, or to replace a lost key, edit `people.json` (remove the `keyHash` for a new key), run `npm run keys` and deploy again.

## The steps of an order

| Action | Who | When |
|---|---|---|
| `approve` | an approver, never the requester | waiting for approval |
| `reject` | an approver, never the requester | waiting for approval |
| `revise` | the requester | until the first delivery or invoice |
| `cancel` | the requester or an approver | until the first delivery or invoice |
| `send` | role `order` | approved |
| `receive` | role `receive` | sent |
| `invoice`, `void_invoice` | role `invoice` | sent |
| `close` | role `invoice` | sent, for example if the rest never comes |

An approver whose amount covers the order can approve it alone. The order of the two approvals is only fixed for the smaller one: it must come first.

## API

All routes need `x-access-key`. Amounts are whole numbers in the smallest unit of the currency.

```bash
API=https://YOUR_APP_DOMAIN/server/purchase_orders/api

# A request. You make the ID, and send the same one if you try again.
curl -X POST "$API/orders" -H "x-access-key: KEY_OF_EMMA" -H "Content-Type: application/json" -d '{
  "id": "0b9f8f0e-1c7e-4a57-9d3e-5f1f0a7b2c11",
  "order": { "supplier": "Sample Furniture Ltd", "currency": "EUR", "reason": "New meeting room",
    "lines": [{ "item": "Chair", "unit": "pcs", "qty": 8, "unitPrice": 11900 }] } }'

# Any action: its own ID, and the version of the order that you looked at.
curl -X POST "$API/orders/0b9f8f0e-1c7e-4a57-9d3e-5f1f0a7b2c11/actions" -H "x-access-key: KEY_OF_MAX" -H "Content-Type: application/json" \
  -d '{ "actionId": "5d2c1c0a-6a43-4c0e-8a4e-0c7f6f2b9a01", "type": "approve", "revision": 1 }'

# A delivery (key of a person with the role "receive")
#   { "actionId": "...", "type": "receive", "revision": 1, "note": "DN-1", "lines": [{ "no": 1, "qty": 5 }] }
# An invoice (role "invoice")
#   { "actionId": "...", "type": "invoice", "revision": 1, "invoiceNo": "INV-77", "extra": 0, "lines": [{ "no": 1, "qty": 8, "unitPrice": 11900 }] }

curl -H "x-access-key: KEY_OF_EMMA" "$API/orders/0b9f8f0e-1c7e-4a57-9d3e-5f1f0a7b2c11"
curl -H "x-access-key: KEY_OF_EMMA" "$API/orders?show=problems"
```

`show` can be `all`, `approve` (waiting for you), `open` or `problems`. One answer has at most 20 orders and looks at up to 300. If `next` is not `null`, there are older ones: add `&before=` and that number.

| Answer | Meaning |
|---|---|
| 400 `invalid_input` | the message says what is wrong |
| 401 `wrong_key` | |
| 403 `not_allowed` | this person may not do this |
| 409 `changed` | there is a newer version of the order: look at it again |
| 409, other codes | the order is not in the right state, or an ID was used for something else |
| 503 `busy`, or 429 from Catalyst itself | wait a moment and send the same request again, with the same ID |

## How the comparison counts

For each line, only goods that were both ordered and received are due, at the price of the order. What is billed above that is shown as "billed above what was ordered and received". It is added up line by line, so a line that was billed too low does not hide another one.

A return or a typing mistake is a new delivery with a minus and a reason. A wrong invoice is voided and entered again.

## Things that can catch you out

- **It compares, it does not pay.** The app shows a difference but does not stop anybody from paying in another program.
- **Amounts are without tax.** Enter the prices of the invoice without tax. Freight belongs on the order as its own line, or it is shown as a charge that nobody ordered.
- **Quantities are whole numbers.** For 2.5 kg, order 2500 g with the price for one gram, or 5 bags. Prices are whole cents too: if one gram costs less than a cent, use a larger unit.
- **Invoice numbers are compared within one order.** The same invoice entered on two orders is not noticed. Credit notes are not supported.
- **Only approval is separated.** One person can have several roles and can receive or bill what they requested. Decide who gets which role.
- **A key is a person.** Whoever has two keys can approve their own request. For sign-in with accounts, use [Catalyst Authentication](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/introduction/).
- **Rejected and cancelled requests keep their number.** So numbers in the hands of suppliers have gaps, but none is used twice.
- **While a change waits for approval, no delivery can be recorded.** If goods arrive in that time, decide about the change first. After a delivery the order cannot be changed any more: make a new order for the difference.
- **The app sends nothing.** Print the order or save it as a PDF in the browser, send it yourself, and then click "Mark as sent". Approvers get no message either: they look at "waiting for me".
- **Do not edit or delete rows in the console.** The app only adds rows, but anybody with console access can change them. If an entry in the middle is missing, the order answers with an error and is not shown with wrong numbers, and the list names it as an order that cannot be read. A missing last entry is not noticed.
- **Use Node.js 22 or later on your own machine too.** On Node.js 20, `npm install @zcatalyst/auth` without a version installed 0.0.4 instead of 1.0.1, with no error. The versions here are pinned for that reason.
- **This example sets its own limits:** 30 lines for each order, 200 entries for each order, quantities up to 1,000,000.

## When not to use this

Use something else if you need tax, budgets, stock, supplier accounts, payments or bookkeeping. For those, look at a finished product such as [Zoho Books](https://www.zoho.com/books/) or [Zoho Inventory](https://www.zoho.com/inventory/). Ask your accountant whether this record is enough where you are.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-asset-tracker](https://github.com/srinathpasupathi/catalyst-asset-tracker): track who has which laptop, camera or key
- [catalyst-client-portal](https://github.com/srinathpasupathi/catalyst-client-portal): give clients a portal for projects, documents and approvals
- [catalyst-contract-renewals](https://github.com/srinathpasupathi/catalyst-contract-renewals): track contracts and decide before the notice period ends
- [catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals): submit, approve and reject expenses with an audit trail

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

[MIT](LICENSE)
