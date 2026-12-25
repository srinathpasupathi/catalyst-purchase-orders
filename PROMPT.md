Set up this purchase order app on my Catalyst by Zoho project.

1. Read README.md and AGENTS.md. Run `npm run setup` and `npm test`.
2. Ask me for the company name, the delivery address, the time zone, the currencies, the last order number I used, the project ID and the org ID. Put the company data into `settings.json`.
3. Ask me who works with it, who approves up to which amount, and who sends orders, records deliveries and records invoices. Write `people.json`. Amounts are in the smallest unit: show me each limit as normal money and let me confirm it. Tell me if somebody's requests could never be approved.
4. Help me create the tables `PurchaseOrders` and `PurchaseEvents` exactly as in the README. `order_id`, `order_no` and `event_key` must have Is Unique ticked. Clear all permissions of `App User` in both.
5. Run `npm run keys` in a way that lets me save the keys. Do not commit `people.json`.
6. Ask me before you deploy. Then play one made-up order through: a request, a refused approval by the requester, an approval, two deliveries and an invoice with a price that is too high. Check that the difference is shown.
