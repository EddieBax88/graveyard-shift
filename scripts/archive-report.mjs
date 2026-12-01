// Validates latest-report.json and archives a copy into history/.
// Only node: built-in modules. Usage: node archive-report.mjs --data <path>
// Writes only inside <data>/history/.

import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

const KEEP = 30;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const TASK_IDS = ['A', 'B', 'C', 'D', 'E'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Returns a list of problems with a memory block. An empty list means it is valid.
export function validateMemory(m) {
  if (!isObj(m)) return ['memory is not an object'];
  const bad = [];
  if (m.source !== 'proc-meminfo' && m.source !== 'os-freemem') bad.push('memory.source is not valid');
  if (!isNum(m.thresholdMB)) bad.push('memory.thresholdMB must be a number');
  for (const k of ['beforeMB', 'afterMB']) {
    if (!(m[k] === null || isNum(m[k]))) bad.push(`memory.${k} must be a number or null`);
  }
  if (!isNum(m.waitedSeconds)) bad.push('memory.waitedSeconds must be a number');
  if (typeof m.timedOut !== 'boolean') bad.push('memory.timedOut must be a boolean');
  if (!(m.error === null || typeof m.error === 'string')) bad.push('memory.error must be a string or null');
  return bad;
}

// Returns a list of problems. An empty list means the report is valid.
export function validateReport(r) {
  const bad = [];
  if (!isObj(r)) return ['report is not an object'];
  if (r.schema !== 2) bad.push('schema must be 2');
  for (const k of ['date', 'started', 'finished']) {
    if (typeof r[k] !== 'string' || !ISO.test(r[k])) bad.push(`${k} must be an ISO UTC time`);
  }
  if (r.commit !== null && !(typeof r.commit === 'string' && /^[0-9a-f]{40}$/.test(r.commit))) {
    bad.push('commit must be a full sha or null');
  }
  if (r.verdict !== 'PASS' && r.verdict !== 'FAIL') bad.push('verdict must be PASS or FAIL');
  if (!Array.isArray(r.tasks) || r.tasks.length === 0) {
    bad.push('tasks must be a non-empty list');
  } else {
    r.tasks.forEach((t, i) => {
      if (!isObj(t) || !TASK_IDS.includes(t.id) || typeof t.title !== 'string' ||
          (t.status !== 'ok' && t.status !== 'failed') || typeof t.summary !== 'string') {
        bad.push(`tasks[${i}] is not valid`);
      }
    });
  }
  if (!Array.isArray(r.sites) || r.sites.some((s) => !isObj(s) || typeof s.url !== 'string' ||
      !(s.status === null || isNum(s.status)) || !(s.ms === null || isNum(s.ms)))) {
    bad.push('sites is not valid');
  }
  const g = r.copyGuard;
  if (!isObj(g) || !isNum(g.entries) || !isNum(g.files) || !Array.isArray(g.hits) ||
      g.hits.some((h) => !isObj(h) || typeof h.site !== 'string' || typeof h.file !== 'string' ||
        typeof h.entry !== 'string' || !isNum(h.count))) {
    bad.push('copyGuard is not valid');
  }
  if (!Array.isArray(r.failures) || r.failures.some((f) => !isObj(f) || typeof f.item !== 'string' || typeof f.output !== 'string')) {
    bad.push('failures is not valid');
  }
  if (r.memory !== undefined) bad.push(...validateMemory(r.memory));
  return bad;
}

export function expectedVerdict(tasks) {
  return tasks.length > 0 && tasks.every((t) => t.status === 'ok') ? 'PASS' : 'FAIL';
}

// Returns { ok, message }.
export function archive(dataDir) {
  let report;
  try {
    report = JSON.parse(fs.readFileSync(path.join(dataDir, 'latest-report.json'), 'utf8'));
  } catch (err) {
    return { ok: false, message: `ARCHIVE: cannot read latest-report.json (${err.code || 'invalid JSON'})` };
  }
  const bad = validateReport(report);
  if (bad.length > 0) return { ok: false, message: `ARCHIVE: invalid report: ${bad.join('; ')}` };
  if (expectedVerdict(report.tasks) !== report.verdict) {
    return { ok: false, message: 'ARCHIVE: verdict does not match tasks' };
  }
  let guard = null;
  try {
    guard = JSON.parse(fs.readFileSync(path.join(dataDir, 'mem-guard.json'), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') return { ok: false, message: 'ARCHIVE: memory does not match mem-guard.json' };
  }
  if (guard !== null && !isDeepStrictEqual(report.memory, guard)) {
    return { ok: false, message: 'ARCHIVE: memory does not match mem-guard.json' };
  }
  const historyDir = path.join(dataDir, 'history');
  fs.mkdirSync(historyDir, { recursive: true });
  const stamp = report.date.replace(/[:-]/g, '');
  fs.writeFileSync(path.join(historyDir, `${stamp}.json`), JSON.stringify(report, null, 2) + '\n');
  const files = fs.readdirSync(historyDir).filter((f) => /^[0-9TZ.]+\.json$/.test(f)).sort();
  for (const old of files.slice(0, Math.max(0, files.length - KEEP))) {
    fs.unlinkSync(path.join(historyDir, old));
  }
  return { ok: true, message: `ARCHIVE: OK kept=${Math.min(files.length, KEEP)}` };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const i = process.argv.indexOf('--data');
  const dataDir = i > 0 ? process.argv[i + 1] : undefined;
  if (!dataDir) {
    console.log('ARCHIVE: --data <path> is required');
    process.exit(2);
  }
  const result = archive(path.resolve(dataDir));
  console.log(result.message);
  process.exit(result.ok ? 0 : 1);
}
