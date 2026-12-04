"use server";

// Agency workspace actions. startReportingLogin begins connecting an extra
// Google reporting login: the agency's own staff (portal, never a preview) or
// the team's admins and managers. The callback re-checks who is signed in.
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { computeRows, loadAddClientsData, type AddClientsData } from "@/lib/agency-workspace/load-add-clients";
import { createAndLinkClients, type CreateAndLinkResult, type Selection } from "@/lib/agency-workspace/create-and-link";
import type { ServiceKey } from "@/lib/agency-workspace/board";
import { normalizeExternalId } from "@/lib/platform/data-source-ids";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { buildReportingLoginAuthUrl, signReportingLoginState } from "@/lib/agencies/google-oauth";
import { PREVIEW_READ_ONLY, requirePortalWrite } from "@/lib/portal/write-guard";

export async function startReportingLogin(agencyId: string): Promise<{ url: string }> {
  const portal = await requirePortalWrite();
  let userId: string;
  let host: "portal" | "admin";
  if (portal.ok) {
    if (portal.me.agencyId !== agencyId) throw new Error("Forbidden");
    userId = portal.me.userId;
    host = "portal";
  } else if (portal.error === "Preview is read-only") {
    throw new Error("Preview is read-only");
  } else {
    // No portal session: only an active team ADMIN or MANAGER (not MEMBER), by the database role.
    const session = await auth();
    const id = session?.user?.id;
    if (!id || !(await teamMayConnectReportingLogin(id))) throw new Error("Forbidden");
    userId = id;
    host = "admin";
  }
  return { url: buildReportingLoginAuthUrl(signReportingLoginState({ agencyId, userId, host })) };
}

// ---- Add clients -------------------------------------------------------------------------
// Same auth as startReportingLogin: the agency's own staff (never a preview) or an active team
// ADMIN or MANAGER. The viewer decides what the grey login may show.
type Caller = { userId: string; viewer: "agency" | "team" };

type PortalWrite = Awaited<ReturnType<typeof requirePortalWrite>>;

async function authorizeAddClients(agencyId: string, portal: PortalWrite): Promise<Caller> {
  if (portal.ok) {
    if (portal.me.agencyId !== agencyId) throw new Error("Forbidden");
    return { userId: portal.me.userId, viewer: "agency" };
  }
  if (portal.error === PREVIEW_READ_ONLY) throw new Error(PREVIEW_READ_ONLY);
  const session = await auth();
  const id = session?.user?.id;
  if (!id || !(await teamMayConnectReportingLogin(id))) throw new Error("Forbidden");
  return { userId: id, viewer: "team" };
}

export type { AddClientsData };

export async function loadAddClients(agencyId: string): Promise<AddClientsData> {
  const caller = await authorizeAddClients(agencyId, await requirePortalWrite());
  return loadAddClientsData(agencyId, caller.viewer);
}

export async function createAndLink(agencyId: string, selections: Selection[]): Promise<CreateAndLinkResult> {
  const caller = await authorizeAddClients(agencyId, await requirePortalWrite());
  const { rows, logins } = await computeRows(agencyId, caller.viewer);

  // Re-validate every pick: visible to this viewer, not owned elsewhere, and (reporting) a CONNECTED login of this agency.
  const allowed = new Set<string>();
  for (const row of rows) {
    for (const service of Object.keys(row.properties) as ServiceKey[]) {
      if (row.blocked[service]) continue;
      for (const p of row.properties[service] ?? []) allowed.add(`${service}:${p.externalId}`);
    }
  }
  const connected = new Set(logins.filter((l) => l.status === "CONNECTED").map((l) => l.id));
  const rejected: CreateAndLinkResult["skipped"] = [];
  const clean: Selection[] = (Array.isArray(selections) ? selections : []).map((sel) => {
    const label = sel.newClient?.businessName?.trim() || "(selected client)";
    const picks = (Array.isArray(sel.picks) ? sel.picks : []).filter((p) => {
      const ok =
        allowed.has(`${p.service}:${normalizeExternalId(p.service, p.externalId)}`) &&
        (p.via?.kind !== "reporting" || connected.has(p.via.loginId));
      if (!ok) rejected.push({ businessName: label, reason: "Not available to this agency" });
      return ok;
    });
    return { clientAccountId: sel.clientAccountId ?? null, newClient: sel.newClient, picks };
  });

  const result = await createAndLinkClients(agencyId, caller.userId, clean);
  result.skipped.push(...rejected);
  for (const path of ["/portal", "/portal/add-clients", `/admin/agencies/${agencyId}`, `/admin/agencies/${agencyId}/add-clients`]) revalidatePath(path);
  return result;
}
