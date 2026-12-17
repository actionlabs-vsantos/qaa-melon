import { test } from '@playwright/test';
import { routeGstatic } from '../../../tests/helpers/gstatic';
import { rec, signedIn, open } from './manual';

// Chapter 1: signing in, the screen layout, the side menu, notifications, signing out. Read-only.

test('01 Getting started', async ({ browser }) => {
  // Sign-in page: a clean browser (no saved session) opening the STS address shows the company PingOne sign-in.
  rec.begin('01-sign-in', 'Sign in', { role: 'All users' });
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await routeGstatic(context);
    const page = await context.newPage();
    await page.goto(process.env.STS_LOGIN_URL || process.env.BASE_URL || '/').catch(() => undefined);
    await page.waitForTimeout(6000);
    await rec.say('Open the Stock Transfer System address in Google Chrome or Microsoft Edge. You are sent to the company sign-in page (PingOne).', page);
    await rec.say('Sign in with your company account (email, password and, when asked, your passkey or PIN). Once you are signed in, the system opens on the Transactions page.');
    await context.close();
  }
  const { page, close } = await signedIn(browser, 'admin');
  try {
    await open(page, '/transactions', 4000);
    await rec.show('After signing in, the Transactions page is shown.', page);
    await rec.endAsync();

    rec.begin('01-layout', 'The screen layout', { role: 'All users' });
    const side = page.getByRole('button', { name: 'Transactions', exact: true }).first();
    await rec.say('**Side menu** (left): the pages you may open. Which items you see depends on your role.', page, [
      side, page.getByRole('button', { name: 'Approvals', exact: true }), page.getByRole('button', { name: 'Maintenance', exact: true }),
      page.getByRole('group', { name: 'Inquiry', exact: true }), page.getByRole('group', { name: 'Reports', exact: true }), page.getByRole('group', { name: 'Settings', exact: true }),
    ]);
    await rec.say('**Header** (top right): the notification bell with the number of unread notifications, your name and your role(s), and the Sign out button.', page, [
      page.getByRole('button', { name: /^Notifications/ }), page.getByRole('button', { name: 'Sign out' }),
    ]);
    await rec.say('**Work area**: the page title, its tabs, the filter bar (fill in the filters, then click Search; Clear empties them) and the results table with Prev / Next to page through the records.', page, [
      page.getByRole('button', { name: 'Search', exact: true }), page.getByRole('button', { name: 'Clear', exact: true }),
    ]);
    await rec.say('Each row has an **Actions** button with what you can do with that record (View, Edit, Print, Post, ...). The choices depend on the record\'s status and your role.', page, page.getByRole('button', { name: 'Actions' }).first());
    await rec.endAsync();

    rec.begin('01-side-menu', 'Use the side menu', { role: 'All users' });
    for (const g of ['Inquiry', 'Reports', 'Settings']) await page.getByRole('group', { name: g, exact: true }).getByRole('button').first().click();
    await page.waitForTimeout(800);
    await rec.show('Inquiry, Reports and Settings open a list of their pages. Click a page name to open it.', page);
    await page.getByRole('button', { name: 'Collapse sidebar' }).click().catch(() => undefined);
    await page.waitForTimeout(800);
    await rec.say('Click the **«** button next to the system name to collapse the side menu and get more room; click it again to expand it.', page);
    await page.getByRole('button', { name: /Expand sidebar|Collapse sidebar/ }).first().click().catch(() => undefined);
    await rec.endAsync();

    rec.begin('01-notifications', 'Notifications', { role: 'All users' });
    await open(page, '/transactions', 3000);
    await page.getByRole('button', { name: /^Notifications/ }).click();
    await page.waitForTimeout(2500);
    await rec.show('The Notifications page lists every notification sent to you, newest first.', page);
    await rec.say('Use the filter buttons (Pending review, Awaiting approval, Approved, Posted, Returned, ...) to see one kind only, and **All** / **Unread** to switch between every notification and the unread ones.', page, [
      page.getByRole('button', { name: 'All', exact: true }).last(), page.getByRole('button', { name: /^Unread/ }),
    ]);
    await rec.say('Click a notification to open the transaction or request it is about. Click **Mark all as read** to clear the unread counter.', page, page.getByRole('button', { name: 'Mark all as read' }));
    await rec.endAsync();

    rec.begin('01-sign-out', 'Sign out', { role: 'All users' });
    await open(page, '/transactions', 3000);
    await rec.say('Click the **Sign out** button (arrow icon) at the top right. Always sign out when you leave your computer.', page, page.getByRole('button', { name: 'Sign out' }));
    await rec.endAsync();
  } finally {
    rec.end();
    await close();
  }
});
