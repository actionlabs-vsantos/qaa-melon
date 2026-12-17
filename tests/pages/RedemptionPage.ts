import fs from 'node:fs';
import { Browser, Locator, Page, Response, TestInfo, expect } from '@playwright/test';
import { SubscriptionPage } from './SubscriptionPage';
import { TransactionPage, escapeRe, money, shares, textOf, toNumber } from './TransactionPage';
import { blocked } from '../helpers/blocked';
import { sampleFile } from '../helpers/sampleFiles';
import { enableFlutterSemantics, gotoWithRetry, scrollIntoView } from '../helpers/flutter';
import { openAsRole, Role } from '../helpers/roles';
import { anyDialog } from '../helpers/dialogs';
import { chosenCompany, pickCompany } from '../helpers/companyTypeAhead';
import { apiGet } from '../helpers/certificateRecords';

export { money, shares, toNumber };

// Transactions > Add a transaction > Companies > Redemption (user story TR-008, Jira STS-33), as rebuilt in Dev (seen
// 2026-10-29). Drawn like the other Dev transaction forms, so it reuses SubscriptionPage's helpers (texts read by
// position, fields that only take input after Escape + a click on the dialog title).
// How Dev works:
// - Common details: Company ("Search company"; a type-ahead since Dev 2026-11-24, see chooseCompany), Transaction date (yyyy-mm-dd button), Stock type (dropdown of the company's
//   share records), Par value (read-only text). No Reference No. on the form (it comes with the saved redemption).
// - Redemption type: two cards, Reissuable chosen by default; the chosen card is only drawn differently (no checked state).
// - Certificates to redeem: a table (header row + one row per certificate) with unnamed fields: Cert no. (search; the
//   suggestions show once the field loses the focus, each certificate twice), Shares redeemed, Price / share. Stockholder
//   "Name (code)", Shares held and Amount are texts. "Remove certificate" only shows when there is more than one row.
//   Summary "1 certificate · 2,000 shares".
// - Previews under the table: Certificates after posting (left) and the share totals of "<STOCK TYPE> · <COMPANY>"
//   (right, Before / After columns), both drawn in capitals.
// - The banner at the top shows "Blocked: Submit unlocks once ..." or the error ("Error: “Shares redeemed can’t ...”").
// - Documents to upload: Board resolution, Upload ("Attach File" since Dev 2026-11-24) / file name + Remove. Dev 2026-10-29 enabled Submit
//   transaction once every row had a certificate and the file was attached; the board resolution is OPTIONAL (tester
//   2026-11-26), so a certificate alone must enable it.

export type RedemptionType = 'Reissuable' | 'Decrease in capital stock';

export const REDEMPTION_TYPE_DESCRIPTION: Record<RedemptionType, string> = {
  Reissuable: 'Shares are held in treasury. Authorized capital stock does not change.',
  'Decrease in capital stock': 'Shares are cancelled. The decrease is recorded under Amendments.',
};

export const REDEMPTION_SECTIONS = ['Common details', 'Redemption type', 'Certificates to redeem', 'Certificates after posting', 'Documents to upload'];

