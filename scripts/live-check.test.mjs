// Tests for scripts/live-check.mjs. Only node: built-in modules.
// Uses local servers and a fake extractor with made-up entries.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'live-check.mjs');
let tmp;
let server;
let base;
let routes = {};

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-live-'));
  fs.writeFileSync(path.join(tmp, 'extractor.mjs'),
    "export async function readBannedEntries() { return { ok: true, entries: ['Zombie Wiring', 'ghost cable'] }; }\n");
  fs.writeFileSync(path.join(tmp, 'empty.mjs'), 'export async function readBannedEntries() { return { ok: true, entries: [] }; }\n');
  fs.writeFileSync(path.join(tmp, 'throws.mjs'), "export async function readBannedEntries() { throw new Error('extractor blew up'); }\n");
  fs.writeFileSync(path.join(tmp, 'steering.md'), 'x\n');
  server = http.createServer((req, res) => {
    const r = routes[req.url];
    if (!r) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(r.status || 200, { 'Content-Type': r.type || 'text/html' });
    res.end(r.body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function page(extra = '') {
  return `<html><head><script src="/assets/app.js"></script><link href="/assets/app.css" rel="stylesheet">${extra}</head><body>hello</body></html>`;
}

function setRoutes(over = {}) {
  routes = {
    '/': { body: page() },
    '/assets/app.js': { body: 'console.log("clean");', type: 'text/javascript' },
    '/assets/app.css': { body: 'body{color:red}', type: 'text/css' },
    ...over,
  };
}

function run(extractor = 'extractor.mjs', sites = base) {
  return new Promise((resolve) => {
    const out = path.join(tmp, `out-${Math.random().toString(16).slice(2)}.json`);
    const child = spawn(process.execPath, [script, '--repo', tmp, '--out', out, '--sites', sites,
      '--extractor', path.join(tmp, extractor), '--steering', path.join(tmp, 'steering.md')]);
    let stdout = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.on('exit', (code) => {
      const json = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
      resolve({ code, stdout, json, last: stdout.trim().split('\n').pop() });
    });
  });
}

test('a clean site passes', async () => {
  setRoutes();
  const r = await run();
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.last, 'LIVE CHECK: PASS sites=1 files=3 entries=2 hits=0');
  assert.equal(r.json.sites[0].status, 200);
  assert.equal(typeof r.json.sites[0].ms, 'number');
  assert.deepEqual(r.json.sites[0].files.map((f) => f.path), ['/', '/assets/app.js', '/assets/app.css']);
  assert.deepEqual(r.json.errors, []);
});

test('a planted hit in JS is found, ignoring case', async () => {
  setRoutes({ '/assets/app.js': { body: 'var a="a ZOMBIE wiring b zombie wiring";', type: 'text/javascript' } });
  const r = await run();
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.hits, [{ site: base, file: '/assets/app.js', entry: 'Zombie Wiring', count: 2 }]);
  assert.match(r.last, /^LIVE CHECK: FAIL .* hits=1$/);
  assert.equal(r.last.toLowerCase().includes('zombie'), false);
});

test('a planted hit in CSS is found, ignoring case', async () => {
  setRoutes({ '/assets/app.css': { body: '/* Ghost Cable */ a{}', type: 'text/css' } });
  const r = await run();
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.hits, [{ site: base, file: '/assets/app.css', entry: 'ghost cable', count: 1 }]);
});

test('a planted hit in the HTML is found', async () => {
  setRoutes({ '/': { body: page('<p>zombie wiring</p>') } });
  const r = await run();
  assert.equal(r.code, 1);
  assert.equal(r.json.hits[0].file, '/');
});

test('a cross-origin asset is ignored', async () => {
  setRoutes({ '/': { body: page('<script src="http://localhost:1/assets/other.js"></script>') } });
  const r = await run();
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.sites[0].files.length, 3);
});

test('a site answering 500 fails', async () => {
  setRoutes({ '/': { status: 500, body: 'oops' } });
  const r = await run();
  assert.equal(r.code, 1);
  assert.equal(r.json.sites[0].status, 500);
  assert.match(r.last, /^LIVE CHECK: FAIL sites=1 files=0/);
});

test('an empty entry list fails', async () => {
  setRoutes();
  const r = await run('empty.mjs');
  assert.equal(r.code, 1);
  assert.equal(r.json.entries, 0);
  assert.match(r.json.errors.join('\n'), /no entries/);
  assert.match(r.last, /^LIVE CHECK: FAIL/);
});

test('an extractor that throws fails with its message', async () => {
  setRoutes();
  const r = await run('throws.mjs');
  assert.equal(r.code, 1);
  assert.match(r.json.errors.join('\n'), /extractor blew up/);
  assert.equal(r.json.errors.length >= 2, true);
});

test('missing arguments exit 2', async () => {
  const code = await new Promise((resolve) => spawn(process.execPath, [script]).on('exit', resolve));
  assert.equal(code, 2);
});
