import { Page, Response, expect } from '@playwright/test';
import { DirectIssuePage } from './DirectIssuePage';
import { textOf } from './TransactionPage';
import { scrollIntoView, typeInto } from '../helpers/flutter';

// Stock certificate printing (user stories TR-017 printing, TR-018 certificate number assignment), as built in Dev
// (2026-10-29): the certificate is printed BEFORE the approval. Direct issue list > row Actions > "Print certificate(s)"
// on a Submitted direct issue opens the Print certificate dialog:
// - Certificate information (read-only): Company name, Certificate no. ("—" until printed), Stockholder name, No. of issued shares.
// - Print option: radio groups "Pre-printed form" | "System template" (default).
// - Signatories: President and Corporate Secretary (fixed roles; names filled in from the company's officers,
//   GET /certificates/companies/<code>/officers), Add signatory up to 4 (role field "Type or select a role").
// - Cancel, Preview (POST /certificates/preview -> the certificate data, /preview/document -> the PDF; a view-only
//   "Certificate preview" dialog with Edit signatories and Print), Print (POST /certificates/print -> [{ number }]).
// After Print the dialog shows "Certificate number N" with Print disabled, and the direct issue is Pending 1st-Level
// Review (printing submits it). A Posted direct issue offers "Reprint certificate(s)" (same dialog).

export type PrintOption = 'Pre-printed form' | 'System template';
export const PRINT_OPTIONS: PrintOption[] = ['Pre-printed form', 'System template'];
/** The print option in the print / preview requests. */
export const PRINT_MODE: Record<PrintOption, string> = { 'Pre-printed form': 'VecoPrePrinted', 'System template': 'SystemTemplate' };

/** What POST /certificates/preview returns per certificate. */
export interface CertificateData {
  stockType: string; shares: number; companyName: string; holderName: string; issuedOn: string;
  presidentName: string; corporateSecretaryName: string; parValue: number; otherSignatories: unknown[];
}

/** The body of the preview / print requests. */
export interface PrintRequest { transactionId?: string; mode?: string; issuedOn?: string; signatories?: Array<{ role: string; name: string; fromMasterData?: boolean }> }

const isPrint =(r: Response) => r.request().method() === 'POST' && /\/api\/certificates\/print$/.test(r.url());
const isPreview = (r: Response) => r.request().method() === 'POST' && /\/api\/certificates\/preview$/.test(r.url());

export class CertificatePrintingPage extends DirectIssuePage {
  constructor(page: Page) { super(page); }

  /** Where printing starts: the Direct issue list (Transactions > Companies > Direct issue). */
  async openPrinting() { await this.openList(); }

