"use server";

// Agency portal client actions: the agency adds and edits its own clients and picks their data
// sources. The agency always comes from the portal session, never from an argument or a body.
// Reads use portalAuth() (a team MEMBER may read); every write calls requirePortalWrite()
// first (a team MEMBER is read-only). Ownership is checked through tenantDb(agencyId) before anything
// else, so another agency's id and a missing one both give "Forbidden". After that the writes go
// through the team's own helpers (createClientRecord, applyClientAccountPatch, the data source
// card lib), so there is one write path.
import { revalidatePath } from "next/cache";
import type { ClientAccountWithProject } from "@/actions/clients";
import { portalAuth } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import prisma from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant/db";
import { clientLinksOrEmpty } from "@/lib/clients/client-links";
import { createClientRecord } from "@/lib/clients/create";
import { applyClientAccountPatch } from "@/lib/clients/update";
import { portalClientCreateSchema, portalClientPatchSchema } from "@/lib/clients/portal-schema";
import { isClientGoogleService } from "@/lib/agencies/constants";
import { ClientLoginError, checkClientLogin, type ClientLoginErrorCode, type GoogleService, type LoginKind } from "@/lib/platform/client-login";
import { DataSourceIdTakenError, normalizeExternalId } from "@/lib/platform/data-source-ids";
import {
  loadDataSources,
  loadSourceHistory,
  loadVisibleProperties,
  saveDataSourceIds,
  withoutQueuePositions,
  type DataSourceView,
  type SourceHistoryMap,
  type PickerItem,
  type Result,
} from "@/lib/platform/data-source-card";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { readyDraftClientIds } from "@/lib/reports/monthly/store";
import { lastMonths } from "@/lib/reports/months";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";

const FORBIDDEN = "Forbidden";
const SIGN_IN = "Please sign in again.";

async function readerAgencyId(): Promise<string> {
  const me = await portalAuth();
  if (!me) throw new Error(SIGN_IN);
  return me.agencyId;
}

async function writerAgencyId(): Promise<string> {
  const gate = await requirePortalWrite();
  if (!gate.ok) throw new Error(gate.error);
  return gate.me.agencyId;
}

async function ownsClient(agencyId: string, clientAccountId: string): Promise<boolean> {
  if (typeof clientAccountId !== "string" || !clientAccountId) return false;
  const row = await tenantDb(agencyId).clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  return !!row;
}

// The team's list shape with the team-only parts empty: no project, services or billing.
async function shapeOf(agencyId: string, ids: string[] | { id: string }): Promise<ClientAccountWithProject[]> {
  const where = Array.isArray(ids) ? { id: { in: ids } } : { id: ids.id };
  const rows = await tenantDb(agencyId).clientAccount.findMany({ where, orderBy: { businessName: "asc" } });
  const links = await clientLinksOrEmpty(rows.map((r) => r.id), agencyId);
  // The agency is only read by team-only parts (CallRail), hidden in the portal, so no platform read.
  return rows.map((row) => ({
    ...row,
    links: links.get(row.id),
    agency: { id: agencyId, name: "", kind: "WHITE_LABEL" as const },
    linkedProject: null,
    servicePlans: [],
    billing: null,
    liveBilling: null,
    billingStatusCoarse: null,
  })) as ClientAccountWithProject[];
}

function revalidate() {
  try {
    revalidatePath("/portal");
  } catch {
    // Outside a request scope.
  }
}

/** The agency's own clients, A to Z. `reportReady`: last month's report is a draft waiting to be published. */
/** The agency's own clients, A to Z. `projectOpenable`: Projects is on, so every client's project page opens. */
export async function listPortalClientAccounts(): Promise<(ClientAccountWithProject & { reportReady: boolean })[]> {
  const agencyId = await readerAgencyId();
  const rows = await tenantDb(agencyId).clientAccount.findMany({ select: { id: true } });
  const ids = rows.map((r) => r.id);
  // A failed report read only leaves the pills off; the list still loads.
  const [shaped, ready, projects, tasksOn] = await Promise.all([
    shapeOf(agencyId, ids),
    readyDraftClientIds(agencyId, ids, lastMonths()[0]).catch(() => new Set<string>()),
    clientProjects(agencyId, ids),
    agencyHasTasks(agencyId).catch(() => false),
  ]);
  return shaped.map((c) => ({
    ...c,
    linkedProject: projects.get(c.id) ?? null,
    reportReady: ready.has(c.id),
    projectOpenable: tasksOn,
  }));
}

// Each client's project, for the row's Project link. Only when the agency has tasks (the portal
// project page needs tool:tasks); a failed read only leaves the links off.
async function clientProjects(agencyId: string, ids: string[]): Promise<Map<string, { id: string; name: string }>> {
  const out = new Map<string, { id: string; name: string }>();
  if (!ids.length) return out;
  try {
    if (!(await agencyHasTasks(agencyId))) return out;
    const rows = await tenantDb(agencyId).project.findMany({
      where: { clientAccountId: { in: ids } },
      select: { id: true, name: true, clientAccountId: true },
      orderBy: { createdAt: "asc" },
    });
    for (const r of rows) if (r.clientAccountId && !out.has(r.clientAccountId)) out.set(r.clientAccountId, { id: r.id, name: r.name });
  } catch {
    // Leave the links off.
  }
  return out;
}

