import { Locator, Page, expect } from '@playwright/test';
import { test } from '../fixtures';
import { CompanyPage } from '../pages/CompanyPage';
import { StockholdersPage, ShareClassesPage, StockTypesPage } from '../pages/MaintenancePage';
import { TransactionPage } from '../pages/TransactionPage';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransferPage } from '../pages/TransferPage';
import { RedemptionPage } from '../pages/RedemptionPage';
import { AmendmentPage } from '../pages/AmendmentPage';
import { ReplacementPage } from '../pages/ReplacementPage';
import { VoidPage } from '../pages/VoidPage';
import { AppShell } from '../pages/AppShell';
import { enableFlutterSemantics, gotoWithRetry } from '../helpers/flutter';
import { anyDialog } from '../helpers/dialogs';
import { isProd, prodSessionFile, hasProdSession } from '../helpers/prodSessions';
import { expectNoError, leaveFormAndCheck, provokeFieldErrors, sanityJourney, tryTyping, typeIntoEveryField } from './visual';
import type { Stage } from '../e2e/framework/journey';

// SAN-011: every input field of every Add form takes typing, and the forms show their own error messages. Run as the three
// roles: User (+1) opens each Maintenance and transaction Add form, the Admin (virgelio.santos_actionlabs; only Settings) each Settings form, type a sample into every text field, type wrong
// values (letters in number fields, a bad email, an emptied first field) to see the validation messages, and cancel; the
// Viewer (+3) must not be offered any Add form and only types into the search boxes. NOTHING IS SAVED: no Save, Submit or Print
// is pressed and every write request is blocked (tests/sanity/visual.ts).

const ADMIN_STATE = '.auth/user.json'; // on production: the saved admin session (.auth/prod/state.json)

type Opener = [name: string, open: (page: Page) => Promise<unknown>, scope?: (page: Page) => Locator];

/** A side panel that is not a dialog (Settings forms): the smallest element holding both a text field and a Cancel button. */
const panelScope = (page: Page) => page.locator('flt-semantics')
  .filter({ has: page.getByRole('textbox') })
  .filter({ has: page.getByRole('button', { name: 'Cancel', exact: true }) }).last();

const MAINTENANCE_FORMS: Opener[] = [
  ['Add company', async (p) => { const c = new CompanyPage(p); await c.openCompanies(); await c.openAddDialog(); }],
  ['Add stockholder', async (p) => { const c = new StockholdersPage(p); await c.openTab(); await c.openAddDialog(); }],
  ['Add company share', async (p) => { const c = new ShareClassesPage(p); await c.openList(); await c.openAddDialog(); }],
];

// The Admin has no Maintenance or Transactions menu (production, 2026-11-27): its forms are in Settings.
const ADMIN_FORMS: Opener[] = [
  ['Add user', async (p) => {
    await gotoWithRetry(p, '/settings');
    await enableFlutterSemantics(p);
    await new AppShell(p).settingsTab('Users & Roles');
    await p.getByRole('button', { name: /^Add (a )?user/i }).first().click();
    await p.waitForTimeout(1500);
  }, panelScope],
  ['Add stock type', async (p) => { await new StockTypesPage(p).openSettingsTab(); await p.getByRole('button', { name: /^Add (a record|stock type)/i }).first().click(); await p.waitForTimeout(1500); }, panelScope],
];

const TRANSACTION_FORMS: Opener[] = [
  ['Subscription', (p) => new SubscriptionPage(p).openForm()],
  ['Direct issue', (p) => new DirectIssuePage(p).openForm()],
  ['Transfer', (p) => new TransferPage(p).openForm()],
  ['Redemption', (p) => new RedemptionPage(p).openForm()],
  ['Amendment', (p) => new AmendmentPage(p).openForm()],
  ['Replacement', (p) => new ReplacementPage(p).openForm()],
  ['Voiding', (p) => new VoidPage(p).openForm()],
];

