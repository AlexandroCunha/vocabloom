# Starting Vocabloom as a sole trader in Ireland

> **This is a checklist, not legal or tax advice.** Check every figure and deadline on the official site before you rely on it: [revenue.ie](https://www.revenue.ie), [cro.ie](https://www.cro.ie), [dataprotection.ie](https://www.dataprotection.ie), [ccpc.ie](https://www.ccpc.ie). Review the plan with an accountant (for tax and VAT) and a solicitor or data protection adviser (for contracts and GDPR) before you take payment.

## 1. Before you take any payment

1. **Check that you may work for yourself.** If you are not a citizen of the EEA or Switzerland, your immigration permission must allow self-employment.
2. **Get a PPS number** (Personal Public Service Number), if you do not have one. Revenue needs it.
3. **Register as self-employed with Revenue** before you start trading. Confirm the deadline on revenue.ie.
4. **Open a separate bank account** for the business.
5. **Register the business name** if you trade as "Vocabloom" and not under your own name. In Ireland, a name other than your own must be registered with the CRO, using form RBN1, within one month of starting to use it. Check the name is free at the CRO and is not someone else&rsquo;s trademark (Irish Patents Office, and EUIPO for the EU).
6. **Keep records** of every invoice, payment, cost and receipt. Keep them for the period Revenue requires (confirm with your accountant; it is at least six years).

## 2. Tax

7. **Income tax, USC and PRSI** as a self-employed person. Pay preliminary tax during the year and file an annual return. Your accountant can set this up.
8. **VAT.** There are two separate rules, so ask an accountant **before the first sale**:
   - *Your sales:* on 28 November 2026, Revenue listed [&euro;42,500 a year](https://www.revenue.ie/en/vat/vat-registration/who-should-register-for-vat/persons-required-register-goods-services-abroad.aspx) for businesses that supply only services. You can [choose to register](https://www.revenue.ie/en/vat/vat-registration/electing-to-register/index.aspx) below it.
   - *Services you buy from abroad:* Revenue says you [must register](https://www.revenue.ie/en/vat/vat-registration/goods-services-abroad/index.aspx) if you receive taxable services from abroad, **whatever their value**. Ask if this includes your invoices from Anthropic, Vercel, Upstash, Resend and Stripe. Check which company and country is on each invoice.
9. **Prices and VAT.** The plans are priced with VAT included (see the pricing notes). If you are **not** VAT-registered, you do not charge VAT, so the price you set is the full price and the margin is higher. If you **are** registered, the VAT must be shown and paid. Decide which applies before you publish the prices.
10. **EU digital sales (OSS).** Once your sales of digital services to consumers in other EU countries pass the EU threshold (reported as &euro;10,000 a year; confirm), you must charge the VAT of the customer&rsquo;s country. Irish businesses do this through the **Union One-Stop Shop** (OSS), registered in Revenue Online Service (ROS). Once you opt into OSS, you use it for all such sales.

## 3. Data protection (GDPR)

11. **No registration with the Data Protection Commission** is needed in Ireland. You must still comply with the GDPR.
12. **Record of processing (Article 30).** Required here, because the processing is regular. The draft is `docs/legal/records-of-processing.md`.
13. **Processing agreement with each school (Article 28).** When a school uses Vocabloom with its students, you process data on its behalf. The draft is `public/school-agreement.html`. Have it reviewed before the first school signs up.
14. **Agreements with each provider.** Anthropic, Vercel, Upstash, the payment provider and the e-mail provider each need their standard data processing agreement signed.
15. **DPIA (Article 35).** Needed before student mode opens, because children and AI are involved. The draft is `docs/legal/dpia-student-mode.md`.
16. **Data protection officer.** Usually not required for a business of this size. Confirm.
17. **Breaches.** Notify the Data Protection Commission within 72 hours when a breach is likely to risk people&rsquo;s rights. Complete the plan in `docs/legal/breach-plan.md` before you need it.

## 4. Consumer rules

18. **Terms and privacy notice** published (`docs/legal/review-questions.md` has the questions for the review) with your name, your address in Ireland and your trading name (see `public/terms.html` and `public/privacy.html`). The address published is your home address. Anyone who visits the site can read it, and the CRO register shows the address you give when you register the business name. If you would rather not publish your home, use a business address, such as a registered office or virtual office in Ireland, before the texts go live.
19. **Withdrawal function** for online contracts, which Member States must require from 19 June 2026 (Directive (EU) 2023/2673). It is built. See `docs/legal/legal-basis.md`.
20. **Automatic renewal and cancellation.** The renewal terms and the cancel button must be clear before the customer pays (see section 7 of the terms).
21. **Complaints.** Consumers may complain to the Competition and Consumer Protection Commission (ccpc.ie). Show your contact details on the site.

## 5. Protecting yourself

22. **Insurance.** As a sole trader, your personal assets stand behind the business. Ask an insurer about professional indemnity and cyber or data liability cover.
23. **Accountant.** Set up once, then review every year.
24. **Plan the company.** When the business grows, a limited company registered with the CRO separates your personal assets from the business. Contracts with schools can then move to the company.

## 6. Accounts you will need

25. **Payment account (Stripe).** Open it as a sole trader with your own details, including your bank account.
26. **AI provider account (Anthropic).** Set a monthly spending limit in the console (see `docs/COMPLIANCE.md`, section 3).
27. **Hosting, storage and e-mail accounts.** Keep the billing details under your name.

## 7. What the code and the documents do

- The **terms** and the **privacy notice** name the operator as a sole trader trading as Vocabloom.
- The **compliance guide** has the Irish items in section 8c.
- The **plans** in `lib/plans.js` hold the prices, which the page and the tests keep in step.

What is still yours to do: items 1 to 10, the agreements in items 13 and 14, the DPIA in item 15, and the insurance in item 22.