export async function createPortalClient(input: unknown): Promise<ClientAccountWithProject> {
  const agencyId = await writerAgencyId();
  const parsed = portalClientCreateSchema.parse(input);
  // The agency is the session's, whatever the body said (the schema has no agencyId to carry).
  const created = await createClientRecord({ ...parsed, agencyId }, { syncMagnet: false });
  revalidate();
  const [row] = await shapeOf(agencyId, { id: created.id });
  return row;
}

export async function updatePortalClient(id: string, patch: unknown): Promise<ClientAccountWithProject> {
  const agencyId = await writerAgencyId();
  if (!(await ownsClient(agencyId, id))) throw new Error(FORBIDDEN);
  const parsed = portalClientPatchSchema.parse(patch);
  // An agency cancelling or reactivating a client must not move the team's projects.
  await applyClientAccountPatch(id, parsed, { syncMagnet: false, cascadeProjects: false });
  revalidate();
  const [row] = await shapeOf(agencyId, { id });
  return row;
}

// ---- Data sources -----------------------------------------------------------------------
// Same shapes as the team's actions ({ ok: false, error } for refusals).

function loginError(err: unknown): { ok: false; code?: ClientLoginErrorCode; error: string } {
  if (err instanceof ClientLoginError) {
    const text =
      err.code === "broken"
        ? "The login in use needs reconnecting"
        : err.code === "feature_off"
          ? "This feature is off for your agency"
          : "No login is connected for this service";
    return { ok: false, code: err.code, error: text };
  }
  if (err instanceof OutboundBlockedError) return { ok: false, error: "Sending is off in this environment (safe mode)" };
  if (err instanceof DataSourceIdTakenError) return { ok: false, error: err.message };
  console.error("[portal-data-sources]", err instanceof Error ? err.message : err);
  return { ok: false, error: "Something went wrong" };
}

export async function getPortalDataSources(
  clientAccountId: string,
): Promise<{ ok: true; services: DataSourceView[]; accessEmail: string | null } | { ok: false; error: string }> {
  const me = await portalAuth();
  if (!me) return { ok: false, error: SIGN_IN };
  if (!(await ownsClient(me.agencyId, clientAccountId))) return { ok: false, error: FORBIDDEN };
  const r = await loadDataSources(clientAccountId);
  // The grey address is the platform's, not the agency's: never shown here.
  // Nor the client's own login address (team detail).
  // No place in line either: the queue is shared by every agency.
  return r.ok
    ? {
        ...r,
        accessEmail: null,
        services: r.services.map((v) => ({
          ...v,
          clientLogin: null,
          // The login choice is team only.
          agencyLogins: [],
          history: withoutQueuePositions({ [v.service]: v.history })[v.service] ?? {},
        })),
      }
    : r;
}

export async function getPortalDataSourceHistory(clientAccountId: string): Promise<SourceHistoryMap> {
  const me = await portalAuth();
  if (!me) return {};
  if (!(await ownsClient(me.agencyId, clientAccountId))) return {};
  return withoutQueuePositions(await loadSourceHistory(clientAccountId));
}

export async function listPortalVisibleProperties(
  clientAccountId: string,
  service: GoogleService,
): Promise<{ ok: true; kind: LoginKind; items: PickerItem[] } | { ok: false; code?: ClientLoginErrorCode; error: string }> {
  const me = await portalAuth();
  if (!me) return { ok: false, error: SIGN_IN };
  if (!(await ownsClient(me.agencyId, clientAccountId))) return { ok: false, error: FORBIDDEN };
  if (!isClientGoogleService(service)) return { ok: false, error: "Unknown service" };
  try {
    const r = await loadVisibleProperties(clientAccountId, service);
    // The grey login is shared by every agency: what it can see isn't this agency's to browse.
    return { ok: true, kind: r.kind, items: r.kind === "GREY" ? [] : r.items };
  } catch (err) {
    return loginError(err);
  }
}

export async function setPortalDataSourceIds(
  clientAccountId: string,
  service: GoogleService,
  ids: (string | { id: string; label?: string | null })[],
): Promise<Result> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return { ok: false, error: gate.error };
  if (!(await ownsClient(gate.me.agencyId, clientAccountId))) return { ok: false, error: FORBIDDEN };
  if (!isClientGoogleService(service)) return { ok: false, error: "Unknown service" };
  const items = (ids ?? []).map((i) => (typeof i === "string" ? { id: i } : i));
  try {
    // On the shared grey login an agency may keep or remove ids, never add one: the grey account
    // reaches properties no client of this agency holds, so a typed id could be someone else's.
    // Same with no working login: the id can't be checked, and the grey account may take over later.
    const check = await checkClientLogin(clientAccountId, service);
    if (!check.ok || check.kind === "GREY") {
      const current = new Set(
        (
          await prisma.clientDataSourceId.findMany({
            where: { service, active: true, dataSource: { clientAccountId } },
            select: { externalId: true },
          })
        ).map((r) => r.externalId),
      );
      const adds = items.some((i) => {
        const id = normalizeExternalId(service, String(i?.id ?? "").trim());
        return !!id && !current.has(id);
      });
      if (adds) return { ok: false, error: "Ask your account manager to add this account." };
    }
    const r = await saveDataSourceIds(clientAccountId, service, items);
    if (r.ok) revalidate();
    return r;
  } catch (err) {
    return loginError(err);
  }
}
