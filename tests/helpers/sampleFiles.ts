import fs from 'node:fs';
import path from 'node:path';
import { Page, TestInfo } from '@playwright/test';

// Small ID files for the stockholder upload cases (TDR-SH-004), written into the test's output folder at run time.

const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F1 18 Tf 40 100 Td (Sample ID) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;

export type SampleKind = 'jpg' | 'jpeg' | 'pdf' | 'png' | 'docx' | 'exe';

/** Writes sample_id.<kind> (sample.exe for exe, or `name` when given) and returns its path. Images are a small screenshot of the page. */
export async function sampleFile(page: Page, testInfo: TestInfo, kind: SampleKind, name?: string): Promise<string> {
  const file = testInfo.outputPath(name ?? (kind === 'exe' ? 'sample.exe' : `sample_id.${kind}`));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clip = { x: 0, y: 0, width: 60, height: 40 };
  const body =
    kind === 'jpg' || kind === 'jpeg' ? await page.screenshot({ type: 'jpeg', clip })
    : kind === 'png' ? await page.screenshot({ type: 'png', clip })
    : kind === 'pdf' ? Buffer.from(PDF)
    : kind === 'docx' ? Buffer.from('PK\u0003\u0004 sample docx')
    : Buffer.from('MZ sample exe');
  fs.writeFileSync(file, body);
  return file;
}
