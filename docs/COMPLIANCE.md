# Compliance guide (EU / Ireland)

> **This is a practical checklist, not legal advice.** The school (or whoever runs Vocabloom) is responsible for its own compliance and should have it reviewed by its data protection officer or adviser.

## 1. What data does Vocabloom handle?

Vocabloom works with or without an optional shared database (Upstash Redis). The table says what each piece of data is and where it lives. Rows marked **database** exist only if the school switches the database on.

| Data | Where it goes | Kept? |
|---|---|---|
| A PDF worksheet | Browser → Vocabloom server, which makes a clean copy in memory (no properties, attachments, scripts, comment authors, old versions or photo details) → AI provider | Not stored by Vocabloom. Handled by the AI provider under its own terms |
| Converted worksheet (exercises as text, never the PDF) | **Database** (or, without one, the memory of a running server instance), under a fingerprint (SHA-256) of the clean copy | `CACHE_TTL_DAYS` (7 by default). Not kept if the AI reports personal data. Can be switched off with `0` |
| Short link and QR code | **Database**, only when a teacher presses "Create short link and QR code" | `SHARE_TTL_DAYS` (90 by default), then deleted |
| Usage counters (requests, wrong codes, conversions per day) | **Database** or the server's memory. Labelled with a keyed hash of an IP or e-mail address, a short label of the code, or the teacher's name (for example `anna`) | At most two days |
| School access codes | Set by the school as server settings. A teacher types their code once, to log in | In the server's settings. The code itself is never saved in the browser |
| Login token | The teacher's browser tab (session storage), sent with each request. The server keeps only its SHA-256 hash | 14 days, or until the teacher logs out. Deleted from the server at logout. Never in cookies |
| Customer account (paid plans) | **Database** only, under a SHA-256 hash of a code: contracts with their dates, order and subscription numbers, extra features, branding, and the labels and hashes of team codes. No name or e-mail address, but the order numbers lead to them in Stripe | Until the last plan ends, plus about 30 days |
| Balances of paid plans | **Database** | 3, 70 or 800 days, depending on the balance |
| Links between Stripe and an account | **Database** | Order: at least 90 days, and as long as the account. Subscription: 400 days after the last paid renewal |
| Free trial: keyed hashes of the e-mail address and of Stripe's identifier for the card | **Database** | 2 years |
| Names, e-mail and billing addresses, payments, and what the buyer confirmed | Stripe. The server uses the e-mail address to send messages and the billing country to check the order, and stores neither | As tax law requires |
| E-mails with codes, confirmations and declarations | Resend, the recipient and the operator's mailbox | See the privacy notice |
| Backups of accounts, links and balances | An encrypted device of the operator | At most 30 days |
| The last sheet from student mode | The student's own browser | Until the student clears it |
| Worksheet (exercises) in a normal share link | Inside the link itself, after the `#` | Lives in the link. Browsers do not send that part to a server |
| Student name (optional) and answers | Student's own browser (local storage) | Only on the student's device. Never sent to a server |
| Review deck | Student's own browser, **only if the student chooses "Save to my review deck"** | Until the student deletes it. Never sent to a server |
| Recently opened worksheets (title and link) | Student's own browser | Last 8, until the student clears them |
| Offline copy of the app and of worksheets opened through short links | Student's browser (service worker cache) | Until the student clears the site's data |
| Read-aloud | The phone's or browser's voices | See "Read-aloud" below |
| Request logs (IP address, time) | Hosting provider | According to the host's policy |

There are **no student accounts with personal details, no cookies, no analytics, no advertising and no third-party scripts or fonts.** Teachers and customers log in with a code. The server keeps only a hash of a customer's code. Codes in `ACCESS_CODES` are server settings. The database never receives a student's answers, score, review deck or reading history.

### Read-aloud

The listen buttons use the voices built into the student's phone or browser, and speak only the worksheet's own text. Vocabloom prefers voices that run on the device. Some browsers also offer an online voice run by the browser's maker; if the student's browser picks one, the text of that question is processed by that company. The privacy notice says so. A school that does not want this can tell students to use a device voice (most phones have one), or ask the maintainer to remove the listen buttons.

## 2. Roles under the GDPR

