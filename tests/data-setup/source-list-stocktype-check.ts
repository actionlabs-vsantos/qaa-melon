import fs from 'node:fs';
import { test, runAsUser } from '../fixtures';
import { ReplacementPage } from '../pages/ReplacementPage';
import { apiGet, certificatesOf } from '../helpers/certificateRecords';
import { gotoWithRetry } from '../helpers/flutter';

// TEMPORARY read-only check for the bug ticket data of source-list-stocktype-example.ts (no changes in Dev).
// Run: npx playwright test -c playwright.source-list-stocktype-example.config.ts source-list-stocktype-check

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/source-list-stocktype-example';
const COMPANY = 'TESTCO1120163623';
const REFS = ['DIR-000736', 'DIR-000737', 'REP-000008'];
const log = (s: string) => { console.log(`CHECK ${s}`); fs.appendFileSync(`${OUT}/check.txt`, `${s}\n`); };

runAsUser();

test('read-only check of the ticket data', async ({ page }) => {
  await gotoWithRetry(page, '/');
  const all = await apiGet<Array<Record<string, unknown>>>(page, 'transactions');
  for (const t of all.filter((x) => x.companyCode === COMPANY)) log(`transaction ${t.id} type ${t.type ?? t.transactionType ?? '?'} status ${t.status}`);
  for (const ref of REFS) {
    const certs = await certificatesOf(page, ref).catch((e) => { log(`${ref} certificates: error ${String(e).slice(0, 150)}`); return []; });
    for (const c of certs) log(`${ref} certificate ${JSON.stringify(c)}`);
  }
  const reps = await new ReplacementPage(page).replacements();
  for (const r of reps.filter((x) => x.companyCode === COMPANY)) log(`replacement ${r.id} ${r.stockType} ${r.sourceCertificateNumber} -> ${r.newCertificateNumber} ${r.status}`);
  const src = await new ReplacementPage(page).sourceCertificates(COMPANY);
  log(`source list now: ${JSON.stringify(src)}`);
});
