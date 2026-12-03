import { assertOutboundAllowed } from "@/lib/platform/outbound";
// Typed client for the vault-bridge on srv1176248 (claude-sidecar/vault-bridge).
// Two tokens: the client token (collections, client logins, client reveal) and
// the agency token (company list + reveal). Responses are never cached.

export class VaultBridgeError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string
  ) {
    super(message);
  }
}

export type LoginInput = {
  collectionName: string;
  name: string;
  url?: string | null;
  username?: string | null;
  password?: string | null;
  notes?: string | null;
};

export type AgencyCollection = "Agency/Company" | "Agency/Tools";

export type AgencyItem = {
  id: string;
  name: string;
  url: string | null;
  username: string | null;
  collection: AgencyCollection;
  revisionDate: string;
};

async function call<T>(path: string, init: { method?: string; body?: unknown; agency?: boolean } = {}): Promise<T> {
  const base = process.env.VAULT_BRIDGE_URL?.replace(/\/+$/, "");
  const token = init.agency ? process.env.VAULT_BRIDGE_AGENCY_TOKEN : process.env.VAULT_BRIDGE_TOKEN;
  if (!base || !token) throw new VaultBridgeError("Vault is not configured", 503, "NOT_CONFIGURED");
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new VaultBridgeError(String(j.error ?? `Vault bridge ${res.status}`), res.status, j.code as string | undefined);
  return j as T;
}

/** Safe mode for vault writes; returns a rejected promise so the arrow exports stay async. */
function guardVault(target: string): Promise<never> | undefined {
  try {
    assertOutboundAllowed("vault", target);
    return undefined;
  } catch (err) {
    return Promise.reject(err);
  }
}

export const ensureCollection = (name: string) =>
  guardVault(name) ?? call<{ id: string; name: string; created: boolean }>("/collections/ensure", { body: { name } });

export const createLogin = (input: LoginInput & { password: string }, onDuplicate: "error" | "return") =>
  guardVault(input.collectionName) ?? call<{ itemId: string; collectionId: string; duplicate: boolean }>("/logins", { body: { ...input, onDuplicate } });

export async function updateLogin(itemId: string, input: Partial<LoginInput> & { collectionName: string }): Promise<void> {
  assertOutboundAllowed("vault", itemId);
  await call(`/logins/${encodeURIComponent(itemId)}`, { method: "PUT", body: input });
}

export async function revealClientPassword(itemId: string, collectionName: string): Promise<string> {
  return (await call<{ password: string }>("/reveal", { body: { itemId, collectionName } })).password;
}

export async function listAgencyItems(): Promise<AgencyItem[]> {
  return (await call<{ items: AgencyItem[] }>("/agency/items", { agency: true })).items;
}

export const revealAgencyPassword = (itemId: string) =>
  call<{ password: string; collection: AgencyCollection }>("/agency/reveal", { body: { itemId }, agency: true });

/**
 * Ask the bridge to refresh its local copy of the vault (items added or moved in
 * the Vaultwarden web vault only show up after this). Called when someone opens
 * or refreshes Tools → Vault, or presses Resync.
 */
export async function syncVault(token: "client" | "agency" = "client"): Promise<void> {
  await call("/sync", { method: "POST", body: {}, agency: token === "agency" });
}
