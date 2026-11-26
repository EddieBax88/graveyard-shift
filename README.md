# Graveyard Shift

The crew that clocks in when you clock out. Once a night it checks the Sentinel Learning study apps and writes a short report with a PASS or FAIL verdict. A Kiro Crew app by Sentinel Learning Inc. (founder: Edward Baxter).

Graveyard Shift only checks and reports. It never changes the repository it checks: no edits, no commits, no pushes.

## What one night round checks

The agent `night-inspector` follows the skill `night-rounds`, in this order. A failed task never skips a later one.

- Task A: keeps a copy of EddieBax88/sentinel-skeleton in the app's data folder, fetches, checks out origin/main with a detached head, and records the commit.
- Task B: runs `npm ci` and `npm run verify` in that copy, and records the exit code and every test summary line.
- Task C: runs `node --test .kiro/scripts/hook-lib.test.mjs` and records the pass and fail counts.
- Task D: requests https://midnight-code-hunt.vercel.app and https://dead-circuit-check.vercel.app and records the HTTP status of each.
- Task E: writes `latest-report.json` and `latest-report.md` in the app's data folder. The verdict is PASS only if Task B exited 0, Task C has 0 failures, and both sites answered 200. Otherwise it is FAIL, with the exact output of each failing item.

The cron `night-rounds` starts a round at 3:00 AM Central time (America/Chicago), with a 2 hour time limit.

## The page

The page "Graveyard Shift" has three parts:

1. Last report: the verdict, date and time, commit, and one line per task. It shows "No run yet" before the first round, and "Report not available" with the error message if the report cannot be read.
2. Schedule: the `graveyard-shift/night-rounds` job as Crew reports it (Crew registers an app's cron under the app name, a slash, and the cron name), or "Not scheduled".
3. A button, "Run night round now", that opens a chat with night-inspector and asks it to do one round.

## Install from a local folder

    kirocrew app install /path/to/graveyard-shift
    kirocrew app enable graveyard-shift

A night round runs unattended and needs tool approval for shell commands. Crew does not set this for you. Read the Crew cron help before you decide how to allow it.

## Files

- `app.json`: the manifest.
- `agents/night-inspector.json`: the agent (tools: execute_bash, fs_read, fs_write).
- `skills/night-rounds/SKILL.md`: how to do one round.
- `backend/server.mjs`: a read-only Node backend (built-in modules only) that serves the last report. Test it with `node --test backend/`.
- `ui/`: the page. Build it with `npm install` and `npm run build` inside `ui/`. The built bundle `ui/dist/index.mjs` is committed.

## License

MIT. See LICENSE.
