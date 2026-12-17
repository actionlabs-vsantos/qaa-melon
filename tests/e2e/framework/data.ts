import { fetchItems } from '../../helpers/testDataTab';

// The E2E journeys make their own data on every run (fresh company, share records, stockholders); only the sign-in
// accounts are shared. The amounts they use come from the dashboard's Test data tab, category "Sample values", items whose
// name starts with "E2E · " (e.g. "E2E · Issuance shares" = 1000). Anything missing there uses the default below, so the
// journeys also run without the tab. Change a value in the Test data tab, not here.

export interface E2eData {
  mainStockType: string;
  otherStockType: string;
  authorizedShares: number;
  parValue: number;
  issuanceShares: number;
  otherIssuanceShares: number;
  transferShares: number;
  secondTransferShares: number;
  subscriptionShares: number;
  subscriptionPrice: string;
  firstPaymentPercent: number;
  redemptionShares: number;
  redemptionPrice: string;
  amendmentAuthorizedIncrease: number;
}

/** Test data tab name ("E2E · <label>") -> field, with its default. */
export const E2E_DATA_ITEMS: Array<[keyof E2eData, string, string | number, string]> = [
  ['mainStockType', 'Main stock type', 'Common', 'Stock type of the share record most journeys issue, transfer and replace.'],
  ['otherStockType', 'Second stock type', 'Redeemable Preferred', 'Second share record of the E2E company (redemption, numbering per stock type).'],
  ['authorizedShares', 'Authorized shares per stock type', 1_000_000, 'Authorized No. of Shares of each share record the journey creates.'],
  ['parValue', 'Par value', 1, 'Par value of each share record the journey creates.'],
  ['issuanceShares', 'Issuance shares', 1000, 'Shares of each direct issue (new issuance) in the journeys.'],
  ['otherIssuanceShares', 'Second stock type issuance shares', 500, 'Shares issued on the second stock type (redemption source, numbering checks).'],
  ['transferShares', 'Transfer shares', 300, 'Shares of the first transfer (partial sale: a balance certificate goes back to the seller).'],
  ['secondTransferShares', 'Second transfer shares', 200, 'Shares of the second transfer, made from the balance certificate.'],
  ['subscriptionShares', 'Subscription shares', 500, 'Shares of the subscription paid in two instalments.'],
  ['subscriptionPrice', 'Subscription price per share', '1.00', 'Subscription price per share (money format, two decimals). Must equal the par value: the app shows it read-only.'],
  ['firstPaymentPercent', 'First payment (% of total)', 40, 'First instalment as a percentage of the subscription amount; the second pays the balance.'],
  ['redemptionShares', 'Redemption shares', 200, 'Shares redeemed from one certificate (partial redemption).'],
  ['redemptionPrice', 'Redemption price per share', '50.00', 'Redemption price per share (money format).'],
  ['amendmentAuthorizedIncrease', 'Amendment authorized shares increase', 500_000, 'Added to the authorized shares by the company shares amendment.'],
];

export const E2E_PREFIX = 'E2E · ';

let cached: E2eData | undefined;

export function e2eData(): E2eData {
  if (cached) return cached;
  const items = fetchItems();
  const list = typeof items === 'string' ? [] : items.filter((i) => i.label.startsWith(E2E_PREFIX));
  const out: Record<string, string | number> = {};
  for (const [key, label, def] of E2E_DATA_ITEMS) {
    const raw = list.find((i) => i.label.slice(E2E_PREFIX.length).trim().toLowerCase() === label.toLowerCase())?.value.trim();
    if (!raw) { out[key] = def; continue; }
    out[key] = typeof def === 'number' ? Number(raw.replace(/[,\s%]/g, '')) || def : raw;
  }
  cached = out as unknown as E2eData;
  return cached;
}
