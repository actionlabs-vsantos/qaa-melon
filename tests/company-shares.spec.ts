import { test, expect, runAsUser } from './fixtures';
import { ShareClassData, ShareClassesPage, StockTypesPage } from './pages/MaintenancePage';
import type { Browser, Page, Response } from '@playwright/test';
import { uniqueSuffix } from './helpers/flutter';
import { STORAGE_STATE } from '../playwright.config';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Company Share Maintenance (user story MDM-003). The cases run as the User role: Admin has no share:list permission.
// Every test creates its own company (shareEnv, deactivated afterwards) and adds the company shares to it, so no real
// company data is touched. Company shares can't be deleted or deactivated; they stay on the deactivated test company.
// Not automated (see tests/blocked-cases.spec.ts): TC-265 (needs a certificate issued by a transaction).

runAsUser(); // these cases run as the User role (TDR-USR-002), not Admin

// The configured stock types, as Settings > Stock Types loads them. Only Admin (or a role with the stock_type permissions)
// may open that list, so it is read in a separate Admin session while the case itself runs as User.
const configuredStockTypes = async (browser: Browser) => {
  const calls: string[] = [];
  let list: Array<Record<string, unknown>> | undefined;
  const onResponse = async (r: Response) => {
    if (r.request().method() !== 'GET' || !/\/api\/stock-?types(\?|$)/i.test(r.url())) return;
    calls.push(`${r.url().split('/api/')[1]} -> HTTP ${r.status()}`);
    // A plain list before; a page ({ content: [...], totalElements }) since 2026-11-24: ask again for every item at once.
    let body = r.ok() ? await r.json().catch(() => undefined) : undefined;
    if (body && !Array.isArray(body) && Number(body.totalElements ?? 0) > (body.content ?? []).length) {
      const url = new URL(r.url());
      url.searchParams.set('page', '0');
      url.searchParams.set('size', String(body.totalElements));
      const all = await r.frame().page().request.get(url.toString(), { headers: r.request().headers() }).catch(() => null);
      if (all?.ok()) body = await all.json();
    }
    if (body) list = Array.isArray(body) ? body : body.content ?? body.items;
  };
  const admin = await browser.newContext({ storageState: STORAGE_STATE });
  try {
    const page = await admin.newPage();
    page.on('response', onResponse);
    await new StockTypesPage(page).openTab().catch(() => undefined); // checked below with what the server answered
    await page.waitForTimeout(1000);
  } finally {
    await admin.close();
  }
  expect(list, `Settings > Stock Types could not load the configured stock types (${calls.join(', ') || 'no stock types request'})`).toBeTruthy();
  return list!.map((t) => String(t.description ?? t.name ?? '')).filter(Boolean);
};

async function expectDropdownMatchesConfiguration(browser: Browser, shares: ShareClassesPage) {
  const configured = await configuredStockTypes(browser);
  await shares.openList();
  await shares.openAddDialog();
  const offered = await shares.stockTypeOptions();
  await shares.cancelDialog();
  const missing = [...new Set(configured)].filter((name) => !offered.includes(name));
  const extra = offered.filter((name) => !configured.includes(name));
  expect(missing, `configured stock types missing from the dropdown (it offers: ${offered.join(', ')})`).toEqual([]);
  expect(extra, 'the dropdown must not offer anything that is not configured').toEqual([]);
}

/** Clicks Save and checks that nothing was saved: no successful create call and the dialog stays open. */
async function expectSaveBlocked(shares: ShareClassesPage, what: string) {
  const res = await shares.saveAndCapture();
  await shares.page.waitForTimeout(1000);
  expect(res === null || res.status() >= 400, `${what}: the record must not be saved`).toBe(true);
  await expect(shares.dialog, `${what}: the dialog stays open`).toBeVisible();
}

