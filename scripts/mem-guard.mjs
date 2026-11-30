// Memory guard. Reads available memory, waits while it is low, records the figures.
// Only node: built-in modules. It reads memory figures and writes one file (--out).
//
// Usage:
//   node mem-guard.mjs --wait --out <path>
//   node mem-guard.mjs --after --out <path>
// Test-only options: --meminfo <path>, --poll-ms <n>, --max-wait-ms <n>, --threshold-mb <n>
//   (defaults: /proc/meminfo, 30000, 900000, 2048)
// The guard never fails a round: it exits 1 only when --out is missing or cannot be written.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULTS = { meminfo: '/proc/meminfo', pollMs: 30000, maxWaitMs: 900000, thresholdMB: 2048 };

const HELP = [
  'Usage: node mem-guard.mjs --wait --out <path>',
  '       node mem-guard.mjs --after --out <path>',
  'Test-only options (defaults in brackets):',
  '  --meminfo <path>      (test-only) meminfo file [/proc/meminfo]',
  '  --poll-ms <n>         (test-only) pause between reads [30000]',
  '  --max-wait-ms <n>     (test-only) longest wait [900000]',
  '  --threshold-mb <n>    (test-only) minimum free MB [2048]',
].join('\n');

// Reads available memory in whole MB. Returns { mb, source }.
// A MemAvailable line with a bad number throws an error that carries source.
export function readMemory(meminfoPath = DEFAULTS.meminfo) {
  let text = null;
  try {
    text = fs.readFileSync(meminfoPath, 'utf8');
  } catch {
    text = null;
  }
  const line = text === null ? null : text.split('\n').find((l) => l.startsWith('MemAvailable:'));
  if (line === undefined || line === null) {
    return { mb: Math.floor(os.freemem() / 1048576), source: 'os-freemem' };
  }
  const m = /^MemAvailable:\s+(\d+)\s*kB\s*$/.exec(line);
  if (!m) {
    const err = new Error('MemAvailable line is not a number');
    err.source = 'proc-meminfo';
    throw err;
  }
  return { mb: Math.floor(Number(m[1]) / 1024), source: 'proc-meminfo' };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Waits while memory is under the threshold. Returns the wait record.
export async function waitForMemory(opts) {
  const start = Date.now();
  let cur = readMemory(opts.meminfo);
  while (cur.mb < opts.thresholdMB && Date.now() - start < opts.maxWaitMs) {
    await sleep(Math.max(0, Math.min(opts.pollMs, opts.maxWaitMs - (Date.now() - start))));
    cur = readMemory(opts.meminfo);
  }
  return {
    source: cur.source,
    thresholdMB: opts.thresholdMB,
    beforeMB: cur.mb,
    afterMB: null,
    waitedSeconds: Math.floor((Date.now() - start) / 1000),
    timedOut: cur.mb < opts.thresholdMB,
    error: null,
  };
}

function parseArgs(argv) {
  const o = { ...DEFAULTS, mode: null, out: undefined, bad: null };
  const num = (name, v) => {
    const n = Number(v);
    if (v === undefined || !Number.isFinite(n) || n < 0) o.bad = `${name} needs a number`;
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--wait') o.mode = 'wait';
    else if (a === '--after') o.mode = 'after';
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--meminfo') o.meminfo = argv[++i];
    else if (a === '--poll-ms') o.pollMs = num(a, argv[++i]);
    else if (a === '--max-wait-ms') o.maxWaitMs = num(a, argv[++i]);
    else if (a === '--threshold-mb') o.thresholdMB = num(a, argv[++i]);
  }
  return o;
}

function writeRecord(out, record) {
  const tmp = `${out}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n');
    fs.renameSync(tmp, out);
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* nothing to remove */ }
    return false;
  }
}

function readRecord(out) {
  try {
    const v = JSON.parse(fs.readFileSync(out, 'utf8'));
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export async function main(argv) {
  const o = parseArgs(argv);
  if (!o.out) {
    console.log('MEM GUARD: --out <path> is required');
    console.log(HELP);
    return 1;
  }
  const out = path.resolve(o.out);
  let record = {
    source: 'os-freemem', thresholdMB: o.thresholdMB, beforeMB: null, afterMB: null,
    waitedSeconds: 0, timedOut: false, error: null,
  };
  let line;
  try {
    if (o.bad) throw new Error(o.bad);
    if (o.mode === 'wait') {
      record = await waitForMemory(o);
      line = `MEM GUARD: before=${record.beforeMB}MB waited=${record.waitedSeconds}s timedOut=${record.timedOut} source=${record.source}`;
    } else if (o.mode === 'after') {
      const old = readRecord(out);
      if (old) record = { ...record, ...old, thresholdMB: Number.isFinite(old.thresholdMB) ? old.thresholdMB : o.thresholdMB };
      const cur = readMemory(o.meminfo);
      if (old) {
        record.afterMB = cur.mb;
      } else {
        record = { ...record, source: cur.source, afterMB: cur.mb, error: 'no wait record' };
      }
      line = `MEM GUARD: after=${cur.mb}MB`;
    } else {
      throw new Error('use --wait or --after');
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err && err.source) record.source = err.source;
    record.error = message;
    line = `MEM GUARD: error ${message}`;
  }
  if (!writeRecord(out, record)) {
    console.log('MEM GUARD: cannot write --out');
    return 1;
  }
  console.log(line);
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = await main(process.argv.slice(2));
}
