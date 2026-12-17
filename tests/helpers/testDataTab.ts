import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

// The dashboard's Test data tab is the source of the automation's environment links and accounts. playwright.config.ts
// calls applyTestData() after loading .env: every value found in the Test data tab replaces the .env value, and
// whatever the tab does not have keeps coming from .env (and then from the defaults in the code). TEST_DATA=off in .env
// or the shell turns this off. When the QA API is not running, .env is used as before.
//
// Environments: the item whose value is a PingOne login link (/api/auth/.../login) is the sign-in link (STS_LOGIN_URL);
//   the other http(s) item is the app's address, used for page paths like /settings (BASE_URL). With several
//   environments, STS_ENVIRONMENT picks them by label, e.g. STS_ENVIRONMENT=Dev matches "STS web (Dev)".
// Accounts: matched by label (Admin, User, First Level Approver, Second Level Approver, Viewer). Value = PingOne login,
//   saved secret = password, "Shown in STS as <email>" in the notes = the email the user is registered under in STS.

interface Item { id: number; category: string; label: string; value: string; notes: string; hasSecret: boolean; secret?: string }

const ACCOUNT_PREFIX: Array<[RegExp, string]> = [
  [/^admin\b/i, 'STS'],
  [/^user\b/i, 'USER'],
  [/first level|\bt1\b/i, 'FIRST_APPROVER'],
  [/second level|\bt2\b/i, 'SECOND_APPROVER'],
  [/^viewer\b/i, 'VIEWER'],
];

const isLoginLink = (url: string) => /\/auth\/[^?#]*login/i.test(url);
const isUrl = (v: string) => /^https?:\/\/\S+$/i.test(v);

/** Every item of the Test data tab (Accounts with their saved secret), or the reason it could not be read. */
export function fetchItems(): Item[] | string {
  try {
    const out = execFileSync(process.execPath, [path.join(__dirname, 'fetch-test-data.cjs')], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] });
    return JSON.parse(out) as Item[];
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    return (err.stderr || err.message).toString().split('\n')[0];
  }
}

/** Puts the Test data tab's values into process.env (see the comment above). Returns what was taken from it, for the log. */
export function applyTestData(): string[] {
  if (/^(off|false|0|no)$/i.test(process.env.TEST_DATA ?? '')) return [];
  const items = fetchItems();
  const quiet = process.env.TEST_WORKER_INDEX !== undefined; // the config is loaded again in every worker: log once
  if (typeof items === 'string') {
    if (!quiet) console.warn(`Test data tab not available (${items}); using .env`);
    return [];
  }
  const used: string[] = [];
  const set = (key: string, value: string | undefined, label: string) => {
    if (!value) return;
    process.env[key] = value;
    used.push(`${key} (${label})`);
  };

  const wanted = (process.env.STS_ENVIRONMENT ?? '').toLowerCase();
  const envs = items.filter((d) => d.category === 'Environments' && isUrl(d.value.trim()) && (!wanted || d.label.toLowerCase().includes(wanted)));
  const login = envs.find((d) => isLoginLink(d.value));
  const app = envs.find((d) => !isLoginLink(d.value));
  set('STS_LOGIN_URL', login?.value.trim(), login?.label ?? '');
  set('BASE_URL', app?.value.trim().replace(/\/+$/, ''), app?.label ?? '');

  // The .env file itself, not process.env: workers load .env again and get the tab's usernames from the parent process.
  let dotEnv: Record<string, string> = {};
  try { dotEnv = dotenv.parse(fs.readFileSync('.env')); } catch { /* no .env */ }
  for (const d of items.filter((i) => i.category === 'Accounts')) {
    const prefix = ACCOUNT_PREFIX.find(([re]) => re.test(d.label.trim()))?.[1];
    if (!prefix) continue;
    // A .env password belongs to the .env login: never type it into a different account from the tab (lockout risk).
    const envLogin = dotEnv[`${prefix}_USERNAME`] ?? '';
    if (d.value.trim() && !d.secret && envLogin.toLowerCase() !== d.value.trim().toLowerCase()) delete process.env[`${prefix}_PASSWORD`];
    set(`${prefix}_USERNAME`, d.value.trim(), d.label);
    if (d.secret) { process.env[`${prefix}_PASSWORD`] = d.secret; used.push(`${prefix}_PASSWORD (${d.label}, hidden)`); }
    set(`${prefix}_STS_EMAIL`, d.notes.match(/Shown in STS as (\S+@[\w.-]+\w)/i)?.[1], d.label);
  }
  if (!quiet && used.length) console.log(`Test data tab: ${used.join(', ')}`);
  return used;
}
