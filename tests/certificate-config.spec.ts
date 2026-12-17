import { test, expect } from './fixtures';
import { Browser, Page } from '@playwright/test';
import { CertificateNumberingPage, NumberingRow, ORIGINAL, REPLACEMENT, followsLast } from './pages/CertificateNumberingPage';
import { RolesPage, newRoleName } from './pages/RolesPage';
import { PermissionMatrix, rolesTall } from './helpers/rolePermissions';
import { USER_STATE, openAsRole, userSessionMessage, userSessionReady } from './helpers/roles';
import { withRoles } from './helpers/rotateRoles';
import { anyDialog } from './helpers/dialogs';

// SL-002 Stock Certificate Numbering (AC1..AC9). Test titles must start with the test case ID from the dashboard.
// Settings > Certificate Numbering > Certificate numbering is view-only: last issued and next number per company, share
// class and sequence. Access follows the role's "certificate" permissions (list, view), not the role name: the viewing
// cases run as the User account (mrap_test1), whose role grants them; the access cases give the shared Viewer account
// (mrap_test4) a custom role and always restore Viewer (withRoles). Issuance cases (AC3..AC6) are in blocked-cases.spec.ts.

test.use({ viewport: rolesTall });

const CERT_VIEW: PermissionMatrix = { Certificates: ['List', 'View'] };
// Settings (and so the Certificate Numbering tab) is only offered with config list/view; without it /settings sends the
// user to Maintenance. The access cases keep that and switch only the certificate permission.
const COMPANY_READ: PermissionMatrix = { Companies: ['List', 'View'], Configuration: ['List', 'View'] };
const describe = (r: NumberingRow) => `${r.company} / ${r.shareClass} / ${r.sequence}: last ${r.lastIssued}, next ${r.next}`;

/** Saves a screenshot in the test's output folder and attaches it to the result. */
async function shot(p: Page, name: string) {
  const path = test.info().outputPath(name + '.png');
  await p.screenshot({ path, fullPage: true });
  await test.info().attach(name, { path, contentType: 'image/png' });
}

test.describe('Viewing certificate numbering', () => {
  test.use({ storageState: USER_STATE });
  test.beforeEach(() => {
    test.skip(!userSessionReady(), userSessionMessage());
  });

  /** Opens the Certificate numbering tab as the User account and fails with the app's message when it is denied. */
  async function openAllowed(page: Page) {
    const cn = new CertificateNumberingPage(page);
    expect(await cn.openNumbering(), 'Settings offers the Certificate Numbering tab').toBe(true);
    expect(await cn.noAccessMessage(), 'the User account (role with certificate list/view) can load the numbering').toBe('');
    return cn;
  }

  test('TC-147 Verify an Authorized User can view certificate numbering per company and share class', async ({ page }) => {
    const cn = await openAllowed(page);
    const headers = await page.getByRole('columnheader').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    expect(headers).toEqual(expect.arrayContaining(['Company', 'Share class', 'Sequence', 'Last issued', 'Next number']));
    const rows = await cn.rows();
    expect(rows.length, 'numbering rows are listed').toBeGreaterThan(0);
    await shot(page, 'certificate-numbering-all');
    // Each share record has one Original issuance row and one Replacement (separate) row. A company can hold two share
    // records of the same class (e.g. ABOVANT / Common) and the table has no column to tell them apart, so per company +
    // share class the rows must come in Original / Replacement pairs.
    const groups = new Map<string, string[]>();
    for (const r of rows) groups.set(`${r.company} / ${r.shareClass}`, [...(groups.get(`${r.company} / ${r.shareClass}`) ?? []), r.sequence]);
    const count = (seqs: string[], s: string) => seqs.filter((x) => x === s).length;
    const wrong = [...groups]
      .filter(([, seqs]) => count(seqs, ORIGINAL) === 0 || count(seqs, ORIGINAL) !== count(seqs, REPLACEMENT) || count(seqs, ORIGINAL) * 2 !== seqs.length)
      .map(([k, seqs]) => `${k}: [${seqs.join(', ')}]`);
    expect.soft(wrong, 'every share record has one original and one replacement sequence').toEqual([]);
  });

  test('TC-148 Verify certificate numbering can be filtered per company', async ({ page }) => {
    const cn = await openAllowed(page);
    const all = await cn.rows();
    const code = all.find((r) => /^\d+$/.test(r.lastIssued))?.company ?? all[0]?.company;
    expect(code, 'a company to filter on').toBeTruthy();
    await cn.filterByCompany(code!);
    const shown = await cn.rows(code);
    await shot(page, 'certificate-numbering-one-company');
    const expected = all.filter((r) => r.company === code).map(describe).sort();
    expect(shown.map(describe).sort(), `only ${code}'s share classes are listed`).toEqual(expected);
  });

  test('TC-149 Verify certificate numbering is view-only', async ({ page }) => {
    const cn = await openAllowed(page);
    expect(await cn.editControls(), 'no edit, add or save control on the page').toEqual([]);
    // Clicking a number does not turn it into a field either.
    const firstNumber = page.getByRole('cell').filter({ hasText: /^\d+$/ }).first();
    await firstNumber.click();
    await page.waitForTimeout(1500);
    await expect(anyDialog(page), 'no edit dialog opens').toBeHidden();
    expect(await cn.editControls(), 'no field appears after clicking a number').toEqual([]);
  });

  test('TC-150 Verify the next certificate number follows the last issued number', async ({ page }) => {
    const cn = await openAllowed(page);
    const rows = await cn.rows();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => !followsLast(r)).map(describe), 'Next number = Last issued + 1 (1 when none issued)').toEqual([]);
  });

  test('TC-151 Verify a new share class starts at certificate number 1', async ({ page, shareEnv }) => {
    const { shares, data } = shareEnv;
    await shares.create(data.code, { stockType: 'Common', authorized: '1000', par: '1' });
    const cn = await openAllowed(page);
    await cn.filterByCompany(data.code);
    const rows = await cn.rows(data.code);
    await shot(page, 'certificate-numbering-new-company');
    for (const sequence of [ORIGINAL, REPLACEMENT]) {
      const r = rows.find((x) => x.shareClass === 'Common' && x.sequence === sequence);
      expect.soft(r, `Common / ${sequence} is listed`).toBeTruthy();
      expect.soft(r?.lastIssued, `Common / ${sequence}: no Last issued`).toBe('—');
      expect.soft(r?.next, `Common / ${sequence}: Next number`).toBe('1');
    }
  });
});

