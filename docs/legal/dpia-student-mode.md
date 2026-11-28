# Data protection impact assessment: student mode

> **Draft (Article 35 GDPR).** It is complete only with the advice, the decision and the signatures at the end. Student mode stays closed until then.

## 1. The processing

A student sends a PDF of up to 2 pages. The server makes a clean copy in memory, Anthropic's AI reads it and returns exercises, and the server checks them. The finished page is kept on the student's device. The server keeps the exercises for 7 days, unless the AI reports personal data.

- **People:** students, who can be children, and their parents or guardians. Also anyone who appears on a sheet by mistake.
- **Data:** the sheet, the hash of the code and its counters, technical data of the request, and the buyer's order in Stripe.
- **Purpose:** practising with one's own sheets. Not grading, assessment, profiling or monitoring.
- **Controller:** the operator for plans bought by a parent or guardian, and the school for plans bought by a school. [To be confirmed.]
- **Companies involved:** see "Who else handles data" in the privacy notice. [Add the place and the safeguard of each one.]

## 2. Is it necessary and proportionate?

| Question | Answer |
|---|---|
| Could it work with less data? | The exercises need the content of the sheet. No name, e-mail address, class or school is asked for. |
| Is there another way? | Yes: a teacher converts the sheet and shares a link. Then no student sends anything. [Explain why student mode is still needed.] |
| How long is it kept? | PDF: not kept by Vocabloom. Exercises: 7 days. Codes and counters: see the privacy notice. |
| Are people informed? | A page in simple English, linked before each upload, that the buyer reads with the student. |
| Can they use their rights? | Yes, by e-mail. `scripts/admin.js` shows and deletes a record. |
| Legal basis | [To be confirmed. The draft uses legitimate interests for the student of a parent or guardian. A child's interests weigh more, so the balance must be written down.] |

## 3. Risks and measures

[A reviewer must set the likelihood and the severity of each risk.]

| Risk | Measures in place | What remains |
|---|---|---|
| A sheet shows personal data, also about health or religion | Warning, box to tick each time, clean copy, AI check, refusal, nothing kept | The AI has already read it. The check can miss something, and then the exercises stay for 7 days |
| Hidden data in the file | Properties, XMP, attachments, scripts, comment authors, old versions and photo details are left out. Files that cannot be cleaned are refused | Text or pictures hidden inside a page's own content |
| Wrong or unsuitable AI answers, with no teacher checking first | Only the content of the sheet is used, the output is checked for shape and length, and the page says the AI can be wrong | A student can learn something wrong. Content is not checked for suitability. [Decide whether that is needed.] |
| A child uses it without permission | Only an adult buys, and the student's code is separate | The adult's declaration is not verified |
| A code is shared or leaks | The code can do very little, has a small limit and can be removed at once | Someone else can use that day's sheet |
| Data is processed outside the EEA | Agreements and safeguards. [Add them for each provider.] | [Assess.] |
| Scores are used to judge a student | Answers and scores never leave the device, and the terms forbid it | Someone can look at the student's screen |
| Someone else uses the same device | One button clears everything | Nobody may press it |
| A breach at a provider | Little data, hashes, end dates and a breach plan | Depends on the provider |

## 4. Views and advice

- Views of students and parents, or why they were not asked: [ ]
- Advice of the data protection adviser or officer: [ ]
- Anthropic's written answer about users under 18: [ ]

## 5. Decision

- Risk that remains: [low / medium / high]
- Is prior consultation with the Data Protection Commission needed (Article 36)? [yes / no, and why]
- Approved by, on: [name, date]
- Next review: [date. At least once a year, and before any important change.]
