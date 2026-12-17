import { test } from '../fixtures';
import { AppShell } from '../pages/AppShell';
import { isProd, prodSessionFile } from '../helpers/prodSessions';
import { gotoWithRetry, enableFlutterSemantics } from '../helpers/flutter';
import { expectNoError, lookAtNotifications, sanityJourney } from './visual';

// SAN-009: the Settings tabs open and the notification bell works. Visual only: tabs are looked at, nothing is added,
// edited or removed. The encoder sees Users & Roles and Certificate Numbering; the Admin sees Users & Roles and Stock Types.

test('SAN-009 Settings and notifications: the Settings tabs and the notification panel open (nothing changed)', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-009', async (e, j) => {
    await j.stage('The encoder opens its Settings tabs', async (s) => {
      const shell = new AppShell(e.page);
      await gotoWithRetry(e.page, '/settings');
      await enableFlutterSemantics(e.page);
      await e.page.waitForTimeout(3000);
      await s.check('Settings > Certificate Numbering', async () => { await shell.settingsTab('Certificate Numbering'); await expectNoError(e.page); });
      // Users & Roles is not offered to the encoder on production (Dev shows it): looked at only when it is there.
      const usersTab = e.page.getByRole('button', { name: 'Users & Roles Users & Roles' });
      if (await usersTab.isVisible().catch(() => false)) await s.check('Settings > Users & Roles', async () => { await shell.settingsTab('Users & Roles'); await expectNoError(e.page); });
      else s.note('The encoder has no Users & Roles tab');
      await s.check('the notification panel opens', () => lookAtNotifications(e.page));
    }, { critical: false });

    await j.stage('The Admin opens its Settings tabs', async (s) => {
      const context = await e.browser.newContext({ storageState: isProd(testInfo) ? prodSessionFile('admin') : '.auth/user.json' });
      try {
        const page = await context.newPage();
        const shell = new AppShell(page);
        await gotoWithRetry(page, '/settings');
        await enableFlutterSemantics(page);
        await page.waitForTimeout(3000);
        for (const tab of ['Users & Roles', 'Stock Types'] as const) {
          await s.check(`Settings > ${tab}`, async () => { await shell.settingsTab(tab); await expectNoError(page); });
        }
        await s.check('the notification panel opens', () => lookAtNotifications(page));
      } finally {
        await context.close();
      }
    }, { critical: false });
  }));
