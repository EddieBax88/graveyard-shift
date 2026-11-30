// Live site check and live copy guard. Only node: built-in modules.
//
// Downloads the HTML, JS and CSS each live site serves and counts the banned
// entries the checked repository defines. The entries are read at run time by
// the repository's own extractor, in a child Node process. This file never
// holds a word list.

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_SITES = 'https://midnight-code-hunt.vercel.app,https://dead-circuit-check.vercel.app';
const TIMEOUT_MS = 30000;
const MAX_FILES_PER_SITE = 20;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const HELP = `Usage: node live-check.mjs --repo <path> --out <path> [--sites <comma list>]
  --repo <path>       checked repository (required)
  --out <path>        where to write the JSON result (required)
  --sites <list>      comma separated site URLs (default: the two live sites)
  --extractor <path>  test-only: banned-word extractor module
  --steering <path>   test-only: steering file given to the extractor`;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (['--repo', '--out', '--sites', '--extractor', '--steering'].includes(a)) out[a.slice(2)] = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  return out;
}

// Child program: import the extractor, call readBannedEntries, print JSON.
const CHILD = `
const [file, steering] = process.argv.slice(1);
const mod = await import(file);
const result = await mod.readBannedEntries(steering);
process.stdout.write('\\n' + JSON.stringify(result) + '\\n');
`;

function runChild(extractor, steering, flag) {
  const args = [...(flag ? ['--experimental-strip-types'] : []), '--input-type=module', '-e', CHILD,
    pathToFileURL(path.resolve(extractor)).href, path.resolve(steering)];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 60000 });
  if (r.error) return { error: String(r.error.message || r.error) };
  if (r.status !== 0) {
    const msg = (r.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const line = msg.find((l) => /error|not allowed|bad option/i.test(l)) || msg[0] || `exit code ${r.status}`;
    return { error: line };
  }
  const last = (r.stdout || '').trim().split('\n').pop();
  try {
    return { value: JSON.parse(last) };
  } catch {
    return { error: 'extractor output was not JSON' };
  }
}

// Returns { entries: string[], errors: string[] }. Fails closed.
export function loadEntries(extractor, steering) {
  const first = runChild(extractor, steering, true);
  let res = first;
  const errors = [];
  if (first.error) {
    const second = runChild(extractor, steering, false);
    if (second.error) {
      return { entries: [], errors: [`extractor failed with type stripping: ${first.error}`, `extractor failed without the flag: ${second.error}`] };
    }
    res = second;
  }
  const v = res.value;
  if (!v || v.ok !== true) {
    errors.push(`extractor reported failure: ${v && typeof v.reason === 'string' ? v.reason : 'no reason given'}`);
    return { entries: [], errors };
  }
  const entries = Array.isArray(v.entries) ? v.entries.filter((e) => typeof e === 'string' && e.length > 0) : [];
  if (entries.length === 0) errors.push('extractor returned no entries');
  return { entries, errors };
}

// GET with a timeout and a size cap. Never throws.
function get(url) {
  return new Promise((resolve) => {
    const started = Date.now();
    const lib = url.startsWith('https:') ? https : http;
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve({ ms: Date.now() - started, ...v }); } };
    const req = lib.get(url, { headers: { 'User-Agent': 'graveyard-shift-live-check' } }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_FILE_BYTES) { finish({ status: res.statusCode, tooBig: true }); req.destroy(); return; }
        chunks.push(c);
      });
      res.on('end', () => finish({ status: res.statusCode, body: Buffer.concat(chunks) }));
      res.on('error', (e) => finish({ error: e.message }));
    });
    req.setTimeout(TIMEOUT_MS, () => { finish({ error: 'timeout' }); req.destroy(); });
    req.on('error', (e) => finish({ error: e.message }));
  });
}

function assetUrls(html, siteUrl) {
  const origin = new URL(siteUrl).origin;
  const found = new Set();
  const re = /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    let u;
    try { u = new URL(m[1], siteUrl); } catch { continue; }
    if (u.origin !== origin) continue;
    if (!u.pathname.startsWith('/assets/')) continue;
    if (!/\.(js|css)$/.test(u.pathname)) continue;
    found.add(u.origin + u.pathname + u.search);
  }
  return [...found];
}

function countOf(haystack, needle) {
  let n = 0;
  let at = haystack.indexOf(needle);
  while (at !== -1) { n++; at = haystack.indexOf(needle, at + needle.length); }
  return n;
}

function scan(text, entries, site, file, hits) {
  const lower = text.toLowerCase();
  for (const entry of entries) {
    const count = countOf(lower, entry.toLowerCase());
    if (count > 0) hits.push({ site, file, entry, count });
  }
}

export async function liveCheck(opts) {
  const repo = path.resolve(opts.repo);
  const extractor = opts.extractor || path.join(repo, 'packages/checked-facts-mcp/src/scan/banned.ts');
  const steering = opts.steering || path.join(repo, '.kiro/steering/nec-rules.md');
  const siteList = (opts.sites || DEFAULT_SITES).split(',').map((s) => s.trim()).filter(Boolean);

  const { entries, errors } = loadEntries(extractor, steering);
  const hits = [];
  const sites = [];

  for (const url of siteList) {
    const page = await get(url);
    const site = { url, status: page.error ? null : (page.status ?? null), ms: page.error ? null : page.ms, files: [] };
    sites.push(site);
    if (page.error) { errors.push(`${url}: ${page.error}`); continue; }
    if (page.tooBig) { errors.push(`${url}: page is larger than the size cap`); continue; }
    if (page.status !== 200) continue;
    const html = page.body.toString('utf8');
    const pagePath = new URL(url).pathname || '/';
    site.files.push({ path: pagePath, bytes: page.body.length });
    scan(html, entries, url, pagePath, hits);
    let assets = assetUrls(html, url);
    if (assets.length > MAX_FILES_PER_SITE) {
      errors.push(`${url}: more than ${MAX_FILES_PER_SITE} asset files, only the first ${MAX_FILES_PER_SITE} were scanned`);
      assets = assets.slice(0, MAX_FILES_PER_SITE);
    }
    for (const a of assets) {
      const p = new URL(a).pathname;
      const r = await get(a);
      if (r.error) { errors.push(`${url}${p}: ${r.error}`); continue; }
      if (r.tooBig) { errors.push(`${url}${p}: file is larger than ${MAX_FILE_BYTES} bytes`); continue; }
      if (r.status !== 200) { errors.push(`${url}${p}: status ${r.status}`); continue; }
      site.files.push({ path: p, bytes: r.body.length });
      scan(r.body.toString('utf8'), entries, url, p, hits);
    }
  }

  const result = { sites, entries: entries.length, hits, errors };
  const files = sites.reduce((n, s) => n + s.files.length, 0);
  const pass = sites.length > 0 && sites.every((s) => s.status === 200) && hits.length === 0 && errors.length === 0;
  const line = `LIVE CHECK: ${pass ? 'PASS' : 'FAIL'} sites=${sites.length} files=${files} entries=${entries.length} hits=${hits.length}`;
  return { result, pass, line };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (err) {
    console.log(err.message + '\n' + HELP);
    process.exit(2);
  }
  if (opts.help || !opts.repo || !opts.out) {
    console.log(HELP);
    process.exit(opts.help ? 0 : 2);
  }
  const { result, pass, line } = await liveCheck(opts);
  fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
  fs.writeFileSync(opts.out, JSON.stringify(result, null, 2) + '\n');
  for (const e of result.errors) console.log(`error: ${e}`);
  console.log(line);
  process.exit(pass ? 0 : 1);
}
