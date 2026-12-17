import { test, expect } from '@playwright/test';
import { TransactionHistoryPage } from '../../../tests/pages/TransactionHistoryPage';
import { CertificateHistoryPage } from '../../../tests/pages/CertificateHistoryPage';
import { ReportsPage } from '../../../tests/pages/ReportsPage';
import { AuditTrailPage } from '../../../tests/pages/AuditTrailPage';
import { rec, signedIn, open, demo, narrate } from './manual';

// Inquiry (transaction / certificate history), every report of the Reports menu, Activity Audit Trail. Read-only.

const REPORTS = [
  'Company Listing', 'Stockholder Listing', 'Certificate Listing', 'Stockholding Per Stockholder', 'Consolidated Stockholdings',
  'Stockholdings Per Stock Certificate', 'Subscription Payment Report', 'Not Fully Paid Subscription Report', 'Direct Issue Report',
  'Stock Transfer Report', 'Stock Certificate Replacement Report', 'Redemption Report', 'Amendment Report',
];

test('05 Inquiry and reports', async ({ browser }) => {
  test.setTimeout(90 * 60_000);
  const d = demo();
  expect(d.company, 'run 02 Maintenance first').toBeTruthy();
  const code = d.company!.code;
  const { page, close } = await signedIn(browser, 'admin');
  const sidebar = async (group: 'Inquiry' | 'Reports', item: string) => {
    await open(page, '/transactions', 3000);
    const button = page.getByRole('button', { name: item, exact: true });
    if (!(await button.isVisible().catch(() => false))) await page.getByRole('group', { name: group, exact: true }).getByRole('button').first().click();
    await page.waitForTimeout(800);
    await button.click();
    await page.waitForTimeout(3500);
  };
  try {
    // ---------------------------------------------------------------- inquiry
    rec.begin('20-tx-history', 'Transaction history', { role: 'All users' });
    await sidebar('Inquiry', 'Transaction History');
    const th = new TransactionHistoryPage(page);
    await rec.show('Transaction History lists every transaction of a company, optionally narrowed to a stockholder, a certificate and transaction types.', page);
    narrate(th, 'pickCompany', 'In **Company**, type the company code or name and pick the company in the list (required).', (o) => o.company);
    await th.pickCompany(code);
    await th.search();
    await rec.show('The results list each transaction with its date, type, reference no., certificates and shares. Use the row\'s Actions to view its details; Print / Download PDF give the list as a PDF.', page);
    await rec.endAsync();

    rec.begin('20-cert-history', 'Stock certificate history', { role: 'All users' });
    await sidebar('Inquiry', 'Stock Certificate History');
    const ch = new CertificateHistoryPage(page);
    narrate(ch, 'pickCompany', 'In **Company code**, type the company code or name and pick the company in the list.', (o) => o.companyCode);
    await ch.pickCompany(code);
    await ch.enterCertificate(String(d.diSubCert ?? d.diCert));
    await ch.chooseStockType('Common').catch(() => undefined);
    // Not ch.search(): it leaves a response wait behind when Search is disabled, which later closes the page.
    const search = page.getByRole('button', { name: 'Search', exact: true });
    if (await search.isEnabled().catch(() => false)) await search.click();
    else await rec.say('Click **Search** (it unlocks once the company and the certificate no. are filled in).', page, search);
    await page.waitForTimeout(4000);
    await rec.show('The page shows the certificate (holder, shares, status) and its whole history: issued, transferred, replaced, voided, reprinted ...', page);
    await rec.endAsync();

    // ---------------------------------------------------------------- reports
    const rp = new ReportsPage(page);
    for (const [i, name] of REPORTS.entries()) {
      const id = `21-report-${String(i + 1).padStart(2, '0')}`;
      rec.begin(id, name, { role: 'All users' });
      try {
        await sidebar('Reports', name);
        const sub = await rp.subtext().catch(() => '');
        if (sub) rec.setIntro(sub);
        if (await rp.companySearch.isVisible().catch(() => false) || await page.getByRole('button', { name: 'All companies' }).count()) {
          await rec.quiet(() => rp.pickCompany(code));
          await rec.say('In **Company**, type the company code or name and pick the company. Set the other parameters if needed (stock type, dates, status ...).', page,
            page.getByRole('group', { name: /Stock type|Status|Date range|Company/ }).first());
        } else if (await rp.stockholderSearch.isVisible().catch(() => false)) {
          await rec.quiet(() => rp.searchAndSelect('stockholder', d.holders![0]));
          await rec.say('In **Stockholder**, type the stockholder code or name and pick the stockholder.', page, rp.stockholderSearch);
        }
        await page.waitForTimeout(2500);
        await rec.show('The preview shows the report\'s rows (with totals on the last page).', page);
        await rec.say('Click **Print** to open the report as a PDF, or **Export CSV** to download it for a spreadsheet.', page,
          [rp.print, page.getByRole('button', { name: /^Export CSV$/ })]);
      } catch (err) {
        console.log(`${name}: ${String(err).slice(0, 300)}`);
      }
      await rec.endAsync();
    }

    // ---------------------------------------------------------------- audit trail
    rec.begin('22-audit', 'Search the audit trail', { role: 'All users' });
    const at = new AuditTrailPage(page);
    await sidebar('Reports', 'Activity Audit Trail');
    await rec.show('The Activity Audit Trail lists every action in the system, newest first: who did what, on which record, when, and the outcome.', page);
    await at.search(String(d.di), 'Entity');
    await rec.show('Pick what to search in (User, Action or Entity), type the text and click Search. Use the From / To dates to narrow the period.', page);
    const row = page.getByRole('row').filter({ has: page.getByRole('cell') }).first();
    if (await row.isVisible().catch(() => false)) {
      await at.view(row).catch(() => undefined);
      await rec.show('View shows the full entry, including the values before and after the change. Entries cannot be changed or deleted.', page);
      await rec.quiet(() => page.keyboard.press('Escape'));
    }
    await rec.endAsync();
  } finally {
    rec.end();
    await close();
  }
});
