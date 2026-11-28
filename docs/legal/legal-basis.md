# Legal basis: which rule is applied where

> **This is not legal advice.** It shows what was read and how the code follows it, so a solicitor can check it quickly.

## What was read

| Source | Read on | How |
|---|---|---|
| [Directive (EU) 2023/2673](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=OJ:L_202302673): Article 11a, recitals 36 and 37, Article 2 and Annex I | 28 November 2026 | The official text on EUR-Lex |
| [Directive 2011/83/EU](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02011L0083-20220528): parts of Articles 8, 9, 10, 13, 14 and 16, and Annex I | 28 November 2026 | The consolidated text of 28 May 2022, which does not have Article 11a yet |
| Article 50 of the AI Act, and Article 111(4) as amended | 28 November 2026 | A copy that is not official, and the Commission's overview page. **The official text was not read** |

**Not read:** the Irish law that applies these directives (the Irish Statute Book could not be opened), Regulation 1182/71 on time limits, the GDPR, and the Irish Data Protection Act 2018. What the project says about them still has to be checked. A directive binds Member States, and the **national law applies to each contract**. Member States had to apply Article 11a from 19 June 2026.

## Withdrawal: Article 11a of Directive 2011/83/EU

| Rule | Where it is followed | Test |
|---|---|---|
| (1) A function labelled "withdraw from contract here", or equally clear words | `BUTTONS` in `lib/legal.js`, `src/js/teacher/help.js`, `src/js/teacher/account.js` | `offers.test.js`, `legal.test.js` |
| (1) Always available during the period, prominent and easy to reach | A link on the first page, the plans, the upload step and My plan, and on every legal page. No login. If a limit is reached, the reply gives another way | `offers.test.js`, `account.test.js` |
| (2) Easy to give or confirm the name, the contract and where the confirmation goes | The public form. When logged in, the person and the contract are already known (recital 37) | `account.test.js` |
| (3) A second function labelled only "confirm withdrawal", or equally clear words | `BUTTONS.confirmWithdrawal` | `offers.test.js` |
| (4) A confirmation on a durable medium, without undue delay, with the content, the date and the time | `withdrawalEmail` and `declarationEmail` in `lib/email.js`. If it cannot be sent, the operator must send it by hand that day | `account.test.js` |
| (5) In time when it is submitted before the period ends | The server's time of the request is confirmed and counts, not the time of the e-mail | `account.test.js` |

**The 14 days.** The server accepts a withdrawal until the end of the 19th day after the order (`lib/dates.js`). The legal period is still 14 days. The extra days are there so that weekends, public holidays and time zones can never shorten it. Regulation 1182/71 was not read, so a reviewer should confirm the count.

## The order: Directive 2011/83/EU

| Rule | Where it is followed |
|---|---|
| 8(2) Main characteristics, total price, length and minimum obligations, clearly and right before the order | The summary right above the button (`orderTermsHtml` in `src/js/teacher/offers.js`) |
| 8(2) A button with only "order with obligation to pay", or equally clear words. Otherwise **the consumer is not bound** | `BUTTONS.order`. **To review:** Stripe's own page follows, with its own button ("Subscribe", "Pay" or a trial label). Its notice repeats the obligation to pay (`payNotice`) |
| 8(3) Restrictions and means of payment at the start | The first lines of the plans page |
| 8(7) Confirmation on a durable medium, before the service starts | `purchaseEmail`: plan, price, order, date, renewal, withdrawal, what was confirmed, and a copy of the terms. It is sent together with the code |
| 8(8) An express request to start early, and the acknowledgement about losing the right | An empty box for each confirmation (`CONSENTS`). The server refuses an order without it. Stripe keeps it with the time and the version of the terms, and the e-mail repeats it |
| 6(1)(h) as amended, and 10: information on withdrawal, its form and where the function is. Without it, the period can be **12 months longer** | The order page, the purchase e-mail and section 9 of the terms, with the form of Annex I(B) |
| 13(1) Refund within 14 days, with the same means of payment | The operator is told at once and refunds in Stripe (`docs/OPERATIONS.md`) |
| 14(3) and (4) A share of the price only after an express request, in proportion and based on the total price | The notice to the operator gives what was used and the share that was not |
| 16(a) The right ends only after full performance, with consent and acknowledgement | Section 9 of the terms. **The app never refuses a withdrawal for this reason.** A person decides |

**Who is a consumer.** School plans ask the buyer to confirm that they buy for an organisation. Every other plan gives the right to withdraw, even when a teacher may be buying for their profession.

## Artificial intelligence

The copy that was read says that Article 50 applies from 2 August 2026. For systems that write text and were on the market before that date, it says the machine-readable marking of Article 50(2) is due by **2 December 2026**.

What the app does, whether or not the duty applies to it:

- Every interactive page ends with "This page was created with AI and may contain mistakes." This includes downloads, white-label pages and old links that open with the new version. Printed worksheets have a similar note. Files downloaded before this change keep the old text.
- New worksheets have `"aiAssisted": true` in their data (links, short links, downloads). Pages have `data-ai-assisted="true"`, and printed files have `<meta name="ai-assisted" content="true">`.
- On 28 November 2026 the operator said that this marking is enough. No legal advice about it is recorded here. This version was published on vocabloom.io on 28 November 2026. The visible note was seen there on the demo worksheet. The machine-readable note was not checked there, because the demo does not have it. Check it with a real conversion.
- A person could remove this note. A reviewer should confirm whether Vocabloom is a provider or a deployer, whether an exception applies, and whether this marking is enough.
