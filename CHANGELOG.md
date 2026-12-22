# Changelog

## 2.12.1 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Changed
- Headings wrap into even lines and figures in tables line up.
- People who ask their device for less motion get no colour or size transitions.
- Buttons are at least 40 px tall on touch screens.

## 2.12.0 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Added
- **Server alert.** Admins see it in the bell when 5 or more requests fail within 15 minutes.
- **Hourly summary in the log:** requests, errors, response times and memory (docs/OPERATIONS.md, section 4).
- **Load test:** `npm run load:test` reads the main pages as many people at once. It only reads and only runs against this computer.

### Changed
- Google Drive calls have a time limit, are tried again when that is safe, and Drive is left alone for 3 minutes after 5 failed calls in a row.
- Saves that collide wait briefly before trying again; pages ask once more when the server is restarting; an email is tried again only if the mail server was never reached.
- A stock result that is not a number is stopped before it is saved.

## 2.11.6 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Changed
- Saved cells pulse twice and then keep a steady gold glow, instead of pulsing until they are edited again.
- The background emblem and the logo's still picture are smaller files (633 KB down to 300 KB together).

## 2.11.5 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Fixed
- **One click on a row selects one row.** The "1 row selected" bar pushed the table down while the button was still held, so the click counted as a drag over three rows. The bar now waits until the button is let go. Double-clicking no longer picks another row either.

## 2.11.4 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings. When Caddy is used, run `caddy validate` and reload it: files under /assets that no longer exist are now a 404.

### Fixed
- A tab left open during an update can still open pages it had not visited yet, or reloads once to get the new version.
- Tapping a notification opens the right page.

### Changed
- Tables no longer keep the browser busy while nothing happens, and the search button's gold ring turns without repainting the header.
- The dashboard asks only for the few latest changes, and pages no longer load twice on opening.

## 2.11.3 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Fixed
- Consolidated and Critical Stocks no longer show a slow answer for the old date under the new one.
- Daily Out and Variance Ledger no longer get stuck loading when the same filter is picked again.
- Admin Queue and Variance Report open on the business date after midnight.
- A live update during Generate no longer drops the report's PDF or Drive copy.
- **CSV import** reads "1,234", lists the cells it could not read, and Undo puts empty cells back as empty.

### Security
- Text that starts like a formula is made harmless in CSV and Excel exports.

## 2.11.2 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Fixed
- **Unsaved edits belong to the person who typed them.** Someone else signing in on the same PC, in the same or another tab, can no longer see, save or erase them.
- **Save sends everything once,** also after a double click, and the save shortcut includes the figure still being typed.
- Added columns and their names stay with their own sheet, and move along when edits are carried to another date.
- A pasted figure replaces what was half-typed in the cell; the arrows on a number cell save their change.
- Production entry keeps its amounts after a reload and never saves one batch twice.
- Esc closes only the top dialog, and scrolling inside a cell's history no longer closes it.
- An auditor's phone left open past the shift change says its sheet is no longer the current one.

## 2.11.1 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings. When Nginx is used, run `sudo nginx -t` and reload it: its config has a new block for Google Drive uploads.

### Fixed
- **Restoring an older backup** no longer breaks the next update: tables newer than the backup are removed first and created again.
- Damaged or cut-short backups are refused, by the app and by the scripts.
- A restore keeps this server's accounts and signed-in devices, and says so if it could not.
- A stuck database dump is stopped after 30 minutes.
- The Daily Report in Drive is replaced only after the new one is uploaded.
- Data Reset also clears added columns, auditor submissions, movement entries, published audit copies and unlock requests.

### Security
- The database client used for a restore cannot run shell commands from the file and does not receive the server's secrets.

## 2.11.0 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Changed
- **Creating a user, setting a password and connecting Google Drive** now ask for the admin's own password, so a stolen session alone is not enough.

### Fixed
- Deactivating an account takes effect on its very next request, and a reactivated account does not get its old sessions back.
- Look-alike spellings of a username share one login limit.
- Many password guesses sent at once are all counted.
- Unreadable or too large requests get a clear 4xx answer instead of a server error.

## 2.10.3 - 2026-12-22

**Upgrading a running server:** run the normal deploy. No migrations and no new settings. Rows whose Delivery (Out) total was saved without its 6th to 10th columns correct themselves the next time they are saved, and later openings can change with them.

### Fixed
- **Delivery (Out) columns 6 to 10** stay in the total when another cell of the row is saved.
- **Transfers:** saving a row no longer brings back an old transfer total on both pages.
- **Finish day:** Online and Offline finishing at the same moment always leaves a saved Daily Report.
- **Corrections:** approving and rejecting one request at once cannot leave the wrong figure, and approving an opening-stock request that came from an audit now changes the figure.
- **Audits:** publishing or reverting one no longer overwrites entries being saved at the same time.
- A repeated save that is still running is no longer run a second time beside the first.

### Changed
- Opening stock is looked up in the last 7 days first, which is much faster with years of history.

## 2.10.2 - 2026-12-22

**Upgrading a running server:** install Node 22 on the server first (docs/DEPLOY-VPS.md, section 0; Docker needs nothing), then run the normal deploy. No migrations and no new settings.

### Changed
- **Node 22.** Both Docker images, `.nvmrc` and the deploy guide now use Node 22; Node 20 no longer gets security fixes.
- Client logic tests run in plain Node instead of a simulated browser, and dates in tests no longer depend on the PC's own language setting.
- `npm run e2e` refuses to start when something is already running at its address, so it can never reach a dev server and its database.

### Security
- One high-severity npm audit finding cleared (lock file only).

## 2.10.1 - 2026-12-17

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Changed
- **New loading spinner.** A glowing gold ring with a sweeping bright head and a small rising-trend arrow replaces the logo spinner on pages, buttons and the saving overlay (the arrow is left out on very small spinners). The header seal and its activity beam are unchanged.

## 2.10.0 - 2026-12-17

**Upgrading a running server:** run the normal deploy. No migrations and no new settings.

### Added
- **Server data size in Settings > Backup & Restore (admins).** "Size on the server" with a bar split into the database and the backup files kept on the server, and each part's size. Read-only; sizes come from the database's own statistics, so they are close estimates.

## 2.9.0 - 2026-12-17

**Upgrading a running server:** run the normal deploy (it snapshots the database first). One new migration, `20261217090000_user_sessions`, creates a new, empty `user_sessions` table; it only adds a table and rewrites no row. No new settings. Anyone already signed in is not listed until they sign in again.

### Added
- **Logged-in devices in Settings > Account.** Lists every device signed in to the account (browser and system, IP, last active, signed in, remembered) and marks this one. Any other device can be signed out on its own; it is told to sign in again on its next request and its live connection is closed. Changing the password or "Sign out others" ends the other devices' records too.

## 2.8.0 - 2026-12-17

**Upgrading a running server:** run the normal deploy (it snapshots the database first). Two new migrations since 2.7.1: `20261128090000_movement_roles` adds three values (PRODUCTION, RECEIVING, DELIVERY_OUT) to the end of the `users.role` list, and `20261128100000_role_entries` creates a new, empty `role_entries` table. Both only add things; no existing row is rewritten. No new settings.

