import fs from 'node:fs';
import path from 'node:path';
import { db } from './db';

// Test data the tester keeps on hand: accounts, environments, input formats, sample values. A loose reference for people
// and for the AI Terminal (which reads it before it invents data). The automation itself still signs in with .env.
// Every item is: category + label + value (e.g. a username or URL) + an optional hidden secret (e.g. a password) + notes.
db.exec(`CREATE TABLE IF NOT EXISTS test_data (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL, label TEXT NOT NULL, value TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
)`);

export const CATEGORIES = ['Accounts', 'Environments', 'Input formats', 'Sample values', 'Other'] as const;

export class TestDataError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

type Row = { id: number; category: string; label: string; value: string; secret: string; notes: string; updated_at: string };

// Secrets never go out in the list: only whether there is one. They are fetched one at a time (show / copy).
const publicRow = ({ secret, ...r }: Row) => ({ ...r, hasSecret: secret !== '' });

export function listTestData() {
  return (db.prepare('SELECT * FROM test_data ORDER BY category, label COLLATE NOCASE').all() as Row[]).map(publicRow);
}

export function testDataSecret(id: number): string {
  const row = db.prepare('SELECT secret FROM test_data WHERE id = ?').get(id) as { secret: string } | undefined;
  if (!row) throw new TestDataError('Not found', 404);
  return row.secret;
}

function clean(body: any, partial: boolean) {
  const out: Partial<Row> = {};
  for (const k of ['category', 'label', 'value', 'secret', 'notes'] as const) {
    if (body?.[k] !== undefined) out[k] = String(body[k]).trim();
  }
  if (out.category !== undefined && !(CATEGORIES as readonly string[]).includes(out.category)) throw new TestDataError(`Unknown category "${out.category}"`);
  if ((!partial || out.label !== undefined) && !out.label) throw new TestDataError('A name is required');
  if (!partial && !out.category) throw new TestDataError('A category is required');
  return out;
}

export function createTestData(body: unknown) {
  const d = clean(body, false);
  const r = db.prepare('INSERT INTO test_data (category, label, value, secret, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(d.category!, d.label!, d.value ?? '', d.secret ?? '', d.notes ?? '', new Date().toISOString());
  return { id: Number(r.lastInsertRowid) };
}

/** Partial update. `secret` left out = keep the current one; `secret: ""` = remove it. */
export function updateTestData(id: number, body: unknown) {
  const d = clean(body, true);
  const keys = Object.keys(d) as (keyof typeof d)[];
  if (!db.prepare('SELECT 1 FROM test_data WHERE id = ?').get(id)) throw new TestDataError('Not found', 404);
  if (keys.length) {
    db.prepare(`UPDATE test_data SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...keys.map((k) => d[k] as string), new Date().toISOString(), id);
  }
  return { ok: true };
}

export function deleteTestData(id: number) {
  if (!db.prepare('DELETE FROM test_data WHERE id = ?').run(id).changes) throw new TestDataError('Not found', 404);
  return { ok: true };
}

// First start only: fill the page with what the project already knows, so it is not empty. No secrets are copied:
// passwords stay in .env until the tester chooses to type them here.
function seed() {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'test_data_seeded'").get()) return;
  let baseUrl = process.env.BASE_URL ?? '';
  if (!baseUrl) {
    try { baseUrl = fs.readFileSync(path.resolve(__dirname, '..', '.env'), 'utf8').match(/^BASE_URL=(.+)$/m)?.[1].trim() ?? ''; } catch { /* no .env */ }
  }
  const items: [string, string, string, string][] = [
    ['Environments', 'STS web (Dev)', baseUrl, 'BASE_URL in .env, used by every automation run. PingOne login.'],
    ['Accounts', 'Admin', '', 'Automation signs in with STS_USERNAME / STS_PASSWORD from .env.'],
    ['Accounts', 'User (role)', 'mrap_test1@aboitizpower.com', 'Shown in STS as virgelio.santos_actionlabs+admin@aboitizpower.com. Shared test password: TEST_USER_PASSWORD in .env or the default in tests/helpers/testUsers.ts.'],
    ['Accounts', 'First Level Approver', 'mrap_test2@aboitizpower.com', 'Shown in STS as virgelio.santos_actionlabs+user@aboitizpower.com. Same shared password.'],
    ['Accounts', 'Second Level Approver', 'mrap_test3@aboitizpower.com', 'Shown in STS as virgelio.santos_actionlabs+qa@aboitizpower.com. Same shared password.'],
    ['Accounts', 'Viewer', 'mrap_test4@aboitizpower.com', 'Shown in STS as virgelio.santos_actionlabs+tester@aboitizpower.com. Same shared password.'],
    ['Input formats', 'Generated names / usernames', '<purpose><MMDDHHmm>  e.g. newuser10130103', 'Max 16 characters before the @domain. humanId() in tests/helpers/testData.ts.'],
  ];
  const now = new Date().toISOString();
  const ins = db.prepare('INSERT INTO test_data (category, label, value, notes, updated_at) VALUES (?, ?, ?, ?, ?)');
  for (const [c, l, v, n] of items) ins.run(c, l, v, n, now);
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('test_data_seeded', ?)").run(now);
}
seed();
