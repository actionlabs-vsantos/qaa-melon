import fs from 'node:fs';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { USER_STATE } from '../helpers/roles';
import { routeGstatic } from '../helpers/gstatic';
import { ReplacementPage } from '../pages/ReplacementPage';
import { apiGet, certificatesOf } from '../helpers/certificateRecords';
import { pdfLines } from '../helpers/pdfText';
import { ownTxData } from '../helpers/reusableTxData';

// TEMPORARY discovery probe for STS-32 (TR-007 Replacement Certificate Format): how a replacement is printed in Dev now
// (confirm only, or the Print certificate dialog / preview / PDF / reprint), what the certificate PDFs and preview data
// say about the indicator, and which certificate records carry "Treasury". Read-only unless RF_PRINT=1.
// Run: npx playwright test -c playwright.replacement-format-probe.config.ts

const OUT = 'C:/Users/v.santos/AppData/Local/Temp/replacement-format-probe';
fs.mkdirSync(OUT, { recursive: true });

test.use({ storageState: USER_STATE });

const menuItems = (page: Page) => page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));

async function session(page: Page) {
  const seen = page.waitForRequest((r) => /\/api\//.test(r.url()) && !!r.headers().authorization, { timeout: 90_000 });
  await new ReplacementPage(page).openTransactions();
  const r = await seen;
  return { base: r.url().replace(/\/api\/.*/, '/api'), headers: { authorization: r.headers().authorization } };
}

test('replacement certificate format', async ({ page, context }) => {
  test.setTimeout(900_000);
  await routeGstatic(context);
  page.on('response', async (r) => {
    const u = r.url();
    if (!/\/api\/(certificates|transactions\/replacements)/.test(u) || r.request().method() === 'GET' && /replacements\?/.test(u)) return;
    const body = r.request().method() !== 'GET' ? ` REQ=${(r.request().postData() ?? '').slice(0, 600)}` : '';
    const ct = r.headers()['content-type'] ?? '';
    console.log(`API ${r.request().method()} ${u} ${r.status()} ${ct}${body} RES=${/pdf/.test(ct) ? '<pdf>' : (await r.text().catch(() => '')).slice(0, 1500)}`);
  });
  page.on('download', (d) => console.log(`DOWNLOAD ${d.suggestedFilename()} ${d.url()}`));
  if (process.env.RF_SKIP_MAIN) return;
  const rp = new ReplacementPage(page);
  const { base, headers } = await session(page);
  const get = async (path: string) => page.request.get(`${base}/${path}`, { headers });
  const post = async (path: string, data: unknown) => page.request.post(`${base}/${path}`, { headers, data });

  // 1. Replacements by status
  const all = await rp.replacements();
  const byStatus = new Map<string, typeof all>();
  for (const r of all) byStatus.set(r.status, [...(byStatus.get(r.status) ?? []), r]);
  console.log(`REPLACEMENTS ${all.length}: ${[...byStatus.entries()].map(([s, l]) => `${s}=${l.length}`).join(', ')}`);
  const pick = (s: string) => (byStatus.get(s) ?? []).sort((a, b) => b.id.localeCompare(a.id))[0];
  const picks = ['Submitted', 'PendingFirstApproval', 'Approved', 'Posted'].map((s) => pick(s)).filter(Boolean);
  for (const r of picks) console.log(`PICK ${r.status}: ${JSON.stringify(r)}`);

  // 2. Certificate records of the printed ones
  for (const r of picks.filter((x) => x.newCertificateNumber)) console.log(`RECORDS ${r.id}: ${JSON.stringify(await certificatesOf(page, r.id))}`);

  // 3. Row actions per status
  for (const r of picks) {
    const actions = await rp.rowActions(r.id).catch((e) => [`ERR ${String(e).slice(0, 200)}`]);
    console.log(`ROW ACTIONS ${r.id} (${r.status}): ${JSON.stringify(actions)}`);
  }

  // 4. Print of a Submitted one: confirm or dialog? (cancelled unless RF_PRINT)
  const sub = pick('Submitted');
  if (sub) {
    await rp.openList();
    await rp.listRow(sub.id).getByRole('button', { name: 'Actions' }).click();
    await page.waitForTimeout(1500);
    await page.getByRole('menuitem', { name: /^Print certificate/ }).click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${OUT}/print-${sub.id}.png`, fullPage: true });
    const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
    console.log(`PRINT UI ${sub.id}: ${(await dlg.innerText().catch(() => '')).replace(/\n/g, ' | ')}`);
    console.log(`PRINT UI buttons: ${JSON.stringify(await dlg.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim())))}`);
    console.log(`PRINT UI aria: ${(await dlg.ariaSnapshot().catch(() => '')).slice(0, 4000)}`);
    const previewBtn = dlg.getByRole('button', { name: 'Preview', exact: true });
    if (await previewBtn.isVisible().catch(() => false)) {
      await previewBtn.click();
      await page.waitForTimeout(5000);
      await page.screenshot({ path: `${OUT}/preview-${sub.id}.png`, fullPage: true });
      console.log(`PREVIEW UI: ${(await page.getByRole('alertdialog').or(page.getByRole('dialog')).last().innerText().catch(() => '')).replace(/\n/g, ' | ')}`);
    }
    if (process.env.RF_PRINT) {
      page.once('popup', (p) => { console.log(`POPUP ${p.url()}`); p.close().catch(() => undefined); });
      await page.getByRole('button', { name: /^Print( certificate)?$/ }).last().click();
      await page.waitForTimeout(6000);
      await page.screenshot({ path: `${OUT}/printed-${sub.id}.png`, fullPage: true });
      console.log(`AFTER PRINT: ${(await page.getByRole('alertdialog').or(page.getByRole('dialog')).last().innerText().catch(() => '')).replace(/\n/g, ' | ')}`);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
    const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
    if (await cancel.isVisible().catch(() => false)) await cancel.click();
  }

  // 5. Certificate document / preview endpoints for replacements and a direct issue
  const company = ownTxData().company;
  const txs = await apiGet<Array<{ id: string; companyCode: string; status: string; type?: string }>>(page, 'transactions');
  const dirPosted = txs.filter((t) => t.companyCode === company && /^DIR-/.test(t.id) && /Posted/i.test(t.status)).map((t) => t.id).sort().reverse()[0];
  const dirPending = txs.filter((t) => t.companyCode === company && /^DIR-/.test(t.id) && /Pending|Approved/i.test(t.status)).map((t) => t.id).sort().reverse()[0];
  console.log(`DIR posted=${dirPosted} pending/approved=${dirPending}`);
  const refs = [...picks.filter((x) => x.newCertificateNumber).map((x) => x.id), dirPosted, dirPending].filter(Boolean) as string[];
  for (const ref of refs) {
    for (const mode of ['SystemTemplate', 'VecoPrePrinted']) {
      const res = await get(`certificates/print/${ref}/document?mode=${mode}`);
      const ct = res.headers()['content-type'] ?? '';
      if (res.status() === 200 && /pdf/.test(ct)) {
        const buf = await res.body();
        fs.writeFileSync(`${OUT}/${ref}-${mode}.pdf`, buf);
        console.log(`DOC ${ref} ${mode} 200 ${buf.length} bytes LINES:\n  ${pdfLines(buf).join('\n  ')}`);
      } else console.log(`DOC ${ref} ${mode} ${res.status()} ${ct} ${(await res.text().catch(() => '')).slice(0, 400)}`);
    }
    const pv = await post('certificates/preview', { transactionId: ref, mode: 'SystemTemplate' });
    console.log(`PREVIEW API ${ref} ${pv.status()} ${(await pv.text()).slice(0, 1500)}`);
  }

  // 6. Which certificate records carry an indicator (Treasury / Replacement)? Redemptions, transfers, direct issues.
  const scan = txs.filter((t) => /^(RED|TRF)-/.test(t.id)).map((t) => t.id).sort().reverse().slice(0, 60);
  const counts: Record<string, number> = {};
  for (let i = 0; i < scan.length; i += 10) {
    await Promise.all(scan.slice(i, i + 10).map(async (id) => {
      const recs = await certificatesOf(page, id).catch(() => []);
      for (const c of recs) {
        const k = `${id.slice(0, 3)} indicator=${c.indicator || '""'} origin=${c.origin} status=${c.status}`;
        counts[k] = (counts[k] ?? 0) + 1;
        if (c.indicator) console.log(`INDICATOR ${id}: ${JSON.stringify(c)}`);
      }
    }));
  }
  console.log(`INDICATOR COUNTS ${JSON.stringify(counts, null, 1)}`);
});

test('redemption treasury certificates', async ({ page, context }) => {
  test.setTimeout(600_000);
  await routeGstatic(context);
  const { base, headers } = await session(page);
  const txs = await apiGet<Array<{ id: string; companyCode: string; status: string }>>(page, 'transactions');
  console.log(`PREFIXES ${JSON.stringify([...new Set(txs.map((t) => t.id.replace(/-\d+$/, '')))])}`);
  const posted = txs.filter((r) => /^RED-/.test(r.id) && /Posted/i.test(r.status)).sort((a, b) => b.id.localeCompare(a.id)).slice(0, 6);
  console.log(`RED statuses ${JSON.stringify(txs.filter((r) => /^RED-/.test(r.id)).map((r) => `${r.id}:${r.status}`))}`);
  for (const r of posted) {
    const recs = await certificatesOf(page, r.id).catch((e) => `ERR ${e}`);
    console.log(`RED ${r.id} ${r.status} ${JSON.stringify(r).slice(0, 600)}\n  RECORDS ${JSON.stringify(recs)}`);
    const doc = await page.request.get(`${base}/certificates/print/${r.id}/document?mode=SystemTemplate`, { headers });
    const ct = doc.headers()['content-type'] ?? '';
    console.log(`  DOC ${doc.status()} ${ct} ${/pdf/.test(ct) ? pdfLines(await doc.body()).join(' | ') : (await doc.text()).slice(0, 300)}`);
  }
  // Buy-back replacements: holder and indicator
  const rp = new ReplacementPage(page);
  for (const r of (await rp.replacements()).filter((x) => x.replacementReason === 'Buy-back' && x.newCertificateNumber)) {
    console.log(`BUYBACK ${r.id} ${r.status} src ${r.sourceCertificateNumber} -> ${r.newCertificateNumber} RECORDS ${JSON.stringify(await certificatesOf(page, r.id))}`);
  }
});
