import { test as base } from '@playwright/test';
import { CompanyPage, CompanyData, newCompanyData } from './pages/CompanyPage';
import { UsersPage, UserData, newUserData } from './pages/UsersPage';
import { RolesPage } from './pages/RolesPage';
import { StockholdersPage, StockholderData, newStockholderData, ShareClassesPage } from './pages/MaintenancePage';
import { USER_STATE, userSessionMessage, userSessionReady } from './helpers/roles';
import { routeGstatic } from './helpers/gstatic';

interface Fixtures {
  /** Request this in tests that create companies: every test company is deactivated afterwards, pass or fail. */
  companyCleanup: void;
  /** Request this in tests that create users: every test user is deactivated afterwards, pass or fail. */
  userCleanup: void;
  /** Request this in tests that create custom roles: every test role is deactivated afterwards, pass or fail. */
  roleCleanup: void;
  /** A freshly created test company, opened on the Companies page, deactivated at the end. */
  ownedCompany: { co: CompanyPage; data: CompanyData };
  /** A freshly created test user, opened on the Users page, deactivated at the end. */
  ownedUser: { up: UsersPage; data: UserData };
  /** Request this in tests that create stockholders: every test stockholder is deactivated afterwards, pass or fail. */
  stockholderCleanup: void;
  /** A freshly created test stockholder, opened on the Stockholders list, deactivated at the end. */
  ownedStockholder: { sp: StockholdersPage; data: StockholderData; code: string };
  /** A freshly created test company (deactivated at the end) with Maintenance > Company Shares open. Runs as the User role, who may add share classes. */
  shareEnv: { co: CompanyPage; data: CompanyData; shares: ShareClassesPage };
}

export const test = base.extend<Fixtures>({
  // CanvasKit / fonts from gstatic through Playwright's own fetch (see helpers/gstatic.ts), else the app may stay blank.
  context: async ({ context }, use) => {
    await routeGstatic(context);
    await use(context);
  },
  companyCleanup: async ({ page }, use) => {
    await use();
    await new CompanyPage(page).cleanup();
  },
  userCleanup: async ({ page }, use) => {
    await use();
    await new UsersPage(page).cleanup();
  },
  roleCleanup: async ({ page }, use) => {
    await use();
    await new RolesPage(page).cleanup();
  },
  stockholderCleanup: async ({ page }, use) => {
    await use();
    await new StockholdersPage(page).cleanup();
  },
  ownedStockholder: async ({ page }, use) => {
    const sp = new StockholdersPage(page);
    const data = newStockholderData();
    try {
      await sp.openTab();
      const { stockholderCode: code } = await sp.create(data);
      await sp.search(data.name);
      await use({ sp, data, code });
    } finally {
      await sp.cleanup();
    }
  },
  shareEnv: async ({ page }, use) => {
    const co = new CompanyPage(page);
    const data = newCompanyData();
    try {
      await co.openCompanies();
      await co.create(data);
      const shares = new ShareClassesPage(page);
      await shares.openList();
      await use({ co, data, shares });
    } finally {
      await co.cleanup();
    }
  },
  ownedCompany: async ({ page }, use) => {
    const co = new CompanyPage(page);
    const data = newCompanyData();
    try {
      await co.openCompanies();
      await co.create(data);
      await use({ co, data });
    } finally {
      await co.cleanup();
    }
  },
  ownedUser: async ({ page }, use) => {
    const up = new UsersPage(page);
    const data = newUserData();
    try {
      await up.openUsers();
      await up.create(data);
      await use({ up, data });
    } finally {
      await up.cleanup();
    }
  },
});

/**
 * Call at the top of a spec whose cases run as the User role (Company, Stockholder and Company Share cases, per the
 * Sprint 1 corrections): the whole file uses the saved User session and is Blocked when that account is not available.
 */
export function runAsUser() {
  test.use({ storageState: USER_STATE });
  test.beforeEach(() => {
    test.skip(!userSessionReady(), userSessionMessage());
  });
}

export { expect } from '@playwright/test';
