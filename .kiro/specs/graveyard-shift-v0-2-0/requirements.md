# Requirements: Graveyard Shift v0.2.0

Graveyard Shift is a Kiro Crew app. Every night at 3:00 AM Central the agent
night-inspector does one night round on the study apps and files a PASS or FAIL
report. The app only checks and reports. It never changes what it checks.
Design rule: scripts produce facts, code checks the agent's report, and the
agent decides nothing a script can decide.

EARS forms used: "When <event>, the <system> shall ...", "While <state>, ...",
"If <condition>, then ...", "Where <feature>, ...", and ubiquitous "The <system> shall ...".

## R1. The round (5a)

User story: As the founder, I want one night round to run six tasks in a fixed
order, so that a failure in one task never hides the others.

- R1.1 When a round starts, the agent shall record the start time from `date -u +%Y-%m-%dT%H:%M:%SZ`.
- R1.2 The skill shall run Task A (Get the code), B (Full verify), C (Hook library tests), D (Live sites), E (Live copy guard) and F (File the report), in that order.
- R1.3 If a task fails, then the agent shall still run every later task.
- R1.4 Tasks A, B and C shall behave as in v0.1.0.
- R1.5 When Task D runs, the agent shall run `scripts/live-check.mjs` from the installed app folder with `--repo` and `--out` pointing into the data folder, and record its last line and exit code.
- R1.6 If `scripts/live-check.mjs` or `scripts/archive-report.mjs` is missing, then the agent shall record the exact path checked under each task that needs it, mark those tasks failed, and continue.
- R1.7 When Task E runs, the agent shall take from the live-check JSON the number of files scanned, the number of entries loaded, and every hit (site, file, entry, count).
- R1.8 When Task F runs, the agent shall write `latest-report.json` and `latest-report.md` in the data folder, then run `scripts/archive-report.mjs` and record its output.
- R1.9 If the archive script exits non-zero, then the agent shall fix only `latest-report.json` so it matches facts already recorded, and run the script once more. If it fails again, the agent shall leave the file and say so in the final message.
- R1.10 The first line of the final chat message shall be exactly `GRAVEYARD SHIFT: PASS` or `GRAVEYARD SHIFT: FAIL`, followed by one short line per failed item.
- R1.11 The agent definition shall keep its name, model and tools (`execute_bash`, `fs_read`, `fs_write`), say tasks A to F, keep every v0.1.0 rule, and add: run the app scripts for D, E and F and never re-implement them; never edit any file under the app folder except inside the data folder.
- R1.12 In `app.json`, only the cron message shall change (to say tasks A to F). Every other cron field shall stay as it is.

## R2. Report schema v2 (5b)

User story: As the founder, I want a fixed report shape, so that the page and
the alarm can trust it.

- R2.1 The report shall be valid ASCII JSON with fields schema (2), date, started, finished, commit (full sha or null), verdict, tasks, sites, copyGuard and failures, as defined in design.md.
- R2.2 The tasks list shall hold ids A to E with titles "Get the code", "Full verify", "Hook library tests", "Live sites", "Live copy guard" and status ok or failed. Task F files the report and is not listed.
- R2.3 The verdict shall be PASS only when every task A to E has status ok.
- R2.4 Task D shall be ok only when both sites answered 200.
- R2.5 Task E shall be ok only when entries is greater than 0 and hits is empty.

## R3. Scripts (5c)

User story: As the founder, I want small deterministic scripts that gather the
facts, so that the agent does not guess them.

### live-check

