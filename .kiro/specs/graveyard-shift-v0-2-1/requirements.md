# Requirements: Graveyard Shift v0.2.1

v0.2.0 is merged and runs on the founder's Chromebook (Kiro Crew 0.13.1, 6 GiB
memory, no swap). Crew raised "Host memory critically low" at 1.9 GB free, with
a critical threshold of 2 GB. v0.2.1 adds a memory guard before the full verify
and a materialize reveal on the page. Permissions do not change.

Design rule, unchanged: scripts produce facts, code checks the agent's report,
and the agent decides nothing a script can decide. The memory guard never
decides the verdict.

EARS forms used: "When <event>, the <system> shall ...", "While <state>, ...",
"If <condition>, then ...", "Where <feature>, ...", and ubiquitous "The <system> shall ...".

## R1. The memory guard script (5a)

User story: As the founder, I want the round to wait for free memory before the
heavy verify, so that a short-memory machine does not fall over.

- R1.1 The script `scripts/mem-guard.mjs` shall use only node: built-in modules and shall run in two modes: `--wait --out <path>` and `--after --out <path>`.
- R1.2 Where the help text lists `--meminfo <path>`, `--poll-ms <n>`, `--max-wait-ms <n>` and `--threshold-mb <n>`, it shall mark them test-only, with defaults /proc/meminfo, 30000, 900000 and 2048.
- R1.3 When reading memory, the script shall parse the kB number of the MemAvailable line, divide it by 1024, round down to whole MB, and report source `proc-meminfo`.
- R1.4 If the meminfo file cannot be read or has no MemAvailable line, then the script shall use os.freemem() divided by 1048576, rounded down, and report source `os-freemem`.
- R1.5 When started with `--wait`, the script shall read once, and while the value is under the threshold and the wait so far is under the maximum, sleep for the poll interval and read again.
- R1.6 When `--wait` ends, the script shall write to `--out` the object `{ source, thresholdMB, beforeMB, afterMB: null, waitedSeconds, timedOut, error: null }`, where beforeMB is the last value read, waitedSeconds is whole seconds, and timedOut is true only if the value was still under the threshold when the maximum was reached.
- R1.7 When `--wait` ends, the script shall print the last line `MEM GUARD: before=<n>MB waited=<n>s timedOut=<true|false> source=<source>`.
- R1.8 When started with `--after`, the script shall read the existing `--out` JSON, set afterMB to a fresh reading, write it back, and print `MEM GUARD: after=<n>MB`.
- R1.9 If `--out` is missing or not valid JSON in `--after` mode, then the script shall write `{ source, thresholdMB, beforeMB: null, afterMB, waitedSeconds: 0, timedOut: false, error: "no wait record" }` instead.
- R1.10 If an unexpected error happens, then the script shall write the object with `error` set to the message and the numbers known so far (null otherwise), print `MEM GUARD: error <message>`, and exit 0.
- R1.11 If `--out` is absent from the arguments or cannot be written, then the script shall exit 1. In every other case it shall exit 0.
- R1.12 The script shall read only memory figures and write only the `--out` file.

## R2. Tests for the guard (5a)

- R2.1 `scripts/mem-guard.test.mjs` shall use node:test, temporary meminfo files and short test-only intervals.
- R2.2 The tests shall cover: above the threshold (no wait); under, then above after two polls (waits, timedOut false); always under (stops at the maximum, timedOut true, exit 0); no MemAvailable line (source os-freemem); `--after` merging afterMB into the wait record; `--after` with no wait record (the "no wait record" object); a non-numeric MemAvailable line (error object, exit 0); kB to MB rounding down.

## R3. The round (5b)

User story: As the founder, I want the guard inside Task B, so that the verify
starts only when the machine has room, and the verdict stays the same.

- R3.1 At the very start of the round, the skill shall run `rm -f "$DATA/mem-guard.json"`.
- R3.2 When Task B runs, the agent shall start `node "$APP/scripts/mem-guard.mjs" --wait --out "$DATA/mem-guard.json"` in the background with nohup, the same way the verify runs, write its exit code to a file, check that file every minute until it appears, and record the last line.
- R3.3 After the wait, Task B shall run `npm ci`, then `npm run verify` exactly as in v0.2.0.
- R3.4 When the verify ends, the agent shall run `node "$APP/scripts/mem-guard.mjs" --after --out "$DATA/mem-guard.json"` in the foreground and record its last line.
- R3.5 If the guard script is missing, then the agent shall record the exact path checked and go on.
- R3.6 Task B status shall depend only on npm ci and the verify, as in v0.2.0. The guard shall never fail Task B.
- R3.7 Where `$DATA/mem-guard.json` exists, the agent shall add a top-level `memory` field to `latest-report.json` holding that file's JSON object exactly as written, read with cat, with no number retyped or changed. Where it does not exist, the agent shall leave `memory` out. `schema` stays 2.
- R3.8 In `agents/night-inspector.json`, only the prompt shall change: rule (7) says to run the app's scripts for the memory guard in Task B and for tasks D, E and F and never re-implement them by hand, and a new rule (9) says the memory guard never decides the verdict. Every other rule stays word for word.