test.describe('Add company share', () => {
  test('TC-252 Verify adding a company share record with valid details', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000000', par: '1.00' });
    await expect(shares.page.getByText(/created/i).first(), 'confirmation message').toBeVisible();
    await shares.filterByCompany(data.code);
    const row = shares.shareRow(data.code, 'Common');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(data.name);
    await expect(row).toContainText('1,000,000');
    await expect(row).toContainText('₱1.00');
  });

  test('TC-253 Verify company search and Company Name autofill', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    const match = await shares.searchCompany(data.code);
    await expect(match, 'the search offers the company with its name').toHaveAccessibleName(`${data.code} · ${data.name}`);
    const before = await shares.look(shares.companyName);
    await match.click();
    await expect(shares.companyName, 'Company Name is read-only').toBeDisabled();
    expect(await shares.changedSince(shares.companyName, before), 'Company Name must be filled in after choosing the company').toBe(true);
    // The disabled field's text can't be read: save and check the name the record got.
    await shares.fillForm({ stockType: 'Common', authorized: '1000', par: '1' });
    expect((await shares.saveAndCapture())?.status()).toBeLessThan(300);
    await expect(shares.dialog).toBeHidden({ timeout: 15_000 });
    expect((await shares.record(data.code, 'Common'))?.companyName, 'autofilled Company Name').toBe(data.name);
  });

  test('TC-254 Verify searching a non-existing or inactive company', async ({ shareEnv }) => {
    const { co, shares, data } = shareEnv;
    // Non-existing company
    const missing = await shares.searchCompany(`NOCO${uniqueSuffix()}`);
    await shares.page.waitForTimeout(1000);
    await expect(missing, 'nothing may be offered for a code that does not exist').toHaveCount(0);
    await shares.fillForm({ authorized: '1000', par: '1' });
    await expectSaveBlocked(shares, 'non-existing company');
    await expect(shares.dialog.getByText('Select a company first.')).toBeVisible();
    // Inactive company: deactivate this test's own company, then search for it
    await co.deactivateAll(data.code);
    const inactive = await shares.searchCompany(data.code);
    await shares.page.waitForTimeout(1000);
    await expect(inactive, 'an inactive company may not be offered').toHaveCount(0);
    await shares.fillForm({ authorized: '1000', par: '1' });
    await expectSaveBlocked(shares, 'inactive company');
    await expect(shares.dialog.getByText('Select a company first.')).toBeVisible();
  });

  test('TC-255 Verify Stock Type dropdown uses the configured stock types', async ({ browser, shareEnv }) => {
    await expectDropdownMatchesConfiguration(browser, shareEnv.shares);
  });

  // Same check as TC-255, from the Master Data side: Company Shares is the master data module that has a Stock type dropdown.
  test('TC-179 Verify the stock type list is used in Master Data modules', async ({ browser, shareEnv }) => {
    await expectDropdownMatchesConfiguration(browser, shareEnv.shares);
  });

  test('TC-256 Verify mandatory fields on Add Company Share', async ({ shareEnv }) => {
    const { shares } = shareEnv;
    await shares.openAddDialog();
    await expectSaveBlocked(shares, 'blank form');
    await expect(shares.companyCode, 'Company Code is highlighted').toHaveAttribute('aria-invalid', 'true');
    await expect(shares.dialog.getByText('Select a company first.')).toBeVisible();
    for (const name of ['Authorized shares', 'Par value (₱)']) {
      await expect(shares.field(name), `${name} is highlighted`).toHaveAttribute('aria-invalid', 'true');
    }
    await expect(shares.dialog.getByText('Required', { exact: true })).toHaveCount(2);
    await shares.cancelDialog();
  });

  test('TC-257 Verify Authorized Shares and Par Value input validation', async ({ shareEnv }) => {
    test.setTimeout(300_000); // seven values, each saved and checked
    const { shares, data } = shareEnv;
    const invalid: Array<[string, string, string]> = [
      ['Authorized shares', '0', '1'], ['Authorized shares', '-1', '1'], ['Authorized shares', 'ABC', '1'], ['Authorized shares', '10.5', '1'],
      ['Par value', '1000', '0'], ['Par value', '1000', '-1'], ['Par value', '1000', 'ABC'],
    ];
    const accepted: string[] = [];
    await shares.openAddDialogFor(data.code);
    for (const [field, authorized, par] of invalid) {
      if (!(await shares.dialog.isVisible())) await shares.openAddDialogFor(data.code); // the previous value was saved
      await shares.fillForm({ stockType: 'Common', authorized, par });
      const res = await shares.saveAndCapture();
      await shares.page.waitForTimeout(1500);
      if ((res && res.status() < 300) || !(await shares.dialog.isVisible())) accepted.push(`${field}: authorized ${authorized} / par ${par}`);
    }
    expect(accepted, 'invalid values that were saved instead of being rejected').toEqual([]);
  });
});