- R3.1 The live-check script shall require `--repo` and `--out`, and accept `--sites` (comma list, default the two live sites kept in one constant).
- R3.2 Where the help text lists `--extractor` and `--steering`, they shall be marked test-only, defaulting to the repo's banned-word extractor and steering file.
- R3.3 When loading entries, the script shall run a child Node process (process.execPath) that imports the extractor and prints JSON. It shall first use `--experimental-strip-types`. If the child fails because the option is not accepted, then it shall try once more without the flag. If both fail, it shall record both exact messages as errors.
- R3.4 If the extractor reports ok false, or the entry list is empty, then the script shall record an error (fail closed).
- R3.5 For each site, the script shall GET the page with a 30 s timeout and record status and milliseconds.
- R3.6 The script shall collect same-origin `/assets/` files ending in .js or .css from the HTML, ignore cross-origin ones, and also scan the HTML itself.
- R3.7 If a site has more than 20 such files, or a file is larger than 10 MB, then the script shall record an error.
- R3.8 The script shall count each entry as plain text, ignoring case, in every scanned body.
- R3.9 The script shall write the `--out` JSON `{ sites: [{ url, status, ms, files: [{ path, bytes }] }], entries, hits, errors }`.
- R3.10 The script shall print a last line `LIVE CHECK: PASS|FAIL sites=<n> files=<n> entries=<n> hits=<n>` that never shows entry words.
- R3.11 The script shall exit 0 only if every site answered 200, there are no hits, and there are no errors.
- R3.12 The script shall scan only banned-word entries, nothing else.

### archive-report

- R3.13 When run with `--data <path>`, the archive script shall read `latest-report.json` and validate it against R2.
- R3.14 If the stored verdict differs from the verdict recomputed from task statuses, then the script shall exit 1 and print `ARCHIVE: verdict does not match tasks`.
- R3.15 If the report is invalid JSON or breaks the schema, then the script shall exit non-zero with a one-line reason.
- R3.16 When the report is valid, the script shall copy it to `history/<date with ":" and "-" removed>.json`, keep only the newest 30 files in `history/`, and print `ARCHIVE: OK kept=<n>`.
- R3.17 The archive script shall never delete or change anything outside `history/`.

## R4. Backend (5d)

User story: As the founder, I want the backend to serve history and to raise an
alarm on a failed round, so that the Crew sidebar shows a badge before I open the page.

- R4.1 The backend shall keep every v0.1.0 behavior: GET /health, GET /api/report and /report, 401, 405 and 404 answers, and binding to 127.0.0.1 only.
- R4.2 The backend shall add signed GET /api/history, GET /api/alarm and signed POST /api/test-alarm, using the existing signature check unchanged.
- R4.3 When a POST arrives, the backend shall hash the exact body bytes received for the signature check, and shall reject bodies over 1 KB.
- R4.4 When GET /api/history is called, the backend shall read `history/*.json`, merge `latest-report.json` if its date is not already present, skip unreadable files, and accept v0.1.0 reports that have no schema, started or finished.
- R4.5 The history answer shall hold up to 30 nights, oldest first, each with date, verdict, commit, durationSeconds (whole seconds, or null), tasks, and failures with each output cut to 4000 characters, plus streak `{ verdict, count }` and total.
- R4.6 The streak shall count the newest nights in a row with the same verdict. If there are no nights, then it shall be `{ verdict: null, count: 0 }`.
- R4.7 The alarm line shall be armed only when the secret is set, the origin is set with host 127.0.0.1 or [::1], and the origin proof matches (constant-time compare).
- R4.8 If the alarm line is not armed, then the backend shall report exactly one reason: "no app secret", "no gateway origin", "origin is not loopback" or "origin proof does not match".
- R4.9 The watcher shall check `latest-report.json` at start and then every 30 s (fs.watchFile), with the interval as a test-only option.
- R4.10 A pure function shall map the saved state `{ lastDate, lastVerdict }` and a report to "none", "fail" or "recovered": same date gives none; a new FAIL gives fail; a new PASS right after a FAIL gives recovered; anything else gives none.
- R4.11 The backend shall keep that state in `alarm-state.json` in the data folder, and shall write no other file.
- R4.12 When the result is "fail", the backend shall push channel night-alarm, priority critical, url `/apps/graveyard-shift`, title "Graveyard Shift: FAIL", body "Night round <date> failed: <failed task titles joined by ', '>. Open Graveyard Shift for the exact output."
- R4.13 When the result is "recovered", the backend shall push priority passive, title "Graveyard Shift: back to PASS", body "Night round <date> passed after a failed round."
- R4.14 If the line is not armed or a push fails, then the backend shall try at most 3 times per report date, 60 s apart, record the last error in the state, and stop. It shall never push twice for one date, including after a restart.
- R4.15 The backend shall cache the token. If push answers 401 or 403, then it shall exchange for a new token once and retry.
- R4.16 Token exchange and push shall use node:http with no Origin header, X-App-Secret on the exchange, and the cookie `mc_token_<origin port>` on the push. Push bodies shall not carry a key field.
- R4.17 GET /api/alarm shall answer `{ armed, reason, channel: "night-alarm", last }`, where last is `{ date, kind, ok, error, at }` or null.
- R4.18 When POST /api/test-alarm is called and the line is armed, the backend shall push priority default, title "Graveyard Shift: test alarm", body "This is a test from the Graveyard Shift page. No round failed.", answer `{ ok, error }`, and record kind "test".
- R4.19 If a test alarm was sent less than 60 s ago, then the backend shall answer 429 `{ error: "wait a minute between test alarms" }`.
- R4.20 If the line is not armed, then POST /api/test-alarm shall push nothing and answer 200 `{ ok: false, error: <reason> }`.
- R4.21 The backend shall never log the secret, token or a cookie, never run a command, never take a file path from a request, and make HTTP calls only to the verified loopback origin.
- R4.22 The backend shall use only node: built-in modules and relative imports.

