import { test, runAsUser } from '../fixtures';
import { ReplacementPage } from '../pages/ReplacementPage';

// TEMPORARY probe (2026-11-23): lists every replacement in Dev (ref, company, stock type, new certificate no., status,
// dates) to see how the latest ones were numbered (STS-283 retest), without creating data.
// Run: npx playwright test -c playwright.cert-numbering-example.config.ts tests/data-setup/company-typeahead-probe.ts

runAsUser();

test('replacement numbers probe', async ({ page }) => {
  test.setTimeout(300_000);
  const rp = new ReplacementPage(page);
  await rp.openList();
  for (const r of await rp.replacements()) {
    const x = r as unknown as Record<string, unknown>;
    console.log(`REP ${x.id} ${x.companyCode} ${x.stockType} src=${x.sourceCertificateNumber} new=${x.newCertificateNumber} ${x.status} created=${x.createdAt ?? x.transactionDate ?? ''} updated=${x.updatedAt ?? ''}`);
  }
});
