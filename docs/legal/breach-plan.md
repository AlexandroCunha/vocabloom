# Plan for a personal data breach

A breach is more than a leak. It also includes losing data, changing it by mistake, or not being able to reach it. Examples: a key or a backup is exposed, accounts are lost, or a code or an order goes to the wrong person.

**Who decides:** [name and phone number]. **If they cannot be reached:** [name and phone number].

1. **Write down** when you found out, and who knows. When Vocabloom is the controller, the 72 hours start when it becomes aware of the breach.
2. **Stop it.** Keep the logs.
   - *A key:* make a new one, replace it in Vercel, redeploy, and then delete the old one. `docs/OPERATIONS.md` explains what is special about `ACCESS_CODE_SECRET`.
   - *A customer's code:* `node scripts/admin.js replace-code --order ... --yes`
   - *A code in `ACCESS_CODES`:* change or delete it, and redeploy.
   - *A bug:* go back to the last good deployment in Vercel. For student mode, remove `STUDENT_MODE` and redeploy.
3. **Find out** which data, how many people, whether children are affected, and what could happen to them. Ask the provider if it happened there.
4. **Tell the right people.**
   - *Vocabloom is the processor (a school's worksheets):* tell the school without undue delay, and within 48 hours of becoming aware of it, also at weekends. The school decides about the next steps.
   - *Vocabloom is the controller:* tell the [Data Protection Commission](https://www.dataprotection.ie) without undue delay and, where feasible, within 72 hours, unless a risk to people is unlikely. If not everything is known yet, send it in parts. Give the reason for any delay.
   - *If the risk to people is high:* also tell them, without undue delay and in plain words.
5. **Record every breach** in the list below, also when nobody has to be told. Write down the facts, the effects, what was done, and why people were or were not told.
6. **Learn.** Fix the cause, add a test, and update this plan.

Practise this plan once a year. Last practice: [date].

| Found on | What happened | People and data | Risk, and why | Told (who, when) | Fixed by |
|---|---|---|---|---|---|

Keep the filled-in list in a private place, not in this public repository.
