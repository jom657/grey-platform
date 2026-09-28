// Client credentials live as rows inside ProjectOverview.sectionData. Nothing
// outside the two reveal actions may return a password — every read path runs
// its sectionData / credential rows through these helpers.

export const CREDENTIAL_SECTIONS: ReadonlySet<string> = new Set(["allLogins", "socialMediaAudit", "social", "web20"]);

export type CredRow = Record<string, string>;

export function redactRow(row: Record<string, unknown>): Record<string, unknown> {
  const pw = typeof row.password === "string" ? row.password : "";
  const has = pw.trim() !== "" || (typeof row.vaultItemId === "string" && row.vaultItemId !== "");
  return { ...row, password: "", passwordSet: has ? "1" : "" };
}

export function redactSectionData(sd: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...sd };
  for (const key of CREDENTIAL_SECTIONS) {
    const rows = sd[key];
    if (Array.isArray(rows))
      out[key] = rows.map((r) => (r && typeof r === "object" ? redactRow(r as Record<string, unknown>) : r));
  }
  return out;
}

export function redactSectionDataString(s: string | null): string | null {
  if (s == null) return null;
  try {
    return JSON.stringify(redactSectionData(JSON.parse(s) as Record<string, unknown>));
  } catch {
    return "{}";
  }
}

export function redactCredential<T extends { password?: string | null; vaultItemId?: string | null }>(
  c: T
): Omit<T, "password"> & { passwordSet: boolean } {
  const { password, ...rest } = c;
  return { ...rest, passwordSet: !!password || !!c.vaultItemId };
}
