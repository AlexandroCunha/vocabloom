# Payments

**Nothing can be bought until every setting below exists and no legal page has a gap or a draft note.** Until then, the plans page says "Not on sale yet". `node scripts/admin.js check` lists what is missing.

## How it works

1. The buyer picks a plan, a country and, for a trial, gives an e-mail address. They tick an empty box for each confirmation. The summary is right above "Order with obligation to pay".
2. `POST /api/checkout` checks all of it and opens Stripe's page, in English. The price comes from `STRIPE_PRICES`, never from the browser. If the owner of an account is logged in, the purchase goes to that account.
3. Stripe calls `POST /api/stripe-webhook`. The signature is checked against the exact text of the request.
4. The server creates a contract with its own balance and end date, and sends the confirmation with the code and the terms. Orders from outside the EU, and second trials, are closed instead.
5. **Renewals:** each paid invoice moves the end of the access. If a renewal is not paid, access stops 2 days after the paid period. Reminders go out before each renewal and before a trial ends.
6. **Ending:** stopping a renewal changes Stripe first. A withdrawal ends the access and the subscription at once. **You pay refunds by hand** ([`OPERATIONS.md`](OPERATIONS.md)).
7. **Refunds and disputes in Stripe:** a full refund of a purchase, or of the current period, ends the plan. A dispute pauses it until it is decided. Partial refunds change nothing.

Every step can run twice and in any order. Changes to one customer happen one at a time, under a lock. Paid orders never use the memory fallback.

## Plans

| Plan | Price | Balance | Opens when |
|---|---|---|---|
| teacher | €11.50 a month | 30 a month. Trial: 10 pages in 7 days, with a card | It has a price |
| credits, credits-200 | €16.50, €56 | 50 or 200, for 12 months | It has a price |
| school, school-plus, academy | €160, €315, €775 | 1,000, 2,000 or 5,000, for 12 months. Up to 15, 40 or 40 people | It has a price. Leave it out of `STRIPE_PRICES` until the school agreement is reviewed |
| student | €8.90 a month | 20 a month, and one each weekday | It has a price, **and** `STUDENT_MODE=1` ([conditions](legal/student-mode.md)) |

One conversion covers up to 2 pages. `test/plans.test.js` checks the margins with every conversion used, and with the fees of Stripe Tax and invoices: at least 70% for individuals and about 50% for schools (academy: 49.6%). The AI cost of €0.06 per conversion is an estimate, so compare it with the real cost.

## Settings (Vercel, Project Settings, Environment Variables)

Never put a key in the code, a chat or a screenshot. Use live keys **only for Production**, and test keys **only for Preview**. Give Preview its own database and its own `ACCESS_CODE_SECRET`.

| Name | Value |
|---|---|
| `STRIPE_SECRET_KEY` | A restricted key. **Write:** Checkout Sessions, Subscriptions. **Read:** Invoices and invoice payments, Disputes, Payment Methods. Stripe's names can be different, and Stripe's log shows any permission that is missing |
| `STRIPE_WEBHOOK_SECRET` | The signing secret of the webhook |
| `STRIPE_PRICES` | For example `teacher:price_...,credits:price_...`. A plan that is not in the list is not sold |
| `ACCESS_CODE_SECRET` | Create it with `openssl rand -base64 48`. **Keep a copy in a password manager and do not change it** |
| `RESEND_API_KEY` | A key that can only send, for vocabloom.io |
| `OPERATOR_EMAIL` | Where you get alerts, declarations and replies. Check it every day |
| `STRIPE_PORTAL_URL` | The login link of the customer portal |
| `RATE_LIMIT_SECRET` | Another long random secret |
| `DAILY_LIMIT_PAID` | 500 by default, for all paying customers together |
| `STRIPE_TAX` | `1` only after the VAT registration, when it is also added in Stripe |
| `STUDENT_MODE` | `1` only when every condition is met |
| `PUBLIC_URL` | Only if the site is not `https://vocabloom.io`. Always set it for Preview |

The shared database (Upstash) is needed too, on a paid plan. Upstash can delete a free database after one week without requests ([`legal/providers.md`](legal/providers.md)). Keep eviction off and every region in the EU. `eu-west-2` is London, which is not in the EU. Watch the use in Vercel.

## Stripe

1. **Account:** check that it can take payments and send payouts. Set the public name (Vocabloom), the statement descriptor (VOCABLOOM), the support contact, and the links to the terms and the privacy notice.
2. **Webhook:** `https://vocabloom.io/api/stripe-webhook`, for your account, with snapshot payloads and API version `2025-08-27.basil`. This is the same series as the version in `lib/stripe.js`. Select these events:
   - `checkout.session.completed`, `checkout.session.async_payment_succeeded`
   - `invoice.paid`, `invoice.upcoming`
   - `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.trial_will_end`
   - `charge.refunded`
   - `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`
3. **Billing settings:** set how many days before a renewal `invoice.upcoming` is sent (7 is a good start; check it in the review). Set the trial event to 3 days. Stripe must **not** send its own reminders for renewals and trials, because Vocabloom sends them. Switch on Stripe's e-mails for failed payments and expiring cards. Try again for **at most 3 weeks**, and then cancel the subscription. An account is deleted about 30 days after its access ends.
4. **Receipts:** switch on e-mails for successful payments and refunds. School plans also get an invoice (0.4%, at most US$2).
5. **Customer portal:** allow changing the card and seeing invoices. Switch off plan changes and cancellation, because My plan does that. Switch on the login link and copy it to `STRIPE_PORTAL_URL`.
6. **Tax:** all prices include tax. The tax codes are a question for the accountant.

## Test before the first sale

1. With a **test** key: `STRIPE_SECRET_KEY=... node scripts/stripe-test-setup.js`. It creates the test prices and prints `STRIPE_PRICES`. It refuses a live key.
2. Vercel protects Preview with a login, so Stripe cannot reach it. In Vercel, create a [bypass for automation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation). Use it only in the address of the **test** webhook: `https://your-preview-address/api/stripe-webhook?x-vercel-protection-bypass=your-secret`. Treat that address like a password, and delete the secret after the tests. For the test only, the legal pages must be complete, or sales stay closed.
3. Check each plan that will be on sale: order page, Stripe's page in English, e-mail with the terms, login, balance, a longer PDF, "Buy more", the portal, stopping and resuming, withdrawal with and without login, a lost code and a replaced code.
4. With Stripe's test clocks: a renewal and its reminder, the end of a trial and its reminder, and a payment that fails.
5. Also test: the same trial address and card again, a billing address outside the EU, a full and a partial refund, a disputed payment, and "Resend" on an event. Nobody may get a second code.
6. After the first deployment to production, a request without a signature must get **400** when the settings exist, or **503** when they do not: `curl -i -X POST https://vocabloom.io/api/stripe-webhook`
7. Buy the cheapest plan with a real card, check everything, and refund it.

## Not handled

- Stripe's page does not limit the country. An order from outside the EU is closed **after** the payment, so it needs a refund.
- A partial refund never ends a plan by itself. Use `end-contract` ([`OPERATIONS.md`](OPERATIONS.md)).
- When a customer uses the whole trial early, the plan still starts on its planned date.