- **Controller:** the school, for its worksheets and students. The operator, for orders, accounts and security, for individual customers, and for student plans bought by a parent or guardian.
- **Processors:** the AI provider (receives PDFs), the hosting provider (receives request logs) and, if the database is switched on, the storage provider (keeps cached worksheets, short links and counters). Each needs a **data processing agreement** (Art. 28).
- **Schools and other organisations** accept [`school-agreement.html`](../public/school-agreement.html) (Article 28) when they order. The [record of processing](legal/records-of-processing.md) covers both roles.
- **Providers:** [`legal/providers.md`](legal/providers.md) has what their documents say and a checklist.
- **Payment provider (Stripe) and e-mail provider (Resend):** each needs an agreement, confirmed roles, and transfer safeguards before sales open. The operator's mailbox needs the same check, because it receives declarations and questions.

## 3. Checklist before using it with students

- [ ] Complete the privacy notice template in `public/privacy.html` (every `[square bracket]`) and have it reviewed. Check that the retention periods in it match your settings.
- [ ] Choose and write down the **lawful basis** (for a school this is often "public task" or "legitimate interests"; confirm with your adviser).
- [ ] Sign or accept the **data processing agreements** with the AI provider, the hosting provider and, if used, the storage provider.
- [ ] Check **international transfers**. The functions run in Dublin (`vercel.json`: `dub1`); create the database in an EU region too. The AI provider may process data elsewhere: make sure transfer safeguards (for example Standard Contractual Clauses) are in place.
- [ ] Decide whether to switch the **database** on. Without it nothing is stored on a server, but limits are weaker and there are no short links or QR codes. With it, add it to the privacy notice and to the record of processing (section 5).
- [ ] Add Vocabloom to the school's **record of processing activities** (Art. 30). A starting point is in section 5.
- [ ] Decide whether a **Data Protection Impact Assessment** is needed (section 4).
- [ ] Tell teachers: **never upload PDFs that contain personal data** (names, photos, marks).
- [ ] Give each teacher **their own access code** (`ACCESS_CODES`), so one can be withdrawn when someone leaves, without changing the others.
- [ ] Set a **monthly spend limit** in the AI provider's console. The limits in Vocabloom reduce the risk of surprise bills; the provider's limit is the one nothing can bypass.
- [ ] Tell students and parents or guardians how the tool is used (the notice and the school's usual communication). Mention the optional review deck and that it stays on the phone.
- [ ] On **shared or school computers**, tell students to use **Clear everything on this device** (on the home page) when they finish, because answers and a review deck are kept in that browser.
- [ ] Keep `.env` and every access code secret, and out of Git. Change a code if it leaks.
- [ ] Name a contact for privacy questions and security reports (`SECURITY.md`, `security.txt`).

## 4. Do we need a DPIA?

A DPIA (Art. 35) is required when processing is likely to be high risk. Vocabloom is low risk by design: no profiling, no automated decisions, nothing stored about students on a server, and only teaching material is processed. Still, **children** are a vulnerable group and **AI** is involved, so many schools will want a short DPIA anyway. Points to cover:

1. Description: PDFs go to an AI service; worksheets may be cached or stored for short links; students answer in their own browser, which may keep a review deck.
2. Necessity and proportionality: data minimisation is built in (no personal accounts, the server learns nothing about students, every stored item expires, the review deck is the student's choice).
3. Risks: a teacher uploads personal data by mistake (it could then sit in the cache for its retention period); AI provider retention; a leaked access code; wrong AI answers shown to students; a shared computer keeping a student's answers and review deck.
4. Measures: guidance to teachers, agreements with providers, the teacher review step, per-teacher codes, limits and daily budgets, security headers, EU region, expiry on everything stored, a "clear everything" button for students.
5. Residual risk and sign-off by the data protection officer.

## 5. Record of processing (starting point)

| Field | Suggested entry |
|---|---|
| Activity | Preparing interactive English worksheets (Vocabloom) |
| Purpose | Teaching: turning a teacher's worksheet into interactive exercises, and helping students practise |
| Data subjects | Teachers (an access code and its label); students (optional name, answers and review deck, kept on their own device) |
| Categories of data | Worksheet text. Usage counters labelled with a keyed hash of an IP address. On the student's device only: optional name, answers, review deck, recently opened worksheets |
| Recipients | AI provider ([name]); hosting provider ([name]); storage provider ([name], only if the database is on) |
| Transfers | [AI provider location and safeguards]; [storage region] |
| Retention | PDF: not stored. Converted worksheet: [7] days. Short link: [90] days. Counters: at most 2 days. Host logs: [period]. Student's device: until the student deletes it |
| Security | See `docs/ARCHITECTURE.md`, section "Security design" |

## 6. Children

Students may be minors. Students have no account, and Vocabloom asks them for no e-mail or identifier. The optional name, the answers and the review deck never leave the device. The school stays responsible for how the link is shared and for informing students and guardians. Keep this in mind if a future version adds accounts or stores results: that changes the risk and needs a new assessment, including child-friendly privacy information.

The review deck (spaced repetition) is only a study aid on the student's own phone. It is not used to rank, grade or report on students, and nothing about it is visible to the teacher or the school.

## 7. Artificial intelligence (EU AI Act)

- **Transparency:** teachers are told the AI can make mistakes and must review the exercises. Every interactive page ends with "This page was created with AI and may contain mistakes.", and printed worksheets have a similar note, and new worksheets have a machine-readable note. On 28 November 2026 the operator said that this is enough. No legal advice about it is recorded, so a reviewer should still check Article 50, **also for its date of 2 December 2026** (see [`legal/review-questions.md`](legal/review-questions.md)).
- **Risk level:** Vocabloom gives practice feedback only. It does not decide admission, assessment results or progression, and it does not monitor students. The review deck schedules practice questions on the device; it does not evaluate the student. If a future version used scores to grade or evaluate students, re-check the AI Act's rules for education systems.
- **Human oversight:** the review step exists so that a teacher approves the content before students see it. **Student mode has no such step**, so its impact assessment must cover this. A worksheet converted earlier is shown again as such, with a **Convert again** button.

## 8. Security law notes

- **GDPR Art. 32** asks for appropriate technical measures: see `docs/ARCHITECTURE.md` (security design) and `SECURITY.md`.
- **NIS2 / Cyber Resilience Act:** a small school tool is unlikely to be in scope on its own, but the practices here (no dependencies, tests in CI, a vulnerability reporting route, `security.txt`) are in line with them.
- **Breaches:** if personal data is ever exposed, the controller must assess it and, where required, notify the supervisory authority within 72 hours (in Ireland, the Data Protection Commission). Use the [breach plan](legal/breach-plan.md).

## 8b. Student mode (built, but closed)

Students can send their own PDF only with `STUDENT_MODE=1`. It stays closed until every condition in [`legal/student-mode.md`](legal/student-mode.md) is met, including the [impact assessment](legal/dpia-student-mode.md). A notice that tells students not to upload personal data is not enough on its own, because the GDPR looks at what really happens.

## 8c. Ireland and the European Union (draft, to be checked by an adviser)

- **Ireland:** GDPR and the Data Protection Act 2018. The supervisory authority is the Data Protection Commission, which leads on cross-border processing in the EU (Article 56 GDPR). The age for a child&rsquo;s own consent to an online service is 16 (section 31). Consumer contracts are governed by the Consumer Rights Act 2022. Electronic communications and device storage: S.I. 336 of 2011.
- **EU Digital Fairness Act:** proposed by the Commission on 11 November 2026 (COM(2026) 1100). It is not law yet. It would require a termination button and reminders before a free trial turns into a paid plan. Vocabloom has both. Watch its progress.
- **Withdrawal and orders:** [`legal/legal-basis.md`](legal/legal-basis.md) shows how Article 11a and the other rules of Directive 2011/83/EU are followed, and what still needs a review.
- **Operator status:** a sole trader resident in Ireland, trading as Vocabloom. The Data Protection Commission is the lead authority. Before taking payment, register as self-employed with Revenue and register the business name with the CRO. The full checklist is in `docs/legal/sole-trader-ireland.md`.
- **Service area:** the European Union only.
- **VAT:** [confirm with an accountant]. An Irish seller of digital services to consumers in other EU countries normally registers for the EU One-Stop Shop through Revenue and charges the VAT of the customer&rsquo;s country.

### Other countries

Vocabloom is sold in the European Union only. The order page offers only EU countries. Stripe's page cannot limit the billing country, so an order from outside the EU is closed after the payment and must be refunded. Selling in the United Kingdom or elsewhere would need its own legal review first.

## 9. Accessibility

The interface uses labelled fields, live regions for feedback and large tap targets. The listen buttons have text labels for screen readers, and the tappable words in a word bank can be reached and used with a keyboard. Public bodies and many education services are expected to meet accessibility standards (WCAG 2.1 AA is the usual target). The order, withdrawal and account pages move the focus to their heading, and errors are announced. A full test with a screen reader and against WCAG 2.1 AA has not been done. A reviewer must check whether the European Accessibility Act applies.
