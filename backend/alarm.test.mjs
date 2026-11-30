// Tests for backend/alarm.mjs. Only node: built-in modules.
// A fake gateway made with node:http stands in for Kiro Crew.
//
// The property test uses a seeded generator. Set GS_PBT_SEED to replay a seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { armedStatus, decide, createAlarm } from './alarm.mjs';

const SECRET = 'test-secret-value';

function proofFor(origin, secret = SECRET) {
  return crypto.createHmac('sha256', secret).update(origin).digest('hex');
}

// Fake gateway. pushStatuses is a list used in order; after it runs out, 200.
async function startGateway(pushStatuses = []) {
  const seen = { tokens: [], pushes: [] };
  let issued = 0;
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const record = { url: req.url, method: req.method, headers: req.headers, body: data };
      if (/^\/api\/apps\/[^/]+\/token$/.test(req.url)) {
        seen.tokens.push(record);
        issued += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ token: `token-${issued}` }));
        return;
      }
      if (req.url === '/api/notifications/push') {
        seen.pushes.push(record);
        const status = pushStatuses.length ? pushStatuses.shift() : 200;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  return {
    seen, port, origin,
    env: { KIROCREW_PROXY_SECRET: SECRET, KIROCREW_GATEWAY_ORIGIN: origin, KIROCREW_GATEWAY_ORIGIN_PROOF: proofFor(origin), KIROCREW_APP_NAME: 'graveyard-shift' },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gs-alarm-'));
}

function writeReport(dir, date, verdict, tasks) {
  const t = tasks || (verdict === 'FAIL'
    ? [{ id: 'B', title: 'Full verify', status: 'failed', summary: 's' }, { id: 'D', title: 'Live sites', status: 'failed', summary: 's' }]
    : [{ id: 'A', title: 'Get the code', status: 'ok', summary: 's' }]);
  fs.writeFileSync(path.join(dir, 'latest-report.json'), JSON.stringify({ date, verdict, tasks: t, failures: [] }));
}

const day = (n) => `2026-12-${String(n).padStart(2, '0')}T08:30:00Z`;

test('armedStatus: armed when secret, loopback origin and proof all hold', () => {
  const origin = 'http://127.0.0.1:5476';
  const a = armedStatus({ KIROCREW_PROXY_SECRET: SECRET, KIROCREW_GATEWAY_ORIGIN: origin, KIROCREW_GATEWAY_ORIGIN_PROOF: proofFor(origin) });
  assert.equal(a.armed, true);
  const v6 = 'http://[::1]:5476';
  assert.equal(armedStatus({ KIROCREW_PROXY_SECRET: SECRET, KIROCREW_GATEWAY_ORIGIN: v6, KIROCREW_GATEWAY_ORIGIN_PROOF: proofFor(v6) }).armed, true);
});

test('armedStatus: each not-armed reason', () => {
  const origin = 'http://127.0.0.1:5476';
  const good = { KIROCREW_PROXY_SECRET: SECRET, KIROCREW_GATEWAY_ORIGIN: origin, KIROCREW_GATEWAY_ORIGIN_PROOF: proofFor(origin) };
  assert.equal(armedStatus({ ...good, KIROCREW_PROXY_SECRET: '' }).reason, 'no app secret');
  assert.equal(armedStatus({ ...good, KIROCREW_GATEWAY_ORIGIN: '' }).reason, 'no gateway origin');
  const remote = 'http://192.168.1.9:5476';
  assert.equal(armedStatus({ ...good, KIROCREW_GATEWAY_ORIGIN: remote, KIROCREW_GATEWAY_ORIGIN_PROOF: proofFor(remote) }).reason, 'origin is not loopback');
  const named = 'http://localhost:5476';
  assert.equal(armedStatus({ ...good, KIROCREW_GATEWAY_ORIGIN: named, KIROCREW_GATEWAY_ORIGIN_PROOF: proofFor(named) }).reason, 'origin is not loopback');
  assert.equal(armedStatus({ ...good, KIROCREW_GATEWAY_ORIGIN_PROOF: proofFor(origin, 'other') }).reason, 'origin proof does not match');
  assert.equal(armedStatus({ ...good, KIROCREW_GATEWAY_ORIGIN_PROOF: '' }).reason, 'origin proof does not match');
  assert.equal(armedStatus({ ...good, KIROCREW_GATEWAY_ORIGIN_PROOF: 'abc' }).reason, 'origin proof does not match');
});

test('decide: the four rules', () => {
  const s = (lastDate, lastVerdict) => ({ lastDate, lastVerdict });
  assert.equal(decide(s('d1', 'PASS'), { date: 'd1', verdict: 'FAIL' }), 'none');
  assert.equal(decide(s('d1', 'FAIL'), { date: 'd1', verdict: 'PASS' }), 'none');
  assert.equal(decide(s(null, null), { date: 'd2', verdict: 'FAIL' }), 'fail');
  assert.equal(decide(s('d1', 'FAIL'), { date: 'd2', verdict: 'FAIL' }), 'fail');
  assert.equal(decide(s('d1', 'FAIL'), { date: 'd2', verdict: 'PASS' }), 'recovered');
  assert.equal(decide(s('d1', 'PASS'), { date: 'd2', verdict: 'PASS' }), 'none');
  assert.equal(decide(s(null, null), { date: 'd2', verdict: 'PASS' }), 'none');
});

test('a FAIL pushes through the gateway with the exact requests', async () => {
  const gw = await startGateway();
  const dir = tmp();
  try {
    const alarm = createAlarm({ dataDir: dir, env: gw.env });
    writeReport(dir, day(1), 'FAIL');
    await alarm.check();
    assert.equal(gw.seen.tokens.length, 1);
    const tok = gw.seen.tokens[0];
    assert.equal(tok.method, 'POST');
    assert.equal(tok.url, '/api/apps/graveyard-shift/token');
    assert.equal(tok.headers['x-app-secret'], SECRET);
    assert.equal(tok.headers.origin, undefined);
    assert.equal(gw.seen.pushes.length, 1);
    const p = gw.seen.pushes[0];
    assert.equal(p.headers.origin, undefined);
    assert.equal(p.headers.cookie, `mc_token_${gw.port}=token-1`);
    assert.equal(p.headers['content-type'], 'application/json');
    const body = JSON.parse(p.body);
    assert.deepEqual(body, {
      channel: 'night-alarm', priority: 'critical', url: '/apps/graveyard-shift',
      title: 'Graveyard Shift: FAIL',
      body: `Night round ${day(1)} failed: Full verify, Live sites. Open Graveyard Shift for the exact output.`,
    });
    assert.equal('key' in body, false);
    const st = alarm.status();
    assert.equal(st.last.kind, 'fail');
    assert.equal(st.last.ok, true);
    assert.equal(st.last.date, day(1));
  } finally {
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a PASS right after a FAIL pushes "recovered", a PASS after PASS pushes nothing', async () => {
  const gw = await startGateway();
  const dir = tmp();
  try {
    const alarm = createAlarm({ dataDir: dir, env: gw.env });
    writeReport(dir, day(1), 'PASS');
    await alarm.check();
    writeReport(dir, day(2), 'FAIL');
    await alarm.check();
    writeReport(dir, day(3), 'PASS');
    await alarm.check();
    writeReport(dir, day(4), 'PASS');
    await alarm.check();
    const bodies = gw.seen.pushes.map((p) => JSON.parse(p.body));
    assert.deepEqual(bodies.map((b) => b.priority), ['critical', 'passive']);
    assert.equal(bodies[1].title, 'Graveyard Shift: back to PASS');
    assert.equal(bodies[1].body, `Night round ${day(3)} passed after a failed round.`);
  } finally {
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the token is cached, and a 401 gets one new token and one retry', async () => {
  const gw = await startGateway([200, 401, 200]);
  const dir = tmp();
  try {
    const alarm = createAlarm({ dataDir: dir, env: gw.env });
    writeReport(dir, day(1), 'FAIL');
    await alarm.check();
    assert.equal(gw.seen.tokens.length, 1);
    writeReport(dir, day(2), 'FAIL');
    await alarm.check();
    assert.equal(gw.seen.tokens.length, 2);
    assert.equal(gw.seen.pushes.length, 3);
    assert.equal(gw.seen.pushes[1].headers.cookie, `mc_token_${gw.port}=token-1`);
    assert.equal(gw.seen.pushes[2].headers.cookie, `mc_token_${gw.port}=token-2`);
    assert.equal(alarm.status().last.ok, true);
  } finally {
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing push is tried three times, 60 s apart, then stops with the error recorded', async () => {
  const gw = await startGateway([500, 500, 500, 500, 500, 500]);
  const dir = tmp();
  let t = 1_800_000_000_000;
  try {
    const alarm = createAlarm({ dataDir: dir, env: gw.env, now: () => t });
    writeReport(dir, day(1), 'FAIL');
    await alarm.check();
    assert.equal(gw.seen.pushes.length, 1);
    t += 30_000;
    await alarm.check();
    assert.equal(gw.seen.pushes.length, 1, 'too early for a retry');
    t += 31_000;
    await alarm.check();
    assert.equal(gw.seen.pushes.length, 2);
    t += 61_000;
    await alarm.check();
    assert.equal(gw.seen.pushes.length, 3);
    t += 600_000;
    await alarm.check();
    await alarm.check();
    assert.equal(gw.seen.pushes.length, 3, 'stops after three tries');
    const st = alarm.status();
    assert.equal(st.last.ok, false);
    assert.match(st.last.error, /500/);
    // A restart does not start again for that date.
    const again = createAlarm({ dataDir: dir, env: gw.env, now: () => t });
    await again.check();
    assert.equal(gw.seen.pushes.length, 3);
  } finally {
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a restart inside the retry window still sends the retry', async () => {
  const gw = await startGateway([500]);
  const dir = tmp();
  let second;
  try {
    writeReport(dir, day(1), 'FAIL');
    await createAlarm({ dataDir: dir, env: gw.env }).check();
    assert.equal(gw.seen.pushes.length, 1);
    // New process, 150 ms before the saved retry time. Nothing else triggers a check.
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'alarm-state.json'), 'utf8'));
    const nextAt = saved.attempts[day(1)].nextAt;
    second = createAlarm({ dataDir: dir, env: gw.env, intervalMs: 3_600_000, now: () => nextAt - 150 + (Date.now() - base) });
    const base = Date.now();
    second.start();
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(gw.seen.pushes.length, 2, 'retry fired without a new report');
  } finally {
    if (second) second.stop();
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a FAIL that was never delivered gets no recovery note later', async () => {
  const gw = await startGateway([500, 500, 500]);
  const dir = tmp();
  let t = 1_800_000_000_000;
  try {
    const alarm = createAlarm({ dataDir: dir, env: gw.env, now: () => t });
    writeReport(dir, day(1), 'FAIL');
    for (let i = 0; i < 3; i++) { await alarm.check(); t += 61_000; }
    assert.equal(gw.seen.pushes.length, 3);
    writeReport(dir, day(2), 'PASS');
    await alarm.check();
    assert.equal(gw.seen.pushes.length, 3);
  } finally {
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('when not armed, three tries are used up and the reason is recorded', async () => {
  const dir = tmp();
  let t = 1_800_000_000_000;
  try {
    const alarm = createAlarm({ dataDir: dir, env: { KIROCREW_PROXY_SECRET: SECRET }, now: () => t });
    writeReport(dir, day(1), 'FAIL');
    for (let i = 0; i < 6; i++) {
      await alarm.check();
      t += 61_000;
    }
    const st = alarm.status();
    assert.equal(st.armed, false);
    assert.equal(st.reason, 'no gateway origin');
    assert.equal(st.last.error, 'no gateway origin');
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'alarm-state.json'), 'utf8'));
    assert.equal(saved.lastDate, day(1));
    assert.deepEqual(saved.done, [day(1)]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('state survives a restart: no second push for the same date', async () => {
  const gw = await startGateway();
  const dir = tmp();
  try {
    writeReport(dir, day(1), 'FAIL');
    await createAlarm({ dataDir: dir, env: gw.env }).check();
    assert.equal(gw.seen.pushes.length, 1);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'alarm-state.json'), 'utf8'));
    assert.equal(saved.lastDate, day(1));
    assert.equal(saved.lastVerdict, 'FAIL');
    assert.equal(saved.last.kind, 'fail');
    assert.deepEqual(Object.keys(saved).sort(), ['attempts', 'done', 'last', 'lastDate', 'lastVerdict']);
    const second = createAlarm({ dataDir: dir, env: gw.env });
    await second.check();
    assert.equal(gw.seen.pushes.length, 1);
    assert.equal(second.status().last.kind, 'fail');
    writeReport(dir, day(2), 'PASS');
    await second.check();
    assert.equal(gw.seen.pushes.length, 2);
  } finally {
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the backend writes only alarm-state.json', async () => {
  const gw = await startGateway();
  const dir = tmp();
  try {
    writeReport(dir, day(1), 'FAIL');
    await createAlarm({ dataDir: dir, env: gw.env }).check();
    assert.deepEqual(fs.readdirSync(dir).sort(), ['alarm-state.json', 'latest-report.json']);
  } finally {
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('test alarm: pushes when armed, at most one per 60 s', async () => {
  const gw = await startGateway();
  const dir = tmp();
  let t = 1_800_000_000_000;
  try {
    const alarm = createAlarm({ dataDir: dir, env: gw.env, now: () => t });
    const first = await alarm.testAlarm();
    assert.equal(first.status, 200);
    assert.deepEqual(first.body, { ok: true, error: null });
    const body = JSON.parse(gw.seen.pushes[0].body);
    assert.deepEqual(body, {
      channel: 'night-alarm', priority: 'default', url: '/apps/graveyard-shift',
      title: 'Graveyard Shift: test alarm',
      body: 'This is a test from the Graveyard Shift page. No round failed.',
    });
    t += 30_000;
    const early = await alarm.testAlarm();
    assert.equal(early.status, 429);
    assert.deepEqual(early.body, { error: 'wait a minute between test alarms' });
    assert.equal(gw.seen.pushes.length, 1);
    t += 31_000;
    assert.equal((await alarm.testAlarm()).status, 200);
    assert.equal(gw.seen.pushes.length, 2);
    assert.equal(alarm.status().last.kind, 'test');
  } finally {
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('test alarm when not armed pushes nothing and says why', async () => {
  const dir = tmp();
  try {
    const alarm = createAlarm({ dataDir: dir, env: { KIROCREW_PROXY_SECRET: SECRET, KIROCREW_GATEWAY_ORIGIN: 'http://127.0.0.1:1', KIROCREW_GATEWAY_ORIGIN_PROOF: 'bad' } });
    const r = await alarm.testAlarm();
    assert.deepEqual(r, { status: 200, body: { ok: false, error: 'origin proof does not match' } });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the watcher picks up a report that is written after start', async () => {
  const gw = await startGateway();
  const dir = tmp();
  const alarm = createAlarm({ dataDir: dir, env: gw.env, intervalMs: 20 });
  try {
    alarm.start();
    writeReport(dir, day(1), 'FAIL');
    const until = Date.now() + 5000;
    while (gw.seen.pushes.length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    assert.equal(gw.seen.pushes.length, 1);
  } finally {
    alarm.stop();
    await gw.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- property test ----

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('property: pushes follow the rules for 300 random report sequences', async () => {
  const seed = process.env.GS_PBT_SEED ? Number.parseInt(process.env.GS_PBT_SEED, 10) : (Date.now() & 0x7fffffff);
  console.log(`property test seed: ${seed}`);
  const rand = mulberry32(seed);
  const gw = await startGateway();
  try {
    for (let run = 0; run < 300; run++) {
      const dir = tmp();
      try {
        const n = 1 + Math.floor(rand() * 40);
        let alarm = createAlarm({ dataDir: dir, env: gw.env });
        let dateNo = 0;
        let current = null;
        let prevVerdict = null;
        const seenDates = new Set();
        for (let i = 0; i < n; i++) {
          const repeat = current !== null && rand() < 0.35;
          let expected = 'none';
          if (!repeat) {
            dateNo += 1;
            current = { date: day(dateNo), verdict: rand() < 0.5 ? 'PASS' : 'FAIL' };
            if (current.verdict === 'FAIL') expected = 'fail';
            else if (prevVerdict === 'FAIL') expected = 'recovered';
            prevVerdict = current.verdict;
            seenDates.add(current.date);
          }
          if (rand() < 0.1) alarm = createAlarm({ dataDir: dir, env: gw.env });
          writeReport(dir, current.date, current.verdict);
          const before = gw.seen.pushes.length;
          await alarm.check();
          if (rand() < 0.3) await alarm.check();
          const sent = gw.seen.pushes.slice(before).map((p) => JSON.parse(p.body));
          const label = `seed=${seed} run=${run} step=${i} date=${current.date}`;
          if (expected === 'none') {
            assert.equal(sent.length, 0, `unexpected push, ${label}`);
          } else {
            assert.equal(sent.length, 1, `expected exactly one push, ${label}`);
            assert.equal(sent[0].title, expected === 'fail' ? 'Graveyard Shift: FAIL' : 'Graveyard Shift: back to PASS', label);
          }
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  } catch (err) {
    console.log(`property test failed, replay with GS_PBT_SEED=${seed}`);
    throw err;
  } finally {
    await gw.close();
  }
});
