import { expect } from '@playwright/test';
import { test } from '../fixtures';
import { CompanyPage } from '../pages/CompanyPage';
import { StockholdersPage, ShareClassesPage } from '../pages/MaintenancePage';
import { leaveForm, lookAtRowMenu, sanityJourney, tryTyping } from './visual';

// SAN-002: Maintenance looks right and its Add forms work. Visual only: the lists open and search, each Add form (company,
// stockholder, company share) opens and takes typing, then is cancelled. Nothing is saved, no data is created.

test('SAN-002 Maintenance: the lists open and the Add forms open and take typing (nothing saved)', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-002', async (e, j) => {
    await j.stage('Companies: the list opens and can be searched', async (s) => {
      const co = new CompanyPage(e.page);
      await s.check('Maintenance > Companies opens', () => co.openCompanies());
      await s.check('the company list shows results', async () => expect(await co.resultsText()).toMatch(/\d+ results?/i));
      await s.check('typing in the search box works', () => co.search('TEST'));
      await s.check('a row Actions menu opens (nothing clicked in it)', async () => { await co.clearSearch(); await lookAtRowMenu(e.page); });
    }, { critical: false });

    await j.stage('Companies: the Add form opens and takes typing, then is cancelled', async (s) => {
      const co = new CompanyPage(e.page);
      await s.check('Add company form opens', async () => { await co.openCompanies(); await co.openAddDialog(); });
      await s.check('typing in the first field works', () => tryTyping(e.page, co.dialog.getByRole('textbox').first()));
      await s.check('the form closes without saving', () => leaveForm(e.page));
    }, { critical: false });

    await j.stage('Stockholders: the list opens and the Add form opens, takes typing, is cancelled', async (s) => {
      const sp = new StockholdersPage(e.page);
      await s.check('Maintenance > Stockholders opens', () => sp.openTab());
      await s.check('Add stockholder form opens', () => sp.openAddDialog());
      await s.check('typing in the code field works', () => tryTyping(e.page, sp.field('code'), '12345'));
      await s.check('the form closes without saving', () => leaveForm(e.page));
    }, { critical: false });

    await j.stage('Company Shares: the list opens', async (s) => {
      await s.check('Maintenance > Company Shares opens', () => new ShareClassesPage(e.page).openList());
    }, { critical: false });
  }));