export const REDEMPTION_MESSAGES = {
  /** Dev 2026-10-29 wording; out of date, the board resolution is optional (tester 2026-11-26). */
  blocked: 'Blocked: Submit unlocks once a certificate and the board resolution are added.',
  blockedAny: /Blocked: Submit unlocks once/,
  /** A Blocked message that still asks for the board resolution. */
  asksForDocument: /Blocked: Submit unlocks once[^.]*board resolution/i,
  // Dev shows it in curly quotes with a typographic apostrophe: Error: “Shares redeemed can’t exceed shares held.”
  exceedsHeld: /Shares redeemed can['’]t exceed shares held\./,
  noTreasury: /Company .+ does not have a treasury stockholder\. Please add a treasury stockholder to perform treasury redemption\./,
};

export const REFERENCE_NO = /RED-\d+/;
export const BOARD_RESOLUTION_FILE = 'board-resolution-redemption.pdf';

/** Certificate table columns (data rows; the first row of the table is the header). */
const COLUMNS = { 'Certificate No.': 0, Stockholder: 1, 'Shares held': 2, 'Shares redeemed': 3, 'Price / share': 4, Amount: 5 } as const;
type Column = keyof typeof COLUMNS;

// ------------------------------------------------------------ Test data

/**
 * The Dev data the redemption cases need (issued, posted certificates). Taken from .env when set, else from the state of
 * the data script (tests/data-setup/redemption-data.ts, .auth/redemption-test-data.json):
 *   REDEMPTION_COMPANY              company code with a treasury stockholder and posted REDEMPTION_STOCK_TYPE certificates
 *   REDEMPTION_STOCK_TYPE           default "Redeemable Preferred"
 *   REDEMPTION_CERTIFICATES         2+ certificate nos. only used on the form (never submitted)
 *   REDEMPTION_SPARE_CERTIFICATES   certificate nos. the submitting cases use up (each once: listed in the state file's "used")
 *   REDEMPTION_COMMON_STOCK_TYPE    default "Common"
 *   REDEMPTION_COMMON_CERTIFICATE   a posted Common certificate of the company (TC-384)
 *   REDEMPTION_NO_TREASURY_COMPANY  a company without a treasury stockholder (TC-388, TC-389)
 *   REDEMPTION_NO_TREASURY_CERTIFICATE  a posted certificate of that company (TC-389)
 */
export interface RedemptionData {
  company: string;
  stockType: string;
  certificates: string[];
  spare: string[];
  commonStockType: string;
  commonCertificate: string;
  noTreasuryCompany: string;
  noTreasuryCertificate: string;
}

const STATE_FILE = '.auth/redemption-test-data.json';
interface StateCert { company: string; stockType: string; certificate: string; posted?: boolean }
interface State { company?: string; noTreasuryCompany?: string; certificates?: StateCert[]; used?: Array<{ company?: string; certificate: string; stockType: string; ref?: string; note?: string }> }

const readState = (): State => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as State; } catch { return {}; } };
const list = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function redemptionData(): RedemptionData {
  const s = readState();
  const env = process.env;
  const company = env.REDEMPTION_COMPANY?.trim() || s.company || '';
  const stockType = env.REDEMPTION_STOCK_TYPE?.trim() || 'Redeemable Preferred';
  const commonStockType = env.REDEMPTION_COMMON_STOCK_TYPE?.trim() || 'Common';
  const noTreasuryCompany = env.REDEMPTION_NO_TREASURY_COMPANY?.trim() || s.noTreasuryCompany || '';
  const posted = (co: string, type: string) => (s.certificates ?? []).filter((c) => c.company === co && c.stockType === type && c.posted).map((c) => c.certificate);
  const used = (co: string, type: string) => new Set((s.used ?? []).filter((u) => (u.company ?? s.company) === co && u.stockType === type).map((u) => u.certificate));
  const usedMain = used(company, stockType);
  const free = posted(company, stockType).filter((c) => !usedMain.has(c));
  const certificates = list(env.REDEMPTION_CERTIFICATES).length ? list(env.REDEMPTION_CERTIFICATES) : free.slice(0, 2);
  const spare = (list(env.REDEMPTION_SPARE_CERTIFICATES).length ? list(env.REDEMPTION_SPARE_CERTIFICATES) : free.filter((c) => !certificates.includes(c)))
    .filter((c) => !usedMain.has(c));
  const noTreasuryUsed = used(noTreasuryCompany, stockType);
  return {
    company,
    stockType,
    certificates,
    spare,
    commonStockType,
    commonCertificate: env.REDEMPTION_COMMON_CERTIFICATE?.trim() || posted(company, commonStockType)[0] || '',
    noTreasuryCompany,
    noTreasuryCertificate: env.REDEMPTION_NO_TREASURY_CERTIFICATE?.trim() || posted(noTreasuryCompany, stockType).find((c) => !noTreasuryUsed.has(c)) || '',
  };
}

