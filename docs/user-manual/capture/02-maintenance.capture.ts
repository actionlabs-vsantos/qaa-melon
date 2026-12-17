import { test, expect } from '@playwright/test';
import { CompanyPage, newCompanyData } from '../../../tests/pages/CompanyPage';
import { ShareClassesPage, StockholdersPage, newStockholderData } from '../../../tests/pages/MaintenancePage';
import { dateStamp } from '../../../tests/helpers/testData';
import { anyDialog } from '../../../tests/helpers/dialogs';
import { rec, signedIn, open, decide, demo, saveDemo } from './manual';

// Chapters 3-6: Maintenance. Creates the manual's demo company (Sample Corporation), its share records and stockholders,
// and has each new record endorsed by the 1st Level Approver (Approvals > Company creation / ...).

const HOLDERS = ['Dela Cruz, Juan, Santos', 'Reyes, Maria Clara, Lopez', 'Garcia, Jose, Ramos'];

test('02 Maintenance', async ({ browser }) => {
  test.setTimeout(60 * 60_000);
  const { page, close } = await signedIn(browser, 'admin');
  const co = new CompanyPage(page);
  try {
    // ---------------------------------------------------------------- company
    const stamp = dateStamp();
    const company = newCompanyData({
      code: `SAMPLECO${stamp}`, name: 'Sample Corporation', businessName: 'Sample Corp.', businessNature: 'Holding company',
      incorporationDate: '01/15/2016', secRegNo: 'CS201601234', tin: '123456789000', president: 'Maria Santos',
      corporateSecretary: 'Jose Reyes', assistantSecretary: 'Ana Cruz',
      businessAddress: '1201 Sample Tower, Ayala Avenue, Makati City', principalAddress: '1201 Sample Tower, Ayala Avenue, Makati City',
      remarks: 'Demo company of the user manual',
    });
    // Once the demo data exists, the Add forms are captured as a dry run: filled in, Save outlined, then cancelled.
    const dry = !!demo().company;
    rec.begin('03-company-add', 'Add a company', { role: 'User' });
    await open(page, '/transactions');
    await page.getByRole('button', { name: 'Maintenance', exact: true }).click();
    await page.waitForTimeout(2500);
    await co.showCompaniesTab();
    await co.openAddDialog();
    await rec.show('The Add company form opens. Fields marked * are required.', page);
    await co.fillForm(dry ? { ...company, code: demo().company!.code } : company);
    if (dry) {
      await rec.say('Click **Save**. A message confirms that the company was sent to the 1st Level Approver. It becomes active once it is approved (see Approving new master data).', page, anyDialog(page).first().getByRole('button', { name: 'Save' }));
      await rec.quiet(() => co.cancelDialog());
      await rec.endAsync();
    } else {
      await co.save();
      await page.waitForTimeout(2500);
      await rec.show('The company is saved and sent to the 1st Level Approver for approval. It becomes active once it is approved (see Approving new master data).', page);
      await rec.endAsync();
      saveDemo({ company: { code: company.code, name: company.name } });

      rec.begin('06-mdm-review', 'Approve a new company, stockholder or share record', { role: '1st Level Approver' });
      await decide(browser, 'Company creation', company.code, 'Endorse', 'Company details checked', { record: true });
      await rec.endAsync();
    }
    const c = demo().company!;

    // ---------------------------------------------------------------- find / view / edit / deactivate
    rec.begin('03-company-find', 'Find and view a company', { role: 'All users' });
    await open(page, '/maintenance');
    await co.showCompaniesTab();
    await co.search(c.code);
    await co.rowAction(c.code, 'View');
    await page.waitForTimeout(1500);
    await rec.show('The Company details window shows every field of the record (read-only).', page);
    await rec.quiet(() => anyDialog(page).first().getByRole('button', { name: 'Close' }).last().click());
    await rec.endAsync();

    rec.begin('03-company-edit', 'Edit a company', { role: 'User' });
    await co.rowAction(c.code, 'Edit');
    await rec.say('Change the fields that need correcting (the Company code cannot be changed).', page);
    await rec.say('Click **Save**. The change is sent for approval like a new record.', page, anyDialog(page).first().getByRole('button', { name: 'Save' }));
    await rec.quiet(() => co.cancelDialog());
    await rec.endAsync();

    rec.begin('03-company-deactivate', 'Deactivate a company', { role: 'User' });
    await page.getByRole('row', { name: new RegExp(c.code) }).getByRole('button', { name: 'Actions' }).click();
    await page.waitForTimeout(800);
    await rec.say('Select **Deactivate** in the Actions menu.', page, page.getByRole('menuitem', { name: 'Deactivate' }));
    await rec.quiet(() => page.getByRole('menuitem', { name: 'Deactivate' }).click());
    await page.waitForTimeout(1200);
    await rec.say('Confirm with **Deactivate**. A deactivated company is kept (records are never deleted) but can no longer be used in new transactions. Use the **Company Status** filter (Active / Inactive / All) to find it again.', page, anyDialog(page).last().getByRole('button', { name: 'Deactivate' }));
    await rec.quiet(async () => {
      await anyDialog(page).last().getByRole('button', { name: 'Cancel' }).click();
      await page.waitForTimeout(800);
    });
    await rec.endAsync();

    // ---------------------------------------------------------------- company shares
    const shares = new ShareClassesPage(page);
    rec.begin('04-share-add', 'Add a company share record', { role: 'User' });
    await rec.quiet(() => shares.openList());
    await shares.openAddDialog();
    await rec.show('The Add company share form opens.', page);
    await rec.quiet(() => shares.cancelDialog());
    const match = await rec.quiet(() => shares.searchCompany(c.code));
    await rec.say('In **Company code**, type the company code or name and pick the company in the list. The company name is filled in.', page, match);
    await rec.quiet(() => match.click());
    await page.waitForTimeout(800);
    await shares.fillForm({ stockType: 'Common', authorized: '1000000', par: '1' });
    await rec.say('Check the computed fields (Auth. capital stock = authorized shares × par value).', page);
    if (demo().sharesDone) {
      await rec.say('Click **Save**. The share record is sent to the 1st Level Approver.', page, shares.dialog.getByRole('button', { name: 'Save' }));
      await rec.quiet(() => shares.cancelDialog());
      await rec.endAsync();
    } else {
      const res = await shares.saveAndCapture();
      expect(res?.status(), 'saving the share record').toBeLessThan(300);
      await page.waitForTimeout(2500);
      await rec.show('The share record is saved and sent to the 1st Level Approver.', page);
      await rec.endAsync();
      await rec.quiet(() => shares.create(c.code, { stockType: 'Redeemable Preferred', authorized: '1000000', par: '1' }));
      for (const t of ['Common', 'Redeemable Preferred']) await decide(browser, 'Company share creation', c.code, 'Endorse', `${t} share record checked`, { optional: true });
      // A second endorsement for the second record (the first call takes the first row of the company).
      await decide(browser, 'Company share creation', c.code, 'Endorse', 'Share record checked', { optional: true });
      saveDemo({ sharesDone: true });
    }

    rec.begin('04-share-view', 'Find and view company shares', { role: 'All users' });
    await rec.quiet(() => shares.openList());
    await shares.filterByCompany(c.code);
    await rec.show('The list shows each share record of the company: stock type, authorized shares, par value and authorized capital stock.', page);
    await shares.view(c.code, 'Common').catch(() => undefined);
    await page.waitForTimeout(1500);
    await rec.show('View shows the share balances of the record: authorized, subscribed, issued (paid-up), redeemed and treasury shares.', page);
    await rec.quiet(() => shares.closeDialog().catch(() => page.keyboard.press('Escape')));
    await rec.endAsync();

    // ---------------------------------------------------------------- stockholders
    const sp = new StockholdersPage(page);
    if (demo().holders) {
      rec.begin('05-holder-add', 'Add a stockholder', { role: 'User' });
      await rec.quiet(() => sp.openTab());
      await sp.openAddDialog();
      await rec.show('The Add stockholder form opens.', page);
      await sp.fillForm(newStockholderData({ code: demo().holders![0], name: HOLDERS[0], type: 'Individual', address: '12 Mabini Street, Cebu City', remarks: 'User manual demo stockholder', email: 'juan.delacruz@aboitiz.com' }));
      await rec.say('Click **Save**. The stockholder is sent to the 1st Level Approver.', page, sp.dialog.getByRole('button', { name: 'Save' }));
      await rec.quiet(() => sp.cancelDialog());
      await rec.endAsync();
    } else {
      const holders: string[] = [];
      const names: string[] = [];
      for (let i = 0; i < HOLDERS.length; i++) {
        const data = newStockholderData({ name: HOLDERS[i], type: 'Individual', address: ['12 Mabini Street, Cebu City', '45 Rizal Avenue, Quezon City', '8 Luna Street, Iloilo City'][i], remarks: 'User manual demo stockholder' });
        if (i === 0) {
          rec.begin('05-holder-add', 'Add a stockholder', { role: 'User' });
          await rec.quiet(() => sp.openTab());
          await sp.openAddDialog();
          await rec.show('The Add stockholder form opens.', page);
          await sp.fillForm(data);
          const res = await sp.saveAndCapture();
          expect(res?.status(), 'saving the stockholder').toBeLessThan(300);
          await page.waitForTimeout(2500);
          await rec.show('The stockholder is saved and sent to the 1st Level Approver.', page);
          await rec.endAsync();
          const body = await res!.json().catch(() => ({}));
          holders.push(body.stockholderCode || data.code);
        } else {
          const r = await rec.quiet(() => sp.create(data));
          holders.push(r.stockholderCode || data.code);
        }
        names.push(data.name);
        await page.waitForTimeout(1100);
      }
      const treasuryData = newStockholderData({ name: `${c.name} (TREASURY)`, type: 'Corporate', remarks: 'Treasury stockholder of the demo company' });
      const t = await rec.quiet(() => sp.create(treasuryData));
      saveDemo({ holders, holderNames: names, treasury: t.stockholderCode || treasuryData.code });
    }
    // Stockholder requests are listed by stockholder code.
    if (!demo().holdersEndorsed) {
      for (const code of [...demo().holders!, demo().treasury!]) await decide(browser, 'Stockholder creation', code, 'Endorse', 'Stockholder details checked', { optional: true });
      saveDemo({ holdersEndorsed: true });
    }

    rec.begin('05-holder-find', 'Find, view and edit a stockholder', { role: 'All users (Edit: User)' });
    await rec.quiet(() => sp.openTab());
    await sp.search(demo().holders![0]);
    await rec.show('Search by stockholder code or name. Filter by status (Active / Inactive) and type (Individual / Corporate) when needed.', page);
    await sp.rowAction(demo().holders![0], 'View');
    await page.waitForTimeout(1500);
    await rec.show('View shows the stockholder\'s details, including the TIN and the uploaded IDs.', page);
    await rec.quiet(() => sp.closeView().catch(() => page.keyboard.press('Escape')));
    await page.waitForTimeout(800);
    await sp.rowAction(demo().holders![0], 'Edit');
    await rec.say('To correct a stockholder, select **Edit** in the Actions menu, change the fields and click **Save**. The change is sent for approval.', page, sp.dialog.getByRole('button', { name: 'Save' }));
    await rec.quiet(() => sp.cancelDialog());
    await rec.endAsync();
  } finally {
    rec.end();
    await close();
  }
});