test.describe('Computation', () => {
  test('TC-258 Verify Authorized Capital Stock is computed automatically', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.openAddDialogFor(data.code);
    await expect(shares.totalAmount, 'Auth. Capital Stock is read-only').not.toBeEditable();
    const empty = await shares.look(shares.totalAmount);
    await shares.fillForm({ stockType: 'Common', authorized: '1000000', par: '1.50' });
    expect(await shares.changedSince(shares.totalAmount, empty), 'Auth. Capital Stock must update while typing').toBe(true);
    expect((await shares.saveAndCapture())?.status()).toBeLessThan(300);
    await expect(shares.dialog).toBeHidden({ timeout: 15_000 });
    expect((await shares.record(data.code, 'Common'))?.totalAmount).toBe(1_500_000);
    await shares.filterByCompany(data.code);
    await expect(shares.shareRow(data.code, 'Common')).toContainText('₱1,500,000.00');
  });

  test('TC-259 Verify recomputation when Authorized Shares or Par Value changes before saving', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.openAddDialogFor(data.code);
    await shares.fillForm({ stockType: 'Common', authorized: '1000000', par: '1.50' });
    const first = await shares.picture(shares.totalAmount);
    await shares.fillForm({ par: '2.00' }); // changed before saving
    expect(await shares.picture(shares.totalAmount), 'Auth. Capital Stock must follow the new par value').not.toBe(first);
    expect((await shares.saveAndCapture())?.status()).toBeLessThan(300);
    await expect(shares.dialog).toBeHidden({ timeout: 15_000 });
    await shares.filterByCompany(data.code);
    await expect(shares.shareRow(data.code, 'Common'), 'the saved total follows the changed par value').toContainText('₱2,000,000.00');
  });

  test('TC-260 Verify computation with large numbers and decimals', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '999999999', par: '0.01' });
    await shares.create(data.code, { stockType: 'Preferred', authorized: '999999999', par: '0.333' });
    await shares.filterByCompany(data.code);
    await expect(shares.shareRow(data.code, 'Common')).toContainText('₱9,999,999.99');
    await expect(shares.shareRow(data.code, 'Preferred')).toContainText('₱332,999,999.67');
  });

  test('TC-261 Verify computed share fields are read-only', async ({ shareEnv }) => {
    const { shares } = shareEnv;
    await shares.openAddDialog();
    for (const name of ['Auth. capital stock (₱)', 'Next subscription no.', 'Next certificate no.', 'Next treasury no.',
      'Total subscribed shares', 'Total issued shares', 'Total redeemed shares', 'Total treasury shares']) {
      await expect(shares.field(name), `"${name}" must be system-computed and read-only`).not.toBeEditable();
    }
    await shares.cancelDialog();
  });

  test('TC-293 Verify total share fields are recomputed when Subscribed, Issued, Redeemed or Treasury Shares change', async ({ shareEnv }, testInfo) => {
    const { shares, data } = shareEnv;
    const changed = (field: string, before: number) => shares.changedSince(shares.field(field), before);
    await shares.openAddDialogFor(data.code);
    await shares.fillForm({ stockType: 'Common', authorized: '1000000', par: '1.00' });
    const pairs: Array<[keyof ShareClassData, string, string, string]> = [
      ['subscribed', 'Subscribed shares', 'Total subscribed shares', '100'], ['issued', 'Issued shares', 'Total issued shares', '50'],
      ['redeemed', 'Redeemed shares', 'Total redeemed shares', '5'], ['treasury', 'Treasury shares', 'Total treasury shares', '10'],
    ];
    for (const [key, input, total, value] of pairs) {
      const field = shares.field(input);
      if (!(await field.isEditable())) {
        expect.soft(false, `"${input}" must accept a value (it is read-only)`).toBe(true);
        continue;
      }
      const before = await shares.look(shares.field(total));
      await shares.fillForm({ [key]: value });
      expect.soft(await changed(total, before), `"${total}" must be recomputed when ${input} is entered`).toBe(true);
    }
    const subscribedTotal = await shares.look(shares.field('Total subscribed shares'));
    await shares.fillForm({ subscribed: '150' });
    expect.soft(await changed('Total subscribed shares', subscribedTotal), 'Total subscribed must follow the change to 150').toBe(true);
    await testInfo.attach('share balances after entry', { body: await shares.dialog.screenshot(), contentType: 'image/png' });
    expect((await shares.saveAndCapture())?.status()).toBeLessThan(300);
    await expect(shares.dialog).toBeHidden({ timeout: 15_000 });
    const saved = await shares.record(data.code, 'Common');
    expect.soft(saved?.totalSubscribedShares, 'saved Total subscribed').toBe(150);
    expect.soft(saved?.totalIssuedShares, 'saved Total issued').toBe(50);
    expect.soft(saved?.totalTreasuryShares, 'saved Total treasury').toBe(10);
  });
});

