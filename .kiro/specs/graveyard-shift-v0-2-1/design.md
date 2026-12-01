# Design: Graveyard Shift v0.2.1

## Components changed

| Component | File | Change |
|---|---|---|
| Guard | scripts/mem-guard.mjs (new) | Reads MemAvailable, waits, records |
| Guard tests | scripts/mem-guard.test.mjs (new) | Temp meminfo files, short intervals |
| Skill | skills/night-rounds/SKILL.md | rm -f at start, guard in Task B, memory field |
| Agent | agents/night-inspector.json | prompt only: rule 7 and new rule 9 |
| Archiver | scripts/archive-report.mjs | Validates and cross-checks memory |
| History | backend/history.mjs | Each night carries memory or null |
| Page | ui/src/App.tsx | Memory line and materialize reveal |
| Manifest | app.json | version only |

## Memory record

    { source: "proc-meminfo"|"os-freemem", thresholdMB: number,
      beforeMB: number|null, afterMB: number|null, waitedSeconds: number,
      timedOut: boolean, error: string|null }

Written to `$DATA/mem-guard.json` by the guard, copied unchanged into
`latest-report.json` as `memory`. `archive-report.mjs` exports `validateMemory`
(returns a list of problems). `backend/history.mjs` imports it by relative path, so the
shape rule lives in one place. The archiver compares report.memory with the parsed file using `isDeepStrictEqual` from node:util.

## Guard flow

1. Parse args. No `--out`: print usage line, exit 1.
2. readMem(meminfo): read the file, find `^MemAvailable:\s+(\d+)\s+kB`, MB = floor(kB / 1024), source proc-meminfo. If unreadable or no match, MB = floor(os.freemem() / 1048576), source os-freemem. A MemAvailable line with a non-numeric value counts as an error (error object, exit 0), not a fallback, so bad data is visible.
3. --wait: loop with Date.now() for elapsed time; sleep with a promise timer for min(poll, remaining). The wait ends when value >= threshold or elapsed >= max. timedOut = value < threshold at the end.
4. Write the record with a temp file and rename in the same folder. A write failure exits 1.
5. The wait uses the same background pattern as the verify (nohup, exit code file, polled every minute) because one shell call must not block for many minutes. The default maximum wait is 15 minutes, well inside the 2 hour cron limit.

## Round flow

Start: `rm -f "$DATA/mem-guard.json"`, so an old record is never reused. Task B:
start guard (nohup, exit code file), poll the file every minute, then npm ci,
npm run verify as before, then guard `--after`. Task B status ignores the guard.
Task F copies the file with cat into `memory`.

## Page

Helper `memoryLine(m)` returns the one string. `RoundDetail` takes `reveal` (`{ mode, key }`).
The parent computes the mode during render with refs:

- `latestDate` is the latest report's date when the report loaded and is not "no-report".
- `current` is the effective selected night date.
- If latestDate differs from its ref, mode is `report`. Else if current differs from its ref and the old one was not null, mode is `night`. Otherwise the mode stays. The refs update after the decision.
- Key is `mode:latestDate:current` for `report` and `night:latestDate:current` for night. It changes only when a trigger happened, so the 60 s refresh and a repeated click keep the same key and never replay.
- The Verdict body wrapper has `key={'v:' + date}` and class gs-new with delay 0.
- Memory line delay: new mode 80 ms, night mode 0. Row i delay: new mode min(80 * (i + 2), 1080), night mode min(40 * (i + 1), 380).

Both reveal classes: `gs-new` (420 ms) and `gs-night` (220 ms), both `ease-out both`, keyframes `gs-in`.
Reduced motion: `.gs-new, .gs-night { animation: none }` inside the media query. Without animation the elements keep
their normal style, so all text shows at once. Only opacity, filter and transform animate.

The style element is a fixed string constant rendered once at the top of the page.

## Conflicts found and resolved

1. The new-report reveal covers the Round detail, which shows the selected night. Resolved with the mode rule above: the key follows whichever trigger fired last, and a first-load history that arrives after the report still plays the new-report timing.
2. The wait is polled every minute by the agent while the script polls every 30 s. No conflict: the agent only waits for the exit code file.
3. Check 6c bans a number before the word for a procedure part. This spec avoids that wording.
