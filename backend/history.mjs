// Night log: merges history/*.json with latest-report.json. Read-only.
// Only node: built-in modules.

import fs from 'node:fs';
import path from 'node:path';
import { validateMemory } from '../scripts/archive-report.mjs';

export const MAX_NIGHTS = 30;
const MAX_OUTPUT = 4000;

function readJson(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function usable(r) {
  return r && typeof r.date === 'string' && r.date.length > 0 && (r.verdict === 'PASS' || r.verdict === 'FAIL');
}

function seconds(started, finished) {
  const a = Date.parse(started);
  const b = Date.parse(finished);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.floor((b - a) / 1000);
}

export function summarize(r) {
  const failures = Array.isArray(r.failures)
    ? r.failures
        .filter((f) => f && typeof f === 'object')
        .map((f) => ({ item: String(f.item ?? ''), output: String(f.output ?? '').slice(0, MAX_OUTPUT) }))
    : [];
  return {
    date: r.date,
    verdict: r.verdict,
    commit: typeof r.commit === 'string' ? r.commit : null,
    durationSeconds: seconds(r.started, r.finished),
    tasks: Array.isArray(r.tasks) ? r.tasks : [],
    memory: validateMemory(r.memory).length === 0 ? r.memory : null,
    failures,
  };
}

// Pure: reports in any order, newest 30 returned oldest first.
export function buildHistory(reports) {
  const byDate = new Map();
  for (const r of reports) if (usable(r) && !byDate.has(r.date)) byDate.set(r.date, r);
  const sorted = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const nights = sorted.slice(-MAX_NIGHTS).map(summarize);
  let streak = { verdict: null, count: 0 };
  if (nights.length > 0) {
    const verdict = nights[nights.length - 1].verdict;
    let count = 0;
    for (let i = nights.length - 1; i >= 0 && nights[i].verdict === verdict; i--) count++;
    streak = { verdict, count };
  }
  return { nights, streak, total: nights.length };
}

export function readHistory(dataDir) {
  const reports = [];
  const dir = path.join(dataDir, 'history');
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    names = [];
  }
  for (const name of names) {
    const r = readJson(path.join(dir, name));
    if (r) reports.push(r);
  }
  const latest = readJson(path.join(dataDir, 'latest-report.json'));
  if (latest) reports.push(latest);
  return buildHistory(reports);
}
