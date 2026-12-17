import fs from 'node:fs';
import path from 'node:path';
import { db, LATEST_RUN } from './db';
import { describeFailure, AI_PROMPT } from './failure-text';
import { envValue } from './env';

type Row = Record<string, any>;

export interface Bug {
  id: string;               // test case id
  runId: number;
  foundAt: string | null;
  module: string;
  title: string;
  description: string;
  scenario: string;
  environment: string;
  testData: string;
  steps: string[];
  expected: string;
  actual: string;
  observed: string;         // raw automation error, for the developer
  screenshot: string | null; // path under /artifacts
  status: string;           // the test case result: Failed, or the corrected one
  overridden: boolean;      // the status was corrected manually
  filed: boolean;           // a ticket has been created for it
  jiraKey: string | null;   // the Jira ticket it is linked to (e.g. PROJ-123)
  jiraUrl: string | null;   // browse link to that ticket, when the Jira site is set up
  comment: string;          // the tester's comment on the test case
  body: string;
  aiText: string;           // ready-to-paste prompt + facts for ChatGPT / Gemini
}

// Hand-written wording for bugs we have already analysed. Anything not listed here
// is generated from the test case sheet + the failure message.
const CURATED: Record<string, Partial<Bug>> = {
  'TC-113': {
    title: 'Unable to select and save multiple roles for a single user in User Management.',
    description:
      'According to functional requirements ("Admin can assign one or more roles per user"), administrators should be able to check and assign multiple roles to a user account. ' +
      'However, selecting multiple role checkboxes (e.g., "User" and "First Level Approver") is either restricted or fails to persist upon saving, limiting users to a single active role.',
    scenario: 'Verify multi-role assignment capability and data persistence for individual user accounts.',
    testData: 'Admin account and a target user profile.',
    steps: [
      'Log into the system as an Admin.',
      'Navigate to User Management (or Role Management).',
      'Select a user to edit to open the role selection modal.',
      'Attempt to check multiple role checkboxes (e.g., checking both User and First Level Approver).',
      'Click Save.',
    ],
    expected: 'The system should allow checking multiple role boxes simultaneously and successfully save all selected roles to the user\'s profile.',
    actual:
      'The form does not allow checking multiple boxes (behaving like single-select radio buttons) or drops secondary selections upon saving, enforcing a limit of one assigned role per user.',
  },
};

function envLabel(): string {
  let url = process.env.BASE_URL;
  if (!url) {
    try {
      const m = fs.readFileSync(path.resolve(__dirname, '..', '.env'), 'utf8').match(/^BASE_URL=(.+)$/m);
      url = m?.[1].trim();
    } catch { /* no .env */ }
  }
  if (!url) return '[e.g., Local / Staging]';
  const kind = /-dev\b|\.dev\b|\bdev\b/i.test(url) ? 'Dev' : /staging|uat|qa/i.test(url) ? 'Staging' : /localhost/.test(url) ? 'Local' : 'Test';
  return `${kind} (${url})`;
}

const lines = (s: string | null | undefined) =>
  String(s ?? '').split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);

function firstLine(err: string | null) {
  return String(err ?? '').split('\n').map((l) => l.trim()).find(Boolean)?.replace(/^Error:\s*/, '') ?? 'Test failed';
}

export function ticketBody(b: Omit<Bug, 'body' | 'status' | 'comment' | 'aiText' | 'filed' | 'overridden' | 'jiraKey' | 'jiraUrl'>): string {
  return [
    `Bug Description: ${b.description}`,
    `Test Scenario: ${b.scenario}`,
    `Test Environment: ${b.environment}`,
    `Test Data: ${b.testData}`,
    `Test Steps:`,
    ...b.steps.map((s, i) => `${i + 1}. ${s}`),
    ``,
    `Expected Result: ${b.expected}`,
    `Actual Result: ${b.actual}`,
    `Evidence: ${b.screenshot ? `See attached screenshot (test case ${b.id}).` : '(none)'}`,
  ].join('\n');
}

// Every test case whose most recent automation result is Failed. A manual correction (e.g. to Blocked) and its comment
// stay on the bug; the comment also survives later runs.
export function currentBugs(): Bug[] {
  const rows = db.prepare(`
    SELECT t.*, r.run_id, r.error, r.screenshot, u.started_at, o.comment AS override_comment, o.status AS override_status, o.run_id AS override_run
    FROM test_cases t
    JOIN results r ON r.test_case_id = t.id AND r.run_id = ${LATEST_RUN('t.id')}
    JOIN runs u ON u.id = r.run_id
    LEFT JOIN status_override o ON o.test_case_id = t.id
    WHERE r.status = 'Failed' AND t.id NOT IN (SELECT test_case_id FROM trashed_cases)
    ORDER BY CAST(SUBSTR(t.id, 4) AS INTEGER)`).all() as Row[];
  const environment = envLabel();
  const jiraSite = envValue('JIRA_BASE_URL');

  return rows.map((r) => {
    const c = CURATED[r.id] ?? {};
    const failure = describeFailure(r.error as string | null);
    const reason = failure.observed;
    const base = {
      id: r.id as string,
      runId: r.run_id as number,
      foundAt: r.started_at as string | null,
      module: String(r.module ?? ''),
      title: c.title ?? `${r.name} - ${failure.short}`,
      description: c.description ?? `${r.description || r.name}\nIssue found: ${reason}`,
      scenario: c.scenario ?? String(r.name),
      environment,
      testData: c.testData ?? String(r.test_data || r.preconditions || ''),
      steps: c.steps ?? lines(r.steps),
      expected: c.expected ?? String(r.expected),
      actual: c.actual ?? failure.actual,
      observed: String(r.error ?? ''),
      screenshot: (r.screenshot as string | null) ?? null,
    };
    const overridden = r.override_run === r.run_id; // a correction only applies to the run it was made on
    const status = overridden ? String(r.override_status) : 'Failed';
    const filed = !!db.prepare('SELECT 1 FROM bug_filed WHERE test_case_id = ?').get(r.id);
    const jira = db.prepare('SELECT issue_key FROM bug_jira WHERE test_case_id = ?').get(r.id) as Row | undefined;
    const jiraKey = jira ? String(jira.issue_key) : null;
    const jiraUrl = jiraKey && jiraSite ? `${jiraSite}/browse/${jiraKey}` : null;
    const comment = String(r.override_comment ?? '');
    const body = ticketBody(base);
    const aiText = [AI_PROMPT, `Test case: ${base.id} (${base.module})`, `Suggested title: ${base.title}`, body].join('\n');
    return { ...base, status, overridden, comment, filed, jiraKey, jiraUrl, body, aiText };
  });
}
