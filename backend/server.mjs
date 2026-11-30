// Graveyard Shift backend. Writes only alarm-state.json. Only node: built-in modules.
//
// The gateway starts this file with PORT, KIROCREW_APP_NAME, KIROCREW_HOME and
// KIROCREW_PROXY_SECRET in the environment. The page reaches it through the
// gateway at /apps/graveyard-shift/api/<path>, and the gateway forwards that
// as /api/<path> with an X-KiroCrew-Proxy header: "<timestamp>:<hex hmac>".
// The hmac is HMAC-SHA256 over "<timestamp>:<METHOD>:<target>:<sha256(body)>",
// keyed with the app secret. The health probe is sent without a signature.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readHistory } from './history.mjs';
import { createAlarm } from './alarm.mjs';

const HOST = '127.0.0.1';
const MAX_SKEW_SECONDS = 60;
const SIGNATURE_HEADER = 'x-kirocrew-proxy';
const REPORT_FILE = 'latest-report.json';
const MAX_POST_BYTES = 1024;

// Settings come from the environment. The test sets the same variables the
// gateway sets (PORT, KIROCREW_PROXY_SECRET) plus KIROCREW_APP_DATA_DIR.
function readConfig(env) {
  const appName = env.KIROCREW_APP_NAME || 'graveyard-shift';
  const home = env.KIROCREW_HOME || path.join(os.homedir(), '.kiro', 'crew');
  const dataDir = env.KIROCREW_APP_DATA_DIR
    ? path.resolve(env.KIROCREW_APP_DATA_DIR)
    : path.join(home, 'apps', appName, 'data');
  return {
    port: Number.parseInt(env.PORT || '', 10),
    secret: env.KIROCREW_PROXY_SECRET || '',
    dataDir,
    env,
  };
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

// True only for a fresh, correct gateway signature. Fails closed.
// The signed body hash is taken over the exact body bytes received.
function signatureOk(req, secret, nowSeconds, body = Buffer.alloc(0)) {
  if (!secret) return false;
  const header = req.headers[SIGNATURE_HEADER];
  if (typeof header !== 'string') return false;
  const colon = header.indexOf(':');
  if (colon < 1) return false;
  const ts = header.slice(0, colon);
  const sig = header.slice(colon + 1);
  if (!/^[0-9]{1,12}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(nowSeconds - Number.parseInt(ts, 10)) > MAX_SKEW_SECONDS) return false;
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const message = `${ts}:${req.method}:${req.url}:${bodyHash}`;
  const expected = crypto.createHmac('sha256', secret).update(message).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(sig, 'utf8'));
}

// Reads at most MAX_POST_BYTES. Resolves { body } or { tooLarge: true }.
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_POST_BYTES) over = true;
      else chunks.push(c);
    });
    req.on('end', () => resolve(over ? { tooLarge: true } : { body: Buffer.concat(chunks) }));
    req.on('error', reject);
  });
}

export function createServer(config) {
  const reportPath = path.join(config.dataDir, REPORT_FILE);
  const alarm = createAlarm({
    dataDir: config.dataDir,
    env: { ...(config.env || {}), KIROCREW_PROXY_SECRET: config.secret },
    ...(config.alarmOptions || {}),
  });

  const server = http.createServer(async (req, res) => {
    const url = req.url || '/';
    const pathname = url.split('?')[0];

    if (pathname === '/health') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
      return sendJson(res, 200, { status: 'ok' });
    }

    // The gateway forwards the page call as /api/report. /report is also
    // answered so a direct call to the documented path works.
    if (pathname === '/api/report' || pathname === '/report') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
      if (!signatureOk(req, config.secret, Math.floor(Date.now() / 1000))) {
        return sendJson(res, 401, { error: 'unauthorized' });
      }
      let text;
      try {
        text = fs.readFileSync(reportPath, 'utf8');
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          // Not an error: no round has written a report yet.
          return sendJson(res, 200, { status: 'no-report' });
        }
        return sendJson(res, 500, { error: 'report file could not be read' });
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return sendJson(res, 500, { error: 'report file is not valid JSON' });
      }
      return sendJson(res, 200, parsed);
    }

    if (pathname === '/api/history' || pathname === '/api/alarm') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
      if (!signatureOk(req, config.secret, Math.floor(Date.now() / 1000))) {
        return sendJson(res, 401, { error: 'unauthorized' });
      }
      if (pathname === '/api/alarm') return sendJson(res, 200, alarm.status());
      try {
        return sendJson(res, 200, readHistory(config.dataDir));
      } catch {
        return sendJson(res, 500, { error: 'history could not be read' });
      }
    }

    if (pathname === '/api/test-alarm') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
      let read;
      try {
        read = await readBody(req);
      } catch {
        return sendJson(res, 400, { error: 'body could not be read' });
      }
      if (read.tooLarge) return sendJson(res, 413, { error: 'body too large' });
      if (!signatureOk(req, config.secret, Math.floor(Date.now() / 1000), read.body)) {
        return sendJson(res, 401, { error: 'unauthorized' });
      }
      try {
        const parsed = JSON.parse(read.body.toString('utf8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      } catch {
        return sendJson(res, 400, { error: 'body must be a JSON object' });
      }
      const result = await alarm.testAlarm();
      return sendJson(res, result.status, result.body);
    }

    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
    return sendJson(res, 404, { error: 'not found' });
  });
  server.alarm = alarm;
  server.on('close', () => alarm.stop());
  return server;
}

// Start only when run as the main file, so the test can import this module.
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const config = readConfig(process.env);
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    console.error('[graveyard-shift] PORT is missing or not valid');
    process.exit(1);
  }
  if (!config.secret) {
    console.error('[graveyard-shift] no proxy secret in the environment; /report will answer 401');
  }
  const server = createServer(config);
  server.listen(config.port, HOST, () => {
    console.log(`[graveyard-shift] listening on http://${HOST}:${config.port}`);
    server.alarm.start();
  });
}