## R5. Tests (5d, 5c)

- R5.1 server.test.mjs shall cover the new routes, 401 on a bad signature for each, and the POST body hash.
- R5.2 history.test.mjs shall cover merge, order, the cap of 30, the streak, durationSeconds and v0.1.0 reports.
- R5.3 alarm.test.mjs shall cover armed and each not-armed reason; a fake gateway (token exchange header, cookie name from the origin port, no Origin header, body fields, one retry after 401); three tries then stop; state surviving a restart; the 60 s test limit; and a seeded property test of 300 random sequences of 1 to 40 reports.
- R5.4 The property test shall assert: never two pushes for one date; every new FAIL date pushes exactly one "fail"; a new PASS right after a FAIL pushes exactly one "recovered"; a PASS after a PASS never pushes. It shall print the seed on failure and accept GS_PBT_SEED.
- R5.5 Script tests shall use a local node:http server with planted HTML and assets, and a fake extractor returning made-up entries. They shall cover a clean pass, a hit in JS and in CSS found ignoring case, an ignored cross-origin asset, a 500 site, an empty entry list, and a throwing extractor.
- R5.6 Tests shall plant made-up words (for example "Zombie Wiring"), never real banned words.

## R6. Page (5e)

User story: As the founder, I want one page that shows the last rounds, the alarm
line and the exact failure output, using real data only.

