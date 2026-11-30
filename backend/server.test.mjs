// Tests for backend/server.mjs. Only node: built-in modules.
// The server runs as a child process, the way the gateway runs it. The port,
// data folder and secret are made fresh for each run. The env names are the
// ones the gateway uses (PORT, KIROCREW_PROXY_SECRET); KIROCREW_APP_DATA_DIR
// is the data-folder override the server reads, used here as a test hook.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const serverFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs');
const secret = crypto.randomBytes(24).toString('hex');
let tmpDir;
let port;
let child;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port: p } = s.address();
      s.close(() => resolve(p));
    });
  });
}

function sign(method, target, tsSeconds, key = secret, body = '') {
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const mac = crypto.createHmac('sha256', key).update(`${tsSeconds}:${method}:${target}:${bodyHash}`).digest('hex');
  return `${tsSeconds}:${mac}`;
}

function call(method, target, headers = {}, body, onPort = () => port) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: onPort(), method, path: target, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

const now = () => Math.floor(Date.now() / 1000);
const goodHeader = (target) => ({ 'X-KiroCrew-Proxy': sign('GET', target, now()) });

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'graveyard-shift-test-'));
  port = await freePort();
  child = spawn(process.execPath, [serverFile], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      KIROCREW_PROXY_SECRET: secret,
      KIROCREW_APP_DATA_DIR: tmpDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 10000);
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`server exited early with code ${code}`)));
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('listening')) {
        clearTimeout(timer);
        child.removeAllListeners('exit');
        resolve();
      }
    });
  });
});

after(async () => {
  if (child) {
    await new Promise((resolve) => {
      child.once('exit', resolve);
      child.kill();
    });
  }
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('/health is 200 without a signature', async () => {
  const r = await call('GET', '/health');
  assert.equal(r.status, 200);
});

test('/api/report with a good signature and no report file says no-report', async () => {
  const r = await call('GET', '/api/report', goodHeader('/api/report'));
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body), { status: 'no-report' });
});

test('/api/report with a good signature and a report file gives that JSON', async () => {
  const report = { date: '2026-01-01T09:00:00Z', commit: 'abc123', verdict: 'PASS', tasks: [], failures: [] };
  fs.writeFileSync(path.join(tmpDir, 'latest-report.json'), JSON.stringify(report));
  const r = await call('GET', '/api/report', goodHeader('/api/report'));
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body), report);
});

test('/report (the direct path) also checks the signature and answers', async () => {
  const ok = await call('GET', '/report', goodHeader('/report'));
  assert.equal(ok.status, 200);
  const bad = await call('GET', '/report');
  assert.equal(bad.status, 401);
});

test('a request with no signature gets 401', async () => {
  const r = await call('GET', '/api/report');
  assert.equal(r.status, 401);
});

test('a request with a wrong signature gets 401', async () => {
  const wrong = { 'X-KiroCrew-Proxy': sign('GET', '/api/report', now(), 'not-the-secret') };
  const r = await call('GET', '/api/report', wrong);
  assert.equal(r.status, 401);
});

test('a request signed for another path gets 401', async () => {
  const r = await call('GET', '/api/report', goodHeader('/api/other'));
  assert.equal(r.status, 401);
});

test('a request with a timestamp 5 minutes old gets 401', async () => {
  const old = { 'X-KiroCrew-Proxy': sign('GET', '/api/report', now() - 300) };
  const r = await call('GET', '/api/report', old);
  assert.equal(r.status, 401);
});

test('a POST gets 405', async () => {
  const r = await call('POST', '/api/report', goodHeader('/api/report'));
  assert.equal(r.status, 405);
});

test('an unknown path gets 404', async () => {
  const r = await call('GET', '/nope');
  assert.equal(r.status, 404);
});

// ---- v0.2.0 routes ----

const postHeaders = (target, body, key = secret) => ({
  'X-KiroCrew-Proxy': sign('POST', target, now(), key, body),
  'Content-Type': 'application/json',
});

test('/api/history and /api/alarm answer 401 on a bad or missing signature', async () => {
  for (const target of ['/api/history', '/api/alarm']) {
    assert.equal((await call('GET', target)).status, 401);
    const wrong = { 'X-KiroCrew-Proxy': sign('GET', target, now(), 'not-the-secret') };
    assert.equal((await call('GET', target, wrong)).status, 401);
    assert.equal((await call('GET', target, goodHeader('/api/other'))).status, 401);
  }
});

