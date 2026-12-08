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
  ClientLoginError,
  checkClientLogin,
  type ClientLoginErrorCode,
  type GoogleService,
  type LoginKind,
} from "@/lib/platform/client-login";
import { DataSourceIdTakenError } from "@/lib/platform/data-source-ids";
import {
  ERROR_LABEL,
  KINDS,
  clientExists,
  loadDataSources,
  loadSourceHistory,
  loadVisibleProperties,
  mirrorLegacyColumn,
  removeClientLogin,
  saveDataSourceIds,
  tieToAgencyLogin,
  type DataSourceView,
  type PickerItem,
  type Result,
  type SourceHistoryMap,
} from "@/lib/platform/data-source-card";
import { AdsLinkError, getAdsLinkStatus, sendAdsLinkRequest, type AdsLinkStatus } from "@/lib/platform/ads-link";
import { OutboundBlockedError } from "@/lib/platform/outbound";

const PAGE = "/analytics/clients";
export type { AgencyLoginOption, DataSourceView, IdHistory, LoginState, PickerItem, SourceHistoryMap } from "@/lib/platform/data-source-card";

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
  return loadDataSources(clientAccountId);
}

/** History loading / queued per chosen id (the card polls this while any is pending). */
export async function getDataSourceHistory(clientAccountId: string): Promise<SourceHistoryMap> {
  await requireAdminOrManager();
  return loadSourceHistory(clientAccountId);
}

/** The picker: what the client's resolved login can see for this service. */
export async function listVisibleProperties(
  clientAccountId: string,
  service: GoogleService,
): Promise<{ ok: true; kind: LoginKind; items: PickerItem[] } | { ok: false; code?: ClientLoginErrorCode; error: string }> {
  await requireAdminOrManager();
  checkService(service);
  try {
    return { ok: true, ...(await loadVisibleProperties(clientAccountId, service)) };
  } catch (err) {
    return loginError(err);
  }
}

/** Make the client's ids for this service exactly these (others are deactivated, never deleted). */
export async function setDataSourceIds(
  clientAccountId: string,
  service: GoogleService,
  items: { id: string; label?: string | null }[],
): Promise<Result> {
  await requireAdminOrManager();
  checkService(service);
  const result = await saveDataSourceIds(clientAccountId, service, items);
  if (result.ok) revalidate();
  return result;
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
 * Tie GA or Search Console to one of the client's agency's reporting logins (by
 * id), for an agency with several: that login alone is read. Replaces any pin.
 */
export async function setAgencyLogin(clientAccountId: string, service: GoogleService, loginId: string): Promise<Result> {
  await requireAdminOrManager();
  checkService(service);
  const r = await tieToAgencyLogin(clientAccountId, service, loginId);
  if (r.ok) revalidate();
  return r;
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

/** Disconnect the client's own login for this service (team only), so a new sign-in link can replace it. */
export async function disconnectClientLogin(clientAccountId: string, service: GoogleService): Promise<Result> {
  await requireAdminOrManager();
  checkService(service);
  const r = await removeClientLogin(clientAccountId, service);
  if (r.ok) revalidate();
  return r;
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
