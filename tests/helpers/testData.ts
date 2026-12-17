// Human-looking test data: a short word for what the record is used for + the date and time it was made,
// e.g. "newuser10130103" = new user created on Oct 13 at 01:03 (MMDDHHmm). Users and emails stay within 16 characters
// before the @domain. Two records of the same kind made within the same minute get the next minute so they never clash.

const pad = (n: number) => String(n).padStart(2, '0');
const used = new Set<string>();

/** MMDDHHmm of now (plus `minutesAhead` minutes). */
export function dateStamp(minutesAhead = 0): string {
  const d = new Date(Date.now() + minutesAhead * 60_000);
  return `${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** A stamp nobody in this run has used with `purpose` yet. */
export function uniqueStamp(purpose: string): string {
  for (let ahead = 0; ; ahead++) {
    const stamp = dateStamp(ahead);
    const key = `${purpose}${stamp}`;
    if (!used.has(key)) {
      used.add(key);
      return stamp;
    }
  }
}

/** Lower-case id such as "newuser10130103". `purpose` is cut so the result never exceeds `max` characters (16 by default). */
export function humanId(purpose: string, max = 16): string {
  const word = purpose.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, max - 8);
  return `${word}${uniqueStamp(word)}`;
}

export const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