### Added
- **Critical Stocks tab**, after Daily Out. Set a limit (80 by default, remembered in the browser) to list the products still in stock but below it, lowest first. Below that, a "No stocks" list shows the products at zero and the ones below zero. It reads the same figures as Consolidated, with search, category and date filters.
- **Production, Receiving and Delivery Out roles.** Each signs in to its own page. Production can enter amounts that feed the grid, recorded in `role_entries` so the source of a figure is clear; Receiving and Delivery Out are empty pages for now. Production also gets a read-only Critical Stocks tab showing the Consolidated total only (the server allows that one read, `GET /api/total-stocks`, and nothing else).
- **Excel export** (`.xlsx`) on Online and Offline Entry, in the Export menu: a real workbook styled like the grids and the PDF (black and gold masthead, category bars, subtotal and grand-total rows, frozen header, real numbers).
- **Excel-style cell entry.** A grid cell accepts `4+2` (calculates to 6) or `+2` (adds to what the cell already holds). Entries that are not valid stock figures are still refused.
- **"Something new" dots on the tabs.** When someone else's save touches a page you are not on, its tab shows a dot until you open it. Your own saves never light a dot.
- **Row and column highlight.** The clicked cell now marks its whole column as well as its row, including the SKU and Product cells.
- **Project docs** in `docs/` (code quality, UI, git workflow) and `scripts/bump-version.mjs` to keep the version in one place.

### Changed
- **Thinner look in every theme.** Borders are hairlines (0.5px) and icons are drawn lighter; the row highlight is a lighter tint.
- **Staging an auditor's count** leaves out lines for products no longer in the Audit table, so the banner no longer offers them forever.
- **Account lists** name the new roles instead of calling them Encoder.
- `.gitignore` also keeps the personal `DAILY_REPORT.md` and any `exports/` folder out of git.

### Security
- **Dependency fixes for the GitHub alerts.** Vite 8.3.5 to 8.4.4 (network-exposed dev server could run code, critical), DOMPurify 3.4.17 to 3.5.1 (template-expression bypass, high), cross-spawn 7.0.6 to 7.1.2, minimatch 11.0.9 to 11.0.13 and semver. `npm audit` now reports no vulnerabilities.

## 2.7.1 - 2026-12-03

**Upgrading a running server:** run the normal deploy. One new migration, `20261125100000_add_change_log_table_id_index`, adds one index and touches no rows (on a large `change_log` table the index takes a moment to build). New optional setting `SYSTEM_EVENT_RETENTION_DAYS` (default 90, 0 = off).

### Security
- **Dependency fixes for the GitHub Actions audit.** `react-router-dom` 7.18.4 to 7.18.7 (denial of service and prototype pollution in `react-router`) and `ws` 8.22.0 to 8.23.1 (memory exhaustion from unbounded pong replies). `npm audit --omit=dev --audit-level=high` now reports no vulnerabilities.

### Changed
- **Change Log is faster.** A new index serves the per-table lists, counts stop at 10,000 (shown as "10,000+"), and numbered paging stops there too. Narrow the filters or use the CSV export to reach older rows.

- **The archive list matches the live log.** It filters by date, user and action, counts only up to 10,000 ("10,000+"), and pages no deeper than that.
- **A cut-off CSV export says so.** When an export stops at 50,000 rows, its last line tells you to narrow the filters.
- **A cell's edit history reaches into the archive.** Edits older than the retention period no longer vanish from the cell history.
- **The nightly purge log line is more informative.** It records the cut-off date and the event types, and notes when a run stopped at its limit with more still to delete.

### Added
- **System log housekeeping.** Failure and refusal events (failed sign-ins, failed two-step codes, refused or failed reset and recovery-email steps) are deleted after `SYSTEM_EVENT_RETENTION_DAYS` days by the nightly job. Sign-ins and every successful security, settings or backup event are kept.

## 2.7.0 - 2026-11-25

**Upgrading a running server:** run the normal deploy (it snapshots the database first). Three new migrations since 2.6.0: `20261121090000_auditor_role`, `20261121120000_count_submissions` and `20261124090000_add_admin_recovery_email`. All only add things (new tables, nullable columns, one unique index); no existing row is rewritten. Admin recovery email is optional and stays off until `SMTP_USER` and `SMTP_PASS` are set (see `docs/ADMIN_EMAIL_RECOVERY.md`); with Docker, the new `SMTP_*` lines in `docker-compose.yml` pass them through. The server host must allow outbound port 465.

### Added
- **Admin recovery email.** An administrator can set a recovery email in Account Settings (their password is required) and confirm it with a link sent to the new address. If they forget their password, **Forgot password?** can email them a one-time code (works once, expires after 30 minutes). Responses never say whether an account or email exists, mail is limited to one a minute per account and six an hour, and only hashes are stored. The old address is warned when a change is requested and told when it completes, and the recovery address is told when a password is reset. Gmail SMTP with an App Password by default; all mail leaves through `server/src/lib/mailer.ts`.
- **Auditor role and count submissions.** Auditors enter blind counts as drafts, submit them once per sheet, and administrators review, reopen or accept them from the action queue, with a history of each submission.

### Changed
- **Forgot password page** is simpler: one line of instructions, "Email me a code" as a small link beside the code field, a Show/Hide toggle instead of a confirm field, and the username filled in when opened from the emailed link.
- **Emails** share one layout: the reset code is set to select in a single click or tap, and the notices use a highlighted value and a clear "if this wasn't you" call-out.
- **Hover** on clickable text no longer underlines; it lightens instead (all themes).
- **Settings:** translucent cards per theme and uniform action buttons.
- On iPhone, the app now draws to the screen edges and pads for the notch and home indicator (`viewport-fit=cover`).

### Security
- Reset codes cannot be replaced by two simultaneous requests, and failed email-link attempts no longer use up reset-code attempts from the same address.
- Hardened prototype-pollution handling when totalling stock extras.

## 2.6.0 - 2026-11-19

