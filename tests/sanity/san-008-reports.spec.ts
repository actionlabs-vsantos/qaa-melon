import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { ReportsPage } from '../pages/ReportsPage';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { expectNoError, sanityJourney } from './visual';

// SAN-008: every report of the Reports menu opens. Visual only: the list is read from the menu itself (so a new report is
// checked automatically), each report is opened and must show its heading and no error. No report is printed or exported.

const NOT_REPORTS = /^(Clear|Print|Search|Export|Actions|Notifications|Sign out|Collapse sidebar|Users & Roles.*|Certificate Numbering.*|Stock Types.*|Prev|Next)$/;

test('SAN-008 Reports: every report in the Reports menu opens (nothing printed)', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-008', async (e, j) => {
    let reports: string[] = [];

    await j.stage('Read the Reports menu', async (s) => {
      await s.check('the Reports menu lists its reports', async () => {
        const page = e.page;
        await gotoWithRetry(page, '/reports');
        await enableFlutterSemantics(page);
        const group = page.getByRole('group', { name: 'Reports', exact: true });
        await expect(group).toBeVisible({ timeout: 30_000 });
        await group.getByRole('button').first().click();
        await page.waitForTimeout(1500);
        const names = await page.getByRole('button').evaluateAll((els) => els.map((x) => (x.getAttribute('aria-label') || x.textContent || '').trim()));
        // The reports follow the top-level entries (Transactions, Approvals, Maintenance; Inquiry and Reports themselves are unnamed groups).
        const from = Math.max(...['Sign out', 'Transactions', 'Approvals', 'Maintenance'].map((n) => names.indexOf(n))) + 1;
        const tail = names.slice(from).filter(Boolean);
        const end = tail.findIndex((n) => NOT_REPORTS.test(n));
        reports = (end < 0 ? tail : tail.slice(0, end)).filter((n) => n !== 'Transaction History' && n !== 'Stock Certificate History' && n !== 'Activity Audit Trail'); // the Audit Trail is the Admin's (SAN-001)
        s.note(`${reports.length} reports: ${reports.join(', ')}`);
        expect(reports.length, 'reports in the menu').toBeGreaterThanOrEqual(10);
      });
    });

    await j.stage('Open every report', async (s) => {
      const rp = new ReportsPage(e.page);
      for (const name of reports) {
        await s.check(`Reports > ${name}`, async () => {
          const group = e.page.getByRole('group', { name: 'Reports', exact: true });
          if (!(await e.page.getByRole('button', { name, exact: true }).isVisible().catch(() => false))) {
            await group.getByRole('button').first().click();
            await e.page.waitForTimeout(1000);
          }
          await e.page.getByRole('button', { name, exact: true }).click();
          await expect(e.page.getByRole('heading', { level: 2 })).toBeVisible({ timeout: 30_000 });
          await e.page.waitForTimeout(2500);
          expect(await rp.title(), `heading of ${name}`).not.toBe('');
          await expectNoError(e.page);
        });
      }
    }, { critical: false });
  }));
