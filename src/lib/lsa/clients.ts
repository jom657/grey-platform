import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { checkClientLogins, type LoginCheck } from "@/lib/platform/client-login";
import { externalIdRow, externalIdsByClient, type ClientIds } from "@/lib/platform/data-source-ids";

/**
 * Every client's LSA accounts, for every agency (Magnet is a regular agency):
 * each client's LSA ids in ClientDataSourceId (service GOOGLE_ADS). There is no
 * other source (the magnet DB isn't read). `ready` means our ticks may run for it
 * (parity spec §6.2): an active client whose agency has `tool:lsa` and for which
 * the per-client resolver finds a login (the client's own, its agency's own Ads
 * manager, or the grey Ads manager). On the grey Ads manager the id must also be
 * linked: its CustomerClientLink is ACTIVE (B3 review). Until then every call
 * would fail and still spend the shared developer-token quota. A missing or
 * BROKEN login is simply not ready: the ticks skip it, never crash.
 */
/** Ids are stored with and without dashes, so compare digits. */
export function lsaDigits(id: string): string {
  return id.replace(/\D/g, "");
}

export type LsaClientRow = {
  agencyId: string;
  clientAccountId: string;
  businessName: string;
  projectId: string | null;
  projectName: string | null;
  lsaCustomerId: string;
  active: boolean;
  hasFeature: boolean;
  /** The login the resolver would use (null when it finds none). */
  loginKind: "CLIENT" | "AGENCY" | "GREY" | null;
  /** The grey Ads link status (null = never checked). */
  linkStatus: string | null;
  ready: boolean;
};

/** A grey-manager id runs only once the client accepted the link. */
export function linkAllowsCalls(loginKind: LsaClientRow["loginKind"], linkStatus: string | null): boolean {
  return loginKind !== "GREY" || linkStatus === "ACTIVE";
}

/** Rows for these clients' ids: two client queries plus one batched login check (no per-client walk). */
async function rowsFor(byClient: ClientIds[]): Promise<LsaClientRow[]> {
  if (byClient.length === 0) return [];
  const clientIds = byClient.map((c) => c.clientAccountId);
  const clients = await prisma.clientAccount.findMany({
    where: { id: { in: clientIds } },
    select: {
      id: true,
      businessName: true,
      status: true,
      agency: { select: { kind: true, features: true } },
      project: { select: { id: true, name: true } },
    },
  });
  const info = new Map(clients.map((c) => [c.id, c]));
  // Only clients that could run need a login check.
  const candidates = clients
    .filter((c) => c.status === "ACTIVE" && agencyHasFeature(c.agency, "tool:lsa"))
    .map((c) => c.id);
  let checks = new Map<string, LoginCheck>();
  try {
    checks = await checkClientLogins(candidates, "GOOGLE_ADS");
  } catch (err) {
    // Reads as not ready for everyone this time; never crashes a tick.
    console.error("[lsa] login check failed:", err instanceof Error ? err.message : "error");
  }
  const out: LsaClientRow[] = [];
  for (const { clientAccountId, agencyId, ids, linkStatus } of byClient) {
    const c = info.get(clientAccountId);
    if (!c) continue;
    const active = c.status === "ACTIVE";
    const hasFeature = agencyHasFeature(c.agency, "tool:lsa");
    const check = checks.get(clientAccountId);
    const loginKind = check?.ok ? check.kind : null;
    for (const lsaCustomerId of ids) {
      const status = linkStatus?.[lsaCustomerId] ?? null;
      out.push({
        agencyId,
        clientAccountId,
        businessName: c.businessName,
        projectId: c.project?.id ?? null,
        projectName: c.project?.name ?? null,
        lsaCustomerId,
        active,
        hasFeature,
        loginKind,
        linkStatus: status,
        ready: active && hasFeature && loginKind !== null && linkAllowsCalls(loginKind, status),
      });
    }
  }
  return out;
}

export async function lsaClientRows(): Promise<LsaClientRow[]> {
  return rowsFor(await externalIdsByClient("GOOGLE_ADS"));
}

/** Rows for these clients' ids only (one agency's, say): one login check batch for those. */
export async function lsaClientRowsFor(byClient: ClientIds[]): Promise<LsaClientRow[]> {
  return rowsFor(byClient);
}

/** LSA ids our ticks run for (ready rows), every agency's. */
export async function readyLsaCustomerIds(): Promise<Set<string>> {
  return new Set((await lsaClientRows()).filter((r) => r.ready).map((r) => r.lsaCustomerId));
}

/** The row for one LSA id (compared as digits): one id lookup and that client only. */
export async function lsaClientRowFor(lsaCustomerId: string): Promise<LsaClientRow | undefined> {
  const row = await externalIdRow("GOOGLE_ADS", lsaCustomerId);
  if (!row) return undefined;
  const [one] = await rowsFor([
    {
      clientAccountId: row.clientAccountId,
      agencyId: row.agencyId,
      ids: [row.externalId],
      linkStatus: { [row.externalId]: row.linkStatus },
    },
  ]);
  return one;
}

/**
 * Proves an LSA id belongs to one of this agency's ACTIVE clients and that the
 * agency has `tool:lsa`. LSA models are platform-only (keyed by Ads customer
 * id), so portal code can't reach them through tenantDb: it proves ownership
 * here, then calls the shared helpers. Null means "not yours": never say why.
 */
export async function ownedLsaCustomer(
  agencyId: string,
  lsaCustomerId: string,
): Promise<{ clientAccountId: string; businessName: string } | null> {
  const row = await lsaClientRowFor(lsaCustomerId);
  if (!row) return null;
  if (row.agencyId !== agencyId || !row.active || !row.hasFeature) return null;
  if (lsaDigits(row.lsaCustomerId) !== lsaDigits(lsaCustomerId)) return null;
  return { clientAccountId: row.clientAccountId, businessName: row.businessName };
}
