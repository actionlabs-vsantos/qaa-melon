#!/usr/bin/env node
// Prints the dashboard's Test data items as JSON (with the saved secrets of Accounts items), for testDataTab.ts.
// Runs as a child process so the Playwright config can read the Test data synchronously. Local QA API only.
const BASE = process.argv[2] || `http://127.0.0.1:${process.env.DASHBOARD_PORT || 3001}/api`;

(async () => {
  const get = async (path) => {
    const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${res.statusText}`);
    return res.json();
  };
  const { items } = await get('/test-data');
  for (const d of items) {
    if (d.hasSecret && d.category === 'Accounts') d.secret = (await get(`/test-data/${d.id}/secret`)).secret;
  }
  process.stdout.write(JSON.stringify(items));
})().catch((e) => {
  process.stderr.write(e.message);
  process.exitCode = 1;
});
