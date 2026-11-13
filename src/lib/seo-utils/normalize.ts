/** Bare lowercase host ("https://www.x.com/a" → "x.com"); null when empty. */
export function normalizeDomain(url: string | null | undefined): string | null {
  const t = (url ?? "").trim().toLowerCase();
  if (!t) return null;
  const host = t.replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0].replace(/^www\./, "");
  return host || null;
}

const COMPANY_WORDS = new Set(["llc", "inc", "co", "corp", "ltd", "company"]);

/** Lowercase, "&" → "and", no punctuation, no LLC / Inc / Co / Corp / Ltd / Company. */
export function normalizeBusinessName(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !COMPANY_WORDS.has(w))
    .join(" ");
}
