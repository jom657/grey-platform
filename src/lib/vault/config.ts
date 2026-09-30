export const AGENCY_COLLECTION = { AGENCY_COMPANY: "Agency/Company", AGENCY_TOOLS: "Agency/Tools" } as const;

/** Client-side vault features (collections, client logins, client reveal). */
export function isVaultConfigured(): boolean {
  return !!(process.env.VAULT_BRIDGE_URL && process.env.VAULT_BRIDGE_TOKEN);
}

/** Company credentials page (agency list + reveal) — separate token. */
export function isAgencyVaultConfigured(): boolean {
  return !!(process.env.VAULT_BRIDGE_URL && process.env.VAULT_BRIDGE_AGENCY_TOKEN);
}

export function vaultWebUrl(itemId?: string): string | null {
  const base = process.env.VAULTWARDEN_WEB_URL?.replace(/\/+$/, "");
  if (!base) return null;
  return itemId ? `${base}/#/vault?itemId=${encodeURIComponent(itemId)}` : base;
}

/** "Clients/<name>" — slashes would create nesting, control chars break the CLI. */
export function clientCollectionName(businessName: string): string {
  const clean = businessName
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\//g, " - ")
    .replace(/\s+/g, " ")
    .trim();
  return `Clients/${clean || "Unnamed client"}`;
}