**Upgrading a running server:** run the normal deploy (it snapshots the database first). One new migration since 2.5.3, `20261119090000_push_alerts`, adds the tables for push subscriptions and seen alerts. Push notifications are optional and off until the VAPID keys are set (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`; see `server/.env.example`). Without them nothing about push appears. Stock entry and stock calculations are unchanged.

### Added
- **Admin alerts.** A bell for administrators listing backup and operations problems, stock reconciliation mismatches, and who last signed in and whether they use two-step verification. Alerts also show as notifications while the app is open and, once an admin turns it on, as Web Push on phones and desktops (subscriptions are removed when a user is removed or signs out).
- **Chart styles (Settings > Appearance).** Line, grouped bars, stacked square-block bars and area charts, each in a Detailed, Clean or Bold look. Charts animate on every load (stacked blocks rise from the bottom), the Dashboard updates live while entry is in progress, days with no entries blink, dates show the weekday, and Produced is split into Online and Offline. Stacked blocks sit on a whole-device-pixel grid so every gap is identical.
- **Add product from existing SKUs.** In Reorder products, products are picked by category from every SKU (inactive ones included, multi-select) and saved order templates can take extra products. New products are created only on the SKUs tab, which now shows each category's products.
- A demo data seed and a coverage gate in CI.

### Changed
- **Reorder products** moved into the Edit menu.
- **Header totals strip** is simpler, with one-word labels.
- **Minimalism theme:** editable grid cells are square, like every other theme; dropdown options are readable in every theme.

### Security
- Hardening from a security audit: stricter handling of push endpoints (host allowlist, send timeout and concurrency limits), and related fixes.

## 2.5.3 - 2026-11-17

**Upgrading a running server:** run the normal deploy. No new database migrations since 2.5.2. The AI features are optional and off until a key is set (`GEMINI_API_KEY`, optionally `OPENROUTER_API_KEY` / `OPENROUTER_MODEL`, `AI_USER_DAILY_LIMIT` and `AI_DAILY_CALL_LIMIT`; see `server/.env.example` and `.env.docker.example`). Without them nothing about the AI appears and nothing else changes.

### Added
- **AI helpers (optional, Supervisor/Admin only; set `GEMINI_API_KEY` to turn on).** "Explain this variance" on the Audit page; an AI insights card on the Dashboard with "What changed?" (this period against the one before, numbers computed by the server and only narrated by the AI) and "Ask the data" (questions answered through a fixed set of read-only lookups, with the figures shown under each answer); and the header search takes questions too, with an AI-styled icon. Without a key none of it appears. When the AI cannot answer, a calm placeholder with Try again shows instead of an error, and the comparison figures still show. Settings: `GEMINI_API_KEY` (plus optional backups `GEMINI_API_KEY_2` / `GEMINI_API_KEY_3`, used only when the one before is rejected or out of quota), `GEMINI_MODEL`, `AI_RATE_LIMIT_MAX` (see `server/.env.example`).

### Changed
- **`npm run seed` no longer generates passwords.** It used to print a random one for any account without a `SEED_ADMIN_PASSWORD` / `SEED_ENCODER_PASSWORD`, which put a secret in the console log. Those two settings are now the only way to give the first accounts a password; an account without one is skipped and named. Nothing changes for deployments that already set them, and the seed still never touches an account that exists.
- **Entry progress strip is a quiet single line** (count, a thin bar and a text "Next blank"), not a bordered box.
- **Saving to a day that is not today asks you to confirm the date.** In the Review and save dialog on Online, Offline and Manual Count / Audit, a past or future date now needs a tick ("Yes, <date> is the right date") before Save works, so a sheet left on yesterday after midnight cannot be saved by habit. Today's sheet saves as before. The dialog also has a gold **Change date** button that closes it and opens the date picker (unsaved changes stay with the date they were typed on).
- **The unsaved-changes notice on the entry sheets is a toast**, in the same bottom-right stack as the others, not a bar docked under the table. It stays while there are unsaved edits, with Discard and Review and save (or Retry save after a failed save).
- **Settings > Appearance fits more on screen.** A wider area with 5 or 6 choices per row on a wide screen, tighter spacing, and one-line descriptions, so the tab needs much less scrolling. The phone layout is unchanged.
- **The header search is a labelled "Search" button on desktop** (when AI is on), a pill with a thin iridescent ring and soft glow that turns slowly. The search panel's underline is a single thin line that glows and flows faster while the AI is thinking.
- **AI insights card, redesigned.** More compact (labels beside their controls, example questions in one scrolling row), a thin iridescent border with a soft halo that turns slowly and speeds up while the AI works, "Ask another" to clear an answer, and a layout that stacks properly on a phone.
- **The header search's AI answers are a chat that remembers.** Asking the AI opens a thread in the search panel: your questions as small bubbles, the answers with their sources under them, newest at the bottom, and the box stays a message box so you can type the next question without losing the earlier replies. Replies are saved in this browser for the signed-in person (the last 30), and a new "AI chat" row at the top of an empty search brings them back. Esc steps back to ordinary search (a second Esc closes the panel), "New chat" forgets them. Saved replies quote the company's figures, so they are wiped on sign-out (including an expired session) and after a data reset or restore, and one person never sees another's on a shared browser. Each question is still answered on its own: the AI does not see the earlier ones. Ordinary page and product search is unchanged.
- **AI answers are always plain text.** A model sometimes answered with the JSON it was given, a code block or markdown, so you saw braces and field names like `absVariance`. The three prompts (Ask the data, What changed?, Explain this variance) now say to use short sentences or a `- ` list in everyday words, and every answer is cleaned before it is shown: JSON becomes readable lines (`total out: 90`, one bullet per product), and markdown marks (`**`, `#`, backticks, links) are removed. A plain answer is left exactly as written.
- **Better limits on the AI.** Going over a limit now says how long to wait ("Try again in about 7 minutes") instead of a generic error. A second question while one is still being answered is refused at once and costs nothing. There is also a daily allowance per person across all AI features (`AI_USER_DAILY_LIMIT`, default 100, 0 = off), so one heavy user can no longer use up the server-wide daily cap (`AI_DAILY_CALL_LIMIT`) and leave everyone else without the AI. The short-window limit (`AI_RATE_LIMIT_MAX`, 20 per 10 minutes) is unchanged.
- **The typing practice hint is a tooltip.** The "Try Typing test!" bubble that popped up at random is replaced by a quiet tooltip on hover or keyboard focus.
- **Lighter on the browser.** The header keyboard icon's pulse now animates only size and opacity (no per-frame repaint of the header).

### Added (continued)
- **A free fallback AI provider (OpenRouter).** If Gemini is out of quota, its key is rejected or Google is unreachable, the same question is sent to an OpenRouter free model (`OPENROUTER_API_KEY` + `OPENROUTER_MODEL`, which can list several free models, comma-separated, tried in order, because a free model is often busy). Free only by construction: the server will not start unless the model id ends in `:free`. Requests ask OpenRouter to avoid hosts that train on prompts (`OPENROUTER_DATA_COLLECTION`). Callers do not change: Ask the data, What changed? and Explain this variance work whichever provider answers.

- **A calculator in the header (desktop and phone).** A calculator icon beside the search opens a small panel under it, for the sums that come up while entering stock without leaving the page. Type on the keyboard (digits, `. + - * / x ( ) %`, Enter or `=` to calculate, Backspace, `C` to clear, Esc to close) or use the keypad. It shows the answer as you type, understands percentages the way a handheld does (`200 + 10%` is 220), keeps your last few calculations (click one to reuse its answer), and copies the answer. The sum you are in the middle of, and whether the panel is open, carry over when you change page (for this browser tab only; a new visit starts clean). It never touches the sheet you are on. The arithmetic is a small hand-written parser, never `eval`.

### Security
- **A server-wide daily cap on AI calls** (`AI_DAILY_CALL_LIMIT`, default 1000 per UTC day, 0 turns it off), on top of the per-person limit, so a misused account cannot run up the Google bill. At the cap the AI says so and the rest of the app is unaffected.
- The API now sends a strict Content-Security-Policy (`default-src 'none'`; it only returns data, never pages), instead of having none.
- Uploading an export to Google Drive checks that the file arrived as binary data before using its size.
- The admin password re-check always verifies the password, whatever the request contained.

## 2.5.2 - 2026-11-13

**Upgrading a running server:** run the normal deploy (it snapshots the database first). One new migration since 2.5.1, `20261112090000_rate_limit_hits`, adds the table the sign-in limiters keep their counts in. A new API route, `POST /auth/verify-password`, so the server and client need deploying together. No new settings.

### Added
- **Typing practice, in the header between the search and the clock (desktop only).** A keyboard icon that breathes gently, with a "Try Typing test!" bubble that pops up at random moments, opens a floating glass window over a blurred page. Every test is generated fresh (Words, Sentences, a timer you can set (Off, 15, 30, 60 or 120 seconds, 60 by default) that keeps the text flowing until time is up and ends with a results dialog, Numbers with stock-style codes, or Mix), never the same twice in a row. An on-screen keyboard lights the next key (and Shift when needed), depresses the keys you press, shakes on a miss and can be clicked to type. Shows live WPM, accuracy and time, remembers your best, drags by its title, and follows the active theme. Enter or Tab starts a new passage, Esc closes. Reduced motion turns the movement off. Not shown in the phone view.
- **Switching a touch device to desktop mode takes two steps.** A phone or tablet showing the desktop site (which unlocks editing) is asked to confirm, then to re-enter the account password, once per browser session. Backed by a new `POST /auth/verify-password` that checks the password without starting a new session, behind the sign-in rate limit and the per-user lockout. A UI guard only: the server still decides what each account may do.
- **Weekly / Monthly Monitoring controls are one quiet, neutral set in every theme.** Weekly | Monthly, the date with its arrows and the CSV button are the same height, with one thin outline and the text colour: no gold fill, no per-theme button look. The date and its arrows form one joined control, the open period is a soft fill instead of an inverted block, and the calendar mark is muted. The same segmented control is used by Daily Out's Table | Chart and Stock flow's 7d | 14d | 30d, which now match.
- **Phone: the header's search looks across the whole system.** Besides pages it finds products (by name, SKU or category, words in any order, one typing slip forgiven: "vinegr", "a sweet"), each with today's Online, Offline and Total remaining stock; categories, with their product count and total; Settings sections ("password", "backup", "font"); a day ("nov 9", "11/9", "yesterday") for that day's Daily Report; and it ends with "Search the Change Log for ...". Results come in groups. Tapping a product or category opens Consolidated filtered to it, a setting opens that tab, and "theme" or "dark mode" switches the colour mode. Only what the account may open is offered. The desktop Ctrl+K palette is unchanged.

### Changed
- **Glass theme: lit glass.** Light now falls from the top-left: a faint sheen across every pane, a bright edge on the lit sides and a dim one on the shaded sides, layered soft shadows, gold-lit open tab, bright top edge and press-down on buttons, fields that sink slightly and light up gold when focused, stat cards that lift under the pointer, and theme-coloured scrollbars and text selection. Gradients, shadows and transforms only, so it costs no more to paint (no extra blur), and reduced motion turns the movement off.
- **The sign-in screen follows light and dark mode as a whole.** In light mode the page is a warm cream with the same faint gold, red and green light, the brand block has dark text, and Classic's card is frosted white; dark mode is as before. It used to be dark behind a card that alone changed.
- **The sign-in page's background is glass over a gradient in the logo's colours.** Soft pools of the seal's gold, red and green on a deep dark base (two of them drift slowly, off with reduced motion), kept subtle, with no panel or divider line in the middle. The same in every theme.
- **The sign-in card floats, in every theme.** The login, forgot-password and choose-a-password card has no border or frame any more (Brutal's thick frame and hard shadow included): a soft layered shadow lifts it off the page, with a faint gold glow, rounder corners, more room inside, a larger heading and a short rise-in on load (off with reduced motion). Each theme keeps its own surface colour.
- **Phone: the Dashboard's date and End-of-day pack share the title line.** The pack is now an icon button and the date is a compact stepper, both beside "Dashboard" instead of on a toolbar line of their own, so the header is one line shorter. Desktop is unchanged.
- **Sign-in limits survive a restart.** The login, failed-login-per-address, two-step, forgot-password and data-reset passcode limiters now keep their counts in the database (new table `rate_limit_hits`, migration `20261112090000_rate_limit_hits`; expired rows are purged nightly), so a deploy or restart no longer gives a brute-force attempt a fresh start. Only failed two-step codes count toward that limit, lockout messages now say how long to wait, and a wrong verification code empties the box. The general API limit stays in memory. If the database cannot be reached the limiter lets the request through.
- **Phone: the page tabs are a bar along the bottom of the screen** (Home, Stocks, Out, Report, Log, Settings - an icon over a one-word label), under the thumb and in view however far the page is scrolled, instead of a strip at the top that scrolled away. The open page is gold. An Encoder's bar now includes the Daily Report, the page a phone opens on for them (the old strip did not list it). The Back to top button and the notices sit above the bar. Desktop, and a phone using "Desktop site", keep the header tabs.
- **Phone: the header stays pinned to the top** while the page scrolls under it (it used to scroll away), frosted as on a desktop, in every theme and header layout. With the tabs moved to the bottom bar it is short enough to keep. The date in it takes the header's text colour (it was dark on Skeuomorphism's brown header and white on Neobrutalism's gold).
- **Out by channel: the legend sits beside the ring** at any width instead of dropping under it; in a narrow card each row's figures go under its name, and the ring is a little smaller on a phone.
- **Phone: the Dashboard's Weekly / Monthly table is one row per category**, closed, with that category's subtotals; tap a category to open its products. A long product name is one line, cut short, and shows in full on a tap.

### Fixed
- **Settings > Google Drive fits a phone once an account is connected.** A long account name, folder or sentence pushed the panel wider than the screen and cut the text off. Everything now wraps. The panel is also simpler: the nested boxes are plain sections divided by a hairline, each with a small status dot, the folder and last run on lines of their own, and Disconnect is a quiet text link. Recent activity is a list instead of a five-column table: the file name on top, then type, size and time on one line, with the result at the right, so file names no longer break one letter per line on a phone.
- **Compact header layout: the title was unreadable in two theme and colour-mode pairs** (Neobrutalism in dark mode: black on the dark page; Skeuomorphism in light mode: cream on the cream page). Those two keep the theme's header block behind the text. Desktop and phone.
- **Phone: an opened Change Log entry shows its Field / Before / After table as a table again.** The phone layout's rules for the list's own rows also reached the detail table inside an entry, hiding its heading and stacking every cell on a line of its own.

## 2.5.1 - 2026-11-11

**Upgrading a running server:** run the normal deploy (it snapshots the database first). One small migration since 2.5.0, `20261105090000_drive_account_name`, adds the Google account name to the Drive connection; a server that has been following `main` already has it. No new settings. The server runs its current `deploy.sh` one last time for this release; the tested-commit and roll-back behaviour below starts with the deploy after it.

### Added
- **A failed deploy puts the previous version back.** If installing, building, restarting or the health check fails, `deploy.sh` returns to the commit that was running, rebuilds, restarts and checks that the API answers; it still ends with an error and prints `ROLLED BACK`. A release with database migrations that fails at or after the migration step is left for a person to decide, with the options printed. A deploy started by GitHub now releases the exact commit CI tested (not whatever was pushed after it), and one queued behind a newer deploy does nothing. A server whose copy no longer matches GitHub (a deployed commit was amended and force-pushed) gets a plain explanation and the one command that fixes it.
- **CodeQL code scanning** (`.github/workflows/codeql.yml`) on every push and pull request to `main` and weekly; findings are under Security > Code scanning.
- **Stock flow graph scrolls sideways on a phone.** With 14 or 30 days each day keeps a readable width, the numbers on the left stay in place, every other day is labelled, and it opens on the latest days.
- **Phone view (read-only).** On a phone-sized touch screen (page width up to 700 px) the system shows only its reading pages: Dashboard, Daily Report, Consolidated, Daily Out, Change Log and Settings. Any other address goes to the phone's home page (the Dashboard for an admin, the Daily Report for an Encoder), and the header tabs, Ctrl+K search and the Dashboard's links list only those pages. The phone browser's **Desktop site** option brings back the full app; to try it on a computer open any page with `?phone=1` (`?phone=0` turns it off). This is a screen restriction, not a security one: the server still decides what each account may do. No server change.
  - **Header:** seal, title, search and theme on one line, and the toolbar on a single line under it (actions first, then the filters and the date) that scrolls sideways instead of wrapping. Everything but a page's main action is an icon. The header scrolls away with the page. Works in every theme and header layout.
  - **Daily Report:** no Generate button. It opens by itself for the chosen date, stepping to another date shows that date's report, and a date with nothing saved says **No report today.** (or the date). It does not save to Google Drive from a phone; PDF and Refresh sit on the toolbar and Excel is left to the desktop.
  - **Dashboard:** the stock cards, quick links and the Weekly / Monthly figures are square tiles in a grid; the product table pins the product name while the figures scroll.
  - **Tables:** Daily Report and Daily Out fit the screen (narrow pinned SKU / Product columns, the whole Daily Out table with its Total row), and each Change Log entry is a two-line card.
  - **Settings:** Appearance is a grid of compact cards; the tab strip is one scrollable line in every theme (Minimalism already was).
  - **Dates and labels:** the date control is just arrows and the date ("Nov 10"), and filter labels are shortened ("All categories" shows as "Categories", "Last 14 days" as "14d").
- **Header layouts** (Settings > Appearance > **Header and toolbar**). Choose how the pinned header and its toolbar are arranged, independently of the theme and the colour mode: **Standard** (the layout you have been using), **Compact** (a slim title line with the toolbar on a full-width line under it, about a fifth less height), **Floating** (a rounded card inset from the edges, the page tabs as a pill switcher above it, the toolbar in its own tray) and **Centered** (seal, title, toolbar and tabs on the middle line, the clock in the corner). Every layout keeps the header pinned to the top of the page and keeps every control. Saved per browser; nobody's header changes until they pick one. No server change.
- **Daily Out shows RTS and Backloads.** The table has a two-row header: Online > Out, RTS and Offline > Out, Backloads (also in the CSV, the Daily Report page, its Excel and the Drive PDF). RTS is information only and is not taken off Online. The Daily Report's Offline sheet and the Offline Entry grid now total **Delivery (Out) less Backloads** in their subtotals and grand total, live as backloads are typed.

### Changed
- **Change Log, Record column:** SKU, product, date, shift and page each sit in their own aligned column instead of one run-on line; the date is green, Online blue and Offline gold. In a narrow window the date, shift and page fold under the product name.
- **Change Log, category headings** are always one line, with a smaller pager whose rows box has no border; on a narrow screen "of 1,498" is dropped (the heading already shows the total) and a long category name is cut short instead of wrapping.
- **Smoother on a phone:** no background blur anywhere (the pinned SKU and name cells of a long table each carried one), glass surfaces are near-solid instead, off-screen Change Log and backup entries are not drawn until scrolled near, a tap acts at once, the fixed page backgrounds of the Glass and Skeuo themes scroll with the page, and the logo, tab icon and saved-cell glow stop animating.
- **Back to top** is a round glass button with a gold ring; the phone's read-only note closes by itself after a few seconds; a dropdown near the right edge of a phone no longer runs off the screen.
- **Shorter wording** in My Account, Entry Rules, Backup & Restore, the Daily Out, Stock flow and Weekly / Monthly notes (now short bullets), the saved-report banner and the pager ("1–20 of 45 · Rows: 20"). The same facts in fewer words; the confirmation for turning shifts off is shorter too.
- **Connect Google Drive** (and Reconnect) is in Google's button style: white with a thin grey outline and the Drive mark, with a dark variant.
- **Daily Out's Offline figure is now Delivery (Out) less Backloads, without Upsell.** It used to be deliveries plus upsells less backloads. Where no upsell was ever entered nothing changes; any day that has an upsell now shows a lower Offline figure. Remaining Stocks, the audit and every stored value are unchanged, and the monthly Period Monitoring card and days-of-stock still count upsell. Needs the server and the client deployed together.
- **Minimalism:** column names are full-contrast (white in dark mode), one corner radius throughout, no drop shadow on dialogs, a quieter emblem, a 2px current-tab line, and a pressed state on buttons. The sub-page tabs (Settings, Admin Queue, Corrections) now work like Studio's: the current tab is outlined in ink and open into its content, and the outline carries on around the whole content area, so the tab and its content are one box. The outline is a single continuous line drawn to the exact pixel (it was assembled from separate pieces that never joined cleanly at fractional browser zoom), every corner the same 4px curve. Choosing another tab glides the opening across to it and fades the content in (neither happens if your system asks for reduced motion). The strip scrolls sideways instead of wrapping. Other themes look as before.
- **The Dashboard** puts the three stock cards in a stack on the left and the graph beside them, and fits both on one screen on laptops; Recent Activity is full width underneath. Online and Offline remaining stock now add up with the same rounding as the Consolidated page.

### Fixed
- **Subtotal and Grand total labels are left-aligned** with the SKU column on the Daily Report, the entry sheets and the Audit table (they were centred in a wide cell).
- **The stylesheet tests read the CSS the same on every machine** (they failed on a checkout with Windows line endings).

## 2.5.0 - 2026-10-31

### Fixed
- **`backup.sh` and `restore.sh` rejected good dumps of any real database.** The header check piped the whole decompressed dump into `head -n 1`; under `set -o pipefail` the decompressor's "broken pipe" on a dump larger than the pipe buffer failed the check, so the pre-deploy snapshot was discarded as "no dump header" (and a restore refused a valid file). Small test databases never triggered it.

**Upgrading a running server:** run the normal deploy (`deploy/vps/deploy.sh`, which snapshots the database before it migrates). One migration, `20261031090000_single_encoder_role`, turns every Online and Offline Encoder into an **Encoder**. The default backup folder is now `/var/backups/alaeh-stocks` (create it once: `sudo mkdir -p /var/backups/alaeh-stocks/snapshots /var/backups/alaeh-stocks/daily && sudo chown -R $USER:$USER /var/backups/alaeh-stocks && chmod -R 700 /var/backups/alaeh-stocks`; set `BACKUP_DIR="/var/backups/alaeh-stocks/daily"` in `server/.env` for the Backups page). The PM2 process is now called `alaeh-stocks` (was `ala-eh-api`); `deploy.sh` removes the old one for you, so use `pm2 logs alaeh-stocks` from now on. No new required settings. Do not re-run `npm run seed` on a live server: it would add a new `encoder` account. Remove the accounts you do not need from the database or keep them (they all keep working as Encoders).

### Changed
- **Restoring a database no longer touches user accounts.** The server's own accounts - passwords, roles, two-step verification, active flag and sessions - are put back exactly as they were after every restore, so an older backup can never lock anyone out or bring a removed account back. Accounts that exist only in the backup are kept (old entries point at them) but deactivated. Moving data from another PC now means keeping the server's own admin sign-in.

### Added
- **Forgot password with an authenticator.** An Encoder who has two-step verification on can reset a forgotten password from the login page with a current authenticator code (or an unused recovery code) instead of waiting for an administrator. Admin accounts still need an administrator-issued code or the server command. A weak new password is now refused before any code is checked or spent, wrong authenticator codes count toward the existing per-account lockout, and every failure gives the same answer. Successful resets are logged as `password_reset_by_mfa` and sign out the account's other sessions.

### Changed
- **Two roles: Encoder and Admin.** The separate Online and Offline Encoder roles are merged into one **Encoder** (migration `20261031090000_single_encoder_role` converts existing accounts). An Encoder enters stock on both the Online and Offline grids, counts, adds and edits Awaiting Release items, and requests corrections; the Consolidated sheet is read-only for them. Approvals now belong to the Admin: **releasing** an Awaiting Release item (as well as writing it off), approving or rejecting corrections, publishing audits, closing months, reports, SKUs and settings. `npm run seed` now creates `admin` and `encoder` (`SEED_ENCODER_PASSWORD`).

### Added
- **Account security.** Everyone gets Settings > My Account:
  - **Change your own password** (needs the current one; signs out your other sessions).
  - **Two-step verification (TOTP)** with a QR code and one-time recovery codes. Optional for every role, strongly recommended for administrators. Recovery for a locked-out admin: `docker compose exec api node dist/cli/resetMfa.js <username>`.
  - **"Sign out everywhere else"** ends the account's sessions on every other device.
  - **Remember this device** on the login page: prefills the username and keeps the sign-in for `REMEMBER_DEVICE_DAYS` (default 30, max 90, 0 = off) instead of 8 hours. The password is never stored by the app. Cut off at once by a password change, "Sign out everywhere else" or deactivation.
  - **Password rules:** at least 10 characters (72 bytes at most), no common passwords, not the username, not repetitive. No forced symbols. The same rules apply to new accounts, admin resets and the recovery CLI.
  - **Every existing account must choose its own password at next sign-in** (migrations `20261030090000_account_security` and `20261030120000_force_password_change`); so must any account an admin creates or resets, or the seed creates. The server refuses every other request until they do.
  - **Stronger, non-blocking password hashing.** New passwords use scrypt (Node built-in, memory-hard, ~250 ms) on the thread pool instead of bcrypt; `bcryptjs` is pure JavaScript and held the whole server for ~280 ms per login at the cost needed to be strong. Older bcrypt hashes keep working and are upgraded the next time their owner signs in.
  - **The live-updates socket now honours revocation.** It used to check only the token signature, so a deactivated, reset or "signed out everywhere" account kept receiving updates and admin notices until its token expired (up to 30 days for a remembered device). It now checks the account on connect and every 30 seconds, and uses the account's current role.
- **VPS deployment with Nginx.** `docs/DEPLOY-VPS.md` walks through putting the app on an Ubuntu VPS (MySQL on the host, PM2 for the API, Nginx in front, Certbot HTTPS, cron backups, updates and rollbacks). It ships `deploy/nginx/ala-eh.conf` (the Nginx equivalent of the Caddyfile: client files with the same caching, `/api`, `/health` and the `/ws` WebSocket proxied, 520 MB streamed restore uploads, the same security headers) and `deploy/vps/deploy.sh`, a one-command update that pulls, builds, snapshots the database, migrates and restarts.
- **`scripts/restore.sh` restores encrypted backups.** Given a `.sql.gz.enc` file (or `--latest`, which now considers them) it decrypts into a private temporary file with the key from the environment or `server/.env`, runs the same completeness checks, and always removes the temporary file. A wrong key or a damaged file is refused before the database is touched.
- **Forgot password.** The app has no email, so an administrator issues a one-time reset code (Settings > User Passwords > Reset code, which asks for their own password first). The person opens **Forgot password?** on the login page and enters their username, the code and a new password. The code works once, expires after 30 minutes, is cancelled after 5 wrong guesses, and replaces any earlier code; only its hash is stored and it is shown to the admin once. Every failure (no such account, no code, expired, wrong) gives the same answer, guesses are rate-limited per address and per username, and a new password that breaks the rules does not use the code up. A successful reset signs out every session and does not turn off two-step verification (if the phone is lost too, see `dist/cli/resetMfa.js`). Migration `20261030140000_password_reset_code`. Reaching an email-based reset later would need an email field per account and SMTP settings.
- **Encrypted backups.** Set `BACKUP_ENCRYPTION_KEY` (`openssl rand -base64 32`) and every backup the app writes (browser download, Google Drive, `scripts/backup.sh`, the Docker pre-migration snapshot) is AES-256-GCM encrypted. Restore and the pre-restore check accept plain and encrypted files. Open a file by hand with `node server/dist/cli/backupCrypt.js decrypt < file.enc > file`. Keep a copy of the key outside the server: without it the backups cannot be opened.
- **Save always opens a review that says exactly where it is saving.** On the Online, Offline and Manual Count pages the dialog now starts with the page, the full date with weekday and the shift ("Tuesday, October 27, 2026 · Morning Shift"), then "N changes to M products", then the usual list. It adds a warning for a past day (history changes and the days after it are recalculated) or a future date, a note when you are on today's other shift, a warning naming the products that will end below zero (it still saves, but Finish Day will block until corrected or signed off), a note that a transfer is also written to the other table, and the "other shift already has entries" note. None of it blocks the Save. Rules: `client/src/utils/saveReview.ts`.
- **A past date opens on the shift that has its data.** Stepping to a past date used to keep the shift you were on, so a day entered under the other shift looked wiped. The Online and Offline pages now switch to the shift that holds the saved rows, once per date, only for past dates, never with unsaved edits staged and never over a shift you picked by hand (`client/src/hooks/useShiftWithSavedData.ts`).
- **Restoring an older backup brings it up to the current version straight away** (`prisma migrate deploy` runs after the restore). Before, the app errored on any newer column until the server restarted.

### Changed
- **Leaner build and image.** The server build no longer compiles tests into `dist/` (`tsconfig.build.json`), and the API image ships only `dist`, the Prisma schema + migrations and `package.json`, not TypeScript sources or tests. A new `npm run typecheck` (also a CI step) still checks the tests, which the build used to do implicitly. The 1.3 MB emblem master is no longer served: it moved to `client/design/` (source art, kept in git, excluded from images), so every client build is 1.2 MB smaller. Removed the unused `client/src/utils/logo.jpg`.

### Fixed
- **Restoring a damaged or tampered encrypted backup could be partly applied.** The upload was decrypted and fed to MySQL as it arrived, so damage near the end of a file was only noticed after the earlier part had already run. The upload is now decrypted and verified completely into a temporary file first, and only then restored; a bad file is refused with a clear message (400, not a generic 500) before any statement runs. The pre-restore check reports it the same way.
- **The container exited right after taking its pre-migration snapshot** on a server with no encrypted snapshots (the normal case), so the migrations never ran and the site answered 502. The housekeeping step of `server/docker/start.sh` could not fail on an empty pattern match, and now cannot stop the start.

### Changed
- **Re-auditing an earlier date now moves the days already saved after it.** Publishing counts with "use as next day's opening" used to leave every later day that was entered before the publish on its old opening. It now recalculates them: only the opening, and the remaining stock that follows, change; everything entered on those days is kept. A finished day is not rewritten - it is held in Corrections for an admin to approve - and an opening set by an import stays; the Manual Count page reports how many products had such a day. Editing an already-applied count still takes it back to unpublished, which puts later days back on the carried-forward figure until it is published again. Policy: `propagateOpeningStock` in `manualCounts.service.ts`. **Known gap:** an applied count opens the next DATE, so a MORNING count neither opens that day's Night sheet nor lets the Night's movements reach the next day; audits taken on the Night sheet or in whole-day mode are unaffected (two `it.fails` tests in `openingStock.test.ts` record it).
- **Grid columns are one flat colour in every theme.** The alternating dark/light columns, the In/Out/Delivery tints and the darker read-only columns are gone; a colour you pick from a header's right-click menu still applies. Column headers have a thin vertical separator.
- **The date, Category, Rows and Shift filters have no border or fill** (they look like plain text until hovered), including in the glassmorphism theme.
- **The loading beam now hugs the logo** (2% outside it instead of 8%), on the header seal and the loading spinner alike.
- **Comments now describe the current rules**: negative stock is saved and flagged, never rejected (`isNegativeStock`); a lost update, not a negative balance, is what the SERIALIZABLE save protects against.
- **The Glossy Black Ala Eh! emblem is now the background in every theme, and more visible.** Enterprise, Neobrutalism, Flat, Minimalism and Aurora used to hide it; they now show it like Classic, Glass and Skeuomorphism do (pale in dark mode, ink in light mode, see-through, so text stays readable). Each theme keeps its own colours and gradients behind it. It is stronger than before: 30% in light mode and 50% in dark (it was 12% and 30%), with Minimalism a little quieter (20% and 40%).

### Fixed
- **The service worker no longer breaks Google Fonts or throws "Failed to convert value to 'Response'".** It re-fetched the fonts itself, which the page's connect-src policy blocks, and returned nothing when there was no cached copy. Cross-origin requests are now left to the browser.
- **A failed Google Drive connect no longer puts internal error text in the address bar.** Only the app's own messages go in the redirect; anything else is logged on the server and shown as a generic message.
- **The Daily Report PDF saved to Google Drive no longer prints an "Upsell (Out)" column** on the Offline sheet. The entry pages never had it; the amount is still stored and still counts in Remaining Stocks and the outflow figures.
- **The Daily Report now covers the whole day when both shifts were entered.** It used to show only the Night sheet for a product, so the Morning shift's movements and added columns (for example the Delivery routes) were missing, and the Delivery column did not match Daily Out, which counts both shifts (1,257 vs 630 on one real day). The page, Excel and the Drive PDF now add the two sheets together: opening from the Morning sheet, every movement and added column summed over both, closing from the Night sheet. A day with one sheet is unchanged. It does not depend on the shifts setting. Days already finished keep their frozen copy; a day finished or refreshed from now on is frozen in this whole-day form. Checked against 95 real product-sheets: openings, movements and closings all match the stored sheets.
- **The Daily Report PDF saved to Google Drive now includes the added columns.** The Online and Offline sheets only had the fixed columns, so anything added from a column's right-click menu (extra Delivery (Out) routes, extra Fulfillment (Out) channels, ...) was missing. Each added column now sits right after the column it was added to, with the name typed for it (both names, "Morning / Night", if the shifts named it differently) or "<column> +1" when unnamed. If the names cannot be read the columns still print, under the generic labels. Days already in Drive are re-saved with them the next time that day is generated.
- **The emblem background was not loading at all** since the stylesheet was split into `src/styles/`: its two image paths still pointed at the old folder, so the build bundled neither image and every theme showed no emblem. Paths corrected, and a new test checks that every `url()` in the stylesheets points at a file that exists.

## 2.4.3 - 2026-10-26

### Fixed
- **Restoring a backup no longer breaks Google Drive.** A restore replaces every table, including the stored Drive connection, so the backup file's older, foreign or missing token used to become the live one and the next Drive call failed. This server's own connection is now kept across a restore (and put back even if the restore stops partway), and its cached access token is dropped. A server with no connection stays disconnected rather than inheriting the file's.

### Changed
- **The Daily Report PDF saved to Google Drive is now portrait** (it was landscape). The text size is chosen per table: it starts at 9 pt for narrow tables and steps down only as far as needed for the widest number in each column to fit the page, so figures never run off the edge. Reports already in Drive are re-saved once in the new layout the next time each day is generated. Rows are a little tighter top to bottom, which makes the report one page shorter (7 and 5 pages instead of 8 and 6 on real days) while staying easy to read.

### Added
- **A loading beam around the header seal.** The seal's gold arc (the same one as the loading spinner) circles it whenever the system is saving, loading or connecting. It appears only after about a quarter of a second, so instant requests never flash it, and stays a moment so it never blinks. It turns amber and slower for a slow connection (a request waiting 3 seconds or more) and while the live connection to the server is reconnecting, and a screen reader is told about those two. Idle, it is hidden and paused.
- **Round where round fits.** The dark/light toggle is a circle again (a late "every button is 4px" rule had squared it off), and so are the icon-only "..." menu and the compact "Clear filters" button. The clock becomes an oval (a pill) once the window is narrow enough for the compact toolbar (about 1800 px or less) and keeps its normal shape above that. The date arrows stay square, because they sit in a joined group.
- **Hide products with no figures / hide empty columns in the Daily Report.** Two switches, both off by default, so nothing changes until you turn them on. On the Daily Report page they are in the View menu and affect the screen, the PDF button and Excel together (the choice is remembered in that browser); a line on the page says what is not shown. For the PDF saved to Google Drive they are in Settings > Google Drive > Daily reports (admins), and the report's Summary lists what was left out. Only a product with every figure at zero, and a column that is zero for every product, is left out, so totals never change. A product that only has stock, or was counted, stays. On real days it saves 0 to 1 page, since the audit and the product lists make up most of the report.
- **Choose the day of the weekly Google Drive backup** (Settings > Google Drive > Database backup). A day picker sits next to the time picker, both on your own clock. **Saturday is the default** (2:00 AM Philippine time, just after Friday's Night shift closes); existing connections move from Sunday to Saturday when the update is applied, and can be changed back in the picker. Includes a migration (`drive_backup_weekday`, a new column with a default - no existing data is changed).

## 2.4.2 - 2026-10-26

Also includes everything that shipped as 2.4.1.

### Added
- **Font settings** (Settings > Appearance > Font). Pick the typeface - Inter (default), Atkinson Hyperlegible, IBM Plex Sans, System, Serif or Monospace - and the text size - Small, Default, Large or Extra large. Both apply at once, are remembered in this browser only, and have a Reset button. The text size scales the menus, forms, dialogs and pages; the data tables keep their own size (View > Zoom), so row and header heights never shift. The two downloadable typefaces are fetched only when chosen.

### Fixed
- **Google Drive backup:** a failed or aborted upload no longer risks an unhandled stream error after its temp file is removed (the read stream is now closed first).
- **Backup page:** after a download the button shows a check and fades back, and the progress line fades out; after a restore (success or failure) the card fades back to its locked starting state.
- **Loading indicators:** the top loading line, the backup download line, the toast border and the logo's loading beam now glow; the backup line also sweeps while a download runs so a slow one never looks stuck.
- **Sub-tabs** in Settings, Admin queue and Corrections now use the main navigation's underline, with a glow on the current tab.
- **A flickering vertical line across the header (dark mode).** The background emblem was drawn with a blend mode underneath the header's frosted glass, which Chromium renders with a hard, flickering seam. The emblem is now a plain transparent image at low opacity (two ready-made copies in `src/assets`, a pale one for dark mode and an ink one for light mode, about 220 KB each), and the 1.3 MB source PNG is no longer downloaded for offline use.
- **The Ctrl+K palette's product list now refreshes** after a product is added, renamed, reordered or switched off, and after a Data Reset (it used to keep its first copy until the page was reloaded).
- Removed unused code: nine unreferenced helpers and one unused test dependency.
- **Wide screens (22-24 inch).** The number boxes in the Online, Offline and Manual Count grids now grow with the screen (64px, 84px from 1500px wide, 100px from 2200px wide) instead of sitting small in very wide columns. On the Dashboard the panel headings no longer run into each other (a wider gap between the four panels). The background emblem is quieter behind the glass cards, in both light and dark mode.

### Security
- **Dependencies:** `body-parser` (denial of service), `ip-address` (slow parsing) and `zod` (memory exhaustion, upgraded to 4.6.7) are updated to patched releases. Still open and accepted: the Prisma CLI chain and the dev-only test/dev-server tooling, which need major upgrades (accepted for now; none of it is in the shipped images).
- **The API image no longer contains dev tooling.** It is built from a production-only install (vitest, vite, esbuild and tsx are gone), is about 12% smaller, and `prisma` is now a regular dependency because the container runs migrations at start.
- **Docker hardening:** no-new-privileges on every service, all Linux capabilities dropped for the API and web containers (Caddy keeps only the one that binds ports 80/443), and MySQL's local-file loading explicitly off. Run `docker compose up -d --build` to apply it.
- **`.dockerignore` now excludes every real env file** (`.env.production`, `.env.docker`, ...), keys, credentials and database dumps, not just `.env` and `.env.local`. `.gitignore` gained more key, credential, dump and profile patterns.
- **Login:** a ceiling on failed logins per IP across all usernames (default 50 per 15 minutes, `RATE_LIMIT_LOGIN_IP_MAX`) stops one address spraying a password at many accounts. Successful sign-ins never count.
- **Database:** the browser-error table is bounded (reports older than 90 days are deleted, at most 20,000 kept: `CLIENT_ERROR_RETENTION_DAYS`, `CLIENT_ERROR_MAX_ROWS`). The setup guide and `server/.env.example` now use a dedicated MySQL account limited to one database instead of `root`.
- **Dev server:** `npm run dev` and `vite preview` now listen on localhost only. Set `VITE_DEV_LAN=true` to open them to other devices on purpose.

### Changed
- **Internal:** the 8,780-line stylesheet is split into `client/src/styles/` (same cascade, same look); unused code and unneeded exports removed; the server's layering rules are now enforced by ESLint and `server/ARCHITECTURE.md` corrected to match the code.
- **Migration safety:** `npm run check:migrations` (also in CI and before `db:migrate:deploy`) fails on any migration that drops, renames, rewrites or deletes data, or adds a required column with no default, unless it is reviewed in `server/prisma/reviewed-migrations.json`.
- **Every button is 4px, in every theme.** Toolbar and menu-bar buttons were 6px, Glass 12px, Skeuomorphism 7px, and some were pills or circles (the theme toggle, calendar days). One rule at the end of the stylesheet now sets 4px on all buttons. Fields, cards and panels keep their own radius; the logo, the table category bars and the header collapse ribbon are not rounded.
- **The browser tab icon is now the Ala Eh! 3D logo** (`alaeh-logo-3d-poster.png`), also used as the Apple touch icon and as the 384px app icon in the manifest, replacing the old favicon and the missing 256px icon.
- **The default background is now the Glossy Black Ala Eh! emblem** (`client/public/Glossy Black Ala Eh! Emblem.png`), centered behind every page. It is blended with the page - screened on in dark mode, inverted into fine engraving lines in light mode - so the picture's black square never shows. Themes that already turn the watermark off still do.
- **The scheduled Google Drive database backup is now weekly** - every Sunday at the hour set in Settings (18:00 UTC by default, right after Sunday's Night shift closes) - instead of monthly. A missed Sunday is caught up when the server is back, a first backup is still taken as soon as Drive is connected, and the "Backup overdue" warning now allows 9 days instead of 33. Keep-the-newest still applies (14 by default is about three months of weekly copies).
- **Morning and Night shifts are on by default** (Settings > Entry Rules > Use Morning and Night shifts). A database with no saved choice now starts with two shifts a day; a choice already saved there is kept.
- **An audit used as the next day's opening is now a fresh starting record.** The next day entered opens at the counted figure, whichever shift it is, and every day after carries on from its own remaining stock until another audit is used the same way. Days that were already saved when the audit was published are no longer rewritten - they keep their figures, and the publish message says how many products had later days saved. Variance is unchanged. Edits to days before an audit still cannot move the days after it.
- **Variance is now Manual Count - System Remaining Stock** (it was System - Manual Count): a shortage reads negative and an overage positive. A migration flips the sign of every stored count; Audit History snapshots already published keep the figures they were saved with.

## 2.4.0 - 2026-10-23

### Added
- **Request unlock.** On a finished page, an encoder can send an unlock request with a reason from the banner. It waits in the Admin Queue (with its own counter) and is resolved when an admin unlocks the page. One open request per page.
- Added columns now keep their saved header names, and show on days entered by shift when shifts are switched off (each column as Morning + Night). A name still being typed is saved with Save. A finished sheet shows only the columns saved with it.
- **The Daily Report is now the main report.** It covers every entry (Online, Offline, Consolidated, Daily Out) **and the Audit** - every manual count for the date with the system figure, the count, the variance, remarks and published status. The Audit shows on the page, in Export Excel, in the PDF and as a table in the Drive PDF, which also opens with a Summary saying whether the day is live or finished.
- **Generate asks first, then saves to Google Drive.** Clicking Generate opens a confirmation; on OK the picked date's report is generated and saved to Drive as one PDF for that date. Generating the same date again replaces that file, or - when nothing has changed - leaves Drive alone and says it is already up to date.

### Changed
- **The web server is now Caddy instead of Nginx** (`deploy/caddy/Caddyfile`). It serves the client, proxies the API and WebSocket, and gets and renews the HTTPS certificate by itself: set `SITE_ADDRESS` to a domain in `.env` and nothing else is needed. The Nginx configs and `docker-compose.tls.yml` are removed.
- **Shifts are off by default** (one whole-day sheet, labelled "Daily Sheet"); an admin can switch them on in Settings. PDF header now reads "ALA EH! PRODUCT VENTURES".
- **The Daily Report goes to Google Drive as a PDF, not an Excel file** (`daily-report-YYYY-MM-DD.pdf`). It is built on the server with the same tables as the report page and is byte-for-byte the same for the same figures, so the checksum check that avoids re-uploading and duplicates works as before. Excel exports from the report page are unchanged. A day already saved as `.xlsx` in Drive is left alone; its new file is the `.pdf`.
- **Drive folders have exact names and are never duplicated.** They are now "Ala Eh Stock Monitoring - Backups", "- Reports" and "- Exports". Folders made under an older name are renamed in place (same folder, same files) at server start, hourly after that, and on connect; a folder is only created when none of that name exists, and year/month folders are created one at a time, so reports saved together cannot make two.
- The Daily Report's own Export Excel and Download PDF no longer also copy themselves to the Exports folder in Drive, so the same report is not kept twice (other exports still do).
- The report PDF is built so that the same report always produces the same file; Drive's checksum is compared before uploading, and stray duplicate copies of a day's file are tidied.

## 2.3.0

### Added
- **Daily Report files in Google Drive**: the Daily Report is saved to Drive as an Excel workbook automatically - when a day is finished or a correction re-saves it, and again with each backup for the latest two days - under "Ala Eh Stock Monitoring - Reports" / year / month, one file per day, replaced when it is regenerated.

### Changed
- **Toasts for everything saved to Google Drive.** A scheduled backup, a saved Daily Report and each export copy now show a toast (success, or an error that stays until closed). Backups and reports the server makes on its own are announced to every signed-in admin; an export copy is announced to the person who downloaded it; "Back up now" keeps answering the person who clicked it.
- The scheduled Google Drive database backup is now **monthly, on the last day of each month** (at the hour set in Settings), instead of daily. A first backup is still taken as soon as Drive is connected, "Back up now" still works any time and does not move the month-end one, and a missed month-end is caught up when the server is back. Settings shows when the next one is due. Keep-N now counts months (14 by default).

### Fixed
- Connecting Google Drive now says so straight away when the Drive permission was left unticked on Google's screen, instead of failing later with a 403.

### Removed
- The unused legacy `Toolbar` component, and two stale notes (`client/JWT_STORAGE_EVALUATION.md`, `docs/DEBUG_FINDINGS.md`); both remain in git history.

## 2.2.0

### Added
- **Weekly / Monthly Monitoring** card on the Dashboard: stock out, backloads, RTS, production and audit variance (net, absolute and products flagged) for a Monday-Sunday week or a calendar month, per product and in total, with the change against the previous period and a CSV export. Supervisor/Admin only.
- **Stock flow chart** on the Dashboard (7 / 14 / 30 days): production, Online fulfilled and Offline delivered as smooth lines on one scale, plus an "Out by channel" donut.
- **Daily Out in the Daily Report**: the report's date shows Online, Offline and Combined out on screen, in Excel and in the PDF, with a "Daily Out Only" section choice.
- **Daily Out History**: exported Daily Out reports are listed and can be downloaded again.
- **Shifts switch** (Settings > Entry Rules > "Use Morning and Night shifts"). Off, a day is one whole sheet saved under the calendar date, 4pm no longer cuts the entry and the date changes at midnight. Days already entered by shift show combined and read-only. On by default.

### Changed
- All report history pages (Daily Report, Variance Report, Audit, Daily Out) are now a plain table with a Download action, search and a "generated between" date filter.
- The pinned header and tab strip are frosted glass in every theme.

### Fixed
- A regenerated Daily Report (and the copy frozen when a day is finished) no longer depends on the shifts setting.
- The Monthly/Weekly variance no longer counts TOTAL audit counts a second time.
- Reopening a remembered or linked Morning sheet with shifts off opens the whole-day sheet.

### Removed
- The 12-month "Monthly Monitoring" chart (replaced by the Stock flow chart and the Weekly / Monthly card), the unused history-card styles and the unused gap option of the combo chart.

### Upgrading
No database migration is needed for 2.2.0. As always, `npm run db:migrate:deploy` (or the Docker start script) takes a snapshot before applying any pending migration and refuses to migrate if the snapshot fails.

## 2.0.0
See the git history.