/** Blocks the case when the Dev data it needs is missing (see RedemptionData). */
export function needData(d: RedemptionData, need: { company?: boolean; certificates?: number; common?: boolean; noTreasury?: boolean; noTreasuryCertificate?: boolean }) {
  const missing: string[] = [];
  if (need.company && !d.company) missing.push('REDEMPTION_COMPANY (company with a treasury stockholder and posted certificates)');
  if (need.certificates && d.certificates.length < need.certificates) missing.push(`REDEMPTION_CERTIFICATES (${need.certificates} posted certificate${need.certificates > 1 ? 's' : ''} of ${d.stockType})`);
  if (need.common && !d.commonCertificate) missing.push(`REDEMPTION_COMMON_CERTIFICATE (posted ${d.commonStockType} certificate)`);
  if (need.noTreasury && !d.noTreasuryCompany) missing.push('REDEMPTION_NO_TREASURY_COMPANY (company without a treasury stockholder)');
  if (need.noTreasuryCertificate && !d.noTreasuryCertificate) missing.push('REDEMPTION_NO_TREASURY_CERTIFICATE (unused posted certificate of that company)');
  if (missing.length) blocked(`Needs Dev data that no automated flow of the suite creates (posted certificates come from printed and posted issuances; tests/data-setup/redemption-data.ts makes them): ${missing.join(', ')}`);
}

