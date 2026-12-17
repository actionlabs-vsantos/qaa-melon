import { blocked } from './blocked';

/**
 * The Dev data the transaction cases (Subscription, Direct issue, Transfer, Review, Printing, Notifications) need. They
 * work on existing companies, stockholders and certificates, named in .env (or the shell):
 *   TX_COMPANY                company (code or name, as the Company field finds it) with company share records for
 *                             TX_STOCK_TYPE and TX_OTHER_STOCK_TYPE, plenty of available shares, and a President and
 *                             Corporate Secretary in its Company Profile
 *   TX_STOCK_TYPE             default "Common"
 *   TX_OTHER_STOCK_TYPE       default "Redeemable Preferred"
 *   TX_STOCKHOLDERS           comma-separated active stockholders (name or code as the Stockholder search finds them), 2 or more
 *   TX_SINGLE_TYPE_COMPANY    a company with a TX_STOCK_TYPE company share record only (TC-342)
 *   TX_OTHER_COMPANY          another company with a TX_STOCK_TYPE company share record (TC-525)
 *   TRANSFER_CERTIFICATES     2 posted certificates of TX_COMPANY / TX_STOCK_TYPE held by the same stockholder, only used on
 *                             the Transfer form and never submitted, so they stay valid
 *   TRANSFER_SPARE_CERTIFICATES  more posted certificates of TX_COMPANY / TX_STOCK_TYPE that may be submitted (one per
 *                             submitting case; posting tags them Transferred)
 *   TRANSFER_NOT_POSTED_CERTIFICATE  a certificate that is pending, cancelled or already transferred (TC-453)
 */
export interface TxData {
  company: string;
  stockType: string;
  otherStockType: string;
  stockholders: string[];
  singleTypeCompany: string;
  otherCompany: string;
  transferCertificates: string[];
  transferSpare: string[];
  notPostedCertificate: string;
}

const list = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const env = (k: string) => process.env[k]?.trim() ?? '';

export function txData(): TxData {
  return {
    company: env('TX_COMPANY'),
    stockType: env('TX_STOCK_TYPE') || 'Common',
    otherStockType: env('TX_OTHER_STOCK_TYPE') || 'Redeemable Preferred',
    stockholders: list(process.env.TX_STOCKHOLDERS),
    singleTypeCompany: env('TX_SINGLE_TYPE_COMPANY'),
    otherCompany: env('TX_OTHER_COMPANY'),
    transferCertificates: list(process.env.TRANSFER_CERTIFICATES),
    transferSpare: list(process.env.TRANSFER_SPARE_CERTIFICATES),
    notPostedCertificate: env('TRANSFER_NOT_POSTED_CERTIFICATE'),
  };
}

export interface TxNeeds {
  company?: boolean;
  stockholders?: number;
  singleTypeCompany?: boolean;
  otherCompany?: boolean;
  transferCertificates?: number;
  notPostedCertificate?: boolean;
}

/** Blocks the case when the Dev data it needs is not named (see TxData). */
export function needTx(d: TxData, need: TxNeeds) {
  const missing: string[] = [];
  if (need.company && !d.company) missing.push(`TX_COMPANY (company with ${d.stockType} and ${d.otherStockType} company share records)`);
  if (need.stockholders && d.stockholders.length < need.stockholders) missing.push(`TX_STOCKHOLDERS (${need.stockholders} active stockholder${need.stockholders > 1 ? 's' : ''})`);
  if (need.singleTypeCompany && !d.singleTypeCompany) missing.push(`TX_SINGLE_TYPE_COMPANY (company with a ${d.stockType} share record only)`);
  if (need.otherCompany && !d.otherCompany) missing.push(`TX_OTHER_COMPANY (another company with a ${d.stockType} share record)`);
  if (need.transferCertificates && d.transferCertificates.length < need.transferCertificates) missing.push(`TRANSFER_CERTIFICATES (${need.transferCertificates} posted certificates of one stockholder)`);
  if (need.notPostedCertificate && !d.notPostedCertificate) missing.push('TRANSFER_NOT_POSTED_CERTIFICATE (pending, cancelled or transferred certificate)');
  if (missing.length) blocked(`Needs Dev data: set ${missing.join(', ')} in .env (see tests/helpers/transactionData.ts)`);
}

let transferSpareUsed = 0;
/** The next TRANSFER_SPARE_CERTIFICATES entry not used in this run (for cases that submit). Blocks when none is left. */
export function spareTransferCertificate(d: TxData): string {
  const cert = d.transferSpare[transferSpareUsed++];
  if (!cert) blocked(`Needs an unused posted certificate to submit a transfer: TRANSFER_SPARE_CERTIFICATES has ${d.transferSpare.length} and all are used in this run`);
  return cert;
}
