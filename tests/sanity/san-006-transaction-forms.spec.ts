import { test } from '../fixtures';
import { SubscriptionPage } from '../pages/SubscriptionPage';
import { DirectIssuePage } from '../pages/DirectIssuePage';
import { TransferPage } from '../pages/TransferPage';
import { RedemptionPage } from '../pages/RedemptionPage';
import { AmendmentPage } from '../pages/AmendmentPage';
import { ReplacementPage } from '../pages/ReplacementPage';
import { VoidPage } from '../pages/VoidPage';
import { leaveForm, sanityJourney } from './visual';

// SAN-006: every transaction form still opens from Transactions > Add a transaction (Companies: Subscription, Direct
// issue, Transfer, Redemption, Amendment; Certificates: Replacement, Voiding). Nothing is saved; each form is closed
// again. A form the page object cannot find any more blocks its stage and the stages after it (blocked() stops the test),
// so the forms with the oldest, steadiest layout come first.

test('SAN-006 Transaction forms: every Add a transaction form opens', ({ browser }, testInfo) =>
  sanityJourney(browser, testInfo, 'SAN-006', async (e, j) => {
    const forms: Array<[string, () => Promise<unknown>]> = [
      ['Subscription', async () => { const p = new SubscriptionPage(e.page); await p.openForm(); await leaveForm(e.page); }],
      ['Direct issue', async () => { const p = new DirectIssuePage(e.page); await p.openForm(); await p.cancel(); }],
      ['Transfer', async () => { const p = new TransferPage(e.page); await p.openForm(); await p.cancel(); }],
      ['Redemption', async () => { const p = new RedemptionPage(e.page); await p.openForm(); await p.cancel(); }],
      ['Amendment', async () => { const p = new AmendmentPage(e.page); await p.openForm(); await leaveForm(e.page); }],
      ['Replacement', async () => { const p = new ReplacementPage(e.page); await p.openForm(); await p.cancel(); }],
      ['Voiding', async () => { const p = new VoidPage(e.page); await p.openForm(); await p.closeForm(); }],
    ];
    for (const [name, open] of forms) {
      await j.stage(`The ${name} form opens`, async (s) => { await s.check(`${name} form`, open); }, { critical: false });
    }
  }));
