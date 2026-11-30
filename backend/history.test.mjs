// Tests for backend/history.mjs. Only node: built-in modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildHistory, readHistory } from './history.mjs';

const rep = (day, verdict = 'PASS', extra = {}) => ({
  date: `2026-11-${String(day).padStart(2, '0')}T08:30:00Z`, verdict, commit: null, tasks: [], failures: [], ...extra,
});

function tmpData() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gs-hist-'));
}

test('no nights gives an empty streak', () => {
  assert.deepEqual(buildHistory([]), { nights: [], streak: { verdict: null, count: 0 }, total: 0 });
});

test('nights are sorted oldest first and the streak counts the newest run', () => {
  const h = buildHistory([rep(5, 'PASS'), rep(3, 'FAIL'), rep(4, 'PASS'), rep(2, 'PASS')]);
  assert.deepEqual(h.nights.map((n) => n.date.slice(8, 10)), ['02', '03', '04', '05']);
  assert.deepEqual(h.streak, { verdict: 'PASS', count: 2 });
  assert.equal(h.total, 4);
});

test('a FAIL streak is counted', () => {
  const h = buildHistory([rep(1, 'PASS'), rep(2, 'FAIL'), rep(3, 'FAIL')]);
  assert.deepEqual(h.streak, { verdict: 'FAIL', count: 2 });
});

test('only the newest 30 are kept', () => {
  const all = [];
  for (let d = 1; d <= 31; d++) all.push(rep(d));
  const more = [{ ...rep(1), date: '2026-12-01T08:30:00Z' }, { ...rep(1), date: '2026-12-02T08:30:00Z' }];
  const h = buildHistory([...all, ...more]);
  assert.equal(h.nights.length, 30);
  assert.equal(h.nights.at(-1).date, '2026-12-02T08:30:00Z');
  assert.equal(h.nights[0].date, '2026-11-04T08:30:00Z');
  assert.equal(h.total, 30);
});

test('durationSeconds is whole seconds, or null', () => {
  const h = buildHistory([
    rep(1, 'PASS', { started: '2026-11-01T08:00:00Z', finished: '2026-11-01T08:01:30Z' }),
    rep(2, 'PASS'),
    rep(3, 'PASS', { started: 'junk', finished: '2026-11-03T08:00:00Z' }),
    rep(4, 'PASS', { started: '2026-11-04T09:00:00Z', finished: '2026-11-04T08:00:00Z' }),
  ]);
  assert.deepEqual(h.nights.map((n) => n.durationSeconds), [90, null, null, null]);
});

test('failure output is cut to 4000 characters', () => {
  const h = buildHistory([rep(1, 'FAIL', { failures: [{ item: 'B', output: 'x'.repeat(9000) }] })]);
  assert.equal(h.nights[0].failures[0].output.length, 4000);
});

test('reports without a usable date or verdict are skipped, repeats collapse', () => {
  const h = buildHistory([rep(1), rep(1), { verdict: 'PASS' }, { date: 'x', verdict: 'MAYBE' }]);
  assert.equal(h.nights.length, 1);
});

test('readHistory merges history files and latest-report.json', () => {
  const dir = tmpData();
  fs.mkdirSync(path.join(dir, 'history'));
  fs.writeFileSync(path.join(dir, 'history', 'a.json'), JSON.stringify(rep(1)));
  fs.writeFileSync(path.join(dir, 'history', 'b.json'), JSON.stringify(rep(2, 'FAIL')));
  fs.writeFileSync(path.join(dir, 'history', 'broken.json'), '{ nope');
  fs.writeFileSync(path.join(dir, 'history', 'note.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'latest-report.json'), JSON.stringify(rep(3)));
  const h = readHistory(dir);
  assert.deepEqual(h.nights.map((n) => n.verdict), ['PASS', 'FAIL', 'PASS']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('latest-report.json already in history is not counted twice', () => {
  const dir = tmpData();
  fs.mkdirSync(path.join(dir, 'history'));
  fs.writeFileSync(path.join(dir, 'history', 'a.json'), JSON.stringify(rep(1)));
  fs.writeFileSync(path.join(dir, 'latest-report.json'), JSON.stringify(rep(1)));
  assert.equal(readHistory(dir).total, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a v0.1.0 report (no schema, started, finished) is accepted', () => {
  const dir = tmpData();
  fs.writeFileSync(path.join(dir, 'latest-report.json'), JSON.stringify({
    date: '2026-11-26T08:20:00Z', commit: 'abc', verdict: 'PASS', tasks: [{ id: 'A', title: 'Get the code', status: 'ok', summary: 's' }], failures: [],
  }));
  const h = readHistory(dir);
  assert.equal(h.total, 1);
  assert.equal(h.nights[0].durationSeconds, null);
  assert.equal(h.nights[0].tasks.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a missing data folder gives no nights', () => {
  assert.equal(readHistory('/nonexistent-gs-dir').total, 0);
});

const mem = { source: 'proc-meminfo', thresholdMB: 2048, beforeMB: 3000, afterMB: 2500, waitedSeconds: 0, timedOut: false, error: null };

test('a v0.2.1 report carries its memory object', () => {
  const h = buildHistory([rep(1, 'PASS', { memory: mem })]);
  assert.deepEqual(h.nights[0].memory, mem);
});

test('a v0.2.0 report without memory gives null', () => {
  const h = buildHistory([rep(1)]);
  assert.equal(h.nights[0].memory, null);
});

test('a memory block with a bad shape gives null', () => {
  const h = buildHistory([
    rep(1, 'PASS', { memory: { ...mem, timedOut: 'yes' } }),
    rep(2, 'PASS', { memory: 'lots' }),
    rep(3, 'PASS', { memory: { ...mem, source: 'guess' } }),
  ]);
  assert.deepEqual(h.nights.map((n) => n.memory), [null, null, null]);
});
