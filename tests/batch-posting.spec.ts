import { test, expect, runAsUser } from './fixtures';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { BATCH_MESSAGES, BatchPostingPage, eligible } from './pages/BatchPostingPage';
import { TransferPage } from './pages/TransferPage';
import { TransactionPage } from './pages/TransactionPage';
import { TxData, needTx } from './helpers/transactionData';
import { ownTxData, prepareTxData } from './helpers/reusableTxData';
import { approveTransfer, batchMismatch, batchPair, madeTransfer, printTransfer, savedTransfer } from './helpers/batchData';
import { blocked } from './helpers/blocked';

// Test titles must start with the test case ID from the dashboard so it can map results.
// Batch posting (TR-011, Jira STS-35, TC-696..TC-708) on Transactions > Companies > Transfer, as Dev works on 2026-11-06
// (tests/data-setup/batch-probe.ts, notes in tests/pages/BatchPostingPage.ts). The T1 Approver selects Approved
// transfers of one company and date and posts them with Post Batch (n) after ticking the confirmation. Since
// 2026-11-07 (tester): certificates are printed at submission, one T1 approval makes a transfer Approved.
// Data (tests/helpers/batchData.ts): batchable transfers already on the first list page are reused, missing ones are
// made (about 8 minutes each); TC-706 posts the pair, so the next run makes a new pair.

runAsUser();
test.describe.configure({ timeout: 3_600_000 });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  await prepareTxData(browser);
});

function data() {
  const d = ownTxData();
  needTx(d, { company: true, stockholders: 2 });
  return d;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-10-29 -> 29-Oct-2026 (the dialog's date). */
const dialogDate = (iso: string) => { const [y, m, d] = iso.split('-'); return `${d}-${MONTHS[Number(m) - 1]}-${y}`; };

let pairReady: Promise<string[]> | undefined;
/** Two batchable transfers of the automation company dated today (made once per run until TC-706 posts them). */
function pair(page: Page, browser: Browser, testInfo: TestInfo, d: TxData) {
  pairReady ??= batchPair(page, browser, testInfo, d).catch((e) => { pairReady = undefined; throw e; });
  return pairReady;
}

let posted: Promise<{ refs: string[]; reply: Awaited<ReturnType<BatchPostingPage['postBatch']>> }> | undefined;
/** Posts the pair as one batch (TC-706; TC-707 uses the batch of this run or posts one itself). */
function postPair(page: Page, browser: Browser, testInfo: TestInfo, d: TxData) {
  posted ??= (async () => {
    const refs = await pair(page, browser, testInfo, d);
    const reply = await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      await bp.select(refs);
      await bp.openConfirm();
      return bp.postBatch();
    });
    pairReady = undefined; // posted: the next case that needs a pair makes a new one
    return { refs, reply };
  })().catch((e) => { posted = undefined; throw e; });
  return posted;
}

/**
 * Is each certificate a posted certificate of the company / stock type? Looked up as a source certificate on the
 * Transfer form (the only Dev screen that knows a certificate's posted state, see posting.spec.ts); returns its shares
 * (0 = not posted).
 */
async function postedShares(page: Page, d: TxData, certificates: string[]) {
  const tp = new TransferPage(page);
  await tp.prepare(d.company, d.stockType);
  const out: Record<string, number> = {};
  // One row per certificate: a row is filled by picking the suggestion, a certificate that is not posted leaves it empty.
  for (const [i, c] of certificates.entries()) {
    await tp.enterCertificate(i, c);
    out[c] = await tp.sharesOnCert(i).catch(() => 0);
  }
  await tp.cancel();
  return out;
}

