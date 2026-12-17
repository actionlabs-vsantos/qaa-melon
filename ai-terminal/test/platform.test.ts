import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, ChildProcess } from 'node:child_process';
import { ROOT, TSX, freePort, killTree, waitUntil } from './helpers';

// The real QA API, run from a temporary copy of the code with a COPY of data/dashboard.db, so the real database is only
// read (to copy it) and never opened by the test server. The AI Terminal service is deliberately NOT running.

let dir: string;
let port: number;
let api: ChildProcess;
const dbFile = path.join(ROOT, 'data', 'dashboard.db');
let dbHashBefore: string | null = null;
const hash = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function get(p: string, method = 'GET'): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method }, (res) => {
      let s = ''; res.on('data', (d) => (s += d));
      res.on('end', () => { let b: any = s; try { b = JSON.parse(s); } catch { /* text */ } resolve({ status: res.statusCode!, body: b }); });
    });
    r.on('error', reject);
    r.end();
  });
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-platform-test-'));
  for (const d of ['server', 'ai-terminal', 'tests', 'test-cases', 'reporters']) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
  for (const f of ['package.json', 'tsconfig.json', 'playwright.config.ts']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  fs.mkdirSync(path.join(dir, 'data'));
  if (fs.existsSync(dbFile)) { dbHashBefore = hash(dbFile); fs.copyFileSync(dbFile, path.join(dir, 'data', 'dashboard.db')); }
  port = await freePort();
  const termPort = await freePort();
  api = spawn(process.execPath, [TSX, path.join('server', 'index.ts')], { cwd: dir, windowsHide: true, env: { ...process.env, DASHBOARD_PORT: String(port), AI_TERMINAL_PORT: String(termPort), AI_TERMINAL_DATA_DIR: path.join(dir, 'data', 'ai-terminal') }, stdio: 'ignore' });
  await waitUntil(async () => (await get('/api/status').catch(() => null))?.status === 200, 60000, 'QA API copy');
});
after(() => {
  killTree(api);
  try { fs.unlinkSync(path.join(dir, 'node_modules')); } catch { /* junction */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* locked on Windows */ }
});

test('existing QA endpoints answer as before', async () => {
  const cases = await get('/api/test-cases');
  assert.equal(cases.status, 200);
  assert.ok(Array.isArray(cases.body) && cases.body.length > 0, 'test cases load');
  assert.ok('last_status' in cases.body[0] && 'automated' in cases.body[0] && 'locked' in cases.body[0]);
  for (const p of ['/api/runs', '/api/status', '/api/bugs', '/api/issues', '/api/trash', '/api/stories', '/api/settings/ai']) {
    assert.equal((await get(p)).status, 200, p);
  }
  const run = (await get('/api/runs')).body[0];
  if (run) assert.equal((await get(`/api/runs/${run.id}`)).status, 200);
});

test('QA platform works while the AI Terminal service is down', async () => {
  const s = await get('/api/ai-terminal/status');
  assert.equal(s.status, 200);
  assert.equal(s.body.service.running, false);
  assert.ok('cli' in s.body);
  assert.equal((await get('/api/test-cases')).status, 200);
});

test('the real QA database was not modified by these tests', () => {
  if (dbHashBefore) assert.equal(hash(dbFile), dbHashBefore);
});