test.describe('Access by role permission', () => {
  test.setTimeout(600_000);

  /** Creates a custom role as Admin and returns its name. */
  async function newRole(page: Page, permissions: PermissionMatrix) {
    const rp = new RolesPage(page);
    const name = newRoleName('certnum');
    await rp.openRoles();
    await rp.create({ name, description: 'SL-002 automation (certificate numbering access)', permissions });
    return name;
  }

  /** Signs in as the Viewer account (holding the custom role) and reports what Certificate numbering shows. */
  async function signInAndLook(browser: Browser, label: string) {
    const session = await openAsRole(browser, 'viewer');
    try {
      const cn = new CertificateNumberingPage(session.page);
      const tab = await cn.openNumbering();
      const rows = tab ? await cn.rows() : [];
      const message = tab ? await cn.noAccessMessage() : '';
      await shot(session.page, label);
      return { tab, rows: rows.length, message };
    } finally {
      await session.close();
    }
  }

  const expectNoAccess = (seen: { tab: boolean; rows: number; message: string }, who: string) => {
    expect(seen.rows, `${who}: no certificate numbers are shown`).toBe(0);
    if (seen.tab) expect(seen.message, `${who}: a message says there is no access`).not.toBe('');
  };

  test('TC-152 Verify users without the certificate view permission cannot see certificate numbering', async ({ page, browser, roleCleanup }) => {
    const name = await newRole(page, COMPANY_READ);
    await withRoles(page, 'viewer', [name], async ({ refused }) => {
      expect(refused ?? '', 'the custom role can be assigned').toBe('');
      expectNoAccess(await signInAndLook(browser, 'no-certificate-permission'), 'role without certificate permissions');
    });
  });

  test('TC-306 Verify granting the certificate view permission to a role gives access to certificate numbering', async ({ page, browser, roleCleanup }) => {
    const name = await newRole(page, COMPANY_READ);
    await withRoles(page, 'viewer', [name], async ({ refused }) => {
      expect(refused ?? '', 'the custom role can be assigned').toBe('');
      expectNoAccess(await signInAndLook(browser, 'before-grant'), 'before the grant');
      const rp = new RolesPage(page);
      await rp.openRoles();
      await rp.editPermissions(name, CERT_VIEW);
      expect(await rp.granted(name), 'certificate list/view is now ticked').toMatchObject(CERT_VIEW);
      const after = await signInAndLook(browser, 'after-grant');
      expect(after.message, 'after the grant: no access message').toBe('');
      expect(after.rows, 'after the grant: certificate numbers are shown').toBeGreaterThan(0);
    });
  });

  test('TC-307 Verify removing the certificate view permission from a role removes access to certificate numbering', async ({ page, browser, roleCleanup }) => {
    const name = await newRole(page, { ...COMPANY_READ, ...CERT_VIEW });
    await withRoles(page, 'viewer', [name], async ({ refused }) => {
      expect(refused ?? '', 'the custom role can be assigned').toBe('');
      const before = await signInAndLook(browser, 'before-removal');
      expect(before.rows, 'before the removal: certificate numbers are shown').toBeGreaterThan(0);
      const rp = new RolesPage(page);
      await rp.openRoles();
      await rp.editPermissions(name, CERT_VIEW); // each click toggles, so this unticks list and view
      expect((await rp.granted(name)).Certificates ?? [], 'certificate list/view is now unticked').toEqual([]);
      expectNoAccess(await signInAndLook(browser, 'after-removal'), 'after the removal');
    });
  });
});
