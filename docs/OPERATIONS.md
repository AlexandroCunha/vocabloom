# Operations: looking after customers

The commands need the production settings, and they are the same as in `.env.example`. Put them in a file called `.env` on an encrypted computer. Git ignores this file. **Never paste a key in a chat, a ticket or a screenshot.** To find a customer, search for the e-mail address in Stripe and copy the order number of the Checkout Session (`cs_live_...`).

Run `node scripts/admin.js` with one of these commands. The top of the file explains each one.

## E-mails that need an answer

| E-mail | What to do |
|---|---|
| **A customer withdrew** (while logged in) | The access and the subscription have already ended. Pay the refund below **within 14 days**. Do every step listed as failed. |
| **A declaration was made with the public form** | Check in Stripe that the order belongs to this e-mail address. If not, ask, but **keep the date and time of the declaration**. *Withdrawal:* use the date of the declaration to check the period. Run `end-contract --order ... --yes`. It ends only that purchase, stops its subscription and shows the share for the refund. Pay the refund and write to the customer. *Termination:* set the subscription in Stripe to end with the current period, and write to the customer. |
| **The confirmation could not be sent** | Send it by hand **the same day**, with the text, the date and the time of the declaration. |
| **Stripe event could not be handled** | Open the event in Stripe. Fix the cause, then choose "Resend". It is safe to repeat. If someone paid and has no code, write to them. |
| **Refund an order in full** (outside the EU) | Refund it in Stripe within 14 days. The buyer already knows. |
| **An invoice was paid after the contract had ended** | Refund that invoice in full. |
| **An invoice was paid, but the account was deleted** | Stop the subscription, refund the invoice and write to the customer. Check that Stripe does not retry for more than 3 weeks. |
| **A payment is disputed** | The plan is paused, unless it is only a question from the bank. Answer in Stripe before its deadline. |
| **`DAILY_LIMIT_PAID` was reached** | Paying customers cannot convert until midnight UTC. Check the use and the AI cost. If it is normal, raise the limit and redeploy. |

## Refund after a withdrawal

1. Did the buyer ask us to start early? Check that `consents` in the order's metadata in Stripe includes `start`. **If not, refund everything.**
2. Otherwise, refund the paid amount × the share that was not used. The e-mail gives this share. *Example: €16.50 paid, and 10 of 50 used, so 80% was not used. Refund €13.20.*
3. Nothing used, or a free trial: refund everything that was paid. After a trial, do not charge for the pages of the trial. If a paid month had already started, the share in the e-mail is for that month.
4. Refund in Stripe to the same payment method, and write to the customer. If you are not sure, refund more, not less.
5. When the service was used completely, ask the solicitor before you refuse a refund.

## Codes

- **Lost code:** the customer chooses "I lost my code". You can also use `resend-code`.
- **Leaked code:** the customer replaces it in My plan. You can also use `replace-code ... --yes`. Codes go only to the e-mail address of the first order.
- **Lost access to that e-mail address:** check who the person is with their Stripe receipts. Then change the plan by hand. Never send a code to a new address only because someone asks.
- **`ACCESS_CODE_SECRET`:** keep a copy in a password manager. If it changes, current codes still work, but "I lost my code" then creates a new one. An order that was being delivered at that moment needs attention. If it leaks, change it, replace every customer's code, and follow the [breach plan](legal/breach-plan.md): someone who also has the order numbers could work out the codes.

## Data requests (GDPR)

Check who is asking. Answer without undue delay, and normally within one month.

- **Access:** send the result of `show`, and the customer's data from Stripe, Resend and your mailbox. Remove the hashes of codes (`key`, `ownerKey`) first.
- **Deletion:** end each plan with `end-contract` or wait until it ends, then use `delete ... --yes`. It removes the account, its codes and balances. A short note stays for 90 days so that an old Stripe event cannot bring it back. The hashes for the free trial stay for 2 years. Then delete what you may delete in Stripe, Resend, your mailbox and the backups.
- **A school's data:** send the request to the school and help it.

## Change the terms, the prices or a provider

1. Change the pages. For new terms, also change their date and `TERMS_VERSION` in `lib/legal.js`. Run `npm test`.
2. Write the message to a text file. Say what changes, when, and how to end the contract with a refund for the unused part. Run `notify --subject "..." --text-file message.txt` to see how many people would get it. Then add `--yes`.
3. Send it **at least 30 days before**. If some messages fail, run the same command **within 24 hours**: nobody gets it twice. Write by hand to customers who were added by hand.
4. If someone ends their contract because of the change, do not charge them, and refund the unused part.

## Backups

- **Every week, and before each release:** `backup --file backups/YYYY-MM-DD.json`. Store it on an encrypted device, outside shared folders. **Delete backups after 30 days.** Also switch on Upstash's own backups if your plan has them. Check that eviction is off, or Upstash can delete accounts when it is full.
- **Test it** every three months with a separate, empty database. Never with the real one.
- **Restore:** `restore --file ... --yes`. It only adds what is missing and never replaces newer data.

### After restoring

A backup does not know what happened after it was made. **Close sales first** by removing `STRIPE_PRICES` and redeploying. Then:

1. Compare with Stripe: end plans that were refunded, withdrawn or lost in a dispute since the backup. **Restoring can bring their access back.**
2. Delete again every customer who was deleted since the backup.
3. In Stripe, resend the events since the backup. This brings back new orders and renewals.
4. Codes that were replaced after the backup are old again, so replace them again. Codes of colleagues made after the backup are missing, and removed ones can work again. Tell those schools. Balances can be too high.
5. Follow the [breach plan](legal/breach-plan.md): losing data is also a breach. Then open sales again.

## Branding for a school

This is an extra service without an online price. Agree the price and the work first. Then use `feature --order ... --add branding-setup` and `branding --order ... --name "..." --colour "#123456"`. The school can also change both in My plan.

## Regular checks

| When | What |
|---|---|
| Every day | The operator's mailbox, and failed events in Stripe |
| Every week | Backup, AI cost, Vercel logs, refunds that are due |
| Every month | Failed and disputed payments, and the limits. Delete mailbox messages that are past the periods in the privacy notice |
| Every three months | Test a restore, check who can open each account, and go through `legal/providers.md` again |
| Every year | Records in Stripe and the mailbox that are past the periods in the privacy notice, legal pages, record of processing, impact assessment, breach plan, and the date in `security.txt` |
