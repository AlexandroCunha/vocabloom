# Student mode: what must be true before it opens

Student mode is built and **closed**. It opens only with `STUDENT_MODE=1`. Without it, no student plan is sold and no student code can convert.

Set it only when every box is ticked, with a name and a date.

- [ ] **Impact assessment.** [`dpia-student-mode.md`](dpia-student-mode.md) is complete, with advice and a decision. If a high risk remains, the Data Protection Commission was consulted first (Article 36 GDPR).
- [ ] **AI provider.** Anthropic's terms allow this use with people under 18, and every safeguard it asks for is in place. Keep the written answer.
- [ ] **Agreements.** Every provider's data processing agreement covers children's data. Each school that gives out student codes has accepted [`school-agreement.html`](../../public/school-agreement.html).
- [ ] **Legal basis.** A reviewer confirmed it for plans bought by a parent or guardian, and for plans bought by a school.
- [ ] **Age and authority.** A reviewer confirmed that the box on the order page is enough to check that the buyer is the parent or guardian, or acts for the school. The app does not check the student's age.
- [ ] **Information.** [`student-privacy.html`](../../public/student-privacy.html) was reviewed, and some students and parents tested whether they understand it.
- [ ] **AI Act.** A reviewer confirmed the use and its rules. Scores are never used to grade, assess or monitor a student.
- [ ] **Accuracy.** No teacher checks these pages first. Someone tested a set of real sheets and decided that the results are good enough.

## What the code already does

| Condition | How |
|---|---|
| A student never buys | The buyer confirms that they are at least 18, and the parent or guardian, or act for the school |
| As little data as possible | No name or e-mail address. Two codes: the buyer's manages the plan, and the student's can only convert |
| No hidden data reaches the AI | `lib/pdf-file.js` sends a clean copy. A file that cannot be cleaned is refused |
| No personal or special-category data | The student confirms it each time. If the AI reports personal data, the sheet is refused and nothing is kept. **The AI has already read the file by then, and it can miss something** |
| Limits | 1 sheet of up to 2 pages each weekday in Ireland, and 20 in each paid month. Holidays are not known |
| No sharing | There is no share step, and the server refuses short links. **This cannot stop a screenshot** |
| The result stays with the student | Only on the device, with a button to delete it |

Limits per class do not exist, because the app does not know classes. Each student code has its own limit.

## If something goes wrong

Remove `STUDENT_MODE` in Vercel and redeploy. Student codes stop converting and no more plans are sold. **Existing subscriptions keep renewing**, so stop them in Stripe, tell the buyers and refund what they cannot use.
