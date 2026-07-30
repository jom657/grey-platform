// Pure decision + counting helpers for impact-aware catalog deletes.
// Kept DB-free so they're unit-testable; the server actions in
// src/actions/onboarding-builder.ts do the Prisma reads and feed these.
//
// Rule (from the design spec): a catalog row is hard-PURGED when nothing
// references it, and soft-RETIRED (retiredAt) when a client already has data
// tied to it — so answered clients keep seeing their answers read-only.

export type DeleteMode = "purge" | "retire";

export function deleteMode(referenceCount: number): DeleteMode {
  return referenceCount === 0 ? "purge" : "retire";
}

// Does a stored answer value count as "answered"? Empty string / empty array /
// null-ish are blank; an explicit boolean or number (incl. false / 0) is a real
// answer, as are non-empty strings, arrays, and objects.
function hasValue(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return v.trim().length > 0;
  if (typeof v === "boolean" || typeof v === "number") return true;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  return true;
}

// Count how many answer blobs hold a real value. With `fieldKey`, counts blobs
// that answered that specific field (question impact). Without it, counts blobs
// that answered any field (form impact). Malformed JSON is skipped, not thrown.
export function countAnswered(rows: { answers: string | null }[], fieldKey?: string): number {
  let n = 0;
  for (const row of rows) {
    if (!row.answers) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.answers);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const obj = parsed as Record<string, unknown>;
    if (fieldKey) {
      if (hasValue(obj[fieldKey])) n++;
    } else if (Object.values(obj).some(hasValue)) {
      n++;
    }
  }
  return n;
}
