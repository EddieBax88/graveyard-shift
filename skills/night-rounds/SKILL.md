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

Do tasks A, B, C, D and E in this order. If a task fails, record the failure and do the next task anyway. Do not skip a later task because an earlier one failed.

## The data folder

All files for this app live in its data folder:

    DATA="${KIROCREW_HOME:-$HOME/.kiro/crew}/apps/graveyard-shift/data"

Create it with `mkdir -p "$DATA"` if it is missing. Write nothing outside it. Copy every number exactly as a command printed it.

## Task A. Get the code

1. Keep one copy of the repository at `$DATA/sentinel-skeleton`, nowhere else.
2. Every git command that talks to GitHub starts with `GIT_TERMINAL_PROMPT=0`, so git can never wait for a password.
3. If `$DATA/sentinel-skeleton` is missing, run:
   `GIT_TERMINAL_PROMPT=0 git clone https://github.com/EddieBax88/sentinel-skeleton.git "$DATA/sentinel-skeleton"`
4. Then, inside the copy, run `GIT_TERMINAL_PROMPT=0 git fetch origin`, then `git checkout --detach origin/main`, then `git rev-parse HEAD`. Record the commit it prints.
5. If the clone or the fetch fails, record the exact message and go on to Task B. Do not retry.

## Task B. Full verify

1. In the copy run `npm ci`. Record its exit code.
2. Run `npm run verify > "$DATA/verify.log" 2>&1` and record the exit code with `echo $?`.
3. This run can take 15 minutes or more. Start it in the background with nohup, write the exit code to a file when it ends, and check the file every few minutes. Do not give up early. The cron time limit is 2 hours.
4. When it ends, read `$DATA/verify.log` and record every test summary line, in the order they appear, exactly as printed (for example lines that start with `# tests`, `# pass`, `# fail`, or that say how many tests passed or failed). Use grep -n so the order is clear.
5. If the copy is missing because Task A failed, record that and go on.

## Task C. Hook library tests

In the copy run `node --test .kiro/scripts/hook-lib.test.mjs`. Record the pass count and the fail count exactly as printed. If it cannot run, record the exact message.

## Task D. The two sites

For each address run
`curl -s -o /dev/null -w '%{http_code}' --max-time 30 <address>`
and record the HTTP status it prints:

- https://midnight-code-hunt.vercel.app
- https://dead-circuit-check.vercel.app

If curl fails, record its exact message and exit code for that site.

## Task E. Write the report

Write two files in `$DATA`, replacing the last ones: `latest-report.json` and `latest-report.md`.

The date and time come from `date -u +%Y-%m-%dT%H:%M:%SZ`.

The verdict is PASS only if all three hold: Task B exited 0, Task C has 0 failures, and both sites answered 200. Otherwise it is FAIL, and the report includes the exact output of each failing item.

`latest-report.json` has this shape (valid JSON, plain ASCII):

    {
      "date": "2026-01-01T09:00:00Z",
      "commit": "<full commit id from Task A, or null if Task A failed>",
      "verdict": "PASS or FAIL",
      "tasks": [
        { "id": "A", "title": "Get the code", "status": "ok or failed", "summary": "one line" },
        { "id": "B", "title": "Full verify", "status": "ok or failed", "summary": "one line with the exit code and the summary lines" },
        { "id": "C", "title": "Hook library tests", "status": "ok or failed", "summary": "one line with the pass and fail counts" },
        { "id": "D", "title": "Live sites", "status": "ok or failed", "summary": "one line with both HTTP statuses" }
      ],
      "failures": [ { "item": "name of the failing item", "output": "its exact output" } ]
    }

The date above is only an example of the format. Use the real date. `failures` is an empty list when the verdict is PASS.

`latest-report.md` holds the same facts in short readable form: the verdict, the date and time, the commit, one line per task, and the exact output of each failing item.

After you write both files, read `latest-report.json` back and check that it parses. Then finish. Never commit, push, or change the checked repository.
