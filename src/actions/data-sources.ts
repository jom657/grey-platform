"use server";

// The data sources card on a client's page (parity spec §6.1, task B5). Team
// roles only (ADMIN / MANAGER / MEMBER): agency staff have no team session and
// CLIENT users are refused. Writes go through syncClientDataSourceIds (an id
// belongs to one client); the sign-in link is created and returned for the team
// to pass on, never emailed (agency end clients get nothing automatic, E2).
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { clientFixSelectors, reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { isClientGoogleService } from "@/lib/agencies/constants";
import { createClientSignInLink, signInLinkUrl } from "@/lib/agencies/sign-in-links";
import {
  CLIENT_GOOGLE_SERVICES,
  ClientLoginError,
  checkClientLogin,
  type ClientLoginErrorCode,
  type GoogleService,
  type LoginKind,
} from "@/lib/platform/client-login";
import {
  DataSourceIdTakenError,
  normalizeExternalId,
  syncClientDataSourceIds,
} from "@/lib/platform/data-source-ids";
import { AdsLinkError, getAdsLinkStatus, sendAdsLinkRequest, type AdsLinkStatus } from "@/lib/platform/ads-link";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { platformAccessEmail } from "@/lib/platform/access-email";
import { listVisibleProperties as listVisibleFor, type VisibleProperty } from "@/lib/platform/visible-properties";

const PAGE = "/analytics/clients";
const KINDS: readonly LoginKind[] = ["CLIENT", "AGENCY", "GREY"];

type Result = { ok: true } | { ok: false; error: string };

export type LoginState =
  | { ok: true; kind: LoginKind }
  | { ok: false; code: ClientLoginErrorCode; label: string };

/** A picker entry; `takenByOtherClient` ids can't be chosen (the other client isn't named). */
export type PickerItem = VisibleProperty & { takenByOtherClient: boolean };

export type DataSourceView = {
  service: GoogleService;
  login: LoginState;
  pinned: LoginKind | null;
  /** The agency reporting login this service is tied to (it wins over any pin), by its Google address. */
  reportingLogin: { email: string | null } | null;
  ids: VisibleProperty[];
  /** Removed (inactive) ids that weren't released: they still belong to this client. */
  removed: VisibleProperty[];
};

const ERROR_LABEL: Record<ClientLoginErrorCode, string> = {
  not_connected: "Not connected",
  // BROKEN and old-OAuth-client logins both need signing in again.
  broken: "Reconnect needed",
  feature_off: "Feature off",
};

function loginError(err: unknown): { ok: false; code?: ClientLoginErrorCode; error: string } {
  if (err instanceof ClientLoginError) {
    const text =
      err.code === "broken"
        ? "The login in use needs reconnecting"
        : err.code === "feature_off"
          ? "This feature is off for the client's agency"
          : "No login is connected for this service";
    return { ok: false, code: err.code, error: text };
  }
  if (err instanceof OutboundBlockedError) {
    return { ok: false, error: "Sending is off in this environment (safe mode)" };
  }
  if (err instanceof DataSourceIdTakenError || err instanceof AdsLinkError) return { ok: false, error: err.message };
  console.error("[data-sources]", err instanceof Error ? err.message : err);
  return { ok: false, error: err instanceof Error ? err.message : "Something went wrong" };
}

function checkService(service: string): asserts service is GoogleService {
  if (!isClientGoogleService(service)) throw new Error("Unknown service");
}

async function clientExists(clientAccountId: string): Promise<boolean> {
  const row = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { id: true } });
  return !!row;
}

/**
 * The ClientAccount columns the client edit form still edits (gbpLocationIds,
 * lsaCustomerId) follow the client's active ids, so saving that form can't undo
 * a change made here.
 */
async function mirrorLegacyColumn(
  db: Pick<typeof prisma, "clientAccount" | "clientDataSourceId">,
  clientAccountId: string,
  service: GoogleService,
  ids?: string[],
): Promise<void> {
  if (service !== "GOOGLE_GBP" && service !== "GOOGLE_ADS") return;
  const active =
    ids ??
    (
      await db.clientDataSourceId.findMany({
        where: { service, active: true, dataSource: { clientAccountId } },
        select: { externalId: true },
        orderBy: { createdAt: "asc" },
      })
    ).map((r) => r.externalId);
  const value = active.join(",") || null;
  await db.clientAccount.update({
    where: { id: clientAccountId },
    data: service === "GOOGLE_GBP" ? { gbpLocationIds: value } : { lsaCustomerId: value },
  });
}