## R4. Archive check (5c)

- R4.1 Where the report has a `memory` field, `scripts/archive-report.mjs` shall check its shape: source is `proc-meminfo` or `os-freemem`; thresholdMB is a number; beforeMB and afterMB are numbers or null; waitedSeconds is a number; timedOut is a boolean; error is a string or null.
- R4.2 Where `<data>/mem-guard.json` exists, the script shall require report.memory to deep-equal that object. If not, then it shall exit 1 with `ARCHIVE: memory does not match mem-guard.json`.
- R4.3 Where `mem-guard.json` does not exist, `memory` may be absent.
- R4.4 All other behavior and all existing tests shall stay as they are.
- R4.5 The tests shall cover a valid memory block, a mismatched block (exit 1 and the message), a bad shape, and no mem-guard.json with no memory field.

## R5. Night log memory (5d)

- R5.1 Each night from `backend/history.mjs` shall carry `memory`: the report's memory object if its shape is valid under R4.1, else null.
- R5.2 The tests shall cover a v0.2.1 report with memory, a v0.2.0 report without it (null), and a bad shape (null).
- R5.3 The route and every other field shall stay as they are.

## R6. The page (5e)

- R6.1 In the Round detail card, directly under the CardTitle and above the task rows, the page shall show one line in `text-sm text-muted`, built as one JavaScript string.
- R6.2 With memory and no error, the line shall read `Memory: <before> GB free before Full verify, <after> GB after. Waited <duration>.`, where before and after are MB / 1024 with one decimal, and duration uses the page's existing duration format (0 shows `0s`).
- R6.3 If afterMB is null, then the after part shall read `after: not recorded`. If timedOut is true, then the line shall end with ` Ran anyway after the wait limit.`.
- R6.4 If memory has an error, then the line shall read `Memory: not recorded (<error>).`. If the night has no memory, then it shall read `Memory: not recorded.`.
- R6.5 The page shall render one `<style>` element with @keyframes and classes that all start with `gs-`. No other new class names.
- R6.6 Each revealed element shall go from opacity 0, blur(6px), translateY(4px) to opacity 1, blur 0, translateY 0, animating only opacity, filter and transform, with animation-fill-mode both.
- R6.7 When the first report loads, and whenever the latest report's date changes, the page shall reveal the Verdict card contents, then the Memory line, then each task row, 420 ms each with ease-out, starting 80 ms apart, with start offsets capped so the last finishes by 1.5 s.
- R6.8 The 60 s refresh with an unchanged date shall not replay the reveal (React keys tied to the report date).
- R6.9 When the founder selects a different headstone, the page shall reveal the Memory line and the task rows, 220 ms each, starting 40 ms apart, with start offsets capped so the last finishes by 0.6 s. Selecting the same headstone again shall not replay it.
- R6.10 While the user prefers reduced motion, a `@media (prefers-reduced-motion: reduce)` rule shall set animation to none on every gs- class, so all text shows at once.
- R6.11 No other visual change. Every existing word on the page stays.

## R7. Version, README and limits (5f, section 2)

- R7.1 In `app.json`, only `version` shall change, to `0.2.1`.
- R7.2 The README shall say v0.2.1 in the intro and describe the memory guard under Task B (MemAvailable, 2 GB threshold, up to 15 minutes, never fails the round), the Memory line and the reveal (with reduced motion) under The page, the v0.2.1 Kiro Web build line, mem-guard.test.mjs in the test command, and the guard's read-only behavior in the security model.
- R7.3 No new permission, no new npm dependency, and no change to the protected files. Backend and scripts shall import only node: built-ins and relative files. All files shall be plain ASCII.
- R7.4 The text shall keep to the word rules by category: no exam promise, no code-book text or publisher name, no other exam-prep company or product name, no gendered pronouns, no number placed before the word for a procedure part.
- R7.5 The guard shall read the real machine. Tests shall use clearly named test-only inputs.
