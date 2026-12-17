// Outlines areas of a screenshot in red (the same look as the captured steps) and saves it as JPEG.
// node docs/user-manual/annotate.cjs <in.png> <out.jpg> "x,y,w,h" ["x,y,w,h" ...]
// Used for screenshots that cannot be captured automatically (e.g. the company sign-in portal).
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const [input, output, ...boxes] = process.argv.slice(2);
  const data = fs.readFileSync(input);
  const w = data.readUInt32BE(16);
  const h = data.readUInt32BE(20);
  const marks = boxes.map((b) => b.split(',').map(Number)).map(([x, y, bw, bh]) =>
    `<div style="position:absolute;left:${x - 4}px;top:${y - 4}px;width:${bw + 8}px;height:${bh + 8}px;border:3px solid #e11d48;border-radius:6px;box-shadow:0 0 0 3px rgba(225,29,72,.25)"></div>`).join('');
  // CROP="x,y,w,h" keeps only that part of the image (box coordinates stay those of the full image).
  const [cx, cy, cw, ch] = (process.env.CROP || `0,0,${w},${h}`).split(',').map(Number);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: cw, height: ch } });
  await page.setContent(`<body style="margin:0;overflow:hidden"><div style="position:relative;left:${-cx}px;top:${-cy}px"><img src="data:image/png;base64,${data.toString('base64')}">${marks}</div></body>`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  await page.screenshot({ path: output, type: 'jpeg', quality: 80 });
  await browser.close();
  console.log(`${output} (${w}x${h}, ${boxes.length} marks)`);
})();