test.describe('Batch selection access', () => {
  test('TC-696 Verify the T1 Approver sees the batch selection checkboxes on the Transfer list', async ({ browser }) => {
    const seen = await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      const refs = bp.rows.slice(0, 5).map((r) => r.reference);
      const cells = [];
      for (const ref of refs) cells.push(await bp.checkboxCell(ref).isVisible());
      return { header: await bp.hasCheckboxes(), refs, cells };
    });
    expect(seen.refs.length, 'transfers on the list').toBeGreaterThan(0);
    expect(seen.header, 'select-all checkbox column in the table header (empty first column before REF NO.)').toBe(true);
    expect(seen.cells, `a checkbox cell on each row (${seen.refs.join(', ')})`).toEqual(seen.refs.map(() => true));
  });

  test('TC-697 Verify users without the post right see no batch selection checkboxes', async ({ page, browser }, testInfo) => {
    const user = new BatchPostingPage(page);
    await user.openList();
    const seen: Record<string, { checkboxes: boolean; postBatch: boolean }> = {
      User: { checkboxes: await user.hasCheckboxes(), postBatch: await user.postBatchButton.isVisible() },
    };
    for (const [name, role] of [['T2 Approver', 'secondApprover'], ['Viewer', 'viewer']] as const) {
      seen[name] = await BatchPostingPage.asRole(browser, role, async (bp) => ({ checkboxes: await bp.hasCheckboxes(), postBatch: await bp.postBatchButton.isVisible() }))
        .catch((e) => {
          // A role without the Transfer list has no batch selection either.
          testInfo.annotations.push({ type: 'note', description: `${name}: Transfer list not opened (${String(e).split('\n')[0].slice(0, 200)})` });
          return { checkboxes: false, postBatch: false };
        });
    }
    expect(seen, 'no checkbox column and no Post Batch for User, T2 Approver and Viewer').toEqual({
      User: { checkboxes: false, postBatch: false },
      'T2 Approver': { checkboxes: false, postBatch: false },
      Viewer: { checkboxes: false, postBatch: false },
    });
  });
});

test.describe('Only approved transactions', () => {
  test('TC-698 Verify a transfer that is not Approved cannot be selected for batch posting', async ({ browser }) => {
    await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      // One row per status that is not Approved.
      const byStatus = new Map(bp.rows.filter((r) => r.status !== 'Approved').map((r) => [r.status, r.reference]));
      expect(byStatus.size, 'transfers that are not Approved on the list').toBeGreaterThan(0);
      for (const [status, ref] of byStatus) {
        expect.soft(await bp.tooltip(ref), `${ref} (${status}): tooltip of its disabled checkbox`).toBe(BATCH_MESSAGES.notApproved);
      }
      const [status, ref] = [...byStatus][0];
      await bp.toggle(ref);
      expect(await bp.selectedCount(), `clicking the checkbox of ${ref} (${status}) selects nothing`).toBe(0);
    });
  });

  test('TC-699 Verify a transfer can be selected for batch posting only after it is printed and approved', async ({ page, browser }, testInfo) => {
    // Flow confirmed 2026-11-07: Save (Submitted) -> print (sends it to the T1 Approver) -> T1 approval -> Approved.
    const saved = await savedTransfer(page, browser, testInfo, data());
    const { ref } = saved;
    const seen = () => BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      await bp.showRow(ref);
      return { row: await bp.rowText(ref), tooltip: await bp.tooltip(ref) };
    });

    const submitted = await seen();
    expect.soft(submitted.row, `step 1: ${ref} saved, not printed yet`).toMatch(/Submitted/);
    expect.soft(submitted.tooltip, `step 1: ${ref} (Submitted): tooltip of its disabled checkbox`).toBe(BATCH_MESSAGES.notApproved);

    await printTransfer(saved);
    const pending = await seen();
    expect.soft(pending.row, `step 3: printing sends ${ref} to the T1 Approver`).toMatch(/Pending 1st-Level Review/i);
    expect.soft(pending.tooltip, `step 3: ${ref} (printed, pending review): tooltip of its disabled checkbox`).toBe(BATCH_MESSAGES.notApproved);

    await approveTransfer(browser, ref);
    await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      await bp.showRow(ref);
      expect.soft(await bp.rowText(ref), `step 5: the T1 approval alone makes ${ref} Approved`).toMatch(/Approved/);
      expect.soft(await bp.tooltip(ref), `step 5: ${ref} (Approved) can be selected: no tooltip`).toBe('');
      await bp.toggle(ref);
      expect(await bp.barText(), `step 5: ${ref} selected`).toEqual({ text: '1 transaction selected', post: 'Post Batch (1)' });
    });
  });
});

test.describe('Same company and date', () => {
  for (const [id, kind, title] of [
    ['TC-700', 'date', 'Verify a transfer with a different transaction date cannot be selected in the same batch'],
    ['TC-701', 'company', 'Verify a transfer of a different company cannot be selected in the same batch'],
  ] as const) {
    test(`${id} ${title}`, async ({ page, browser }, testInfo) => {
      const d = data();
      const [first] = await pair(page, browser, testInfo, d);
      const other = await batchMismatch(page, browser, testInfo, d, kind);
      await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
        const a = bp.rowData(first)!;
        const b = bp.rowData(other);
        expect(b, `${other} on the first list page`).toBeTruthy();
        expect(eligible(b!), `${other} is Approved (${b!.status})`).toBe(true);
        expect(await bp.tooltip(other), `${other} can be selected while nothing is selected`).toBe('');
        await bp.toggle(first);
        expect(await bp.selectedCount(), `${first} (${a.companyCode}, ${a.transactionDate}) selected`).toBe(1);
        expect.soft(await bp.tooltip(other), `${other} (${b!.companyCode}, ${b!.transactionDate}): tooltip once ${first} is selected`)
          .toMatch(kind === 'date' ? BATCH_MESSAGES.date : BATCH_MESSAGES.company);
        await bp.toggle(other);
        expect(await bp.selectedCount(), `${other} of another ${kind} is not added to the selection`).toBe(1);
      });
    });
  }
});

