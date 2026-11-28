# Launch list

The 53 points of the review of 28 November 2026, in the same order.

- **Done:** built, and covered by automated tests where possible. Stripe, Resend and the AI were replaced by fake services. **No real or test-mode payment has been made yet.**
- **Draft:** written, but it needs your facts or a review.
- **You:** only you can do it.

**This version was published on vocabloom.io on 28 November 2026, with sales closed.** **Do this now:** convert a real worksheet there, and check its machine-readable AI note (point 19).

Nothing can be sold yet. `node scripts/admin.js check` lists the settings and the gaps in the legal pages.

## 1. Errors

| # | Point | Status |
|---|---|---|
| 1 | Access could come back after a withdrawal | **Done.** Changes run one at a time, under a lock. An ended contract stays ended |
| 2 | Withdrawal refused on the 14th day | **Done.** Accepted until the end of the 19th day. The legal period is still 14 days |
| 3 | No time in the confirmation of a withdrawal | **Done.** It has the content, the date and the time |
| 4 | Privacy notice did not match the app | **Done.** Rewritten. Tests check its main facts |
| 5 | Wrong text about lost codes | **Done.** Lost codes can be sent again |
| 6 | README said that `main` is protected | **No change needed.** The review was wrong: the ruleset "Protect main" is active |

## 2. Promises

| # | Point | Status |
|---|---|---|
| 7 | Reminder before a renewal | **Done.** You: choose the number of days in Stripe |
| 8 | Request to start early, and loss of the right to withdraw | **Done.** A separate empty box, recorded and repeated in the e-mail |
| 9 | Withdraw or terminate without a code | **Done.** A public form, linked from the first page |
| 10 | Share to refund | **Done.** In the notice and in `end-contract`. A person pays the refund |
| 11 | EU only | **Done**, with one limit: an order from outside the EU is closed after the payment, and must be refunded |
| 12 | Number of teachers in a school plan | **Done.** A code for each person, up to the limit of the plan |
| 13 | Short links by plan, and none for students | **Done.** The server checks it. Every plan except the student plan has them |
| 14 | Data processing agreement for schools | **Draft** (`public/school-agreement.html`), accepted when ordering. Needs a review |
| 15 | Tell customers about changes | **Done** (`notify`). Refunds for the unused part are paid by hand |
| 16 | Age and acceptance of the terms | **Done.** An empty box. The age is declared, not verified |
| 17 | Log out | **Done** |
| 18 | Data access and deletion | **Done** (`show`, `delete`). Stripe, Resend, mailbox and backups by hand |
| 19 | Marking of AI content | **Draft.** A visible note at the end of every interactive page and printed worksheet, and a machine-readable note in new worksheets. On 28 November 2026 the operator said that this marking is enough. No legal advice about it is recorded here. The visible note has been on vocabloom.io since 28 November 2026. **The machine-readable note still has to be checked there with a real conversion. The date may be 2 December 2026** |

## 3. Functions needed to sell

| # | Point | Status |
|---|---|---|
| 20 | Pages in each conversion | **Done.** One conversion for every 2 pages, up to 20 pages. Longer PDFs need a confirmation |
| 21 | Balance in My plan | **Done** |
| 22 | Lost and leaked codes | **Done** |
| 23 | More purchases in one account | **Done.** Balances stay separate. To change between school plans, customers write to you |
| 24 | Change the card, see invoices | **Done.** You: create the portal link in Stripe |
| 25 | Refunds and disputes made in Stripe | **Done.** Partial refunds change nothing |
| 26 | Receipts and invoices | **Done** for school invoices, with the fee in the margins. You: switch on receipts in Stripe |
| 27 | Limits shared by a whole school | **Done.** Counted for each person. Typing mistakes cannot block customers |
| 28 | Daily limit shared by everyone | **Done.** Separate limits for teachers and customers, with an alert |
| 29 | Backup | **Done** (`backup`, `restore`). You: run it every week and test a restore. **It is not automatic** |
| 30 | Alert when an order fails | **Done** |
| 31 | `MOCK=1` in production | **Done.** It has no effect there |
| 32 | Architecture and security documents | **Done.** The two diagrams show only the conversion |
| 33 | Complete test | **Partly done.** The main screens were tried in a browser at phone size, with fake services. You, with help: test mode, the webhook on Vercel, a real iPhone and a screen reader. `PAYMENTS.md` has the steps |

## 4. Settings and accounts

