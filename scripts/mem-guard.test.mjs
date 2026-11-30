// Tests for scripts/mem-guard.mjs. Only node: built-in modules.
// The meminfo files and intervals here are test-only inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mem-guard.mjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gs-mem-'));
const meminfo = (dir, line) => {
  const f = path.join(dir, 'meminfo');
  fs.writeFileSync(f + '.new', `MemTotal:        6291456 kB\nMemFree:          100000 kB\n${line}\nBuffers:           10000 kB\n`);
  fs.renameSync(f + '.new', f);
  return f;
};
const kb = (mb) => `MemAvailable:   ${mb * 1024} kB`;
const run = (args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
const lastLine = (r) => r.stdout.trim().split('\n').pop();
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const FAST = ['--poll-ms', '50', '--max-wait-ms', '400', '--threshold-mb', '2048'];

test('above the threshold: no wait', () => {
  const dir = tmp();
  const out = path.join(dir, 'mg.json');
  const r = run(['--wait', '--out', out, '--meminfo', meminfo(dir, kb(3000)), ...FAST]);
  assert.equal(r.status, 0);
  assert.equal(lastLine(r), 'MEM GUARD: before=3000MB waited=0s timedOut=false source=proc-meminfo');
  assert.deepEqual(read(out), {
    source: 'proc-meminfo', thresholdMB: 2048, beforeMB: 3000, afterMB: null, waitedSeconds: 0, timedOut: false, error: null,
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('under, then above after two polls: waits and does not time out', async () => {
  const dir = tmp();
  const out = path.join(dir, 'mg.json');
  const info = meminfo(dir, kb(1500));
  const child = spawn(process.execPath, [script, '--wait', '--out', out, '--meminfo', info,
    '--poll-ms', '300', '--max-wait-ms', '20000', '--threshold-mb', '2048'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  child.stdout.on('data', (d) => { stdout += d; });
  const done = new Promise((resolve) => child.on('close', resolve));
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(fs.existsSync(out), false, 'still waiting after two polls');
  meminfo(dir, kb(2600));
  assert.equal(await done, 0);
  const rec = read(out);
  assert.equal(rec.timedOut, false);
  assert.equal(rec.beforeMB, 2600);
  assert.equal(rec.error, null);
  assert.match(stdout.trim().split('\n').pop(), /^MEM GUARD: before=2600MB waited=\d+s timedOut=false source=proc-meminfo$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('always under: stops at the maximum with timedOut true and exit 0', () => {
  const dir = tmp();
  const out = path.join(dir, 'mg.json');
  const t0 = Date.now();
  const r = run(['--wait', '--out', out, '--meminfo', meminfo(dir, kb(1000)), ...FAST]);
  assert.equal(r.status, 0);
  assert.ok(Date.now() - t0 >= 350);
  const rec = read(out);
  assert.equal(rec.timedOut, true);
  assert.equal(rec.beforeMB, 1000);
  assert.equal(rec.waitedSeconds, 0);
  assert.equal(lastLine(r), 'MEM GUARD: before=1000MB waited=0s timedOut=true source=proc-meminfo');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('no MemAvailable line: falls back to os.freemem', () => {
  const dir = tmp();
  const out = path.join(dir, 'mg.json');
  const r = run(['--wait', '--out', out, '--meminfo', meminfo(dir, 'SwapTotal:  0 kB'), '--poll-ms', '10', '--max-wait-ms', '50', '--threshold-mb', '0']);
  assert.equal(r.status, 0);
  const rec = read(out);
  assert.equal(rec.source, 'os-freemem');
  assert.equal(typeof rec.beforeMB, 'number');
  assert.equal(rec.error, null);
  const missing = path.join(dir, 'mg2.json');
  const r2 = run(['--wait', '--out', missing, '--meminfo', path.join(dir, 'does-not-exist'), '--threshold-mb', '0']);
  assert.equal(r2.status, 0);
  assert.equal(read(missing).source, 'os-freemem');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--after merges afterMB into the wait record', () => {
  const dir = tmp();
  const out = path.join(dir, 'mg.json');
  run(['--wait', '--out', out, '--meminfo', meminfo(dir, kb(3000)), ...FAST]);
  const r = run(['--after', '--out', out, '--meminfo', meminfo(dir, kb(2500))]);
  assert.equal(r.status, 0);
  assert.equal(lastLine(r), 'MEM GUARD: after=2500MB');
  assert.deepEqual(read(out), {
    source: 'proc-meminfo', thresholdMB: 2048, beforeMB: 3000, afterMB: 2500, waitedSeconds: 0, timedOut: false, error: null,
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--after with no wait record gives the no wait record object', () => {
  const dir = tmp();
  const info = meminfo(dir, kb(2222));
  const out = path.join(dir, 'mg.json');
  assert.equal(run(['--after', '--out', out, '--meminfo', info]).status, 0);
  assert.deepEqual(read(out), {
    source: 'proc-meminfo', thresholdMB: 2048, beforeMB: null, afterMB: 2222, waitedSeconds: 0, timedOut: false, error: 'no wait record',
  });
  fs.writeFileSync(out, 'not json');
  assert.equal(run(['--after', '--out', out, '--meminfo', info]).status, 0);
  assert.equal(read(out).error, 'no wait record');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a non-numeric MemAvailable line gives an error object and exit 0', () => {
  const dir = tmp();
  const out = path.join(dir, 'mg.json');
  const r = run(['--wait', '--out', out, '--meminfo', meminfo(dir, 'MemAvailable:   lots kB'), ...FAST]);
  assert.equal(r.status, 0);
  assert.match(lastLine(r), /^MEM GUARD: error /);
  const rec = read(out);
  assert.equal(typeof rec.error, 'string');
  assert.equal(rec.beforeMB, null);
  assert.equal(rec.afterMB, null);
  assert.equal(rec.timedOut, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('kB to MB rounds down', () => {
  const dir = tmp();
  const out = path.join(dir, 'mg.json');
  run(['--wait', '--out', out, '--meminfo', meminfo(dir, 'MemAvailable:   3146751 kB'), ...FAST]);
  assert.equal(read(out).beforeMB, 3072);
  run(['--wait', '--out', out, '--meminfo', meminfo(dir, 'MemAvailable:   3145727 kB'), '--threshold-mb', '0']);
  assert.equal(read(out).beforeMB, 3071);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('exit 1 only when --out is missing or cannot be written', () => {
  assert.equal(run(['--wait']).status, 1);
  const dir = tmp();
  const r = run(['--wait', '--out', path.join(dir, 'no', 'such', 'dir', 'mg.json'), '--meminfo', meminfo(dir, kb(3000))]);
  assert.equal(r.status, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
