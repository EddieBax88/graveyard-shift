---
name: night-rounds
description: How to do one night round on the Sentinel Learning study apps and write a PASS or FAIL report.
triggers:
  - night round
  - night rounds
  - graveyard shift
always: false
---

# Night rounds

One night round checks the repository EddieBax88/sentinel-skeleton and its two live sites, then writes a report. You check and report. You never change the repository you check, and you never commit or push.

Do tasks A, B, C, D, E and F in this order. If a task fails, record the failure and do the next task anyway. Do not skip a later task because an earlier one failed.

## The data folder

All files for this app live in its data folder:

    DATA="${KIROCREW_HOME:-$HOME/.kiro/crew}/apps/graveyard-shift/data"

The installed app folder is:

    APP="${KIROCREW_HOME:-$HOME/.kiro/crew}/apps/graveyard-shift"

Create the data folder with `mkdir -p "$DATA"` if it is missing. Write nothing outside it. Never edit any file under `$APP` except inside `$DATA`.

At the very start of the round, record the start time from `date -u +%Y-%m-%dT%H:%M:%SZ`. It becomes `started` in the report. Right after that, before Task A, run `rm -f "$DATA/mem-guard.json"`, so an old memory record is never reused.

Task B uses the memory guard script `$APP/scripts/mem-guard.mjs`, and tasks D, E and F use `$APP/scripts/live-check.mjs` and `$APP/scripts/archive-report.mjs`. These scripts ship with the app. Run them. Never re-implement them by hand. If one is missing, record the exact path you checked under each task that needs it, mark those tasks failed, and go on. Copy every number exactly as a command printed it.

## Task A. Get the code

1. Keep one copy of the repository at `$DATA/sentinel-skeleton`, nowhere else.
2. Every git command that talks to GitHub starts with `GIT_TERMINAL_PROMPT=0`, so git can never wait for a password.
3. If `$DATA/sentinel-skeleton` is missing, run:
   `GIT_TERMINAL_PROMPT=0 git clone https://github.com/EddieBax88/sentinel-skeleton.git "$DATA/sentinel-skeleton"`
4. Then, inside the copy, run `GIT_TERMINAL_PROMPT=0 git fetch origin`, then `git checkout --detach origin/main`, then `git rev-parse HEAD`. Record the commit it prints.
5. If the clone or the fetch fails, record the exact message and go on to Task B. Do not retry.

## Task B. Full verify

1. First check that the copy exists. If it is missing because Task A failed, record that, skip the memory guard and every other step of this task, and mark Task B failed. Otherwise go on.
2. Memory guard, before the verify. Start this in the background with nohup, the same way the verify runs, and write its exit code to a file when it ends:
   `node "$APP/scripts/mem-guard.mjs" --wait --out "$DATA/mem-guard.json"`
   The guard reads the machine's available memory. While it is under 2 GB it waits, for at most 15 minutes, then lets the round go on. Check for the exit code file every minute until it appears. Record the last line the guard printed. If the script is missing, record the exact path checked and go on. The guard never fails Task B.
3. In the copy run `npm ci`. Record its exit code.
4. Run `npm run verify > "$DATA/verify.log" 2>&1` and record the exit code with `echo $?`.
5. This run can take 15 minutes or more. Start it in the background with nohup, write the exit code to a file when it ends, and check the file every few minutes. Do not give up early. The cron time limit is 2 hours.
6. When it ends, read `$DATA/verify.log` and record every test summary line, in the order they appear, exactly as printed (for example lines that start with `# tests`, `# pass`, `# fail`, or that say how many tests passed or failed). Use grep -n so the order is clear.
7. Memory guard, after the verify. Run this in the foreground and record its last line:
   `node "$APP/scripts/mem-guard.mjs" --after --out "$DATA/mem-guard.json"`
   If the script is missing, record the exact path checked and go on.

Task B is ok when `npm ci` and `npm run verify` both worked, as before. The memory guard has no say in the status.

## Task C. Hook library tests

In the copy run `node --test .kiro/scripts/hook-lib.test.mjs`. Record the pass count and the fail count exactly as printed. If it cannot run, record the exact message.

## Task D. Live sites