test.describe('Share records per stock type', () => {
  test('TC-262 Verify a company can have multiple company share records, one per stock type', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000', par: '1' });
    await shares.create(data.code, { stockType: 'Preferred', authorized: '500', par: '10' });
    await shares.filterByCompany(data.code);
    await expect(shares.shareRow(data.code, 'Common')).toHaveCount(1);
    await expect(shares.shareRow(data.code, 'Preferred')).toHaveCount(1);
  });

  test('TC-263 Verify duplicate stock type for the same company is rejected', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000', par: '1' });
    await shares.openAddDialogFor(data.code);
    await shares.fillForm({ stockType: 'Common', authorized: '2000', par: '1' });
    const res = await shares.saveAndCapture();
    await shares.page.waitForTimeout(1500);
    expect(res === null || res.status() >= 400, 'the duplicate must be rejected').toBe(true);
    await expect(shares.page.getByText(/already|duplicate|exists/i).first(), 'duplicate error message').toBeVisible();
    if (await shares.dialog.isVisible()) await shares.cancelDialog();
    expect((await shares.records()).filter((r) => r.companyCode === data.code && r.stockType === 'Common')).toHaveLength(1);
  });

  test('TC-264 Verify certificate numbering starts at 1 for each share class/series', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000', par: '1' });
    await shares.create(data.code, { stockType: 'Preferred', authorized: '500', par: '10' });
    const records = await shares.records();
    for (const type of ['Common', 'Preferred']) {
      const r = records.find((x) => x.companyCode === data.code && x.stockType === type);
      expect(r, `${type} record`).toBeTruthy();
      expect(String(r?.nextCertificateNumber), `${type}: Next Certificate No.`).toBe('1');
      expect(String(r?.nextSubscriptionNumber), `${type}: Next Subscription No.`).toBe('1');
      expect(String(r?.nextTreasNumber), `${type}: Next Treasury No.`).toBe('1');
      await shares.filterByCompany(data.code);
      await shares.view(data.code, type);
      await expect(shares.field('Next certificate no.')).toBeVisible();
      await shares.closeDialog();
    }
  });
});

