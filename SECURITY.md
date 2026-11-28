# Security policy

## Reporting a vulnerability

Please do **not** open a public issue for a security problem.
Use GitHub's private reporting instead: **Security → Report a vulnerability** on this repository
(also listed in [`public/.well-known/security.txt`](public/.well-known/security.txt)).

Include what you found, how to reproduce it and, if possible, the impact. You will get an answer
as soon as the maintainer can read it, and the fix is published before details are shared.

## Supported version

Only the latest version on the default branch receives security fixes.

## Practices in this project

<p align="center">
  <img src="docs/images/security.svg" alt="Security in layers: eight checks on every conversion request, and protections in the browser, on the server and in the data" width="100%">
</p>

**Secrets and access**
- No secrets in the repository: `.env` is ignored, `.env.example` holds placeholders only.
- One access code per teacher (`ACCESS_CODES`), so a single code can be withdrawn without touching the others. Codes are checked in constant time.
- Placeholder codes (anything containing `CHANGE-ME`) are refused, so copying `.env.example` can never create a code that everyone knows.
- Any access setting means a code is required (the server fails closed), and production refuses to convert at all until one is set.
- Limits on wrong attempts: a client over the limit gets no more guesses at codes in `ACCESS_CODES`, not even a correct one. Generated codes and login tokens are far too long to guess, so other people's typing mistakes cannot block them.
- Customers' codes and login tokens are stored only as hashes. Each request checks the newest record, so a replaced, removed or ended code stops at once. Changing or removing an entry in `ACCESS_CODES`, or changing `RATE_LIMIT_SECRET`, also ends its logins.
- Codes of online orders are worked out from the order and `ACCESS_CODE_SECRET`, so a lost code can be sent again. **Someone with this secret and the order numbers could work out the codes.** Keep it only in the hosting settings and a password manager. Codes are e-mailed only to the address of the first order. **The e-mail provider keeps the text of e-mails, so also the codes, for 30 days** ([`docs/legal/providers.md`](docs/legal/providers.md)).

**Spending and abuse**
- Limits per person and hour (per address for a shared code), separate daily budgets for teachers and paying customers, balances that are reserved before each paid call, and a cache.
- These limits are kept in a shared database (Upstash Redis) when one is configured, so every server instance counts together. Without it they work per instance, which is weaker. Set a monthly spend limit in the AI provider's console as well.
- Visitors are counted by a keyed hash of their IP address (`RATE_LIMIT_SECRET`). Raw addresses are never stored or logged.

**Payments and customers**
- Nothing can be sold until every setting exists and the legal pages have no gaps. Prices come only from the server's settings. Card details never reach the server.
- Webhooks need a valid signature over the exact text from the last five minutes. Every event can arrive twice, late or in the wrong order. Paid orders never use the memory fallback.
- Changes to a customer happen one at a time under a lock, always from the newest record. A contract that has ended is never made active again by an event.
- The owner, colleagues and students have different rights, and the server checks them on every request.
- Refunds are paid by a person. The public forms change nothing by themselves, limit what can be typed, and limit how many e-mails they send.
- E-mail addresses, codes and replies from Stripe are never logged.

**PDFs**
- Every PDF is read and written again by `lib/pdf-file.js`. Only what the pages need is kept. Files with a password, or that cannot be read, are refused.
- The reader has limits on depth, objects, pages and unpacked size. Tests cover loops, deep nesting, packed bombs and false page counts.
- Text and pictures on the page are not changed. The AI's check for personal data is an extra step and can miss something.

**Browser and data handling**
- Strict HTTP security headers: a Content Security Policy that allows only the page's own script (by SHA-256 hash, no `unsafe-inline` for scripts), HSTS, `nosniff`, no framing, no referrer, minimal permissions.
- Everything that comes back from the AI service is validated and length-limited before use. A worksheet sent to be stored as a short link is validated again on the server.
- All text is escaped before it reaches the page; share links are size-limited; short-link IDs are 72 random bits.
- Everything read back from the browser's storage is validated again. A stored link must match the exact shape of a worksheet link.
- The service worker only handles `GET` requests to the site's own origin, never an upload or a conversion, and only keeps successful answers.
- The database address must be HTTPS, errors never include it or the token, and every stored item has an expiry.
- No third-party scripts, fonts, cookies or analytics.

**Project**
- No runtime dependencies, which keeps the supply-chain surface minimal.
- Automated tests run on every push and pull request.
- The CSP hash and the service worker are generated by `npm run build`, and a test fails if they are out of date.
- Hostile share links are limited in size and in decompressed size (zip-bomb protection).
- Provider error messages stay in the server log and are never shown to users.
- Serverless functions run in an EU region (Dublin).
- `main` is protected by a GitHub ruleset: changes need a pull request and a passing `test` check, and force pushes are blocked.

## If a code or a key leaks

A customer replaces their own code in My plan, and a school removes a colleague's code there. For personal data, follow [`docs/legal/breach-plan.md`](docs/legal/breach-plan.md).

For a code in `ACCESS_CODES`, delete that teacher's entry from `ACCESS_CODES` (or change `ACCESS_CODE`) in the hosting settings and redeploy. Anything already stored expires on its own: cached worksheets after `CACHE_TTL_DAYS`, short links after `SHARE_TTL_DAYS`. If an AI provider key leaks, create a new key in its console, replace `ANTHROPIC_API_KEY` and delete the old one.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full security design and [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md) for the GDPR checklist.