/** Records a submitted certificate in the state file so later runs do not use it again. */
export function markUsed(company: string, stockType: string, certificate: string, ref: string, note: string) {
  const s = readState();
  s.used = [...(s.used ?? []), { company, certificate, stockType, ref, note: `${note}, ${new Date().toISOString().slice(0, 10)}` }];
  fs.mkdirSync('.auth', { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

/** The next unused spare certificate (for cases that submit). Blocks when none is left. */
export function spareCertificate(d: RedemptionData): string {
  const cert = d.spare.find((c) => !readUsedNow(d).has(c));
  if (!cert) blocked(`Needs an unused posted ${d.stockType} certificate of ${d.company} to submit: all are used (see "used" in ${STATE_FILE}); make more with tests/data-setup/redemption-data.ts`);
  return cert;
}
const readUsedNow = (d: RedemptionData) => new Set((readState().used ?? []).filter((u) => (u.company ?? d.company) === d.company && u.stockType === d.stockType).map((u) => u.certificate));

/** A partial redemption of a certificate: 2,000 of 5,000 as in the cases, or half of a smaller certificate. */
export const partialOf = (held: number) => Math.max(1, Math.min(2000, Math.floor(held / 2)));

const isRedemptionSave = (r: Response) => r.request().method() === 'POST' && /\/api\/[^?]*redemption/i.test(r.url());

export interface ShareTotals { title: string; authorized: { before: number; after: number }; outstanding: { before: number; after: number }; treasury: { before: number; after: number } }

export class RedemptionPage extends TransactionPage {
  /** The Subscription form's helpers for this Flutter dialog (texts by position, typing, dropdowns, dates). */
  private readonly sub: SubscriptionPage;
  constructor(page: Page) {
    super(page);
    this.sub = new SubscriptionPage(page);
  }

  get form() { return this.sub.form; }
  override type(field: Locator, text: string | number, leave = true) { return this.sub.type(field, text, leave); }
  override optionsOf(field: Locator) { return this.sub.optionsOf(field); }
  valueUnder(label: RegExp) { return this.sub.valueUnder(label); }
  blur() { return this.sub.blur(); }

  /** Every text of the form in screen order (top to bottom, left to right), one line per screen row. */
  async formLines(): Promise<string[]> {
    const nodes = (await this.sub.texts(this.form)).sort((a, b) => a.y - b.y || a.x - b.x);
    const lines: Array<{ y: number; t: string[] }> = [];
    for (const n of nodes) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(n.y - last.y) < 8) last.t.push(n.t);
      else lines.push({ y: n.y, t: [n.t] });
    }
    return lines.map((l) => l.t.join(' '));
  }

  /** Is the text shown anywhere on the form (banner, rows, previews)? */
  async shows(text: string | RegExp) {
    const all = (await this.sub.texts(this.form)).map((n) => n.t).join(' ').replace(/\s+/g, ' ');
    return typeof text === 'string' ? all.includes(text) : text.test(all);
  }

  // ------------------------------------------------------------ The form

  /** Where the Redemption chip is before it is chosen (the dialog opens on Subscription; see chooseCompany). */
  private chipBox?: { x: number; y: number; width: number; height: number };

  async openForm() {
    await this.openCompanyTransaction();
    if (!(await this.typeOption('Redemption').isVisible())) blocked('The Redemption transaction type is not available in Dev yet (Add a company transaction offers no Redemption; TR-008 / STS-33)');
    // Choosing Redemption adds the "Blocked" banner, which pushes the chips down: keep where the chip was first.
    this.chipBox = (await this.typeOption('Redemption').boundingBox()) ?? undefined;
    await this.typeOption('Redemption').click();
    await expect(this.section(/^Redemption type$/i), 'the Redemption form').toBeVisible();
  }

  /** The transaction type chips of "Add a company transaction", in screen order. */
  async typeChips(): Promise<string[]> {
    const chips = this.form.getByRole('group').first().getByRole('button');
    const names = await chips.evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    // A chip's accessible name repeats its label ("Redemption Redemption").
    return names.map((n) => n.split(/\s+/).slice(0, Math.ceil(n.split(/\s+/).length / 2)).join(' ')).filter((n) => n && !/^(Close|Cancel)$/.test(n))
      .filter((n) => /^(Subscription|Stock payment|Direct issue|Transfer|Replacement|Redemption|Amendments?)$/.test(n));
  }

  async cancel() {
    await this.cancelButton.click();
    const discard = this.page.getByRole('button', { name: 'Discard', exact: true });
    if (await discard.isVisible({ timeout: 2000 }).catch(() => false)) await discard.click();
    await this.page.waitForTimeout(1500);
  }

  // ------------------------------------------------------------ Common details

  override get companyField() { return this.form.getByRole('textbox').first(); }
  override get transactionDate() { return this.form.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first(); }

  /** The company the Company field shows ("Bayside Trading Corp 28143328 (TESTCO1028143328)"). */
  async companyText() {
    const value = await this.companyField.inputValue().catch(() => '');
    if (value) return value.trim();
    return chosenCompany(this.page, this.companyField);
  }

  /**
   * Picks the company (code or name). Since Dev 2026-11-24 the field is a type-ahead ("Search company", q=<text>) that
   * loses the focus while Flutter semantics is on: typed with semantics off (helpers/companyTypeAhead), like Direct issue
   * and Transfer. Call it right after openForm().
   */
  override async chooseCompany(company: string) {
    await pickCompany({ page: this.page, addTransaction: this.addTransaction, chip: this.typeOption('Redemption'), chipBox: this.chipBox, companyField: this.companyField, blur: () => this.blur() }, 'Redemption', company);
  }

  override async chooseStockType(name: string) {
    await this.choose(await this.sub.stockTypeButton(), new RegExp(`^${escapeRe(name)}$`, 'i'));
    await this.page.waitForTimeout(1500);
  }
  override stockTypeOptions() { return this.sub.stockTypeOptions(); }

  /** The read-only Par value ("1.00"; "—" before a stock type is chosen). */
  parValueText() { return this.valueUnder(/^Par value$/i); }

  /** Tries to type over Par value at its position; returns what it shows afterwards. */
  async tryEditParValue(text = '99') {
    const label = this.form.getByText(/^Par value$/i).first();
    await scrollIntoView(this.page, label);
    const b = (await label.boundingBox())!;
    await this.page.mouse.click(b.x + 20, b.y + b.height + 20);
    await this.page.keyboard.type(text);
    await this.blur();
    return this.parValueText();
  }

  override setTransactionDate(date = new Date()) { return this.sub.pickDate(this.transactionDate, date).then(() => ''); }
  override async transactionDateText() { return textOf(this.transactionDate); }

  /** Company, stock type and redemption type (the transaction date stays today's). */
  async prepare(company: string, stockType: string, type: RedemptionType = 'Reissuable') {
    await this.openForm();
    await this.chooseCompany(company);
    await this.chooseStockType(stockType);
    if (type !== 'Reissuable') await this.chooseRedemptionType(type);
  }

  // ------------------------------------------------------------ Redemption type

  redemptionType(type: RedemptionType) { return this.form.getByRole('button', { name: new RegExp(`^${escapeRe(type)}\\b`) }).first(); }

  async chooseRedemptionType(type: RedemptionType) {
    await scrollIntoView(this.page, this.redemptionType(type));
    await this.redemptionType(type).click();
    await this.page.waitForTimeout(800);
  }

  /** Images of the two type cards (the chosen card is only drawn differently). */
  async typeImages() {
    const shots = {} as Record<RedemptionType, Buffer>;
    for (const type of Object.keys(REDEMPTION_TYPE_DESCRIPTION) as RedemptionType[]) {
      await scrollIntoView(this.page, this.redemptionType(type));
      shots[type] = await this.redemptionType(type).screenshot();
    }
    return shots;
  }

  // ------------------------------------------------------------ Certificates to redeem

  /** Data row i of the certificate table. */
  certificateRow(i: number) { return this.form.getByRole('row').nth(i + 1); }
  get certificateRowCount() { return this.form.getByRole('row').count().then((n) => Math.max(0, n - 1)); }
  certificateInput(i: number) { return this.certificateRow(i).getByRole('cell').nth(COLUMNS['Certificate No.']).getByRole('textbox'); }
  sharesRedeemedInput(i: number) { return this.certificateRow(i).getByRole('cell').nth(COLUMNS['Shares redeemed']).getByRole('textbox'); }
  priceInput(i: number) { return this.certificateRow(i).getByRole('cell').nth(COLUMNS['Price / share']).getByRole('textbox'); }
  amountCell(i: number) { return this.certificateRow(i).getByRole('cell').nth(COLUMNS.Amount); }
  removeCertificateButton(i: number) { return this.certificateRow(i).getByRole('button', { name: 'Remove certificate' }); }
  get addCertificateButton() { return this.form.getByRole('button', { name: 'Add certificate' }); }

  /** The text of a column of row i ("Dela Rosa, Marco (1028100801)", "5,000", "100,000.00", "—"). */
  async cell(i: number, column: Column) {
    const c = this.certificateRow(i).getByRole('cell').nth(COLUMNS[column]);
    const field = c.getByRole('textbox');
    if (await field.count()) return (await field.inputValue().catch(() => '')) || (await textOf(c));
    return (await textOf(c)).replace(/\s+/g, ' ').trim();
  }

  async sharesHeld(i: number) { return toNumber(await this.cell(i, 'Shares held')); }

  async addCertificate() {
    await scrollIntoView(this.page, this.addCertificateButton);
    await this.addCertificateButton.click();
    await this.page.waitForTimeout(800);
  }

  async removeCertificate(i: number) {
    await scrollIntoView(this.page, this.removeCertificateButton(i));
    await this.removeCertificateButton(i).click();
    await this.page.waitForTimeout(800);
  }

  /**
   * Searches the certificate no. in row i (adds the row first when needed) and picks it from the suggestions, which show
   * once the field loses the focus ("1 ..." / "Cert #1 ...", each listed twice).
   */
  async enterCertificate(i: number, certificateNo: string) {
    if ((await this.certificateRowCount) <= i) await this.addCertificate();
    const option = this.page.getByRole('button', { name: new RegExp(`^(Cert )?#?${escapeRe(certificateNo)}\\b`) }).last();
    let reply = '';
    const onReply = async (r: Response) => { if (/\/redemptions\/certificates\?.*&q=/.test(r.url())) reply = `${r.status()} ${(await r.text().catch(() => '')).slice(0, 300)}`; };
    this.page.on('response', onReply);
    // Dev 2026-11-24: typed at the field's position (like TransferPage.enterCertificate); the suggestions
    // ("Cert #1 (500 sh) <code> · <holder>") then show at once, else after a click on the dialog's header.
    const input = this.certificateInput(i);
    await scrollIntoView(this.page, input);
    const b = (await input.boundingBox())!;
    await this.page.mouse.click(b.x + b.width / 3, b.y + b.height / 2);
    await this.page.waitForTimeout(400);
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.type(certificateNo, { delay: 40 });
    await this.page.waitForTimeout(2000);
    const suggestions = this.page.getByRole('button', { name: /^Cert #/ });
    const dialog = (await this.form.boundingBox())!;
    for (let n = 0; n < 3 && !(await suggestions.count()); n++) {
      await this.page.mouse.click(dialog.x + dialog.width / 2, dialog.y + 50);
      await suggestions.first().waitFor({ timeout: 4000 }).catch(() => undefined);
    }
    // The search also matches the stockholder code and sorts as text (1, 10, 2...): scroll the list to the certificate.
    // The list runs past the dialog: keep the mouse over its visible top (where it starts) while it scrolls.
    const top = (await suggestions.count()) ? await suggestions.first().boundingBox() : null;
    for (let n = 0; top && n < 60 && !(await option.isVisible().catch(() => false)); n++) {
      await this.page.mouse.move(top.x + top.width / 2, top.y + top.height / 2);
      await this.page.mouse.wheel(0, 100);
      await this.page.waitForTimeout(250);
    }
    this.page.off('response', onReply);
    if (!(await option.isVisible().catch(() => false))) {
      const offered = await this.page.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()).filter((t) => /sh\)|·|Dela|\(\d+\)/.test(t)));
      expect(false, `certificate ${certificateNo} in the Cert no. suggestions of row ${i + 1} (posted certificates of the company and stock type); suggestions shown: ${JSON.stringify(offered)}; lookup reply: ${reply || 'none'}`).toBe(true);
    }
    await option.click();
    await this.page.waitForTimeout(1500);
    await this.blur();
  }

  /** Clears the certificate no. of row i (a single row has no Remove certificate). */
  async clearCertificate(i: number) {
    await this.type(this.certificateInput(i), '', true);
    await this.blur();
  }

  async setSharesRedeemed(i: number, n: number | string) { await this.type(this.sharesRedeemedInput(i), String(n)); await this.blur(); }
  async setPrice(i: number, price: string) { await this.type(this.priceInput(i), price); await this.blur(); }

  /** Adds a certificate with its shares redeemed and price; returns its shares held and the shares redeemed. */
  async addCertificateToRedeem(i: number, certificateNo: string, redeemed: (held: number) => number, price = '50.00') {
    await this.enterCertificate(i, certificateNo);
    const held = await this.sharesHeld(i);
    expect(held, `Shares held of certificate ${certificateNo}`).toBeGreaterThan(0);
    const n = redeemed(held);
    await this.setSharesRedeemed(i, n);
    await this.setPrice(i, price);
    return { held, redeemed: n };
  }

  /** The summary under the table: "1 certificate · 2,000 shares". */
  async certificateSummary() {
    return (await this.formLines()).map((l) => l.match(/\d+ certificates? · [\d,]+ shares/)?.[0]).find(Boolean) ?? '';
  }

  // ------------------------------------------------------------ Previews

  /** The two preview panels, read by position: left = Certificates after posting, right = share totals. */
  private async previewNodes() {
    const heading = this.form.getByText(/^Certificates after posting$/i).first();
    await scrollIntoView(this.page, heading);
    const nodes = await this.sub.texts(this.form);
    const h = nodes.find((n) => /^Certificates after posting$/i.test(n.t));
    expect(h, 'the Certificates after posting panel').toBeTruthy();
    const end = nodes.find((n) => /^Documents to upload$/i.test(n.t))?.y ?? Infinity;
    const title = nodes.find((n) => n.x > h!.x + 150 && Math.abs(n.y - h!.y) < 10 && / · /.test(n.t));
    const split = title?.x ?? h!.x + 400;
    const inPanels = nodes.filter((n) => n.y >= h!.y - 2 && n.y < end && n !== h && n !== title);
    const rows = (ns: typeof nodes) => {
      const out: Array<{ y: number; t: string[] }> = [];
      for (const n of ns.sort((a, b) => a.y - b.y || a.x - b.x)) {
        const last = out[out.length - 1];
        if (last && Math.abs(n.y - last.y) < 8) last.t.push(n.t);
        else out.push({ y: n.y, t: [n.t] });
      }
      return out.map((r) => r.t.join(' '));
    };
    return { title: title?.t ?? '', left: rows(inPanels.filter((n) => n.x < split - 5)), right: rows(inPanels.filter((n) => n.x >= split - 5)) };
  }

  /** Certificates after posting, one line per entry: "1 · 5,000 shares Cancelled", "Balance certificate · ... Assigned at printing". */
  async afterPostingText() { return (await this.previewNodes()).left.join('\n'); }

  /** The share totals panel: its title ("REDEEMABLE PREFERRED · BAYSIDE ...") and the Before / After values. */
  async shareTotals(): Promise<ShareTotals & { text: string }> {
    const { title, right } = await this.previewNodes();
    const text = [title, ...right].join('\n');
    const pair = (label: string) => {
      const line = right.find((l) => l.startsWith(label)) ?? '';
      const m = line.slice(label.length).match(/([\d,]+)\D+([\d,]+)/);
      expect(m, `"${label}" Before / After in the share totals panel:\n${text}`).toBeTruthy();
      return { before: toNumber(m![1]), after: toNumber(m![2]) };
    };
    return { title, text, authorized: pair('Authorized'), outstanding: pair('Issued and outstanding'), treasury: pair('Treasury') };
  }

  // ------------------------------------------------------------ Documents and submit

  /** "Upload" until Dev 2026-11-23, then "Attach File" (Documents to upload). */
  get boardResolutionUpload() { return this.form.getByRole('button', { name: /^(Upload|Attach File)$/i }).first(); }
  get removeFileButton() { return this.form.getByRole('button', { name: 'Remove', exact: true }); }

  /** The Board resolution line: "Board resolution board-resolution-redemption.pdf" / "Board resolution No file attached". */
  async documentsText() {
    return (await this.formLines()).find((l) => /\bBoard resolution\b/.test(l))?.replace(/^Remove /, '') ?? '';
  }

  async attachBoardResolution(testInfo: TestInfo, file = BOARD_RESOLUTION_FILE) {
    await scrollIntoView(this.page, this.boardResolutionUpload);
    const chooser = this.page.waitForEvent('filechooser');
    await this.boardResolutionUpload.click();
    await (await chooser).setFiles(await sampleFile(this.page, testInfo, 'pdf', file));
    await this.page.waitForTimeout(1500);
  }

  async removeBoardResolution() {
    await scrollIntoView(this.page, this.removeFileButton);
    await this.removeFileButton.click();
    await this.page.waitForTimeout(800);
  }

  /** Clicks Submit transaction and returns the save reply (null when nothing was sent). */
  override async submitAndCapture(timeout = 15_000) {
    const saved = this.page.waitForResponse(isRedemptionSave, { timeout }).catch(() => null);
    await scrollIntoView(this.page, this.submitButton);
    await this.submitButton.click();
    return saved;
  }

  /** Submits the form and checks it was saved; returns the RED- reference no. and the reply. */
  async submitRedemption(): Promise<{ ref: string; body: Record<string, unknown> }> {
    await expect(this.submitButton, 'Submit transaction is enabled').toBeEnabled();
    const res = await this.submitAndCapture();
    const text = res ? await res.text().catch(() => '') : '';
    expect(res?.status(), `submitting the redemption${res && !res.ok() ? `: ${text.slice(0, 300)}` : ' (no save request)'}`).toBeLessThan(300);
    const ref = text.match(REFERENCE_NO)?.[0];
    expect(ref, `the saved redemption has a RED- reference no. (reply: ${text.slice(0, 200)})`).toBeTruthy();
    await this.page.waitForTimeout(3000);
    return { ref: ref!, body: JSON.parse(text) as Record<string, unknown> };
  }

  // ------------------------------------------------------------ Redemption list, approval, posting
  // Dev (2026-10-29): Submit transaction saves the redemption as "Submitted" (Approval history: "Not yet submitted for
  // approval"); the STO sends it on with "Submit for approval" on /transactions/<ref> (Pending 1st-Level Review). The
  // 1st Level Approver endorses it from Approvals (Pending Final Approval), the 2nd Level Approver approves it (Approved),
  // and the 1st Level Approver posts it with "Mark printed → post" (Posted). The list rows have no Actions menu.

  /** Transactions > Companies > Redemption: the list of redemptions (newest first). */
  async openList() {
    await this.sub.openList();
    await this.page.getByRole('button', { name: /^Redemption/ }).first().click();
    await this.page.waitForTimeout(2500);
  }

  /** Opens the list page that shows ref (pages on with Next). */
  async findInList(ref: string) {
    await this.openList();
    for (let p = 0; p < 20 && !(await this.listRow(ref).count()); p++) {
      const next = this.page.getByRole('button', { name: 'Next', exact: true });
      if (!(await next.isEnabled().catch(() => false))) break;
      await next.click();
      await this.page.waitForTimeout(2000);
    }
    await expect(this.listRow(ref), `${ref} in the Redemption list`).toBeVisible({ timeout: 20_000 });
  }

  /** The list row: "1028100801 4 1 RED-000006 2,000 Treasury shares 100,000.00 Status: Submitted". */
  override async rowText(ref: string) {
    await this.findInList(ref);
    return (await textOf(this.listRow(ref))).replace(/\s+/g, ' ');
  }

  /** The transaction page /transactions/<ref> ("RED-000006 · Redemption Status: ..."). */
  async openTransaction(ref: string) {
    await gotoWithRetry(this.page, `/transactions/${ref}`);
    await enableFlutterSemantics(this.page);
    // Since Dev 2026-11-24 the header card ("RED-n · Redemption", status) is drawn but not in the semantics tree.
    await expect(this.page.getByText(new RegExp(`^${ref} · `)).or(this.page.getByRole('group', { name: new RegExp(`^${ref} · `) }))
      .or(this.page.getByRole('button', { name: 'Back to transactions' })).first(), `${ref} page`).toBeVisible({ timeout: 30_000 });
    await this.page.waitForTimeout(2500);
  }

  /** The redemption's record (GET /api/transactions/<ref>). */
  record(ref: string) { return apiGet<{ status: string }>(this.page, `transactions/${ref}`); }

  /**
   * The status the transaction page shows ("Submitted", "Pending 1st-Level Review", "Posted"...); when the page's badge
   * is not readable (Dev 2026-11-24), the record's status in the page's wording (as ReplacementPage.statusOf).
   */
  async statusOf(ref: string) {
    await this.openTransaction(ref);
    // The status sits in the header group's label or in a text of its own, depending on the Flutter build.
    const texts = await this.page.locator('body').evaluate((body) => [...body.querySelectorAll('*')]
      .map((e) => `${e.getAttribute('aria-label') ?? ''} ${[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ')}`).join('\n'));
    const shown = texts.match(/Status:\s*(Submitted|Pending 1st-Level Review|Pending Final Approval|Approved|Posted|Returned|Rejected|Voided)/)?.[1];
    if (shown) return shown;
    const status = (await this.record(ref)).status;
    const words: Record<string, string> = { PendingFirstApproval: 'Pending 1st-Level Review', PendingSecondApproval: 'Pending Final Approval', PendingFinalApproval: 'Pending Final Approval' };
    return words[status] ?? status;
  }

  /** STO: "Submit for approval" on the transaction page (sends a saved redemption to the 1st Level Approver). */
  async submitForApproval(ref: string) {
    await this.openTransaction(ref);
    const sent = this.page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/submit`), { timeout: 20_000 });
    await this.page.getByRole('button', { name: /^Submit for approval$/i }).click();
    const confirm = this.page.getByRole('alertdialog').or(this.page.getByRole('dialog')).last().getByRole('button', { name: /^(Submit|Confirm|Yes)/i }).last();
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
    const res = await sent;
    expect(res.status(), `submitting ${ref} for approval: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
    await this.page.waitForTimeout(1500);
  }

  /** 1st Level Approver: "Mark printed → post" on the transaction page of an approved redemption. */
  async post(ref: string) {
    await this.openTransaction(ref);
    const posted = this.page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/transactions/${ref}/mark-printed`), { timeout: 20_000 });
    await this.page.getByRole('button', { name: /^Mark printed/i }).click();
    const confirm = anyDialog(this.page).getByRole('button', { name: /^(Post|Confirm|Yes)/i }).last();
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click();
    const res = await posted;
    expect(res.status(), `posting ${ref}: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
  }

  /** Submit for approval, 1st and 2nd level approval and posting of a saved redemption (SL-007 workflow). */
  async approveAndPost(browser: Browser, ref: string, approvers: { firstApprover: Role; secondApprover: Role }) {
    await this.submitForApproval(ref);
    await TransactionPage.approveAllLevels(browser, approvers, ref);
    await RedemptionPage.postAs(browser, approvers.firstApprover, ref);
  }

  /** Signs in as the role (the 1st Level Approver) and posts the approved redemption. */
  static async postAs(browser: Browser, role: Role, ref: string) {
    const { page, close } = await openAsRole(browser, role);
    try {
      await new RedemptionPage(page).post(ref);
    } finally {
      await close();
    }
  }

  /** Is the certificate still offered in the Cert no. search of the form (a cancelled certificate must not be)? */
  async isCertificateOffered(company: string, stockType: string, certificateNo: string) {
    await this.openForm();
    await this.chooseCompany(company);
    await this.chooseStockType(stockType);
    const looked = this.page.waitForResponse((r) => /\/redemptions\/certificates\?.*&q=/.test(r.url()), { timeout: 20_000 });
    await this.type(this.certificateInput(0), certificateNo, false);
    await this.blur();
    const res = await looked;
    const found = (await res.json().catch(() => [])) as Array<{ certificateNumber: string }>;
    await this.cancel();
    return found.some((c) => c.certificateNumber === certificateNo);
  }
}
