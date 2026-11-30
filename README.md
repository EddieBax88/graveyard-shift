# Graveyard Shift

Graveyard Shift is a Kiro Crew app by Sentinel Learning Inc. (founder: Edward Baxter). Every night at 3:00 AM Central, the agent night-inspector does one night round on the Sentinel Learning study apps. It checks the repository EddieBax88/sentinel-skeleton and its two live sites, then writes a PASS or FAIL report. When a round fails, the app raises an alarm in the Crew sidebar. It only checks and reports, and it never changes what it checks.

The crew that clocks in when you clock out.

## Why it exists

The founder works nights. The study apps must be right every morning, so a crew member does the checking while the founder is at work, and files a report that is ready to read.

## What one night round checks

The agent `night-inspector` follows the skill `night-rounds`, tasks A to F, in order. A failed task never skips a later one.

- Task A, Get the code: keeps a copy of EddieBax88/sentinel-skeleton in the app's data folder, fetches, checks out origin/main with a detached head, and records the commit.
- Task B, Full verify: runs `npm ci` and `npm run verify` in that copy, and records the exit code and the test summary lines.
- Task C, Hook library tests: runs `node --test .kiro/scripts/hook-lib.test.mjs` and records the pass and fail counts.
- Task D, Live sites: runs `scripts/live-check.mjs`, which requests both live sites and records the HTTP status and response time of each.
- Task E, Live copy guard: the same script downloads the HTML, JavaScript and CSS the two live sites serve, and scans them for the banned-word entries that sentinel-skeleton defines in its own rules. The words are read at run time from the checked repository and are never stored here. The repository tests check the source; this checks what the public is served. If the entry list cannot be loaded or is empty, the task fails. The extractor runs the entry file of the checked-out origin/main in a child Node process, so it executes code from that repository. Only files linked from the page under `/assets/` are scanned, and a redirect from a site root counts as a failure, so both sites must answer 200 directly.
- Task F, File the report: writes `latest-report.json` (schema 2) and `latest-report.md`, then runs `scripts/archive-report.mjs`, which checks the report, recomputes the verdict from the task statuses, copies the report into `history/`, and keeps the newest 30.

The verdict is PASS only when tasks A to E all have status ok. The agent runs the round and decides nothing that a script can decide.

## The 3 AM alarm

1. The backend watches `latest-report.json` in the data folder, once at start and then every 30 seconds.
2. A new FAIL report starts an alarm. A PASS right after a FAIL sends a recovery note. A report date is never pushed twice, and the saved state survives a restart.
3. Before pushing, the backend checks that the gateway gave it an app secret and an origin on the loopback address, and that the origin proof (an HMAC-SHA256 of the origin, keyed with the app secret) matches. If not, the alarm line is not armed and nothing is sent.
4. The backend exchanges the app secret for a token, then pushes to the notification channel `night-alarm` with priority critical.
5. Crew shows a red badge on Graveyard Shift in the sidebar.
6. Open the page and press Mark all read to clear the badge.

If a push fails, the backend tries at most three times per report date, 60 seconds apart, and records the last error. A retry that is due when the backend restarts is still sent. If all three tries fail for a FAIL, no recovery note is sent for it later, because nobody saw the failure.

## The page

- Header: the title, the app version, and the button Run night round now, which opens a chat with night-inspector.
- Verdict: PASS or FAIL, the local time of the last round, the commit (linked to GitHub), and how long the round took.
- Stat row: streak, nights logged, next round, and whether the alarm line is armed.
- Night log: the last 30 rounds as small headstones, green for PASS and red for FAIL. Select one to see its tasks and the exact output of anything that failed.
- Alarms: the alarm line state, the notes Crew holds for this app, Mark all read, and Send test alarm. The test alarm is a real push, labeled as a test.
- Schedule: the `graveyard-shift/night-rounds` job as Crew reports it.

The page shows only real data. Before the first round it says "No run yet".

## Kiro Crew features used

| Feature | Where |
| --- | --- |
| Agent | `agents/night-inspector.json` |
| Skill | `skills/night-rounds/SKILL.md` |
| Cron `night-rounds`, America/Chicago, 3:00 AM, 7200 second time limit | `app.json` |
| UI page | `ui/src/App.tsx`, built to `ui/dist/index.mjs` |
| Node backend with gateway signature check | `backend/server.mjs` |
| Notification channel `night-alarm` and the sidebar badge | `app.json`, `backend/alarm.mjs` |
| useAppNotifications | `ui/src/App.tsx` |
| useChatLauncher | `ui/src/App.tsx` |
| Least-privilege permissions | `app.json` |

## Security model

- Read-only on the checked repository: the round never edits, commits, or pushes. The agent never edits a file under the app folder except inside its data folder.
- The backend writes one file, `alarm-state.json` in the data folder. It never runs a command and never takes a file path from a request.
- Every route checks the gateway signature (HMAC-SHA256 over time, method, URL, and body hash, within 60 seconds) and listens on 127.0.0.1 only.
- Callbacks to the gateway go only to a loopback origin whose proof matched, and no secret, token, or cookie is logged.
- Permissions:
  - `/apps/graveyard-shift/api`: the page reads this app's backend.
  - `/api/crons`: the page shows the schedule.
  - `/api/notifications/own`: the page lists this app's alarms.
  - `cron`: the nightly job.
  - `storage`: reports and history live in the data folder.
  - `network`: the round reaches GitHub and the live sites.

## Install

    kirocrew app install /absolute/path/to/graveyard-shift

Then enable it from the dashboard Library and accept the trust dialog. The command `kirocrew app enable graveyard-shift` may be refused when the execution policy denies third-party apps by default. The dashboard path then works.

To update:

    kirocrew app update graveyard-shift --source /absolute/path/to/graveyard-shift

## Run your first round

Press Run night round now on the page. A night round runs shell commands and needs shell approval. Crew does not grant it for you. That is the owner's decision.

## Tests

    node --test backend/server.test.mjs backend/alarm.test.mjs backend/history.test.mjs scripts/live-check.test.mjs scripts/archive-report.test.mjs

The alarm property test prints its seed on failure. Set `GS_PBT_SEED` to replay a seed.

## Built with Kiro

v0.1.0 was built with Kiro CLI. v0.2.0 was built with Kiro Web from the spec in `.kiro/specs/graveyard-shift-v0-2-0/`.

## License

MIT. See LICENSE.
