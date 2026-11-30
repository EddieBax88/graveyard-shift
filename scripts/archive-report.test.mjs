// Tests for scripts/archive-report.mjs. Only node: built-in modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'archive-report.mjs');

function report(over = {}) {
  const tasks = ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id, title: `Task ${id}`, status: 'ok', summary: 'fine' }));
  return {
    schema: 2, date: '2026-12-01T08:31:05Z', started: '2026-12-01T08:00:00Z', finished: '2026-12-01T08:31:05Z',
    commit: 'a'.repeat(40), verdict: 'PASS', tasks,
    sites: [{ url: 'http://x.test', status: 200, ms: 12 }],
    copyGuard: { entries: 3, files: 4, hits: [] }, failures: [], ...over,
  };
}

function setup(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-archive-'));
  if (content !== undefined) fs.writeFileSync(path.join(dir, 'latest-report.json'), typeof content === 'string' ? content : JSON.stringify(content));
  return dir;
}
const run = (dir) => spawnSync(process.execPath, [script, '--data', dir], { encoding: 'utf8' });

test('a valid report is archived', () => {
  const dir = setup(report());
  const r = run(dir);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.stdout.trim(), 'ARCHIVE: OK kept=1');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'history')), ['20261201T083105Z.json']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a verdict that does not match the tasks fails', () => {
  const rep = report();
  rep.tasks[3].status = 'failed';
  const dir = setup(rep);
  const r = run(dir);
  assert.equal(r.status, 1);
  assert.equal(r.stdout.trim(), 'ARCHIVE: verdict does not match tasks');
  assert.equal(fs.existsSync(path.join(dir, 'history')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a FAIL verdict with a failed task is accepted', () => {
  const rep = report({ verdict: 'FAIL' });
  rep.tasks[0].status = 'failed';
  const dir = setup(rep);
  assert.equal(run(dir).status, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('invalid JSON fails', () => {
  const dir = setup('{ not json');
  const r = run(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^ARCHIVE: /);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a report missing a field fails', () => {
  const rep = report();
  delete rep.copyGuard;
  const dir = setup(rep);
  const r = run(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /copyGuard/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('history is pruned to the newest 30', () => {
  const dir = setup(report({ date: '2026-12-31T03:00:00Z' }));
  const hist = path.join(dir, 'history');
  fs.mkdirSync(hist);
  for (let d = 1; d <= 35; d++) {
    const day = String(d).padStart(2, '0');
    fs.writeFileSync(path.join(hist, `202611${day}T030000Z.json`), '{}');
  }
  const r = run(dir);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), 'ARCHIVE: OK kept=30');
  const left = fs.readdirSync(hist).sort();
  assert.equal(left.length, 30);
  assert.equal(left.at(-1), '20261231T030000Z.json');
  assert.equal(left.includes('20261101T030000Z.json'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nothing outside history/ is touched', () => {
  const dir = setup(report());
  fs.writeFileSync(path.join(dir, 'keep-me.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'alarm-state.json'), '{}');
  fs.mkdirSync(path.join(dir, 'sentinel-skeleton'));
  fs.writeFileSync(path.join(dir, 'sentinel-skeleton', 'a.json'), '{}');
  fs.mkdirSync(path.join(dir, 'history'));
  fs.writeFileSync(path.join(dir, 'history', 'notes.txt'), 'x');
  const before = fs.readFileSync(path.join(dir, 'latest-report.json'), 'utf8');
  assert.equal(run(dir).status, 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['alarm-state.json', 'history', 'keep-me.txt', 'latest-report.json', 'sentinel-skeleton']);
  assert.equal(fs.readFileSync(path.join(dir, 'latest-report.json'), 'utf8'), before);
  assert.equal(fs.existsSync(path.join(dir, 'sentinel-skeleton', 'a.json')), true);
  assert.equal(fs.existsSync(path.join(dir, 'history', 'notes.txt')), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

const memory = (over = {}) => ({
  source: 'proc-meminfo', thresholdMB: 2048, beforeMB: 3000, afterMB: 2500, waitedSeconds: 0, timedOut: false, error: null, ...over,
});

test('a valid memory block that matches mem-guard.json is archived', () => {
  const dir = setup(report({ memory: memory() }));
  fs.writeFileSync(path.join(dir, 'mem-guard.json'), JSON.stringify(memory(), null, 2));
  const r = run(dir);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.stdout.trim(), 'ARCHIVE: OK kept=1');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a memory block that differs from mem-guard.json fails', () => {
  const dir = setup(report({ memory: memory({ beforeMB: 3001 }) }));
  fs.writeFileSync(path.join(dir, 'mem-guard.json'), JSON.stringify(memory()));
  const r = run(dir);
  assert.equal(r.status, 1);
  assert.equal(r.stdout.trim(), 'ARCHIVE: memory does not match mem-guard.json');
  assert.equal(fs.existsSync(path.join(dir, 'history')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('mem-guard.json present but no memory field fails', () => {
  const dir = setup(report());
  fs.writeFileSync(path.join(dir, 'mem-guard.json'), JSON.stringify(memory()));
  const r = run(dir);
  assert.equal(r.status, 1);
  assert.equal(r.stdout.trim(), 'ARCHIVE: memory does not match mem-guard.json');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a memory block with a bad shape fails', () => {
  for (const bad of [memory({ source: 'guess' }), memory({ timedOut: 'no' }), memory({ beforeMB: '3000' }), memory({ error: 5 }), 'text']) {
    const dir = setup(report({ memory: bad }));
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /^ARCHIVE: invalid report: .*memory/);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a null before and after with an error string is a valid memory block', () => {
  const m = memory({ beforeMB: null, afterMB: null, error: 'no wait record' });
  const dir = setup(report({ memory: m }));
  fs.writeFileSync(path.join(dir, 'mem-guard.json'), JSON.stringify(m));
  assert.equal(run(dir).status, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('no mem-guard.json and no memory field is fine', () => {
  const dir = setup(report());
  assert.equal(run(dir).status, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
