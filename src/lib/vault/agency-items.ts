import { listAgencyItems, type AgencyItem } from "@/lib/vault/bridge";

const TTL_MS = 60_000;
let cached: { at: number; items: AgencyItem[] } | null = null;

/** The company and tools logins (names only, never passwords), kept for a minute. */
export async function agencyItems(): Promise<AgencyItem[]> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.items;
  const items = await listAgencyItems();
  cached = { at: Date.now(), items };
  return items;
}

/** After a change, or between tests. */
export function clearAgencyItems(): void {
  cached = null;
}