/** One form: open it, type into every field, provoke the validation messages, close it without saving. */
async function checkForm(s: Stage, page: Page, [name, open, scope]: Opener) {
  const form = scope ? scope(page) : anyDialog(page).first();
  await s.check(`${name}: the form opens`, async () => {
    try {
      await open(page);
      await expect(form).toBeVisible();
    } catch (err) {
      // say what the screen offered, so a renamed button is obvious in the result
      const buttons = await page.getByRole('button').evaluateAll((els) => els.map((x) => (x.getAttribute('aria-label') || x.textContent || '').trim()).filter(Boolean).slice(0, 25)).catch(() => []);
      throw new Error(`${String(err).split('\n')[0]} (buttons on screen: ${buttons.join(' | ')})`);
    }
  });
  await s.check(`${name}: every text field takes typing`, async () => {
    const { typed, skipped } = await typeIntoEveryField(page, form);
    s.note(`${name}: typed into ${typed.length} field(s)${skipped.length ? `; not typed (read-only or picker): ${skipped.join(', ')}` : ''}`);
  });
  await s.check(`${name}: wrong values show the form's error messages`, async () => {
    const messages = await provokeFieldErrors(page, form);
    s.note(`${name}: ${messages.length ? `messages shown: ${messages.join(' | ')}` : 'no message shown before Save (checked on Save only)'}`);
  });
  await s.check(`${name}: the form closes without saving`, () => leaveFormAndCheck(page, form));
}

const caseName = (form: string) => `Verify every field of the ${form} form takes typing and shows its error messages`;

// One stage per test case of the scenario (the export pairs case n with stage n): stage 1 is the User sign-in the framework
// makes, then every form of the User, the two Admin forms and the two Viewer cases, in the order of the test cases.
test('SAN-011 Form fields: Admin and User type into every field and see the error messages, Viewer cannot open the forms (nothing saved)', async ({ browser }, testInfo) => {
  await sanityJourney(browser, testInfo, 'SAN-011', async (e, j) => {
    const only = process.env.SAN011_ONLY; // e.g. SAN011_ONLY=admin re-runs one role (other stages are skipped)
    const runs = (role: string) => !only || only === role;

    for (const form of [...MAINTENANCE_FORMS, ...TRANSACTION_FORMS]) {
      await j.stage(caseName(form[0]), async (s) => {
        if (!runs('user')) return;
        await checkForm(s, e.page, form);
      }, { critical: false });
    }

    // The Admin has only Settings forms; one signed-in context serves both stages and is closed at the end.
    let admin: Awaited<ReturnType<typeof browser.newContext>> | undefined;
    let adminPage: Page | undefined;
    try {
      for (const form of ADMIN_FORMS) {
        await j.stage(caseName(form[0]), async (s) => {
          if (!runs('admin')) return;
          admin ??= await e.browser.newContext({ storageState: isProd(testInfo) ? prodSessionFile('admin') : ADMIN_STATE });
          adminPage ??= await admin.newPage();
          await checkForm(s, adminPage, form);
        }, { critical: false });
      }
    } finally {
      await admin?.close().catch(() => undefined);
    }

    // Production: +3 is saved as .auth/prod/finalApprover.json (the 'secondApprover' session); +3 is the Viewer account.
    const viewer = isProd(testInfo) ? 'secondApprover' : 'viewer';
    await j.stage('Verify the Viewer is offered no Add form', async (s) => {
      if (!runs('viewer')) return;
      if (isProd(testInfo) && !hasProdSession('secondApprover')) { s.note('No +3 session saved for production: not checked'); return; }
      await e.as(viewer, async (page) => {
        await s.check('the header shows the VIEWER role', async () => expect((await new AppShell(page).signedInUser()).roles).toContain('VIEWER'));
        await s.check('Maintenance opens without "Add a record"', async () => {
          await new CompanyPage(page).openMaintenance();
          await expectNoError(page);
          await expect(page.getByRole('button', { name: 'Add a record' })).toHaveCount(0);
        });
        await s.check('Transactions opens without "Add a transaction"', async () => {
          await new TransactionPage(page).openTransactions();
          await expectNoError(page);
          await expect(page.getByRole('button', { name: 'Add a transaction' })).toHaveCount(0);
        });
      });
    }, { critical: false });

    await j.stage('Verify the Viewer can type in the search box', async (s) => {
      if (!runs('viewer')) return;
      if (isProd(testInfo) && !hasProdSession('secondApprover')) { s.note('No +3 session saved for production: not checked'); return; }
      await e.as(viewer, async (page) => {
        await s.check('the company search box takes typing', async () => {
          await new CompanyPage(page).openMaintenance();
          await tryTyping(page, new CompanyPage(page).searchBox, 'TEST');
        });
      });
    }, { critical: false });
  });
});
