# Melon QA

A local QA platform: a dashboard for test cases, runs, bugs and reports, an AI Terminal (Claude Code / Codex) that works in this repository, and Playwright + TypeScript automation for the application under test.

## Setup
1. Copy `.env.example` to `.env`; fill in `BASE_URL`, `STS_USERNAME`, `STS_PASSWORD`, and optionally `APP_NAME` / `APP_DESCRIPTION` (the application under test, used in reports and AI prompts).
2. `npm install` and `npm --prefix dashboard install`

## Dashboard
```
npm run dashboard:build   # once, then open http://localhost:3001
npm run server            # API + built UI + SQLite (data/dashboard.db)
npm run dashboard         # dev mode: API on :3001, UI with hot reload on :5173
```
- **The dashboard is the source of truth for test cases.** `test-cases/*.xlsx` (sheet "Test Case") only seeds an empty database on first start. After that, cases are edited (✏ Edit in a case's drawer) and added (＋ New test case) in the dashboard. `POST /api/import` is add-only: it adds IDs that are not in the dashboard yet and never overwrites a case.
- Every edit is kept in the case's history with the reason, the changed fields and the before/after text (`PUT /api/test-cases/:id` `{ fields, reason }`, `POST /api/test-cases` for a new case; editable fields: `GET /api/test-case-fields`).
- **Export results** builds the workbook from the dashboard: every non-trashed case with its current text and latest result. Only the look (styles, Test Summary sheet, dropdowns) comes from `server/templates/test-case-layout.xlsx`; its rows are ignored. The exported file is the up-to-date copy.
- A case is "automated" when a spec has a test whose title starts with its ID, e.g. `test('TC-122 Verify ...')`.
- Every run is stored separately (status per case, duration, error, failure screenshot). One run at a time.

## AI Terminal (Claude Code)
The **✨ AI Terminal** tab is a chat interface to the official Claude Code CLI, signed in with your Claude subscription (no API key). Claude works in this repository: it reads, edits and creates files, runs commands and tests, and can maintain this dashboard itself. Settings → **Claude Code Setup Manager** detects, installs (official installer), logs in (`claude auth login`) and updates the CLI.

```
npm run ai-terminal     # AI Terminal service only (keep running the dashboard as before)
npm run platform        # QA API + dashboard UI + AI Terminal under one supervisor (lets Claude restart the API after backend changes)
npm run test:ai-terminal
```
- The service (`ai-terminal/service.ts`, 127.0.0.1:3002) is a separate process from the QA API, so the dashboard works without it and the terminal survives API restarts. The browser needs an allowed origin and a per-start token; nothing listens beyond localhost. It can also be started from the AI Terminal tab ("Start AI Terminal service").
- `ai-terminal/supervisor.ts` (127.0.0.1:3003) runs and restarts the services; a service that keeps crashing is left stopped after 5 exits in 2 minutes, and requested restarts are capped at 4 per 5 minutes.
- One assistant for both the test automation (tests/, the application under test) and the dashboard itself (dashboard/, server/, ai-terminal/): it works out from the request where a change belongs, says where it is changing things, and asks a short multiple-choice question when the request is ambiguous.
- Each conversation runs one `claude -p --input-format stream-json --output-format stream-json` process in the repo root. Permission prompts appear as approval cards; "Always allow" lasts for that session only. Edits to `data/**` (the QA database) are always denied. Models come from the CLI itself; changing the model calls the CLI's `set_model`. Conversations resume with `--resume <session id>`.
- **Restarts:** dashboard UI changes reload by themselves (Vite). `server/*.ts` changes need a QA API restart: automatic when it runs under `npm run platform` and nothing is running, approval required while an automation run is active (or when automatic restarts are off), manual steps otherwise. Restarting the AI Terminal itself always asks first (it ends the current Claude turn) and goes through the supervisor; changes to `supervisor.ts` need a manual restart.
- **Usage limit:** a Claude chat stopped by the session or usage limit waits for the reset and then continues by itself (the wait survives a service restart). The notice in the chat offers "Continue now" and "Do not continue"; sending a message also replaces the wait. It needs the AI Terminal service running, and can be turned off in Settings → Claude Code Setup Manager.
- **Project knowledge:** upload reference documents (approved BRD, specs, screenshots; PDF, Word, Excel, PowerPoint, CSV, Markdown, text, images, up to 50 MB) in the AI Terminal's right panel. They are kept in `data/ai-terminal/context` (git-ignored; Word/Excel/PowerPoint also get a text copy Claude can read). Claude's instructions only list them with their descriptions: it opens a document when you ask it to refer to one, not on every task.
- Test cases: ask it to align a test case with the automation (e.g. "TC-164 steps changed, update the test case to match the script"). It shows the fields it would change and, once you agree, updates them in the dashboard with `node ai-terminal/tools/test-case.cjs update <id> <patch.json>` (an approval card appears). The change shows up in the case history. It never edits the workbook.
- Data: `data/ai-terminal/` (conversations as JSON, preferences, logs). Secrets in tool output are masked before storage. Nothing is written to `dashboard.db`.
- **Codex engine:** each chat can run on the OpenAI Codex CLI instead of Claude Code (engine picker next to the model; fixed once the chat has messages; default engine in Settings → **Codex Setup Manager**, which also installs `npm install -g @openai/codex`, logs in with `codex login` and updates it). A Codex chat runs one `codex app-server` process (JSON-RPC over stdio, `ai-terminal/codex-session.ts`) with the same system prompt (plus a short tool mapping), the same platform MCP tools, streamed answers, approval cards for commands and file changes ("Always allow" = Codex's accept-for-session), stop, and resume of the saved thread. Permission modes map to Codex's approval policy / sandbox (`untrusted`, `on-request` in the workspace sandbox, read-only for Plan); changing the mode restarts the app-server on the same thread at the next message. Codex has no background commands and no per-path deny rules: `data/**` is protected by its instructions, not by a rule.

## After a failed run: sign-in retry, auto-review, auto-fix (Settings → Automation)
- **PingOne sign-in retry** (on by default): when cases fail on the sign-in (setup failed, or the error mentions PingOne / the username or password field / the session token), the run stays "running", waits (default 2 min) and reruns only those cases inside the same run, up to N times (default 2). Stop ends the wait. `signInViaPingOne` also handles PingOne skipping the password page after Next.
- **Auto-review** (off by default): after a failed run, the AI Terminal starts one unattended Claude session ("Auto-review – run #N" in its history) that labels each failed case: app bug, automation issue, environment or unsure. Each verdict also goes into the case history. Run history → the run shows the report. "Review now" / "Review & fix" start one by hand.
- **Auto-fix** (off by default, needs auto-review): the session may fix automation issues in `tests/` only and verifies each fix by running that one case; afterwards the run's failed cases are rerun. It must never weaken an assertion. Its changes stay uncommitted and the report shows their exact diff.
- **No approval prompts:** the session runs with user-level settings only (the project's broad allow rules are not loaded; the security guard hook is) and every tool request is answered at once by `ai-terminal/auto-fix-policy.ts`. Allowed: reading the project, editing `tests/**`, `npx playwright test tests/auth.setup.ts tests/<file>.spec.ts -g "TC-…|authenticate via PingOne"`, `npx tsc --noEmit -p .`, `test-case.cjs show`, `test-data.cjs`, `git diff/status`. Everything else is refused and listed in the report. Reviews and runs never overlap.

## Tests only
`npm test` (headless per `HEADLESS` in `.env`).

## Test suite
Every test case in the dashboard has a test whose title starts with its ID. The specs in `tests/` were carried over from the AP STS project; see [tests/README.md](tests/README.md) for what they cover and how they work. Replace them with the suite for your own application.

**Bug & blocked history.** Nothing is ever dropped when a case stops failing or stops being blocked. Every Failed / Blocked case gets a permanent record (`case_issues`): first and last run it was seen, how many runs, whether it was resolved (and in which run), and how often it came back. Every change (opened, reopened, resolved, reclassified by a tester, manual correction, note, ticket mark) is appended to `case_events`; SQLite triggers reject UPDATE/DELETE on them. See the **Bug & blocked history** tab, and the **Case history** timeline in a test case's drawer (where you can also add notes). `data/backups/` keeps the 20 newest snapshots of the database (taken at server start and before each run); `data/` is git-ignored, so copy that folder if you move machines.

**Passed / Failed / Blocked.** A skipped test is never counted as passed: it is stored as *Blocked* and the skip reason (`test.skip(cond, reason)` or `blocked(reason)` from `tests/helpers/blocked.ts`) is shown as the comment in the dashboard. When the missing feature, account or data exists, replace the test body with a real check.