test.describe('Edit restriction', () => {
  test('TC-266 Verify editing company share details is not allowed on the maintenance page', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000', par: '1' });
    await shares.filterByCompany(data.code);
    const actions = await shares.rowActions(data.code, 'Common');
    await shares.page.keyboard.press('Escape');
    expect(actions.filter((a) => /edit|update|amend/i.test(a)), `row actions: ${actions.join(', ')}`).toEqual([]);
    await shares.view(data.code, 'Common');
    const fields = shares.dialog.getByRole('textbox');
    const count = await fields.count();
    expect(count).toBeGreaterThan(10);
    for (let i = 0; i < count; i++) {
      await expect(fields.nth(i), `${await fields.nth(i).getAttribute('aria-label')} must be read-only`).not.toBeEditable();
    }
    await expect(shares.dialog.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await shares.closeDialog();
  });

  test('TC-267 Verify the user is informed to use the Amendment module', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000', par: '1' });
    await shares.filterByCompany(data.code);
    await shares.view(data.code, 'Common');
    await expect(shares.dialog.getByText(/use the Amendment Module/i).first(), 'the user must be pointed to the Amendment module').toBeVisible();
    await shares.closeDialog();
  });

  // STS-179: Authorized Capital Stock is SEC regulated. Company shares have no Edit action, so the record is opened with View.
  test('TC-677 Verify Authorized Capital Stock cannot be edited on an existing company share record', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000', par: '1' });
    await shares.filterByCompany(data.code);
    const actions = await shares.rowActions(data.code, 'Common');
    await shares.page.keyboard.press('Escape');
    expect(actions.filter((a) => /edit|update/i.test(a)), `row actions: ${actions.join(', ')}`).toEqual([]);
    await shares.view(data.code, 'Common');
    await expect(shares.totalAmount, 'Auth. Capital Stock is disabled').toBeDisabled();
    for (const name of ['Authorized shares', 'Par value (₱)']) {
      await expect(shares.field(name), `${name} (Auth. Capital Stock is computed from it) is disabled`).toBeDisabled();
    }
    await expect(shares.dialog.getByText(/(use the Amendment Module|amendment transaction)/i).first(), 'amendment subtext').toBeVisible();
    await shares.closeDialog();
  });
});

test.describe('Share tracking', () => {
  test('TC-268 Verify viewing company share records', async ({ shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000000', par: '1.00', subscribed: '100', issued: '50', treasury: '10' });
    await shares.filterByCompany(data.code);
    const table = shares.page.getByRole('table');
    for (const header of ['Company code', 'Company name', 'Stock type', 'Authorized shares', 'Par value', 'Auth. capital stock']) {
      await expect(table.getByRole('columnheader', { name: header })).toBeVisible();
    }
    const row = shares.shareRow(data.code, 'Common');
    for (const text of [data.name, '1,000,000', '₱1.00', '₱1,000,000.00']) await expect(row).toContainText(text);
    const saved = await shares.record(data.code, 'Common');
    expect(saved, 'the record the screen loads').toMatchObject({ stockType: 'Common', authorizedShares: 1_000_000, parValue: 1, subscribedShares: 100, issuedShares: 50, treasuryShares: 10, redeemedShares: 0 });
    await shares.filterByCompany(data.code);
    await shares.view(data.code, 'Common');
    for (const name of ['Stock type', 'Authorized shares', 'Par value (₱)', 'Subscribed shares', 'Total subscribed shares', 'Issued shares',
      'Total issued shares', 'Redeemed shares', 'Total redeemed shares', 'Treasury shares', 'Total treasury shares', 'Next certificate no.']) {
      await expect(shares.field(name), `View shows ${name}`).toBeVisible();
    }
    await shares.closeDialog();
  });
});
