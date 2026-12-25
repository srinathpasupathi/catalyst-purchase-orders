# Test results

What happened when this app ran on a live Catalyst project. All people, suppliers and orders were made up.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

## Setup

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development, shared with other tests |
| Data centre | India (`.in`) |
| Function | Advanced I/O, stack `node24` |
| Tables | Columns as in the README, created through the API. All `App User` permissions cleared |

These are observations from one day, not guarantees.

```bash
cp functions/purchase_orders/people.example.json functions/purchase_orders/people.json
npm run keys
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only functions:purchase_orders --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
```

`people.json` was uploaded although Git ignores it: the function does not start without it, and the keys worked.

These things were changed after a review and the first tests:

- a closed order that was changed, approved and sent again was still shown as closed;
- one damaged order stopped the whole list;
- when a list or an order could not be loaded, the page offered no way to try again;
- when a delivery was saved but the answer was lost, a second delivery with the same content could be taken for a repeat.

The main path, the HTTP tests at the same moment and the list were run again with the final code.

## Approval

The limit of Mia is 500.00 EUR.

| Test | Answer |
|---|---|
| 500.00 EUR, approved by Mia | 200, approved |
| 500.01 EUR, approved by Mia | 200, waiting for a second approval |
| Mia approves it again | 409 `second_person` |
| Mark as sent before the second approval | 409 `not_approved` |
| Max approves too | 200, approved |
| An approver approves or rejects the own request | 403 `not_allowed` |
| An order in JPY, approved by somebody without an amount in JPY | 403 `not_allowed` |
| Mark as sent without the role | 403 `not_allowed` |
| Approve version 1 after the order was changed | 409 `changed` |

## Money

Ordered: 10 chairs at 40.00 and 1 table at 100.00. Delivered: 12 chairs and 1 table. Billed: 12 chairs at 41.00, 2 tables at 90.00 and 5.00 of other charges.

| | Expected | Answer |
|---|---|---|
| Billed | 492.00 + 180.00 + 5.00 | 677.00 |
| Chairs, above what is due | 492.00 - 400.00 | 92.00 |
| Tables, above what is due | 180.00 - 100.00 | 80.00 |
| Together, with the other charges | 177.00 | 177.00 |

After the invoice was voided, 0.00 was billed. After 2 chairs went back and the right invoice came, the order was complete with no difference.

30 lines of 7 pieces at 1,428,571,428.57 gave exactly 299,999,999,999.70. Prices of `10.5`, `"100"` and `-1` and a quantity of 0 were refused with 400.

## At the same moment, over HTTP

Six rounds of each. Catalyst itself refused some requests with 429, because many arrived at once. They were sent again with the same ID.

| 20 at once | First answers | After sending the refused ones again |
|---|---|---|
| Different deliveries of 3 pieces on one order | 13 to 15 saved, 5 to 7 refused with 429 | 60 pieces, 20 entries, every round |
| Different requests | 13 to 17 saved, 3 to 7 refused with 429 | 20 different numbers without a gap, every round |

After each round of deliveries, all 20 were sent once more with the same `actionId`. All got 200, and it stayed at 60 pieces.

In two more rounds, one delivery was sent 20 times: one entry. One request was sent 20 times: one order.

Two returns of 3 pieces with 5 received, at once, twice: one was saved, the other got 409. 2 pieces were left.

The app's own 503 `busy` did not appear in any of these tests.

## At the same moment, inside one function

Calls over HTTP do not arrive at exactly the same moment. So the same code also ran in a temporary function that started all calls together with `Promise.all`. That function is not part of this repo.

| Test | Rounds | Result |
|---|---|---|
| 20 deliveries on one order | 6 | all saved, 60 pieces, 1.1 to 1.8 s for all 20 |
| 20 requests | 6 | 20 different numbers, 0.9 to 1.8 s for all 20 |
| 50 deliveries on one order | 1 | all saved, 150 pieces, 3.0 s |
| 50 requests | 1 | 50 different numbers, 2.6 s |

## An approval against a change

Mia approves 500.00 EUR while the requester changes the order to 500.01 EUR. 40 rounds over HTTP and 60 inside one function:

| | Rounds |
|---|---|
| The approval came first and was removed by the change | 51 |
| The change came first and the approval got 409 `changed` | 49 |
| The new version was approved | 0 |

## Long texts

The app saves an order of at most 9,000 characters as JSON. An order with 30 lines full of quotes, backslashes, accents, Chinese characters and emoji came to exactly 9,000. It was saved, and read back exactly as sent. With 9,001 characters it was refused with 400.

## The list

- 840 orders, read 20 at a time: each one once, newest first, 43 calls in 6.9 s.
- With 747 orders, 400 of them with 4 entries, the first 20 took 0.2 to 0.3 s. A filter that found nothing in the newest 300 orders took about 0.5 s and said that there are older ones.
- "Orders with a problem" found an order that was about 400 numbers back, within three calls.

## Keys and bad input

- No key and a wrong key: 401 on all five routes that were tried, reading and writing. No hash in the answer of `/api/me`.
- A quote in an ID or in `before`: 400, before any query. Broken JSON or a list instead of an object: 400. `text/plain`: 415. A body of 70 kB: 413.

## The page

The live address sent the current page with its security headers. No key was entered there. On a local copy with the fake Catalyst API, the page was used at 375 and 1280 pixels, in light and dark mode. Nothing was wider than the screen.

| On the local copy | What the page showed |
|---|---|
| The list could not be loaded | "No answer from the server", a button "Try again" and no old orders |
| An order could not be loaded | The error, "Try again" and a link back to the list |
| A delivery was saved but the answer was lost | "Saved", counted once. The same delivery entered again was a second one |

## Not tested

- The page after entering a key on a live project
- A connection that breaks while saving, and damaged rows (only locally)
- The table and permission steps in the console
- Printing on paper
- The Production environment and other data centres
