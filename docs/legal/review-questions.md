# Questions for the review

Give the reviewer this list with [`legal-basis.md`](legal-basis.md) and the four pages in `public/`: `terms.html`, `privacy.html`, `school-agreement.html` and `student-privacy.html`. `node scripts/admin.js check` lists every gap.

## Urgent

1. **AI marking.** Is Vocabloom a provider or a deployer under Article 50 of the AI Act? Does 50(2) apply, or an exception? If it applies, is our marking enough for **2 December 2026**? (On 28 November 2026 the operator said that it is. No legal advice about it is recorded.)

## Solicitor (consumer and contract law)

2. Is Article 11a applied in Irish law, and with which differences? What about the other EU countries where we sell? Should we sell only in Ireland at first?
3. Which button forms the contract: ours ("Order with obligation to pay") or the one on Stripe's page? Are Stripe's labels enough, above all for the trial?
4. Are the boxes, the information on the order page and the purchase e-mail enough for Articles 6, 8(2), 8(7), 8(8) and 16? Is the information about the functions and compatibility of the digital service enough?
5. Is a subscription, a pack or a school plan a digital service or digital content? Is a share based on used conversions correct for the refund?
6. Is the count of the 14 days correct, also for a trial? Do we need a second withdrawal period when the trial becomes a paid plan?
7. Are the reminders before a trial ends and before a renewal early enough in each country? Do we need other termination buttons, for example for Germany?
8. Is a teacher who buys for their work a consumer? We give everyone except organisations the right to withdraw. Is the organisation box enough?
9. Are these clauses fair and correct: liability (12), changes (14), law (15), pausing an account (10), limits on use (5), conversions that end (5), and a PDF that uses a conversion without giving a result (5)?
10. Must the home address be published, or can it be a business address? Is a phone number needed?
11. Do the rules on accessibility (European Accessibility Act) apply, or the exception for microenterprises that provide services? We have not tested the app fully against WCAG 2.1 AA.
12. Are terms only in English acceptable in every country where we sell?

## Data protection adviser

13. Are the roles correct for individual teachers, schools and student plans?
14. Is each legal basis correct, above all for students? Can a processor's agreement be accepted with a box?
15. [`providers.md`](providers.md) has each provider's company, role, place, agreement, safeguard and how long it keeps data. Is this enough, and do we need transfer assessments? **What should we do about data that went through Vercel on a trial plan?** Is it acceptable that Resend keeps access codes for 30 days in the United States, and that Upstash encrypts stored data only with the Prod Pack or Enterprise? Is the list of other processors complete? The operator decided to keep the free Gmail account, which has no data processing agreement. Is that acceptable, or is a paid plan with an agreement needed before sales open? If not, what are Google's role and the safeguard for transfers? What should we do about earlier messages?
16. Are the periods in the privacy notice correct for orders, what buyers confirm, messages in the mailbox, hashes for the trial (2 years) and balances (800 days)?
17. Is the storage on devices strictly necessary in each case?
18. Is the impact assessment for student mode enough? Must the Data Protection Commission be consulted?
19. Is a data protection officer needed? Are the record of processing and the breach plan complete?

## Accountant

20. Do I need to register for VAT **already**, because I buy services from abroad (Anthropic, Vercel, Upstash, Resend, Stripe)? If not, from when? Which type of registration do I need? When do I need the One-Stop Shop, and how does the €10,000 limit work?
21. Which Stripe tax code fits sales to consumers, and which fits schools? All products now use `txcd_10103000` (SaaS, personal use). **This is about who buys, not about whether I have a company.**
22. Can prices say "including any VAT" before I am registered? Which details do invoices need? How does reverse charge work for schools with a VAT number?
23. How long must I keep records?
