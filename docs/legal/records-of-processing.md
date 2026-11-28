# Record of processing activities (Article 30 GDPR)

> **Draft.** Complete the [brackets] and keep this up to date. How long each item is kept is in [`privacy.html`](../../public/privacy.html), and the security measures are in [`SECURITY.md`](../../SECURITY.md).

**Controller:** Alexandro Silva, trading as Vocabloom, 24 Saint Patrick’s Road, Dublin 9, D09 TW82, Ireland, alexandrocunha4@gmail.com.

## As controller

| Activity | Purpose | People | Data | Recipients |
|---|---|---|---|---|
| Orders and contracts | Sell, confirm, renew, refund, keep tax records | Buyers | Name, e-mail and billing address, payment, what was confirmed, order numbers | Stripe, Resend, Google (mailbox), [accountant] |
| Accounts | Give access, show balances | Buyers, and people with a team code | Hashes of codes, labels, plans, balances, branding, order numbers | Upstash, Vercel |
| Conversions for individual customers | Make exercises | Customers, and people on a sheet by mistake | Clean PDF (not stored), exercises, technical data | Anthropic, Vercel, Upstash |
| Student plans bought by a parent or guardian | Make practice pages. **Closed** (`student-mode.md`) | Students, buyers | Clean PDF (not stored), exercises, hash of the code, counters | Anthropic, Vercel, Upstash |
| Withdrawals, terminations, questions and requests | Answer them and prove it | Customers, and anyone who writes | Name, e-mail address, order, message | Resend, Google (mailbox) |
| Security, limits and one trial per person | Prevent abuse, control costs | Visitors, customers | Keyed hashes, counters, hosting logs | Upstash, Vercel, Resend (alerts) |
| Backups | Bring accounts back after a loss | Customers, team members | Copy of accounts, links and balances | None (encrypted device) |

## As processor

| For | Activity | Data | Other processors |
|---|---|---|---|
| Each school or organisation. Keep a list in a private place | Convert, store for a limited time and share its worksheets. Provide its codes | See clause 2 of [`school-agreement.html`](../../public/school-agreement.html) | Anthropic, Vercel, Upstash |

**Transfers outside the EEA:** see [`providers.md`](providers.md). [Add the results of its checklist.]

**Last review:** [date and name].
