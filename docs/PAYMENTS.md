# Payments

Nothing can be bought until **all** the settings below exist. Until then, the plans page shows "Not on sale yet".

## How it works

1. The customer picks a plan. `POST /api/checkout` opens a Stripe payment page. The price comes from `STRIPE_PRICES`, never from the browser.
2. Stripe calls `POST /api/stripe-webhook`. The signature is checked against the exact text of the request.
3. The server creates the customer in the shared database and e-mails the access code with Resend.
4. Each paid renewal (`invoice.paid`) moves the end of the access. If a renewal is not paid, access ends two days after the paid period.
5. "Terminate the contract here" stops the renewal in Stripe first. If that fails, nothing changes and the customer is told.
6. A withdrawal ends access and the subscription at once, confirms it to the customer and e-mails you. **You pay the refund by hand in Stripe, within 14 days.**

Every step can run twice without creating a second customer. Paid orders never use the memory fallback.

| On sale | Not on sale, and why |
|---|---|
| teacher, credits, credits-200, school | student: no student mode, and its legal conditions are missing. school-plus: no QR code in the school colours. academy: no white label, print pack or offline pack. |

The 7-day trial is not built. A plan goes on sale with `onSale: true` in `lib/plans.js`.

## Settings (Vercel, Project Settings, Environment Variables)

Never put a key in the code, a chat or a screenshot.

| Name | Value |
|---|---|
| `STRIPE_SECRET_KEY` | A restricted key with write access to Checkout Sessions and Subscriptions |
| `STRIPE_WEBHOOK_SECRET` | The signing secret of the webhook endpoint |
| `STRIPE_PRICES` | `teacher:price_...,credits:price_...,credits-200:price_...,school:price_...` |
| `RESEND_API_KEY` | A key that can only send, for vocabloom.io |
| `OPERATOR_EMAIL` | Where you receive refund notices and customers' replies |
| `STRIPE_TAX` | `1` only after you are registered for VAT and have added the registration in Stripe |
| `PUBLIC_URL` | Only if the site is not `https://vocabloom.io` |

The shared database (Upstash) is needed too. Use live keys for Production only, and test keys and test prices for Preview.
Check `DAILY_LIMIT_TOTAL` (150 by default): it also stops paying customers. Their own daily limit does not apply, only what they bought.

## Webhook endpoint in Stripe

Address: `https://vocabloom.io/api/stripe-webhook`. Events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `invoice.paid`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Replacing the signing secret: wait until no event is waiting to be repeated. An order that was started with the old secret
and not finished is refused with the new one, and stays visible as a failed event in Stripe.

## Before the first real sale

1. Buy each plan in test mode. Check the code e-mail, login, quota, cancellation and withdrawal.
2. In Stripe, send one event again and check that no second e-mail arrives.
3. Fill in every [placeholder] in the terms and the privacy notice, and have them reviewed.
4. Confirm that the Stripe account is active, and the VAT position with an accountant.
5. Check what the terms promise and the app does not do yet: the reminder before each renewal (section 7), and the separate
   confirmation about losing the right to withdraw (section 9). The payment page only asks to start the service now.

## Not handled

- A refund or a dispute made only in Stripe does not end the access.
- A lost code cannot be sent again, because only its hash is stored. Create a new one with `scripts/create-customer.js`.