function revalidate() {
  try {
    revalidatePath(PAGE);
  } catch {
    // Outside a request scope.
  }
}

/** What the card shows for each service: login in use (or why none), pin, chosen ids. */
export async function getDataSources(
  clientAccountId: string,
): Promise<{ ok: true; services: DataSourceView[]; accessEmail: string | null } | { ok: false; error: string }> {
  await requireAdminOrManager();
  if (!(await clientExists(clientAccountId))) return { ok: false, error: "Client not found" };
  const sources = await prisma.clientDataSource.findMany({
    where: { clientAccountId },
    select: {
      service: true,
      pinned: true,
      agencyLoginId: true,
      agencyLogin: { select: { accountEmail: true } },
      // Active ids, plus removed ones not released yet (the card can release those).
      ids: {
        where: { OR: [{ active: true }, { releasedAt: null }] },
        select: { externalId: true, label: true, active: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  const byService = new Map(sources.map((s) => [s.service, s]));
  const services = await Promise.all(
    CLIENT_GOOGLE_SERVICES.map(async (service): Promise<DataSourceView> => {
      const check = await checkClientLogin(clientAccountId, service);
      const src = byService.get(service);
      const pinned = KINDS.includes(src?.pinned as LoginKind) ? (src!.pinned as LoginKind) : null;
      return {
        service,
        login: check.ok ? { ok: true, kind: check.kind } : { ok: false, code: check.code, label: ERROR_LABEL[check.code] },
        pinned,
        reportingLogin: src?.agencyLoginId ? { email: src.agencyLogin?.accountEmail ?? null } : null,
        ids: (src?.ids ?? []).filter((i) => i.active).map((i) => ({ id: i.externalId, label: i.label ?? i.externalId })),
        removed: (src?.ids ?? []).filter((i) => !i.active).map((i) => ({ id: i.externalId, label: i.label ?? i.externalId })),
      };
    }),
  );
  return { ok: true, services, accessEmail: platformAccessEmail() };
}

/** The picker: what the client's resolved login can see for this service. */
export async function listVisibleProperties(
  clientAccountId: string,
  service: GoogleService,
): Promise<{ ok: true; kind: LoginKind; items: PickerItem[] } | { ok: false; code?: ClientLoginErrorCode; error: string }> {
  await requireAdminOrManager();
  checkService(service);
  let listed: Awaited<ReturnType<typeof listVisibleFor>>;
  try {
    listed = await listVisibleFor(clientAccountId, service);
  } catch (err) {
    return loginError(err);
  }
  // Ids another client already has (active or not) can't be picked: an id belongs to one client.
  const ids = listed.items.map((i) => i.id);
  const taken = ids.length
    ? await prisma.clientDataSourceId.findMany({
        where: { service, externalId: { in: ids }, dataSource: { clientAccountId: { not: clientAccountId } } },
        select: { externalId: true },
      })
    : [];
  const takenIds = new Set(taken.map((t) => t.externalId));
  return { ok: true, kind: listed.kind, items: listed.items.map((i) => ({ ...i, takenByOtherClient: takenIds.has(i.id) })) };
}

/** Make the client's ids for this service exactly these (others are deactivated, never deleted). */
export async function setDataSourceIds(
  clientAccountId: string,
  service: GoogleService,
  items: { id: string; label?: string | null }[],
): Promise<Result> {
  await requireAdminOrManager();
  checkService(service);
  if (!(await clientExists(clientAccountId))) return { ok: false, error: "Client not found" };
  const labels = new Map<string, string | null>();
  for (const item of items ?? []) {
    const raw = String(item?.id ?? "").trim();
    const id = normalizeExternalId(service, raw);
    const label = item.label?.trim() || null;
    // A label that only repeats the id isn't stored.
    if (id && !labels.has(id)) labels.set(id, label && label !== raw && label !== id ? label : null);
  }
  const ids = [...labels.keys()];
  try {
    await prisma.$transaction(async (tx) => {
      await syncClientDataSourceIds(tx, clientAccountId, { [service]: ids.join(",") });
      for (const [externalId, label] of labels) {
        if (!label) continue;
        await tx.clientDataSourceId.updateMany({
          where: { service, externalId, dataSource: { clientAccountId } },
          data: { label },
        });
      }
      await mirrorLegacyColumn(tx, clientAccountId, service, ids);
    });
  } catch (err) {
    if (err instanceof DataSourceIdTakenError) return { ok: false, error: err.message };
    throw err;
  }
  clearAgencyGoogleCache();
  // Saving a client's ids is a Fix for its analytics problems: re-check them now.
  await reconcileAfterFix(clientFixSelectors(clientAccountId));
  revalidate();
  return { ok: true };
}

/**
 * Pin the login this service uses (null: the automatic order client → agency → grey). An explicit
 * choice replaces a tie to an agency reporting login (agencyLoginId), which would otherwise win.
 */
export async function setPinned(clientAccountId: string, service: GoogleService, pinned: LoginKind | null): Promise<Result> {
  await requireAdminOrManager();
  checkService(service);
  if (pinned !== null && !KINDS.includes(pinned)) return { ok: false, error: "Unknown login" };
  if (!(await clientExists(clientAccountId))) return { ok: false, error: "Client not found" };
  await prisma.clientDataSource.upsert({
    where: { clientAccountId_service: { clientAccountId, service } },
    create: { clientAccountId, service, pinned },
    update: { pinned, agencyLoginId: null },
    select: { id: true },
  });
  clearAgencyGoogleCache();
  await reconcileAfterFix(clientFixSelectors(clientAccountId));
  revalidate();
  return { ok: true };
}

/**
 * A one-time sign-in link for the client's own Google login (B4). It is
 * returned for the team to copy and pass on; nothing is emailed.
 */
export async function sendClientSignInLink(
  clientAccountId: string,
  service: GoogleService,
): Promise<{ ok: true; url: string; expiresAt: string } | { ok: false; error: string }> {
  const { userId } = await requireAdminOrManager();
  checkService(service);
  const r = await createClientSignInLink({ clientAccountId, service, createdById: userId });
  if (!r.ok) return r;
  return { ok: true, url: signInLinkUrl(r.token), expiresAt: r.expiresAt.toISOString() };
}

/** Invite the client's Ads account to the grey Ads manager and record the id. */
export async function sendAdsLinkRequestAction(
  clientAccountId: string,
  customerId: string,
): Promise<{ ok: true; status: AdsLinkStatus } | { ok: false; error: string }> {
  await requireAdminOrManager();
  // Only for a client whose Ads login is the platform account or none: one with
  // its own or its agency's Ads login doesn't link to the grey manager.
  const check = await checkClientLogin(clientAccountId, "GOOGLE_ADS");
  const greyOrNone = check.ok ? check.kind === "GREY" : check.code === "not_connected";
  if (!greyOrNone) {
    return {
      ok: false,
      error: check.ok
        ? "This client's Ads runs on its own or its agency's login; no link request is needed"
        : ERROR_LABEL[check.code],
    };
  }
  try {
    const r = await sendAdsLinkRequest(clientAccountId, customerId);
    return { ok: true, status: r.status };
  } catch (err) {
    return loginError(err);
  } finally {
    // The id is recorded only once Google accepted the request; mirroring the
    // legacy column again after a failure is harmless (it reads the same ids).
    await mirrorLegacyColumn(prisma, clientAccountId, "GOOGLE_ADS").catch(() => {});
    clearAgencyGoogleCache();
    revalidate();
  }
}

/** The grey manager's link to this client's Ads account (pending / accepted / …). */
export async function getAdsLinkStatusAction(
  clientAccountId: string,
  customerId: string,
): Promise<{ ok: true; status: AdsLinkStatus } | { ok: false; error: string }> {
  await requireAdminOrManager();
  try {
    return { ok: true, status: await getAdsLinkStatus(clientAccountId, customerId) };
  } catch (err) {
    return loginError(err);
  }
}