- R6.1 The page shall show PageHeader "Graveyard Shift" with subtitle "The crew that clocks in when you clock out.", a muted Badge "v<version>" from useAppInfo, and Btn primary "Run night round now".
- R6.2 When the button is pressed, the page shall call openChat with agent "night-inspector" and the message "Do one night round now. Follow the night-rounds skill, tasks A to F in order, and file the report."
- R6.3 While the report loads, the page shall show a Skeleton. If there is no report, then it shall show EmptyState with the Moon icon, title "No run yet" and subtitle "Press Run night round now, or wait for tonight's round.". If loading fails, then it shall show "Report not available" and the error message.
- R6.4 When a report exists, the page shall show a PASS (ok) or FAIL (err) Badge, "Last round <local date and time>", "Commit <first 7 characters>" linked to the full commit on GitHub (new tab, rel noopener noreferrer) or "Commit none", and "Took <duration>" or "Took: not recorded".
- R6.5 The duration format shall be "<s>s" under 60 s, "<m>m <s>s" under an hour, and "<h>h <m>m" above.
- R6.6 The page shall show four StatCards in a wrapping row: "Streak" ("<n> PASS in a row", "<n> FAIL in a row" or "None yet"), "Nights logged", "Next round" (local time of next_run_ts of job graveyard-shift/night-rounds, or "Not scheduled") and "Alarm line" ("Armed" or "Not armed").
- R6.7 The Night log card shall show the line "Last 30 rounds, oldest to newest. Select a night to see its tasks." and one headstone button per night (about 18 by 26 px, border radius 7px 7px 2px 2px, var(--ok) for PASS and var(--danger) for FAIL), oldest left, with aria-label "<local date>: <verdict>", a 2 px var(--accent) outline when selected, keyboard reachable, newest selected first, no animation. With no nights it shall show "No rounds logged yet."
- R6.8 The Round detail card "Round of <local date>" shall list one row per task ("Task <id>", title, Badge ok or failed, summary). If there are failures, then it shall show the heading "Exact output", each item name, and its output in a pre block (var(--mono), wrapping, scrolling past 240 px).
- R6.9 The Alarms card shall have the BellRing icon, show "Alarm line not armed: <reason>" when not armed, list notifications newest first (title, body, local time), and show "No alarms. The sidebar badge lights up when a round fails." when empty.
- R6.10 The Btn "Mark all read" shall run ackAll and be disabled when unread is 0.
- R6.11 When Btn "Send test alarm" is pressed, the page shall POST `/apps/graveyard-shift/api/test-alarm` with `{}`, be busy while sending, then show "Test alarm sent." or "Test alarm not sent: <error>" and refresh the list.
- R6.12 If useAppNotifications is unavailable (SDK level below 4) or its status is "error", then the page shall show "Alarm list not available on this Crew version." and keep the test button. The hook shall be chosen once at module load so hook order never changes.
- R6.13 The page shall keep the v0.1.0 Schedule card and its words ("Schedule not available", "Not scheduled", the field lines).
- R6.14 The page shall re-read report, history, alarm and crons when the window gains focus and every 60 s while visible, and shall remove every timer and listener on unmount.
- R6.15 The page shall use only the host components in F5, inline styles for layout, and only the class names v0.1.0 already uses.
- R6.16 The page shall show real data only: no sample report, placeholder verdict or made-up number.

## R7. Manifest (5e)

- R7.1 `app.json` permissions.api shall be exactly "/apps/graveyard-shift/api", "/api/crons", "/api/notifications/own"; cron, storage and network stay true; no other permission key.
- R7.2 `app.json` shall declare notifications channel `{ id: night-alarm, name: Night alarm, icon: BellRing, defaultPriority: critical }` and version "0.2.0".

## R8. README (5f)

- R8.1 The README shall hold, in order: intro (with the line "The crew that clocks in when you clock out."), Why it exists, What one night round checks, The 3 AM alarm, The page, Kiro Crew features used (table with files), Security model, Install, Run your first round, Tests, Built with Kiro, License.
- R8.2 The README shall state no result, number or claim that the code does not support.

## R9. Content rules (2)

- R9.1 Every file shall be plain ASCII.
- R9.2 Words in files and on the page shall avoid: promises about passing any exam, code-book text or publisher names, other exam-prep company or product names, gendered pronouns, and numbered step phrases.
- R9.3 Banned words for the live copy guard shall be read at run time from the checked repository and never written into this repository, its tests or docs. Docs name only the categories.
- R9.4 Changes shall stay inside the allowed paths, with no new npm dependency, and LICENSE, .gitignore, ui/.gitignore, ui/vite.config.ts, ui/package.json and ui/package-lock.json untouched.