test('/api/history gives the nights, oldest first, and the streak', async () => {
  const mk = (day, verdict) => ({ date: `2026-11-${day}T08:00:00Z`, verdict, commit: null, tasks: [], failures: [] });
  fs.mkdirSync(path.join(tmpDir, 'history'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'history', 'one.json'), JSON.stringify(mk('20', 'FAIL')));
  fs.writeFileSync(path.join(tmpDir, 'latest-report.json'), JSON.stringify(mk('21', 'PASS')));
  const r = await call('GET', '/api/history', goodHeader('/api/history'));
  assert.equal(r.status, 200);
  const body = JSON.parse(r.body);
  assert.deepEqual(body.nights.map((n) => n.verdict), ['FAIL', 'PASS']);
  assert.deepEqual(body.streak, { verdict: 'PASS', count: 1 });
  assert.equal(body.total, 2);
});

test('/api/alarm with no gateway origin says not armed', async () => {
  const r = await call('GET', '/api/alarm', goodHeader('/api/alarm'));
  assert.equal(r.status, 200);
  const body = JSON.parse(r.body);
  assert.equal(body.armed, false);
  assert.equal(body.reason, 'no gateway origin');
  assert.equal(body.channel, 'night-alarm');
  assert.equal(body.last, null);
});

test('POST /api/test-alarm: a bad signature gets 401', async () => {
  const body = '{}';
  assert.equal((await call('POST', '/api/test-alarm', {}, body)).status, 401);
  const wrong = postHeaders('/api/test-alarm', body, 'not-the-secret');
  assert.equal((await call('POST', '/api/test-alarm', wrong, body)).status, 401);
});

test('POST signature hashes the exact body bytes', async () => {
  // Signed over an empty body but sent with a body: refused.
  const emptyHash = postHeaders('/api/test-alarm', '');
  assert.equal((await call('POST', '/api/test-alarm', emptyHash, '{}')).status, 401);
  // Signed over a different body: refused.
  const other = postHeaders('/api/test-alarm', '{ }');
  assert.equal((await call('POST', '/api/test-alarm', other, '{}')).status, 401);
  // Signed over the exact bytes: accepted, and not armed here so nothing is pushed.
  const good = postHeaders('/api/test-alarm', '{}');
  const r = await call('POST', '/api/test-alarm', good, '{}');
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body), { ok: false, error: 'no gateway origin' });
});

test('/api/test-alarm: GET gets 405, a large body 413, a non-JSON body 400', async () => {
  assert.equal((await call('GET', '/api/test-alarm', goodHeader('/api/test-alarm'))).status, 405);
  const big = JSON.stringify({ pad: 'x'.repeat(2000) });
  assert.equal((await call('POST', '/api/test-alarm', postHeaders('/api/test-alarm', big), big)).status, 413);
  const junk = 'not json';
  assert.equal((await call('POST', '/api/test-alarm', postHeaders('/api/test-alarm', junk), junk)).status, 400);
});

test('/api/history POST gets 405', async () => {
  assert.equal((await call('POST', '/api/history', postHeaders('/api/history', ''))).status, 405);
});

test('an armed backend sends a test alarm through the gateway and limits repeats', async () => {
  const seen = [];
  const gateway = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      seen.push({ url: req.url, body: data });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(req.url.endsWith('/token') ? JSON.stringify({ token: 'tok' }) : '{}');
    });
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${gateway.address().port}`;
  const proof = crypto.createHmac('sha256', secret).update(origin).digest('hex');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'graveyard-shift-armed-'));
  const armedPort = await freePort();
  const kid = spawn(process.execPath, [serverFile], {
    env: {
      PATH: process.env.PATH, PORT: String(armedPort), KIROCREW_PROXY_SECRET: secret, KIROCREW_APP_DATA_DIR: dir,
      KIROCREW_GATEWAY_ORIGIN: origin, KIROCREW_GATEWAY_ORIGIN_PROOF: proof,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('armed server did not start')), 10000);
      kid.stdout.on('data', (c) => { if (String(c).includes('listening')) { clearTimeout(timer); resolve(); } });
    });
    const at = () => armedPort;
    const a = await call('GET', '/api/alarm', goodHeader('/api/alarm'), undefined, at);
    assert.equal(JSON.parse(a.body).armed, true);
    const first = await call('POST', '/api/test-alarm', postHeaders('/api/test-alarm', '{}'), '{}', at);
    assert.deepEqual(JSON.parse(first.body), { ok: true, error: null });
    const pushes = seen.filter((s) => s.url === '/api/notifications/push');
    assert.equal(pushes.length, 1);
    assert.equal(JSON.parse(pushes[0].body).title, 'Graveyard Shift: test alarm');
    const second = await call('POST', '/api/test-alarm', postHeaders('/api/test-alarm', '{}'), '{}', at);
    assert.equal(second.status, 429);
    assert.deepEqual(JSON.parse(second.body), { error: 'wait a minute between test alarms' });
    const after = await call('GET', '/api/alarm', goodHeader('/api/alarm'), undefined, at);
    assert.equal(JSON.parse(after.body).last.kind, 'test');
  } finally {
    await new Promise((resolve) => { kid.once('exit', resolve); kid.kill(); });
    gateway.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