Run:

    node "$APP/scripts/live-check.mjs" --repo "$DATA/sentinel-skeleton" --out "$DATA/live-check.json"

Record its last line and its exit code. Read `$DATA/live-check.json`. For each site, take the HTTP status and the response time in milliseconds from the `sites` list in that file. Task D is ok only when both sites answered 200.

If the script is missing, record the exact path checked and mark Task D failed.

## Task E. Live copy guard

The same script also downloads the HTML, JavaScript and CSS each live site serves, and scans them for the banned-word entries that the checked repository defines. Read these from `$DATA/live-check.json`:

- how many files were scanned,
- how many entries were loaded (`entries`),
- every hit: site, file, entry, and count (`hits`),
- any item in `errors`.

The `files=` number on the last line of the script counts each site's HTML page too. For the report, take `copyGuard.files` from that last line or from the JSON, and copy it as printed. Do not recount it.

Task E is ok only when entries is greater than 0 and hits is empty. Never copy the entry words into any message other than the hit list in the report, and never write them into a file outside `$DATA`.

If the script is missing, record the exact path checked and mark Task E failed.

## Task F. File the report

Record the finish time from `date -u +%Y-%m-%dT%H:%M:%SZ`. Write two files in `$DATA`, replacing the last ones: `latest-report.json` and `latest-report.md`.

The verdict is PASS only when every task A to E has status ok. These rules decide each status:

- Task A is ok when the clone or fetch worked and a commit was recorded.
- Task B is ok when `npm run verify` exited 0. The memory guard never changes this.
- Task C is ok when it ran and has 0 failures.
- Task D is ok only when both sites answered 200.
- Task E is ok only when entries is greater than 0 and hits is empty.

Otherwise the verdict is FAIL, and the report includes the exact output of each failing item.

`latest-report.json` has schema 2 (valid JSON, plain ASCII):

    {
      "schema": 2,
      "date": "<same as finished>",
      "started": "<ISO UTC time recorded at the start>",
      "finished": "<ISO UTC time recorded now>",
      "commit": "<full commit id from Task A, or null if Task A failed>",
      "verdict": "PASS or FAIL",
      "tasks": [
        { "id": "A", "title": "Get the code", "status": "ok or failed", "summary": "one line" },
        { "id": "B", "title": "Full verify", "status": "ok or failed", "summary": "one line with the exit code and the summary lines" },
        { "id": "C", "title": "Hook library tests", "status": "ok or failed", "summary": "one line with the pass and fail counts" },
        { "id": "D", "title": "Live sites", "status": "ok or failed", "summary": "one line with both HTTP statuses" },
        { "id": "E", "title": "Live copy guard", "status": "ok or failed", "summary": "one line with files, entries and hits" }
      ],
      "sites": [ { "url": "site address", "status": 200, "ms": 123 } ],
      "copyGuard": { "entries": 0, "files": 0, "hits": [ { "site": "", "file": "", "entry": "", "count": 0 } ] },
      "failures": [ { "item": "name of the failing item", "output": "its exact output" } ]
    }

If `$DATA/mem-guard.json` exists, add one more top-level field, `memory`, holding that file's JSON object exactly as written. Read the file with `cat` and copy the object. Never retype it or change a number. If the file does not exist, leave `memory` out. `schema` stays 2.

The values above only show the format. Use the real ones. `status` and `ms` are numbers, or null when a site gave no answer. `hits` and `failures` are empty lists when there is nothing to list. Task F itself is not a task in the list.

`latest-report.md` holds the same facts in short readable form: the verdict, the start and finish times, the commit, one line per task, and the exact output of each failing item.

Read `latest-report.json` back and check that it parses. Then run:

    node "$APP/scripts/archive-report.mjs" --data "$DATA"

Record its output. If it exits non-zero, fix only `latest-report.json` so it matches the facts already recorded, and run it once more. If it still fails, leave the file as it is and say so in the final message. If the script is missing, record the exact path checked, mark Task F failed in your final message, and go on.

## The final message

The very first line of your final chat message is exactly `GRAVEYARD SHIFT: PASS` or `GRAVEYARD SHIFT: FAIL`. After a FAIL, add one short line per failed item. The Crew notifications panel shows cron output, so this line is what the founder sees first.

Never commit, push, or change the checked repository.
