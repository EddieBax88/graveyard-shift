// The 3 AM alarm. Only node: built-in modules.
//
// Watches latest-report.json. A new FAIL, or a PASS right after a FAIL, is
// pushed through the Kiro Crew notification bus on channel "night-alarm".
// The only file this module writes is alarm-state.json in the data folder.
// It never runs a command and never takes a path from a request. HTTP calls go
// only to the gateway origin that passed the proof check and is loopback.
// The secret, the token and the cookie are never logged or returned.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CHANNEL = 'night-alarm';
export const STATE_FILE = 'alarm-state.json';
const REPORT_FILE = 'latest-report.json';
const MAX_TRIES = 3;
const MAX_DONE = 100;
const REQUEST_TIMEOUT_MS = 10000;

export const REASONS = {
  secret: 'no app secret',
  origin: 'no gateway origin',
  loopback: 'origin is not loopback',
  proof: 'origin proof does not match',
};

function sameText(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// { armed: true, origin } or { armed: false, reason }.
export function armedStatus(env) {
  const secret = env.KIROCREW_PROXY_SECRET || '';
  const origin = env.KIROCREW_GATEWAY_ORIGIN || '';
  const proof = env.KIROCREW_GATEWAY_ORIGIN_PROOF || '';
  if (!secret) return { armed: false, reason: REASONS.secret };
  if (!origin) return { armed: false, reason: REASONS.origin };
  let url;
  try {
    url = new URL(origin);
  } catch {
    return { armed: false, reason: REASONS.loopback };
  }
  if (url.protocol !== 'http:' || (url.hostname !== '127.0.0.1' && url.hostname !== '[::1]')) {
    return { armed: false, reason: REASONS.loopback };
  }
  const expected = crypto.createHmac('sha256', secret).update(origin).digest('hex');
  if (!proof || !sameText(expected, proof.toLowerCase())) return { armed: false, reason: REASONS.proof };
  return { armed: true, origin };
}

// Pure. state: { lastDate, lastVerdict }. report: { date, verdict }.
export function decide(state, report) {
  if (!report || !report.date) return 'none';
  if (state && report.date === state.lastDate) return 'none';
  if (report.verdict === 'FAIL') return 'fail';
  if (report.verdict === 'PASS' && state && state.lastVerdict === 'FAIL') return 'recovered';
  return 'none';
}

export function buildPush(kind, report) {
  if (kind === 'fail') {
    const failed = (Array.isArray(report.tasks) ? report.tasks : [])
      .filter((t) => t && t.status === 'failed')
      .map((t) => String(t.title || t.id || 'task'));
    return {
      channel: CHANNEL,
      priority: 'critical',
      url: '/apps/graveyard-shift',
      title: 'Graveyard Shift: FAIL',
      body: `Night round ${report.date} failed: ${failed.length ? failed.join(', ') : 'no task detail'}. Open Graveyard Shift for the exact output.`,
    };
  }
  if (kind === 'recovered') {
    return {
      channel: CHANNEL,
      priority: 'passive',
      url: '/apps/graveyard-shift',
      title: 'Graveyard Shift: back to PASS',
      body: `Night round ${report.date} passed after a failed round.`,
    };
  }
  return {
    channel: CHANNEL,
    priority: 'default',
    url: '/apps/graveyard-shift',
    title: 'Graveyard Shift: test alarm',
    body: 'This is a test from the Graveyard Shift page. No round failed.',
  };
}

// One HTTP call with node:http. No Origin header is ever set.
function request(origin, method, urlPath, headers, bodyText) {
  const u = new URL(origin);
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    if (bodyText !== undefined) h['Content-Length'] = Buffer.byteLength(bodyText);
    else h['Content-Length'] = 0;
    const req = http.request({
      hostname: u.hostname.replace(/^\[|\]$/g, ''),
      port: u.port || 80,
      method,
      path: urlPath,
      headers: h,
      timeout: REQUEST_TIMEOUT_MS,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (data.length < 65536) data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('timeout', () => req.destroy(new Error('gateway call timed out')));
    req.on('error', (e) => reject(new Error(`gateway call failed: ${e.code || e.message}`)));
    req.end(bodyText);
  });
}

export function createAlarm(options) {
  const dataDir = options.dataDir;
  const env = options.env || {};
  const intervalMs = options.intervalMs ?? 30000;
  const retryMs = options.retryMs ?? 60000;
  const testGapMs = options.testGapMs ?? 60000;
  const now = options.now || (() => Date.now());
  const appName = env.KIROCREW_APP_NAME || 'graveyard-shift';
  const reportPath = path.join(dataDir, REPORT_FILE);
  const statePath = path.join(dataDir, STATE_FILE);

  let state = loadState();
  let token = null;
  let lastTestAt = null;
  let queue = Promise.resolve();
  let started = false;
  let retryTimer = null;

  function loadState() {
    const empty = { lastDate: null, lastVerdict: null, last: null, attempts: {}, done: [] };
    try {
      const v = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (!v || typeof v !== 'object') return empty;
      return {
        lastDate: typeof v.lastDate === 'string' ? v.lastDate : null,
        lastVerdict: v.lastVerdict === 'PASS' || v.lastVerdict === 'FAIL' ? v.lastVerdict : null,
        last: v.last && typeof v.last === 'object' ? v.last : null,
        attempts: v.attempts && typeof v.attempts === 'object' ? v.attempts : {},
        done: Array.isArray(v.done) ? v.done.filter((d) => typeof d === 'string') : [],
      };
    } catch {
      return empty;
    }
  }

  function saveState() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
    } catch (err) {
      console.error(`[graveyard-shift] could not save alarm state (${err.code || 'error'})`);
    }
  }

  async function exchangeToken(origin) {
    const r = await request(origin, 'POST', `/api/apps/${encodeURIComponent(appName)}/token`, { 'X-App-Secret': env.KIROCREW_PROXY_SECRET });
    if (r.status !== 200) throw new Error(`token exchange answered ${r.status}`);
    let t;
    try { t = JSON.parse(r.body).token; } catch { t = null; }
    if (typeof t !== 'string' || !t) throw new Error('token exchange gave no token');
    token = t;
  }

  async function sendPush(origin, payload) {
    const port = new URL(origin).port || '80';
    const text = JSON.stringify(payload);
    const post = () => request(origin, 'POST', '/api/notifications/push', {
      'Content-Type': 'application/json',
      Cookie: `mc_token_${port}=${token}`,
    }, text);
    if (!token) await exchangeToken(origin);
    let r = await post();
    if (r.status === 401 || r.status === 403) {
      token = null;
      await exchangeToken(origin);
      r = await post();
    }
    if (r.status < 200 || r.status > 299) throw new Error(`push answered ${r.status}`);
  }

  // Returns { ok, error }.
  async function push(payload) {
    const a = armedStatus(env);
    if (!a.armed) return { ok: false, error: a.reason };
    try {
      await sendPush(a.origin, payload);
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }

  function readReport() {
    try {
      const r = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      if (r && typeof r.date === 'string' && (r.verdict === 'PASS' || r.verdict === 'FAIL')) return r;
    } catch { /* no report yet, or not valid */ }
    return null;
  }

  function settle(report) {
    state.lastDate = report.date;
    state.lastVerdict = report.verdict;
    if (!state.done.includes(report.date)) state.done.push(report.date);
    state.done = state.done.slice(-MAX_DONE);
    delete state.attempts[report.date];
  }

  async function processReport() {
    const report = readReport();
    if (!report) return;
    if (state.done.includes(report.date)) return;
    const kind = decide(state, report);
    if (kind === 'none') {
      settle(report);
      saveState();
      return;
    }
    const slot = state.attempts[report.date] || { count: 0, nextAt: 0 };
    if (now() < slot.nextAt) {
      // Back after a restart inside the retry window: wait out the rest of it.
      scheduleRetry(slot.nextAt - now());
      return;
    }
    const result = await push(buildPush(kind, report));
    slot.count += 1;
    state.last = { date: report.date, kind, ok: result.ok, error: result.error, at: new Date(now()).toISOString() };
    if (result.ok || slot.count >= MAX_TRIES) {
      settle(report);
      // A FAIL that was never delivered must not produce a recovery note later.
      if (!result.ok && kind === 'fail') state.lastVerdict = null;
    } else {
      slot.nextAt = now() + retryMs;
      state.attempts[report.date] = slot;
      scheduleRetry();
    }
    saveState();
  }

  function scheduleRetry(delayMs = retryMs) {
    if (!started || retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = null; check(); }, Math.max(1, delayMs));
    retryTimer.unref();
  }

  // Serialized, so two checks never push the same date together.
  function check() {
    queue = queue.then(processReport).catch((err) => {
      console.error(`[graveyard-shift] alarm check failed (${err && err.code ? err.code : 'error'})`);
    });
    return queue;
  }

  async function runTest() {
    const t = now();
    if (lastTestAt !== null && t - lastTestAt < testGapMs) {
      return { status: 429, body: { error: 'wait a minute between test alarms' } };
    }
    const a = armedStatus(env);
    if (!a.armed) return { status: 200, body: { ok: false, error: a.reason } };
    lastTestAt = t;
    const result = await push(buildPush('test'));
    state.last = { date: new Date(t).toISOString(), kind: 'test', ok: result.ok, error: result.error, at: new Date(now()).toISOString() };
    saveState();
    return { status: 200, body: { ok: result.ok, error: result.error } };
  }

  function testAlarm() {
    const run = queue.then(runTest);
    queue = run.catch(() => {});
    return run;
  }

  function status() {
    const a = armedStatus(env);
    return { armed: a.armed, reason: a.armed ? null : a.reason, channel: CHANNEL, last: state.last };
  }

  function start() {
    if (started) return;
    started = true;
    check();
    fs.watchFile(reportPath, { interval: intervalMs, persistent: false }, () => { check(); });
  }

  function stop() {
    started = false;
    fs.unwatchFile(reportPath);
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  }

  return { start, stop, check, status, testAlarm };
}
