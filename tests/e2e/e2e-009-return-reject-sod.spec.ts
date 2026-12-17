import { expect, Page } from '@playwright/test';
import { test } from '../fixtures';
import { runJourney } from './framework/scenario';
import { setUpCompany } from './framework/world';
import { issue, issueStatus, notificationsAbout } from './framework/flows';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransactionPage } from '../pages/TransactionPage';
import { STORAGE_STATE } from '../../playwright.config';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { routeGstatic } from '../helpers/gstatic';
import { anyDialog } from '../helpers/dialogs';

// E2E-009: the approval workflow's other paths, with notifications at every hand-off. Direct issue returned by the Team
// Leader -> encoder notified, corrects and resubmits -> approved; a second direct issue rejected -> encoder notified, no
// further actions; a third encoded by an account that also holds the approver roles -> it cannot approve its own work.
// Stories: SL-007 review (STS-40: return / resubmit, SoD), SL-004 notifications (STS-43), TR-012 status (STS-36).

/** The encoder sends a corrected (Returned) transaction back: Submit for approval on its page. */
async function resubmit(page: Page, ref: string) {
  await gotoWithRetry(page, `/transactions/${ref}`);
  await enableFlutterSemantics(page);
  const sent = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/submit`), { timeout: 20_000 });
  // Dev 2026-11-24 names it "Submit for Approval".
  await page.getByRole('button', { name: /^Submit for approval/i }).click({ timeout: 30_000 });
  const confirm = anyDialog(page).getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
  if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
  const res = await sent;
  expect(res.status(), `resubmitting ${ref}`).toBeLessThan(300);
}

test('E2E-009 Return for correction, resubmission, rejection and separation of duties, with notifications', ({ browser }, testInfo) =>
  runJourney(browser, testInfo, 'E2E-009', async (e, j) => {
    let returned = '';
    let rejected = '';

    await j.stage('Set up a fresh company with two stockholders', (s) => setUpCompany(e, s, { label: 'E2E-009 review paths' }));

    await j.stage('Team Leader returns a direct issue for correction', async (s) => {
      ({ ref: returned } = await issue(e, { remarks: 'E2E-009 to be returned' }));
      j.state.returned = returned;
      s.note(returned);
      await TransactionPage.reviewAs(e.browser, (await e.approverAccounts()).firstApprover, returned, 'Return', 'E2E-009: please correct the remarks');
      // Intended (STS-40): Returned, encoder notified. The tester saw Return act as Reject in Dev (2026-11-24): tagged.
      await s.check('the direct issue is Returned', async () => expect(await issueStatus(e, returned)).toMatch(/Returned/), { knownIssue: 'DEV-RETURN-AS-REJECT' });
      await s.check('the encoder is notified it was returned', async () => expect(await notificationsAbout(e, returned)).toMatch(/returned/i), { knownIssue: 'DEV-RETURN-AS-REJECT' });
    });

    // Not critical: when Dev offers no correction / resubmission (DEV-RETURN-AS-REJECT) the stage is a Known bug and the
    // journey goes on with the reject and SoD stages. Each step is a tagged check that ends the stage when it fails.
    await j.stage('Encoder corrects and resubmits; Team Leader approves', async (s) => {
      const dp = new DirectIssuePage(e.page);
      const known = { knownIssue: 'DEV-RETURN-AS-REJECT' } as const;
      if (!(await s.check('Edit is offered on the returned direct issue', async () => {
        await dp.findInList(returned);
        const edit = await dp.rowAction(returned, /^Edit$/i);
        await e.page.keyboard.press('Escape');
        expect(edit, `${returned}: Actions > Edit`).not.toBeNull();
      }, known))) return;
      if (!(await s.check('the correction is saved and the status stays Returned', async () => {
        const saved = await dp.correct(returned, 'E2E-009 corrected remarks');
        expect(String(saved.status ?? 'Returned')).toMatch(/Returned/i);
      }, known))) return;
      if (!(await s.check('Submit for approval sends it back under the same reference', () => resubmit(e.page, returned), known))) return;
      await s.check('back with the Team Leader under the same reference', async () => expect(await issueStatus(e, returned)).toMatch(/Pending 1st-Level Review|For 1st Approval/i));
      await s.check('the Team Leader is notified again', async () => expect(await notificationsAbout(e, returned, 'firstApprover')).toMatch(/review|approv/i));
      await TransactionPage.reviewAs(e.browser, (await e.approverAccounts()).firstApprover, returned, 'Approve', 'Approved after correction');
      await s.check('the corrected direct issue is Approved', async () => expect(await issueStatus(e, returned)).toMatch(/Approved/));
      await s.check('the encoder is notified it was approved', async () => expect(await notificationsAbout(e, returned)).toMatch(/approved/i));
    }, { critical: false });

    await j.stage('Team Leader rejects another direct issue', async (s) => {
      ({ ref: rejected } = await issue(e, { holder: 1, remarks: 'E2E-009 to be rejected' }));
      j.state.rejected = rejected;
      s.note(rejected);
      await TransactionPage.reviewAs(e.browser, (await e.approverAccounts()).firstApprover, rejected, 'Reject', 'E2E-009: not supported by the documents');
      await s.check('the direct issue is Rejected', async () => expect(await issueStatus(e, rejected)).toMatch(/Rejected/));
      await s.check('the encoder is notified it was rejected', async () => expect(await notificationsAbout(e, rejected)).toMatch(/rejected/i));
      // Dev 2026-11-24: a Rejected row offers View, Print transaction and Download PDF (read-only); nothing that changes it.
      await s.check('a rejected direct issue can only be viewed', async () => {
        const dp = new DirectIssuePage(e.page);
        await dp.findInList(rejected);
        expect(await dp.rowAction(rejected, /^(Edit|Print certificate|Reprint|Post transaction|Submit)/i), `${rejected}: an action that changes it`).toBeNull();
      });
    }, { critical: false });

    await j.stage('An encoder who also holds the approver roles cannot approve their own direct issue', async (s) => {
      // The Admin account holds every system role (2026-10-30), so it can encode and reach the approval screens.
      const context = await e.browser.newContext({ storageState: STORAGE_STATE });
      await routeGstatic(context);
      try {
        const page = await context.newPage();
        const dp = new DirectIssuePage(page);
        const { ref } = await dp.create(e.testInfo, e.tx(), { shares: 10, stockholder: e.need().holders[0], remarks: 'E2E-009 own transaction (SoD)' });
        j.state.ownTransaction = ref;
        s.note(`${ref} encoded by the Admin account`);
        await dp.openApproval(ref);
        const approve = dp.reviewDialog.getByRole('button', { name: /^Approve/ }).or(page.getByRole('button', { name: /^(Approve|Endorse)/ })).last();
        await s.check('Approve is not available on their own transaction', async () => expect(await approve.isEnabled().catch(() => false)).toBe(false));
      } finally {
        await context.close();
      }
    }, { critical: false });
  }));