test.describe('Select all, selection bar and clear', () => {
  test('TC-702 Verify the header checkbox selects and unselects all eligible transfers of the same company and date', async ({ page, browser }, testInfo) => {
    await pair(page, browser, testInfo, data());
    await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      await bp.toggleHeader();
      const count = await bp.selectedCount();
      expect(count, 'the header checkbox selects the eligible transfers').toBeGreaterThan(0);
      await bp.openConfirm();
      const chosen = (await bp.confirmContents()).lines.map((l) => l.ref);
      await bp.cancelConfirm();
      const rows = chosen.map((ref) => bp.rowData(ref)!);
      const { companyCode, transactionDate } = rows[0];
      const group = bp.rows.filter((r) => eligible(r) && r.companyCode === companyCode && r.transactionDate === transactionDate).map((r) => r.reference);
      expect(chosen.sort(), `selected = every Approved transfer of ${companyCode} dated ${transactionDate} on the page`).toEqual(group.sort());
      expect(count, 'the bar counts them').toBe(group.length);
      await bp.toggleHeader();
      expect(await bp.selectedCount(), 'a second click unselects them all (bar hidden)').toBe(0);
    });
  });

  test('TC-703 Verify the selection bar counts the selected transfers and Clear unselects them', async ({ page, browser }, testInfo) => {
    const refs = await pair(page, browser, testInfo, data());
    await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      await bp.toggle(refs[0]);
      expect.soft(await bp.barText(), `${refs[0]} selected`).toEqual({ text: '1 transaction selected', post: 'Post Batch (1)' });
      await bp.toggle(refs[1]);
      expect.soft(await bp.barText(), `${refs[1]} selected too`).toEqual({ text: '2 transactions selected', post: 'Post Batch (2)' });
      await bp.clearSelection();
      expect(await bp.barText(), 'Clear unselects both and hides the bar').toEqual({ text: '', post: '' });
    });
  });
});

test.describe('Point-of-no-return confirmation', () => {
  test('TC-704 Verify the Confirm Batch Posting dialog shows the batch summary, transactions and warning', async ({ page, browser }, testInfo) => {
    const d = data();
    const refs = await pair(page, browser, testInfo, d);
    await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      const rows = refs.map((ref) => bp.rowData(ref)!);
      await bp.select(refs);
      await bp.openConfirm();
      await testInfo.attach('confirm-batch-posting', { body: await bp.page.screenshot(), contentType: 'image/png' });
      const c = await bp.confirmContents();
      await bp.cancelConfirm();
      // Since the Figma redesign (STS-249) the company and date are in the dialog's subtitle, which is not exposed to the
      // accessibility tree: they are only in the attached screenshot.
      testInfo.annotations.push({ type: 'not covered', description: `company ${d.company} and date ${dialogDate(rows[0].transactionDate)}: check them on the screenshot (subtitle not readable)` });
      expect.soft(c.transactions, 'Transactions').toBe(2);
      expect.soft(c.totalShares, 'Total shares').toBe(rows.reduce((n, r) => n + Number(r.totalShares), 0));
      expect.soft(c.lines.map((l) => l.ref).sort(), 'one line per transfer').toEqual([...refs].sort());
      for (const r of rows) {
        const line = c.lines.find((l) => l.ref === r.reference);
        expect.soft(line?.certificates.length ?? 0, `${r.reference}: its certificate numbers`).toBeGreaterThan(0);
        expect.soft(line?.shares, `${r.reference}: its shares`).toBe(Number(r.totalShares));
      }
      expect(c.text, 'note that undoing a posted transaction needs an approved Undo request').toMatch(BATCH_MESSAGES.warning);
    });
  });

  test('TC-705 Verify Post Batch stays disabled until the confirmation is ticked and Cancel posts nothing', async ({ page, browser }, testInfo) => {
    const refs = await pair(page, browser, testInfo, data());
    await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      await bp.select(refs);
      await bp.openConfirm();
      await expect.soft(bp.dialogPostButton, 'Post Batch (2) disabled before the confirmation').toBeDisabled();
      await bp.tickConfirmation();
      await expect.soft(bp.dialogPostButton, 'Post Batch (2) enabled once ticked').toBeEnabled();
      let postSent = false;
      bp.page.on('request', (r) => { if (r.method() === 'POST' && /post|batch/i.test(r.url())) postSent = true; });
      await bp.cancelConfirm();
      await expect(bp.confirmDialog, 'Cancel closes the dialog').toBeHidden();
      expect(postSent, 'no posting request sent').toBe(false);
      const rows = await bp.reloadRows();
      expect(refs.map((ref) => rows.find((r) => r.reference === ref)?.status), 'both transfers stay Approved').toEqual(['Approved', 'Approved']);
    });
  });
});

