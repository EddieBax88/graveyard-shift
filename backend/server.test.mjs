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

function sign(method, target, tsSeconds, key = secret) {
  const bodyHash = crypto.createHash('sha256').update('').digest('hex');
  const mac = crypto.createHmac('sha256', key).update(`${tsSeconds}:${method}:${target}:${bodyHash}`).digest('hex');
  return `${tsSeconds}:${mac}`;
}

function call(method, target, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end();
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