| # | Point | Status |
|---|---|---|
| 34 | Stripe | **Partly done.** On 28 November 2026 the live webhook was created, and the live settings were saved in Vercel, for Production only. A request without a signature now gets 400. **The key, the signing secret and the portal link have not been tested.** **You:** the other steps in `PAYMENTS.md`. `scripts/stripe-test-setup.js` creates the test prices |
| 35 | Resend | **Account set up, as the operator said on 28 November 2026.** This is what was checked: On 28 November 2026 vocabloom.io was verified, and a key that can only send for it was saved in Vercel. One test of the public form on the site sent both e-mails. Resend showed them as delivered, and they arrived in the inbox. The other e-mails, and attachments, have not been tested. Tracking and the plan were not checked separately (Free allows 100 e-mails a day). **Decide how to protect the codes**, because Resend keeps the text of e-mails for 30 days |
| 36 | Vercel | **The paid Pro plan is active, and AI training is off** (both seen in Vercel on 28 November 2026). Observability Plus is on, so the privacy notice says that logs are kept for up to 30 days. Update the legal pages if this changes. The eight live settings were saved for Production on 28 November 2026, and the site was deployed again. **Sales now depend only on the legal pages: if pages without gaps and draft notes are published, the teacher plan and the packs go on sale at once.** Do the tests and everything else that must be ready first. **Before testing payments, give Preview its own database.** Preview and Production still share `vocabloom-redis`. On 28 November 2026 `vocabloom-redis-test` was created (Free, Dublin), but it is **not connected to any project**. Next: remove only Preview from `vocabloom-redis`, connect the test database only to Preview, and deploy Preview again. Upstash can delete the test database after one week without requests. **The database is on the paid Pay As You Go plan since 28 November 2026.** It costs US$0.20 for 100,000 commands, plus tax and fees. Vercel shows Dublin as its main region, no read regions, and eviction, automatic upgrade and Prod Pack off. Watch the cost. **Upstash can delete a paid database after three months without requests.** If the database stops answering, customers cannot log in. |
| 37 | Anthropic | **Account set up, as the operator said on 28 November 2026.** This is what was checked: On 28 November 2026 it had a monthly spend limit of US$50, and an e-mail alert at US$25 was added. If the limit is reached or the credit runs out, conversions can stop, also for customers who have paid. Review both as sales grow. The credit, the automatic top-ups and the account of the key in Vercel were not checked separately. A real conversion can help to check the key |
| 38 | GitHub | **No change needed** for `main`, which is already protected. A pull request to `main` is needed to publish |
| 39 | Agreements with providers | **Draft.** `legal/providers.md` has the companies, roles, places, safeguards and sources. You: follow its checklist, save the agreements, and **ask the reviewer about Gmail**. The operator decided to keep the free account, which has no agreement. The gap about transfers of its messages is still open |
| 40 | Business | **You.** See `legal/sole-trader-ireland.md`. The record of processing and the breach plan are **drafts** |

## 5. Legal pages

| # | Point | Status |
|---|---|---|
| 41 | Address, with town and Eircode | **Done.** It is in `lib/legal.js`, the legal pages and every e-mail. A change must be made in all of them, and the old address stays in this repository's history |
| 42 | CRO number and VAT | **You.** Ask an accountant about VAT first: buying services from abroad can require registration, whatever your sales (`legal/sole-trader-ireland.md`) |
| 43 | No renewal for school plans, and 30 days' notice | **Draft.** The terms say both, and school plans do not renew. The operator confirmed both. A reviewer still has to check the 30 days |
| 44 | Upstash region | **Done.** On 28 November 2026, Vercel showed the primary region `dub1` (Dublin), no read regions, and eviction off. If this changes, update the legal pages. The agreement (39) is still needed |
| 45 | Roles, legal bases, transfers, liability, how long data is kept | **Draft.** Questions in `legal/review-questions.md` |
| 46 | Model withdrawal form, and a full confirmation of the contract | **Draft.** The form is in section 9 of the terms, and the e-mail has a copy of the terms. Needs a review |
| 47 | Buttons, information before buying, accessibility | **Draft.** The buttons use the words of the directives. **Review Stripe's own button and accessibility** |
| 48 | Metadata, UK references, draft notes | **Done**, except the draft notes. They stay until the review. Metadata is now **removed** before the AI reads a PDF |

The legal pages have been on vocabloom.io since 28 November 2026, with their gaps and draft notes. **These keep sales closed.**

## 6. Offers

| # | Point | Status |
|---|---|---|
| 49 | Free trial | **Done.** 7 days, 10 pages, with a card. Reminder, automatic start, and one for each address and card. The operator confirmed the card |
| 50 | Student | **Built, and closed** (`legal/student-mode.md`). The impact assessment is a **draft**. Holidays are not known, and there are no limits per class |
| 51 | School, plus | **Done.** QR colour and up to 40 people |
| 52 | Academy | **Done.** White label, printing, offline pack and QR colour. Up to 40 people, which the operator confirmed |
| 53 | School branding | **Done.** Name and colour, set up by you or the school. It has no online price |

## Choices

- **Margins** (the operator accepted the academy's), with every conversion used: teacher 74.8%, student 76.6%, packs 73.3% and 70.6%, school 50.7%, school plus 50.1%, academy **49.6%**. The AI cost of €0.06 is an estimate.
- **Withdrawals** are accepted for 5 extra days. Every buyer except organisations has this right.
- **Languages:** everything in the project is in English, and Stripe's page opens in English. Stripe's own e-mails and portal may use the customer's language. Set it in Stripe.

## Order

1. **Now:** ask about point 19. Finish 42. Start the agreements (39) and the review (45 to 47).
2. **Publish with sales closed: done on 28 November 2026.** The pages, the closed shop and the webhook (503 for an unsigned request) were checked on the site. A real conversion was not. Still to do: fill the gaps. `www.vocabloom.io` has no certificate yet. To fix it, add it in Vercel and redirect it to `vocabloom.io`.
3. **Test** (33) in test mode, with its own database.
4. **Open sales:** remove the draft notes after the review, make the first backup, and add the live settings. Start with teacher and packs. Add school plans after their agreement is reviewed.
5. **Last:** student mode, when every condition is met.