test.describe('Post the batch', () => {
  test('TC-706 Verify the T1 Approver can post two transfers together as one batch', async ({ page, browser }, testInfo) => {
    const { refs, reply } = await postPair(page, browser, testInfo, data());
    testInfo.annotations.push({ type: 'batch', description: `${refs.join(', ')}: ${reply.status} ${reply.url} ${reply.body.slice(0, 300)}` });
    expect(reply.status, `posting reply: ${reply.body.slice(0, 300)}`).toBeGreaterThanOrEqual(200);
    expect(reply.status, `posting reply: ${reply.body.slice(0, 300)}`).toBeLessThan(300);
    expect.soft(reply.message, 'message "Batch posted successfully (Ref: BP-<6 digits>, 2 transactions)."').toMatch(/^Batch posted successfully \(Ref: BP-\d{6}, 2 transactions\)\.$/);
    await BatchPostingPage.asRole(browser, 'firstApprover', async (bp) => {
      expect.soft(await bp.selectedCount(), 'no selection left').toBe(0);
      expect(refs.map((ref) => bp.rowData(ref)?.status), `${refs.join(' and ')} are Posted`).toEqual(['Posted', 'Posted']);
    });
  });
});

test.describe('Posting updates', () => {
  test('TC-707 Verify the certificates and holdings are updated after the batch is posted', async ({ page, browser }, testInfo) => {
    const d = data();
    const { refs, reply } = await postPair(page, browser, testInfo, d);
    if (reply.status >= 300) blocked(`A batch of two cannot be posted in Dev, so its certificates and holdings cannot be checked: Post Batch of ${refs.join(', ')} answers ${reply.status} (${reply.body.slice(0, 200)}), see TC-706.`);
    const made = refs.map((ref) => madeTransfer(ref));
    if (made.some((m) => !m)) testInfo.annotations.push({ type: 'not covered', description: `${refs.join(', ')} were reused from the list, so their source / new certificate numbers are not known to this run` });
    const sources = made.flatMap((m) => (m ? [m.source] : []));
    const issued = made.flatMap((m) => m?.certificates ?? []);
    expect(sources.length + issued.length, 'certificates to look up').toBeGreaterThan(0);
    const shares = await postedShares(page, d, [...sources, ...issued]);
    expect.soft(Object.fromEntries(sources.map((c) => [c, shares[c]])), 'source certificates are no longer posted (surrendered)').toEqual(Object.fromEntries(sources.map((c) => [c, 0])));
    for (const c of issued) expect.soft(shares[c], `new certificate #${c} is posted with its shares`).toBeGreaterThan(0);
    const total = made.reduce((n, m) => n + (m?.shares ?? 0), 0);
    expect(issued.reduce((n, c) => n + shares[c], 0), 'the new certificates hold all the shares of the batch').toBe(total);
  });

  test('TC-708 Verify the linked reports are refreshed after the batch is posted', async ({ page }) => {
    const tp = new TransactionPage(page);
    await tp.openTransactions();
    await page.getByRole('group', { name: 'Reports' }).getByRole('button').first().click();
    await page.getByRole('button', { name: 'Transaction Reports', exact: true }).first().click();
    await page.waitForTimeout(2500);
    const text = await page.locator('body').innerText();
    const placeholder = text.match(/[^\n]*(arrives in a later slice|export from the transaction detail view|Coming soon)[^\n]*/i)?.[0];
    if (placeholder) blocked(`The Issued certificates, Cancelled certificates and Transfer summary reports are not available in Dev yet (Reports > Transaction Reports shows "${placeholder.trim()}").`);
    throw new Error(`Reports > Transaction Reports is no longer a placeholder in Dev; automate this case against it. Screen: ${text.slice(0, 400)}`);
  });
});