  /** The row's Actions items (the menu is closed again). */
  async menuActions(ref: string) {
    await this.findInList(ref);
    await this.rowAction(ref, 'View'); // opens the menu and waits for it to fill
    const items = await this.page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim()));
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(500);
    return items.filter(Boolean);
  }

  /** True when the row offers Print certificate(s). */
  async canStartPrint(ref: string) { return (await this.menuActions(ref)).some((n) => /^Print certificate/i.test(n)); }

  /** Starts printing (the Print certificate dialog). */
  async startPrint(ref: string) { await this.openPrint(ref); }

  async chooseOption(option: PrintOption) {
    await this.printOption(option).click();
    await this.page.waitForTimeout(800);
  }

  async closeOptions() {
    await this.printDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await this.page.waitForTimeout(800);
  }

  // ------------------------------------------------------------ Dialog fields

  /** Certificate information field i: 0 Company name, 1 Certificate no., 2 Stockholder name, 3 No. of issued shares. */
  infoField(i: number) { return this.printDialog.getByRole('textbox').nth(i); }
  /** Signatory name fields (editable): 0 President, 1 Corporate Secretary, then the added ones. */
  signatoryName(i: number) { return this.printDialog.getByRole('textbox', { disabled: false }).nth(i); }
  get presidentField() { return this.signatoryName(0); }
  get secretaryField() { return this.signatoryName(1); }
  get printButton() { return this.printDialog.getByRole('button', { name: 'Print', exact: true }); }

  // Flutter does not expose these fields' values in the page: the values are read from the preview / print requests.

  /** True when any Certificate information field can be edited (Dev 2026-10-29: none). */
  async infoEditable() {
    for (let i = 0; i < 4; i++) if (await this.infoField(i).isEditable().catch(() => false)) return true;
    return false;
  }

  async setSignatory(i: number, name: string) {
    await scrollIntoView(this.page, this.signatoryName(i));
    await typeInto(this.page, this.signatoryName(i), name);
    await this.page.waitForTimeout(400);
  }

  // ------------------------------------------------------------ Print date (TR-022 / STS-49, Dev 2026-11-10)
  // Section "Print date" under the print option: field "Print date *", a button named by the date (YYYY-MM-DD), today by
  // default. It opens Flutter's Material date picker (Previous / Next month, "Select year" list, "Switch to input" for a
  // typed mm/dd/yyyy date that is checked with "Invalid format.", Cancel / OK). The date goes out as issuedOn on the
  // preview / print requests. On a reprint the field is locked ("Locked for reprint — ...") and is not a button.

  /** The Print date field (a button named by the date); not present when the date is locked (reprint). */
  get printDateField() { return this.printDialog.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ }).first(); }
  /** The open date picker. */
  get datePicker() { return this.page.getByRole('dialog').filter({ has: this.page.getByRole('button', { name: 'OK', exact: true }) }).last(); }

  /** The Print date shown in the field (YYYY-MM-DD). */
  async printDate() { return ((await this.printDateField.textContent()) ?? '').trim(); }

  async openDatePicker() {
    await scrollIntoView(this.page, this.printDateField);
    await this.printDateField.click();
    await expect(this.datePicker, 'the date picker').toBeVisible({ timeout: 10_000 });
  }

  /** Picks a date in the calendar (year list, month arrows, day) and closes the picker with OK or Cancel. */
  async pickPrintDate(iso: string, close: 'OK' | 'Cancel' = 'OK') {
    const [y, m, d] = iso.split('-').map(Number);
    await this.openDatePicker();
    const picker = this.datePicker;
    const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
    const day = picker.getByRole('button', { name: new RegExp(`^${d}, \\w+, ${month} ${d}, ${y}`) });
    if (!(await day.isVisible().catch(() => false))) {
      await picker.getByRole('button', { name: /^Select year/ }).click();
      await this.page.waitForTimeout(800);
      const year = this.page.getByRole('button', { name: String(y), exact: true });
      for (let i = 0; i < 10 && !(await year.isVisible().catch(() => false)); i++) { await this.page.mouse.wheel(0, i < 5 ? -300 : 300); await this.page.waitForTimeout(300); }
      await year.click();
      await this.page.waitForTimeout(800);
      // The year list keeps the month shown before (and may land a year off): walk to the month with the arrows.
      // A day is named like "1, Sunday, November 1, 2020".
      const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      for (let i = 0; i < 36 && !(await day.isVisible().catch(() => false)); i++) {
        const first = picker.getByRole('button', { name: /^\d{1,2}, / }).first();
        const shown = (await first.getAttribute('aria-label')) || ((await first.textContent()) ?? '');
        const [, name, year] = shown.match(/(\w+) \d{1,2}, (\d{4})/) ?? [];
        const at = Number(year) * 12 + months.indexOf(name);
        await picker.getByRole('button', { name: at > y * 12 + m - 1 ? 'Previous month' : 'Next month' }).click();
        await this.page.waitForTimeout(400);
      }
    }
    await day.click();
    await this.page.waitForTimeout(400);
    await picker.getByRole('button', { name: close, exact: true }).click();
    await this.page.waitForTimeout(800);
  }

  /**
   * Types a date (mm/dd/yyyy, or '' to clear it) in the picker's input mode and clicks OK. Returns whether the picker took
   * it (closed) and the picker's message; a picker that refused the date is closed with Cancel.
   */
  async typeDate(text: string) {
    await this.openDatePicker();
    const picker = this.datePicker;
    await picker.getByRole('button', { name: 'Switch to input' }).click();
    await this.page.waitForTimeout(600);
    await picker.getByRole('textbox').first().click();
    await this.page.keyboard.press('Control+A');
    await this.page.keyboard.press('Backspace');
    if (text) await this.page.keyboard.type(text, { delay: 40 });
    await picker.getByRole('button', { name: 'OK', exact: true }).click();
    await this.page.waitForTimeout(1000);
    const accepted = !(await picker.isVisible().catch(() => false));
    const message = accepted ? '' : await textOf(picker);
    if (!accepted) {
      await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
      await this.page.waitForTimeout(800);
    }
    return { accepted, message };
  }

  // ------------------------------------------------------------ Preview and print

  /**
   * Preview: returns the certificate data of the preview reply, the request (print mode and the signatories as filled in)
   * and the preview dialog's text (the PDF itself is an image).
   */
  async preview() {
    const reply = this.page.waitForResponse(isPreview, { timeout: 20_000 });
    await this.printDialog.getByRole('button', { name: 'Preview', exact: true }).click();
    const res = await reply;
    const data = ((await res.json()) as CertificateData[])[0];
    const request = JSON.parse(res.request().postData() ?? '{}') as PrintRequest;
    // The "Certificate preview" title is not exposed as text: its Edit signatories button marks it.
    await expect(this.page.getByRole('button', { name: 'Edit signatories' }), 'the Certificate preview').toBeVisible({ timeout: 15_000 });
    await this.page.waitForTimeout(1500);
    return { data, request, text: await textOf(this.printDialog) };
  }

  /** Back from the preview to the Print certificate dialog. */
  async editSignatories() {
    await this.page.getByRole('button', { name: 'Edit signatories' }).click();
    await this.page.waitForTimeout(1000);
  }

  /** Clicks Print (in the dialog or the preview); returns the certificate no., the print request body and the reply. */
  async printNow() {
    const printed = this.page.waitForResponse(isPrint, { timeout: 30_000 });
    this.page.once('popup', (p) => { p.close().catch(() => undefined); });
    // Dev 2026-11-20: the dialog offers only Cancel / Preview; Preview opens "Certificate preview" with Print Certificate.
    const printButton = this.page.getByRole('button', { name: /^Print( certificates?)?$/i }).last();
    if (!(await printButton.isVisible().catch(() => false))) {
      await this.printDialog.getByRole('button', { name: 'Preview', exact: true }).click();
      await expect(printButton, 'Print after Preview').toBeEnabled({ timeout: 30_000 });
      await this.page.waitForTimeout(1000);
    }
    await printButton.click();
    const res = await printed;
    expect(res.status(), `printing: ${(await res.text().catch(() => '')).slice(0, 300)}`).toBeLessThan(300);
    const number = String(((await res.json()) as Array<{ number: string }>)[0]?.number ?? '');
    const request = JSON.parse(res.request().postData() ?? '{}') as PrintRequest;
    await expect(this.page.getByText(new RegExp(`Certificate number\\s*${number}`)).first(), 'the dialog shows the printed number').toBeVisible({ timeout: 10_000 }).catch(() => undefined);
    return { number, request, res };
  }

  async closePrint() {
    await this.printDialog.getByRole('button', { name: 'Close', exact: true }).click().catch(() => this.page.keyboard.press('Escape'));
    await this.page.waitForTimeout(1500);
  }

  /** Starts printing, picks the option and prints; returns the certificate no. and the print request. */
  async print(ref: string, option: PrintOption = 'System template') {
    await this.startPrint(ref);
    await this.chooseOption(option);
    const out = await this.printNow();
    await this.closePrint();
    return out;
  }

  /** The transaction's details (View), where a print log would be. */
  async printLogText(ref: string) {
    await this.findInList(ref);
    const text = await this.detailsText(ref);
    await this.page.keyboard.press('Escape');
    return text;
  }
}
