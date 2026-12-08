// The client report Overview's four questions (spec 2026-12-09-client-report-overview-questions):
// more customers, worth it, found on Google. Stored data only, read on the agency's tenant login
// and tenantDb; a source that isn't linked, is behind or has nothing stored is null, never 0.

const MAX_NAME = 40;
const NO_NAME = "New customer";

/** "sam  whitfield" → "Sam W."; empty, or only an email / phone / symbols → "New customer". */
export function shortName(raw: string | null): string {
  if (!raw) return NO_NAME;
  const words = raw
    .split(/\s+/)
    // A word with an @ or a digit is contact detail, never part of a name.
    .filter((w) => !/[@\d]/.test(w))
    .map((w) => w.replace(/[^\p{L}'-]/gu, "").replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => /\p{L}/u.test(w));
  if (!words.length) return NO_NAME;
  const upper = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const first = upper(words[0]).slice(0, MAX_NAME - 3);
  if (words.length === 1) return first;
  return `${first} ${words[words.length - 1].charAt(0).toUpperCase()}.`;
}
