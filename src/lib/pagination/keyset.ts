// Opaque keyset cursors: base64url JSON of the ordering values plus the id.
// A malformed cursor decodes to null, which callers treat as "first page"; it never throws.

export type CursorValue = string | number | null;

export function encodeCursor(values: CursorValue[]): string {
  return Buffer.from(JSON.stringify(values), "utf8").toString("base64url");
}

export function decodeCursor(c: string | null | undefined): CursorValue[] | null {
  if (!c || typeof c !== "string" || !/^[A-Za-z0-9_-]+$/.test(c)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(c, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    if (!parsed.every((v) => v === null || typeof v === "string" || (typeof v === "number" && Number.isFinite(v)))) {
      return null;
    }
    return parsed as CursorValue[];
  } catch {
    return null;
  }
}
