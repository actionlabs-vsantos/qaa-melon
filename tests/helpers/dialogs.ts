import { Locator, Page } from '@playwright/test';

/** "Mobile No." -> "Mobile no.", "Last Modified On" -> "Last modified on"; all-caps words (TIN, ID, SEC) stay as they are. */
export const sentenceCase = (label: string) =>
  label.split(' ').map((w, i) => (i === 0 || /^[A-Z0-9.]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ');

/**
 * Text of a details view as "Label value" pairs. The redesigned views (Dev 2026-11-24) lay out a row of labels and then a
 * row of values, so the plain text reads "TIN Nationality 458118206000 Filipino". Each text is paired with the text right
 * under it (same column), labels in sentence case as before the redesign. The raw text comes first, then " | pairs".
 */
export async function labelledText(scope: Locator): Promise<string> {
  const nodes = await scope.evaluate((el) => {
    const out: { t: string; x: number; y: number }[] = [];
    el.querySelectorAll('*').forEach((e) => {
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => (n.textContent ?? '').trim()).join(' ').trim();
      if (!own) return;
      const r = e.getBoundingClientRect();
      out.push({ t: own, x: r.x, y: r.y });
    });
    return out;
  });
  const pairs: string[] = [];
  for (const n of nodes) {
    const below = nodes.filter((m) => m !== n && Math.abs(m.x - n.x) < 25 && m.y - n.y > 5 && m.y - n.y < 70).sort((a, b) => a.y - b.y)[0];
    if (below) pairs.push(`${sentenceCase(n.t)} ${below.t}`);
  }
  const raw = ((await scope.textContent()) ?? '').replace(/\s+/g, ' ');
  return `${raw} | ${[...new Set(pairs)].join(' | ')}`;
}

// Flutter gives an AlertDialog the role "alertdialog" and a plain Dialog the role "dialog". The Dev redesign of 2026-11-24
// moved the Maintenance forms (Add Company, ...) from one to the other, so forms are found by either role.

/** Every open form / confirmation box, whichever role it has (oldest first). */
export const anyDialog = (page: Page) => page.getByRole('alertdialog').or(page.getByRole('dialog'));

/**
 * The text box of a list's filter bar (the bar with the Search button). Its name is the placeholder only while it is empty
 * (Dev 2026-11-24: once it holds text the placeholder name is gone), so it is found by its place, not by its name.
 */
export const filterBox = (page: Page) =>
  page.getByRole('group').filter({ has: page.getByRole('button', { name: 'Search', exact: true }) }).getByRole('textbox')
    .filter({ visible: true }).first(); // not Flutter's hidden editing <input> left behind after typing

/** The Material date picker opened on top of a form (it has the "Switch to input / calendar" toggle). */
export const datePickerDialog = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.getByRole('button', { name: /^Switch to (input|calendar)$/ }) }).last();
