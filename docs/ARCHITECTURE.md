# Architecture

Vocabloom is deliberately small: **no runtime dependencies, and no student answers on any server.** Serverless functions convert PDFs and look after paid plans, and the rest happens in the browser. The diagrams below show one conversion. [Paid plans](#paid-plans) has the rest. An optional small database (Upstash Redis) adds spending limits that hold across servers, a cache for repeat conversions, and short links with QR codes.

## The big picture

<p align="center">
  <img src="images/architecture.svg" alt="Vocabloom architecture: the teacher's browser, a Vercel function in Dublin, the Claude API, optional Upstash Redis, and the students' phones" width="100%">
</p>

The same flow, as a diagram you can edit:

```mermaid
flowchart LR
  T[Teacher's browser] -- "PDF + access code" --> API["/api/convert (Vercel function, Dublin)"]
  API -- "PDF, only on a cache miss" --> AI[Claude API]
  AI -- "create_worksheet tool call" --> API
  API -- "validated worksheet JSON" --> T
  API <-. "counters, cache, short links (optional)" .-> R[("Upstash Redis")]
  T -- "long link: worksheet inside the URL hash" --> S[Student's phone]
  T -. "short link or QR code" .-> S
  S -. "GET /api/share?id=ID" .-> API
  S -. "answers, review deck, offline copy: on the phone only" .-> S
```

- The server **never stores a PDF or a student's answer.** Answers never leave the phone. In student mode, which is closed, a student's own sheet goes to the server.
- Without the optional database, nothing is stored durably: counters and the cache live in the memory of a running server instance and disappear when it stops. The share link contains the whole worksheet, compressed, after the `#`, and browsers do not send that part to a server.
- With the database, everything the server keeps has an expiry: counters, converted worksheets (`CACHE_TTL_DAYS`, 7 by default), short-link worksheets (`SHARE_TTL_DAYS`, 90 by default), logins and paid accounts. Everything is listed in [`COMPLIANCE.md`](COMPLIANCE.md).
- Students who open a link talk to the server only to load the page and, for a short link, that one worksheet.

## Layers

| Layer | Where | Responsibility |
|---|---|---|
| HTTP entry | `api/`, `server.js` | Each file in `api/` orchestrates one kind of request. `stripe-webhook.js` uses Vercel's web-standard form, because it needs the exact text. `server.js` is only the local development server. |
| Configuration | `lib/config.js` | The only place that reads environment variables, plus every limit and default. |
| Who is asking | `lib/access.js`, `lib/security.js` | Access codes (one per teacher, constant-time check), wrong-code limit, security headers, the keyed hash that stands in for an IP address. |
| Limits | `lib/limits.js` | Fixed-window limiters and the daily budget per teacher and per school. |
| Storage | `lib/store.js` | The only module that talks to a database. Redis, memory, and a wrapper that falls back to memory. |
| Features on the store | `lib/cache.js`, `lib/links.js` | The conversion cache and the short links. |
| Paid plans | `lib/plans.js`, `lib/customers.js`, `lib/quota.js`, `lib/account.js`, `lib/branding.js`, `lib/sessions.js` | What each plan includes, accounts and their contracts, balances, what a person may see, branding and logins. |
| Payments | `lib/payments.js`, `lib/stripe.js`, `lib/email.js` | Orders and every Stripe event, the only code that talks to Stripe, and the only code that sends e-mail. |
| Law | `lib/legal.js`, `lib/dates.js` | Confirmations, the words of the buttons, EU countries, the sales lock for incomplete pages, and the withdrawal period. |
| Request checks | `lib/pdf.js`, `lib/pdf-file.js`, `lib/http.js` | Quick PDF checks, page counts and clean copies, JSON responses. |
| AI adapter | `lib/claude.js`, `lib/prompt.js`, `lib/worksheet-schema.js` | The only code that talks to the AI provider. Turns every failure into a safe, friendly error. |
| Output safety | `lib/normalize.js` | Reduces whatever the AI (or a browser) sends to the exact shape, types and lengths the page expects. |
| Frontend source | `src/` | Small scripts grouped by responsibility (below), styles, the HTML template and the service worker template. |
| Build | `scripts/build.js` | Joins `src/` into the single file `public/index.html`, writes `public/sw.js`, and keeps the CSP hash in step. |

Dependencies point inwards: the handlers use `lib/`, and `lib/` never imports a handler.

### One conversion request

`api/convert.js` runs these steps in order and stops at the first that says no:

1. **Method.** Only `POST`.
2. **Who is asking.** A login token or a code, always checked against the newest data. Guesses at codes in `ACCESS_CODES` are limited to 5 per 15 minutes per address, and after that not even a correct one works. Tokens and generated codes are too long to guess, so this limit never blocks them.
3. **The PDF.** Quick checks of size, type and base64.
4. **Conversions per hour.** 20 per person, or per address for a shared code. Cached answers count here too.
5. **The clean copy.** `lib/pdf-file.js` counts the pages and writes a copy with only what they need. Files with a password, unreadable files, and files with more than 20 pages are refused. A student also needs open student mode, a confirmation and at most 2 pages, and uses their daily sheet here.
6. **The cache.** If the same clean copy (by SHA-256) was converted recently with the same prompt, schema and model, it is returned at no cost and does not use up the daily budget. The teacher can press **Convert again** to skip the cache.
7. **The balance** (customers). One conversion for every 2 pages. If it needs more than one, the reply is 409, and the app asks the user first. The place is taken before the paid call.
8. **The daily budget.** Teachers in `ACCESS_CODES`: 30 each and 150 together. Paying customers: 500 together. A shared `ACCESS_CODE` counts against the teachers' total only.
9. **The AI call.** `lib/normalize.js` checks and limits the result.
10. **Keeping it.** The worksheet is cached, unless the AI reports personal data. In that case, a student gets no worksheet, and a teacher gets a warning. The server adds the brand of the plan. A failure here never loses a worksheet that was already paid for. A provider that is down or busy (502, 503) costs nothing, and the place is given back; "no exercises found" and "too long" (422) mean the AI did read the PDF, so they are counted.

`api/share.js` follows the same pattern: reading a short link needs no code and is limited per minute in the instance's own memory (it costs next to nothing); creating one needs a code and is limited per hour in the shared store.

### The store

`lib/store.js` hides the database behind six calls: `hit` (count), `peek` (look without counting), `release` (take some back), `forget`, `getJson` and `putJson`. For backups, a backend can also list and restore entries. Every key starts with `vb:` and has an expiry.

| | Used when | Behaviour |
|---|---|---|
| Upstash Redis (REST) | `UPSTASH_REDIS_REST_URL` and `_TOKEN` are set | Shared by every serverless instance. The address must be HTTPS (plain `http://` is accepted only for `localhost`, for testing). Each call has a 3-second timeout, and errors never include the address or token. |
| Memory | Nothing is configured | Private to one instance, capped at 2,000 keys. Limits still work, but each instance counts separately, and short links are switched off. |
| Fallback | Redis stops answering | The call is answered from memory (never blocking a teacher) and one line is logged, at most once a minute. |

`store.shared` is the Redis backend on its own, with no fallback. Short links, orders and account changes use it, because something written to one instance's memory would not exist on the next one. They fail with a clear message instead, and Stripe repeats its event.

| Key | Holds | Expires |
|---|---|---|
| `vb:<limiter>:<client or person>` | A counter per limiter | Its window (15 minutes to 1 day) |
| `vb:day:<date>:t:<who>`, `...:all`, `...:paid` | Conversions today, per person, for all teachers and for all paying customers | 2 days |
| `vb:session:<hash>` | Whose login it is. Never what they may do | 14 days |
| `vb:customer:<hash of a code>` | An account, or a pointer to it from another code | When the last plan ends, plus about 30 days |
| `vb:quota:<account>:<contract>:<balance>:<period>` | What was used | 3, 70 or 800 days |
| `vb:order:<id>`, `vb:subscription:<id>` | The account behind an order or a subscription | At least 90 days; 400 days |
| `vb:trial:<keyed hash>` | A used trial | 2 years |
| `vb:sent:<e-mail>` | A reminder or notice that was sent. No address | 90 days |
| `vb:lock:<what>` | A change that is happening now | 30 seconds |
| `vb:cache:<recipe>:<sha256 of the clean PDF>` | The validated worksheet (never the PDF) | `CACHE_TTL_DAYS` |
| `vb:link:<id>` | The validated worksheet behind a short link | `SHARE_TTL_DAYS` |

`<client>` is an HMAC of the visitor's IP address, keyed with `RATE_LIMIT_SECRET`, so an address is never stored or logged. `<recipe>` changes whenever the prompt, the tool schema or the model changes, so an old result is never reused after an improvement.

### Paid plans

An **account** has one or more **contracts**, one for each purchase. Every contract has its own balance, end date and right to withdraw. An account has one owner and can have codes for colleagues and students, which are stored as **pointers** to it. A login stores only the hash of the code that was used. Each request follows it to the newest account, so changes take effect at once.

- **One change at a time.** `updateCustomer` takes a lock, reads the newest account, changes it and saves it. Slow calls to Stripe and Resend happen outside the lock. Without the lock, a cancellation could save an old copy and undo a withdrawal.
- **Repeats are safe.** The order number is the ID of the contract, and a new account's code comes from the order and `ACCESS_CODE_SECRET`. A repeated event therefore finds what already exists.
- **Order does not matter.** For renewal changes and disputes, the current state is read from Stripe. If an event arrives before its order, Stripe sends it again later.
- **Balances** are counters with the paid period in their name, so each renewal starts a new one. The contract that ends first is used first.

Details are in [`PAYMENTS.md`](PAYMENTS.md), daily work in [`OPERATIONS.md`](OPERATIONS.md), and the rules behind it in [`legal/legal-basis.md`](legal/legal-basis.md).

### Short links

A normal share link holds the whole worksheet (about 2,800 characters for a typical worksheet), which is too long for a good QR code. When the school has the database switched on, the teacher can create a **short link**: `https://site/#w=<12 characters>`. The ID is 72 random bits, so it cannot be guessed. Only the validated worksheet is stored (at most 200 KB). A student's phone asks `GET /api/share?id=ID` for it, and the server answers with the worksheet or a clear 404 once it has expired.

## Frontend modules (`src/js`)

Order matters, and is listed in `scripts/build.js`. Later files may use earlier ones; never the reverse.

```
core/ui.js             DOM helpers, escaping (esc), toast, clipboard, overlays, keyboard and file-drop helpers
core/text.js           answer matching (norm, alts), seeded shuffle, slug
core/worksheet.js      data model: defaults, scoring rule, branding rules, the note about AI
core/grading.js        pure grading rules (no DOM, no state)
core/speech.js         read-aloud: what is spoken, chunking, voice choice (en-GB first)
core/deck.js           the review deck: Leitner boxes, due dates, safe loading from storage
core/local-data.js     recent worksheets, the last student sheet, and "clear everything on this device"
core/offline.js        service worker registration and the offline bar
core/platform.js       is this an iPhone in a browser tab? (only used to choose a tip)
share/codec.js         worksheet <-> URL hash (compression, size limits)
share/qr.js            QR code encoder (no library), SVG and canvas output
share/standalone.js    download as one self-contained .html file
share/zip.js           a small ZIP writer
share/print.js         printed worksheet, answer key and offline pack
player/state.js        what a student has done (local storage only)
player/items.js        index of questions by id
player/markup.js       HTML for the worksheet (everything escaped)
player/practice.js     one-question-at-a-time runner, used for practice and for review
player/deck-panel.js   the review-deck card (offer, status, review round, delete)
player/keep-place.js   puts the student back on the same question after a turn, a split window or a fold
player/player.js       wires it together: feedback, score, listening, events
player/home.js         the student's home page: review deck and recent worksheets
teacher/session.js     logging in and out, requests, and the links to withdraw and get help
teacher/help.js        withdraw, terminate or get a lost code without logging in
teacher/upload.js      step 1, and the question before a long PDF
teacher/review.js      step 2
teacher/share.js       step 3: link, short link, QR code
teacher/sample.js      the question to try on the first screen
teacher/offers.js      first screen, plans and order page
teacher/student.js     student mode
teacher/account.js     My plan: contracts, team codes, branding
teacher/teacher.js     the three steps
main.js                the router: teacher, worksheet or home
```

`core/`, `share/codec.js` and `share/qr.js` have no DOM dependency, so `test/frontend.test.js` runs them in Node. The QR encoder is checked against fixed test vectors, and was also decoded by two independent decoders (OpenCV's ArUco and WeChat readers) across every version it supports.

### The router (`main.js`)

| The page was opened as | Shows |
|---|---|
| A downloaded `.html` file (worksheet embedded) | The worksheet. It is the whole app, so there is no home page and no service worker. |
| `#s=...` or `#j=...` | A worksheet carried in the link itself. |
| `#w=ID` | A worksheet fetched with the short link ID. A damaged, expired, busy or unreachable link gets a specific message and a **Try again** button. |
| `#review` | The student's home: review deck and recent worksheets. |
| `#sheet` | The last sheet converted in student mode, kept on this device. |
| `#contract`, `#lost-code` | Withdraw from or terminate a contract, or get a lost code, without logging in. |
| Nothing | The first screen, the plans and the teacher's three steps. |

A navigation counter makes sure a slow worksheet from an earlier link can never replace a newer page.

### Why one built file?

A teacher can download a worksheet as a single `.html` file that works anywhere. The page does this by re-reading its own source, so the built page must stay one self-contained file. `public/index.html` is therefore **generated**: edit `src/`, then run `npm run build`. The tests fail if any generated file is out of date. The download leaves out the install links (manifest and home-screen icon), because a downloaded file is not part of the website.

### Student data on the device

Everything below lives in the browser's local storage, under keys that start with `vocabloom`, and is removed together by **Clear everything on this device**.

| Key | Holds |
|---|---|
| `vocabloom3:<worksheet>` | The student's name, answers and progress for one worksheet |
| `vocabloom-recent1` | Titles and links of the last 8 worksheets opened |
| `vocabloom-sheet1` | The last sheet converted in student mode |
| `vocabloom-deck1` | The review deck. It exists **only after the student presses "Save to my review deck"** |

Anything read back is validated again (`sanitiseDeck`, `cleanRecent`): a damaged or edited value is ignored, and a stored link must match the exact shape of a worksheet link, so a tampered entry can never become a `javascript:` link. The teacher's preview never reads or writes any of it.

### Read-aloud

`core/speech.js` uses the browser's own speech synthesis. It asks for British English, prefers a voice that runs on the device, never starts by itself, and reads only the worksheet's text: never a student's name or answers. If the browser cannot speak, the listen buttons are not drawn.

### The review deck

A card that a student got wrong, and chose to keep, comes back after 1, 3, 7, 14 and 30 days (Leitner boxes). Right first time moves it up a box; anything else sends it back to box 1, due tomorrow. Right in the last box means it is learned and it leaves the deck. The deck holds at most 300 cards. A card's identity is a hash of its type, question and answers, so the same question from two worksheets is one card. Reviews reuse the same runner as "Practise your mistakes" (`player/practice.js`), configured with another prefix, so there is one set of question logic to test.

### Installable and offline

`public/manifest.webmanifest` and the icons (made by `scripts/make-icons.js`, with no image library) let a phone add Vocabloom to its home screen. It opens on the student's home page.

`src/sw.template.js` becomes `public/sw.js` at build time, with a version that is a hash of the service worker and of every app file, so any change produces a new version.

| Request | What the service worker does |
|---|---|
| The page, its icons, manifest and legal pages | Keeps them in a cache named after the version. Served from the cache; the new version is installed in the background. |
| `GET /api/share?id=ID` (a short link) | Keeps every successful answer (up to 40), so a worksheet a student has opened works again offline. |
| Anything else, including every upload and conversion | Not touched. Only `GET` requests to the site's own origin are ever handled. |

A new version installs itself, replaces the old one, and deletes the old app cache; the stored worksheets are kept. The registration happens only on HTTPS (and `localhost`), and never for a downloaded file. `vercel.json` sets `Cache-Control: no-cache` on `/sw.js`, so a new version is noticed on the next visit.

### Phones and computers

The style sheets load in this order: `01-base` (colours, controls and the settings below), `02-shell-and-teacher`, `03-player`, `04-devices`, which overrides the phone-first rules for particular devices, and `05-iphone-duo`, for foldable phones (see below). Two groups of settings live in `:root` of `01-base`:

- `--sat --sar --sab --sal`: the space the notch, the home indicator and the rounded corners take on an iPhone (`env(safe-area-inset-*)`, 0 everywhere else). The page asks to be drawn edge to edge (`viewport-fit=cover`), so every full-width bar adds these to its padding: `max(14px, var(--sal))` for the sides, `calc(10px + var(--sab))` at the bottom.
- `--col`: the width of the page column. 720px on a phone, 760px from 900px wide, 960px for the teacher's tool (`#app.teacher`) from 900px wide, and 940px for the two-page worksheet (below), whose one-column parts use `--col-one` (720px). Nothing else hard-codes a column width.

Rules that exist for one device, and the reason:

| Rule | Why |
|---|---|
| Hover colours only inside `@media (hover:hover)` | On a touch screen a tap leaves the hover colour stuck on the button. |
| Fields 16px or more under `(pointer:coarse)` | Safari on iPhone zooms the page in when a smaller field is selected. |
| `100dvh`, never `100vh` alone | The iPhone's toolbars change the height of the screen as they hide and show. |
| `touch-action: manipulation`, `format-detection`, `text-size-adjust` | No double-tap zoom, no numbers turned into phone links, no enlarged text when turned sideways. |
| Sideways phone (`orientation:landscape` and `max-height:500px`) | The header shrinks so the questions get the room. |
| Short window held sideways (`orientation:landscape` and `max-height:700px`) | Score and progress share one line. `--barh` is the height of that line, so a reading text can sit just below it. |
| Wide and short (`min-width:900px`, landscape, `max-height:700px`): the iPhone Duo's inner display open sideways, 951 × 585 | A worksheet is two pages. Each section (`.pl[id^=sec-]`) becomes a two-column grid with a gutter (`--gutter`) in the middle, where the fold is. Both sides take the larger safe-area inset, so the gutter stays centred. A reading text takes the left page and is sticky below the score bar; its questions run down the right page. The closing area (mistakes, practice, results) stays one column. |
| Tighter header and cards when held upright with `max-height:640px` | The outer display (382 × 580) and a half-width window (385 × 571) have little height. |
| `(horizontal-viewport-segments: 2)` | Half open like a book. `--fold` is the width of the hinge, from `env(viewport-segment-left 1 0, 0px) - env(viewport-segment-right 0 0, 0px)`; the gutter is at least that wide plus 28px; headings, instructions and the word bank stay on the left page so no text crosses the crease. |
| `(vertical-viewport-segments: 2)` | Half open like a laptop. `--lower` is the height of the lower half: scroll padding, the toast and pop-ups stay in the upper half. |
| `keepPlace()` (`player/keep-place.js`) | Safari keeps the scroll position in pixels when the page re-flows, so after the phone is opened a student could be many questions away. The question at the top of the screen is remembered while scrolling and put back after a change of width of 40px or more. |
| The file input is hidden visually, not with `display:none` | The keyboard can reach the upload box. |
| `Share…` button only if `navigator.share` exists | iPhone, Android and Windows have a share sheet; other browsers do not. |
| A file dropped outside the upload box is ignored (`main.js`) | Otherwise the browser opens the PDF and the teacher loses the session. |

`test/devices.test.js` reads the style sheets and fails if one of these rules is removed (for example a `:hover` outside `@media (hover:hover)`, a `vh` without `dvh`, or a bar without its safe-area padding). How the screens look was checked in Chrome at 320 to 2560px wide, as an iPhone (touch, no hover), sideways, and with a notch simulated by setting the `--sa*` settings in the console, for example `document.documentElement.style.setProperty('--sal', '59px')`. The iPhone Duo layer was checked in Chrome at the five sizes Safari 27.1 reports (listed at the top of `05-iphone-duo.css`), and its fold rules with Chrome's own fold emulation: `Emulation.setDeviceMetricsOverride` with a `displayFeature`, in a browser started with `--enable-experimental-web-platform-features`, once with a vertical fold (book) and once with a horizontal fold (laptop). The place-keeping was checked by resizing the window between those sizes while a question was at the top. None of this was run on a real iPhone, an iPhone Duo or in Safari, whose fold features are off by default (Settings, Apps, Safari, Advanced, Feature Flags) and may change: check there before a release.

## Security design

<p align="center">
  <img src="images/security.svg" alt="Security in layers: eight checks on every conversion request, and protections in the browser, on the server and in the data" width="100%">
</p>

| Threat | Defence |
|---|---|
| Strangers spending API credits | Access codes (constant-time check, one per teacher, revocable), a limit on wrong codes, limits per person and hour, daily budgets, balances taken before each paid call, page counts, and a cache |
| A leaked or shared code | Customers replace it themselves, and schools remove a colleague's code. An entry in `ACCESS_CODES` is removed with a redeploy. Logins end too. Codes that still say `CHANGE-ME` are refused |
| A forged, repeated or late payment event | Signature over the exact text, 5-minute limit, changes that can be repeated safely, one change at a time, and the current state read from Stripe |
| Hidden data or traps in a PDF | Only a newly written copy is used. The reader has strict limits, and files that cannot be read are refused |
| Public forms used for spam, or to end someone else's plan | Strict input, limits per address, and no change to a plan until a person has checked it |
| Placeholder or missing configuration | Fails closed: any access setting means a code is required, and production refuses to convert at all without one |
| Malicious or broken AI output | `lib/normalize.js` validates and length-limits it; all text is escaped before display |
| A forged short-link request | The worksheet is validated again on the server before it is stored; IDs are 72 random bits; reading is rate limited |
| Script injection (XSS) | Strict CSP: only the page's own script runs, identified by its SHA-256 hash. No inline event handlers. No third-party scripts |
| Hostile share links | Link size limit, decompression limit (zip-bomb protection), strict hash and ID formats |
| Tampered local storage | Everything read back is validated; links must match the exact worksheet-link shape |
| A stale or poisoned offline cache | Only same-origin `GET` responses that succeeded are kept; the app cache is replaced on every new version |
| Raw IP addresses | Never stored or logged: counters use a keyed hash |
| Redis credentials | The address must be HTTPS; errors never contain it; the token never reaches a log |
| Path traversal on the dev server | `resolvePublicFile` refuses anything outside `public/` |
| Clickjacking, sniffing, leaks | `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS, minimal Permissions-Policy |
| Supply chain | No runtime dependencies; CI runs the tests on every pull request; `main` needs a pull request |
| Leaking provider errors | Provider messages stay in the server log; users see friendly messages |

The CSP is `default-src 'none'` with only what the app needs: its own script (by hash), styles, images, fonts, API calls, the service worker and the manifest, all from its own origin.

Known trade-offs:
- Styles are `'unsafe-inline'` because the page sets style attributes (for example the width of a blank). Scripts, which matter most for XSS, are locked down by hash.
- If Redis is unreachable, limits fall back to per-instance memory. A school that needs a hard limit should also set a **monthly spend limit in the AI provider's console**, which is the one limit nothing in the code can bypass.
- People on one network share an address. Only a shared `ACCESS_CODE`, guesses at `ACCESS_CODES`, payment pages and the public forms are still counted per address.
- The PDF reader is our own code, to avoid a dependency. Some unusual files that other programs open can be refused.

## Where the CSP hash comes from

`scripts/build.js` hashes the page's inline script and writes it to `lib/csp-hashes.json` and into the header in `vercel.json`. `lib/security.js` reads the same file for the local server, so both always agree. If you change the code and forget to build, `npm test` fails.

## Working on the project

```
npm run build   # after editing anything in src/ (also regenerates sw.js and the CSP)
npm test        # runs all tests, including "generated files are up to date"
npm run dev     # local server on http://localhost:3000
```

To try the optional database locally without an account, run `node scripts/fake-redis.js` in one terminal. It prints the two variables to give to `node server.js` in another. It keeps everything in memory and understands only the few commands Vocabloom uses.

Changes to `main` go through a pull request, and the `test` check must pass. A GitHub ruleset enforces this.

## Possible next steps

- **School platform** (separate project): student accounts, classes, teacher dashboard, results in a database. It would need its own data protection work: see [`COMPLIANCE.md`](COMPLIANCE.md).
- A hard rate limit at the edge, using the host's firewall, in addition to the limits in the code.
