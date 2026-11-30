# Design: Graveyard Shift v0.2.0

## Components

| Component | File | Role |
|---|---|---|
| Agent | agents/night-inspector.json | Runs the round, rules 1 to 8 |
| Skill | skills/night-rounds/SKILL.md | Tasks A to F |
| Live check | scripts/live-check.mjs | Site status, timing, live copy guard |
| Archiver | scripts/archive-report.mjs | Validates and archives the report |
| Server | backend/server.mjs | Signed routes, wiring |
| History | backend/history.mjs | Merge and summarize nights |
| Alarm | backend/alarm.mjs | Armed check, decision, watcher, pusher |
| Page | ui/src/App.tsx (and helper files in ui/src/) | Single page, built to ui/dist/index.mjs |
| Manifest | app.json | Cron, permissions, notification channel |

Flow: cron 3:00 AM Central starts the agent. Tasks A to C run as in v0.1.0.
Task D and E come from one run of live-check. Task F writes
latest-report.json and runs archive-report. The backend watcher sees the new
report, decides, and pushes through the Crew notification bus. The sidebar badge
counts the unread notes of this app.

## Data shapes

Report v2 (latest-report.json, history/<stamp>.json):

    { schema: 2, date, started, finished, commit: string|null,
      verdict: "PASS"|"FAIL",
      tasks: [{ id: "A".."E", title, status: "ok"|"failed", summary }],
      sites: [{ url, status: number|null, ms: number|null }],
      copyGuard: { entries: number, files: number,
                   hits: [{ site, file, entry, count }] },
      failures: [{ item, output }] }

v0.1.0 reports have no schema, started or finished and are accepted by the backend.

live-check output: `{ sites: [{ url, status, ms, files: [{ path, bytes }] }], entries, hits, errors }`.
Last line: `LIVE CHECK: PASS|FAIL sites=<n> files=<n> entries=<n> hits=<n>`.

History answer: `{ nights: [{ date, verdict, commit, durationSeconds, tasks, failures }], streak: { verdict, count }, total }`.

Alarm answer: `{ armed, reason, channel: "night-alarm", last: { date, kind, ok, error, at } | null }`, kind is fail, recovered or test.

alarm-state.json (data folder, the only file the backend writes):
`{ lastDate, lastVerdict, last, attempts: { <date>: { count, nextAt } }, done: [<date>] }`.
It holds the dates already pushed so a restart never pushes twice.

## Routes

| Method | Path | Notes |
|---|---|---|
| GET | /health | unsigned, as v0.1.0 |
| GET | /api/report, /report | signed, as v0.1.0 |
| GET | /api/history | signed |
| GET | /api/alarm | signed |
| POST | /api/test-alarm | signed, body at most 1 KB, 429 within 60 s of the last test |

Other methods answer 405 and unknown paths 404, as in v0.1.0. A missing or bad
signature answers 401.

## Decision function

`decide(state, report)` is pure and returns "none", "fail" or "recovered":
same date as lastDate is none; new FAIL is fail; new PASS with lastVerdict FAIL
is recovered; else none. The watcher applies it, pushes, then saves state.
A retry that is still waiting when the process starts is scheduled for the remaining delay. If a FAIL uses up its three tries undelivered, the saved lastVerdict is cleared so a later PASS sends no recovery note.
Retries: at most 3 tries per date, 60 s apart; the last error is stored and the
date is then closed. A date that was pushed is never pushed again.

## Push client

1. Verify the origin: host 127.0.0.1 or [::1], proof equals hex HMAC-SHA256 of the origin string keyed with the secret (timingSafeEqual).
2. POST `{origin}/api/apps/{name}/token` with X-App-Secret; read `{ token }`. Cache it.
3. POST `{origin}/api/notifications/push` with cookie `mc_token_<port>=<token>` and JSON body (channel, title, body, priority, url).
4. On 401 or 403, exchange once more and retry once.

All calls use node:http with no Origin header. The gateway trusts such callbacks
only from a loopback peer.

## Page structure

Header, Verdict, Stat row, Night log, Round detail, Alarms, Schedule. Data
comes from `useAppApi().get` on /apps/graveyard-shift/api/report, /history,
/alarm and /api/crons. A refresh function runs on window focus and every 60 s
while the document is visible; the effect cleanup removes the timer and
listeners. The notifications hook is chosen once at module load from a
namespace import, guarded by APP_SDK_LEVEL >= 4. Layout uses inline style
objects and only the v0.1.0 class names.

## Security model

- Read-only on the checked repository. The agent runs commands in the data folder only and never edits files under the app folder outside the data folder.
- The backend binds 127.0.0.1, verifies the gateway signature on every route except /health, and compares in constant time.
- The backend writes one file, alarm-state.json. It never runs a command and never takes a path from a request.
- Callbacks go only to the origin that passed the proof check and is loopback.
- No secret, token or cookie is logged or stored. The token lives in memory.
- Banned-word entries are read at run time from the checked repository and are never stored in this repository. The last line of live-check and the report show counts and entries only as hit records, never in this repo's files.
- Permissions: api prefixes for own backend, crons and own notifications; cron for the schedule; storage for the data folder; network for site checks and git.
- The scripts and backend use only node: built-ins and relative imports.

## Requirement conflicts noted

- Task F is in the skill but not in the report tasks list (ids A to E). Resolved: F files the report and is not a report task.
- The text check reads every .md file for pronouns and numbered step phrases, so docs name word rules by category only and use "tasks A to F" wording.
- The live copy guard scans only banned-word entries, because minified JS gives false hits for other word checks.
