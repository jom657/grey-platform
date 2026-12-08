// The data sources card's logic (reads, picker, id saves), shared by the team's actions
// (src/actions/data-sources.ts, which authorize with requireAdminOrManager) and the agency
// portal's (src/actions/portal-clients.ts, which check ownership through tenantDb first).
// Callers authorize; nothing here does.
import prisma from "@/lib/prisma";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { googleReconnectNeeded, isPlatformGrant } from "@/lib/agencies/google-oauth";
import { clientFixSelectors, reconcileAfterFix } from "@/lib/platform-health/after-fix";
import {
  CLIENT_GOOGLE_SERVICES,
  REPORTING_LOGIN_SERVICES,
  checkClientLogin,
  dropClientLoginToken,
  type ClientLoginErrorCode,
  type GoogleService,
  type LoginKind,
} from "@/lib/platform/client-login";
import { DataSourceIdTakenError, normalizeExternalId, syncClientDataSourceIds } from "@/lib/platform/data-source-ids";
import { platformAccessEmail } from "@/lib/platform/access-email";
import { listVisibleProperties as listVisibleFor, type VisibleProperty } from "@/lib/platform/visible-properties";
import { pickerMatch, sortByMatch, type PickerMatch } from "@/lib/platform/picker-match";
import { backfillNewSources, backfillStatusFor } from "@/lib/analytics-store/backfill-kick";

export const KINDS: readonly LoginKind[] = ["CLIENT", "AGENCY", "GREY"];

export type Result = { ok: true } | { ok: false; error: string };

export type LoginState =
  | { ok: true; kind: LoginKind }
  | { ok: false; code: ClientLoginErrorCode; label: string };

/**
 * A picker entry; `takenByOtherClient` ids can't be chosen (the other client isn't named).
 * `match`: it looks like this client's own (its website or name), listed first.
 */
export type PickerItem = VisibleProperty & { takenByOtherClient: boolean; match: PickerMatch };

/**
 * An id's 60-day history: loading now, or waiting its turn (1 = next). `position`
 * is null for the portal (the queue is shared by every agency). Ids with nothing
 * pending aren't listed.
 */
export type IdHistory = { state: "running" } | { state: "queued"; position: number | null };
/** Per service, per chosen id. */
export type SourceHistoryMap = Partial<Record<GoogleService, Record<string, IdHistory>>>;

export type DataSourceView = {
  service: GoogleService;
  login: LoginState;
  pinned: LoginKind | null;
  /** The agency reporting login this service is tied to (it wins over any pin), by its Google address. */
  reportingLogin: { id: string; email: string | null } | null;
  /**
   * The client's agency's reporting logins this service may be tied to (GA and
   * Search Console only; empty for the others). Team only: the portal gets [].
   */
  agencyLogins: AgencyLoginOption[];
  /**
   * The client's own login for this service, whether or not it's the one in use
   * (a pin can point elsewhere). Null when there is none. Team only: the portal
   * gets null.
   */
  clientLogin: { email: string | null; working: boolean } | null;
  ids: VisibleProperty[];
  /** Chosen ids whose history is loading or queued (keyed by id). */
  history: Record<string, IdHistory>;
  /** Removed (inactive) ids that weren't released: they still belong to this client. */
  removed: VisibleProperty[];
};

export type AgencyLoginOption = { id: string; email: string; working: boolean };

/** A reporting login can be used: CONNECTED and made on the platform client (else it needs signing in again). */
const loginWorks = (l: { status: string; oauthClientId: string | null }) => l.status === "CONNECTED" && isPlatformGrant(l.oauthClientId);

export const ERROR_LABEL: Record<ClientLoginErrorCode, string> = {
  not_connected: "Not connected",
  // BROKEN and old-OAuth-client logins both need signing in again.
  broken: "Reconnect needed",
  feature_off: "Feature off",
};

export async function clientExists(clientAccountId: string): Promise<boolean> {
  const row = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { id: true } });
  return !!row;
}

/**
 * The ClientAccount columns the client edit form still edits (gbpLocationIds,
 * lsaCustomerId) follow the client's active ids, so saving that form can't undo
 * a change made here.
 */
export async function mirrorLegacyColumn(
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

/** What the card shows for each service: login in use (or why none), pin, chosen ids. */
export async function loadDataSources(
  clientAccountId: string,
): Promise<{ ok: true; services: DataSourceView[]; accessEmail: string | null } | { ok: false; error: string }> {
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { agencyId: true } });
  if (!client) return { ok: false, error: "Client not found" };
  // Only the client's own agency's logins: never another agency's.
  const agencyLogins: AgencyLoginOption[] = (
    await prisma.agencyGoogleLogin.findMany({
      where: { agencyId: client.agencyId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, accountEmail: true, status: true, oauthClientId: true },
    })
  ).map((l) => ({ id: l.id, email: l.accountEmail, working: loginWorks(l) }));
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
        select: { externalId: true, label: true, active: true, analyticsKey: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  const byService = new Map(sources.map((s) => [s.service, s]));
  const history = historyFor(sources);
  const own = await prisma.clientConnection.findMany({
    where: { clientAccountId },
    select: { service: true, status: true, accountEmail: true, oauthClientId: true },
  });
  const ownByService = new Map(own.map((c) => [c.service, c]));
  const services = await Promise.all(
    CLIENT_GOOGLE_SERVICES.map(async (service): Promise<DataSourceView> => {
      const check = await checkClientLogin(clientAccountId, service);
      const src = byService.get(service);
      const pinned = KINDS.includes(src?.pinned as LoginKind) ? (src!.pinned as LoginKind) : null;
      const mine = ownByService.get(service);
      return {
        service,
        login: check.ok ? { ok: true, kind: check.kind } : { ok: false, code: check.code, label: ERROR_LABEL[check.code] },
        pinned,
        reportingLogin: src?.agencyLoginId ? { id: src.agencyLoginId, email: src.agencyLogin?.accountEmail ?? null } : null,
        agencyLogins: REPORTING_LOGIN_SERVICES.includes(service) ? agencyLogins : [],
        clientLogin: mine
          ? {
              email: mine.accountEmail,
              working: mine.status === "CONNECTED" && !googleReconnectNeeded(service, mine.oauthClientId),
            }
          : null,
        ids: (src?.ids ?? []).filter((i) => i.active).map((i) => ({ id: i.externalId, label: i.label ?? i.externalId })),
        history: history[service] ?? {},
        removed: (src?.ids ?? []).filter((i) => !i.active).map((i) => ({ id: i.externalId, label: i.label ?? i.externalId })),
      };
    }),
  );
  return { ok: true, services, accessEmail: platformAccessEmail() };
}

type HistorySource = { service: string; ids: { externalId: string; active: boolean; analyticsKey: number }[] };

function historyFor(sources: HistorySource[]): SourceHistoryMap {
  const active = sources.flatMap((s) => s.ids.filter((i) => i.active).map((i) => ({ service: s.service, ...i })));
  const status = backfillStatusFor(active.map((i) => i.analyticsKey));
  const out: SourceHistoryMap = {};
  for (const i of active) {
    const st = status.get(i.analyticsKey);
    if (!st) continue;
    const service = i.service as GoogleService;
    (out[service] ??= {})[i.externalId] = st;
  }
  return out;
}

/**
 * Just the history states (the card polls this while something is loading or
 * queued). Read from this process's backfill runner: cheap, one small query.
 */
export async function loadSourceHistory(clientAccountId: string): Promise<SourceHistoryMap> {
  const sources = await prisma.clientDataSource.findMany({
    where: { clientAccountId },
    select: { service: true, ids: { where: { active: true }, select: { externalId: true, active: true, analyticsKey: true } } },
  });
  return historyFor(sources);
}

/** The portal's copy: no place in line (the queue is shared by every agency). */
export function withoutQueuePositions(map: SourceHistoryMap): SourceHistoryMap {
  const out: SourceHistoryMap = {};
  for (const [service, ids] of Object.entries(map) as [GoogleService, Record<string, IdHistory>][]) {
    out[service] = Object.fromEntries(
      Object.entries(ids).map(([id, h]) => [id, h.state === "queued" ? { state: "queued" as const, position: null } : h]),
    );
  }
  return out;
}

/**
 * Removes the client's own login for one service (a wrong account, or one
 * missing a permission), so a new sign-in link can replace it. The service then
 * resolves as usual (a pin on "Client's own" reads Not connected).
 */
export async function removeClientLogin(clientAccountId: string, service: GoogleService): Promise<Result> {
  if (!(await clientExists(clientAccountId))) return { ok: false, error: "Client not found" };
  const { count } = await prisma.clientConnection.deleteMany({ where: { clientAccountId, service } });
  if (count === 0) return { ok: false, error: "The client has no own login for this service" };
  dropClientLoginToken(clientAccountId, service);
  clearAgencyGoogleCache();
  await reconcileAfterFix(clientFixSelectors(clientAccountId));
  return { ok: true };
}

/**
 * The picker: what the client's resolved login can see for this service. Throws ClientLoginError
 * when it has none (the caller maps it to its own error shape).
 */
export async function loadVisibleProperties(
  clientAccountId: string,
  service: GoogleService,
): Promise<{ kind: LoginKind; items: PickerItem[] }> {
  const listed = await listVisibleFor(clientAccountId, service);
  // Ids another client already has (active or not) can't be picked: an id belongs to one client.
  const ids = listed.items.map((i) => i.id);
  const taken = ids.length
    ? await prisma.clientDataSourceId.findMany({
        where: { service, externalId: { in: ids }, dataSource: { clientAccountId: { not: clientAccountId } } },
        select: { externalId: true },
      })
    : [];
  const takenIds = new Set(taken.map((t) => t.externalId));
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { website: true, businessName: true },
  });
  const items = listed.items.map((i) => ({
    ...i,
    takenByOtherClient: takenIds.has(i.id),
    match: client ? pickerMatch(service, i, { website: client.website ?? null, businessName: client.businessName ?? "" }) : null,
  }));
  return { kind: listed.kind, items: sortByMatch(items) };
}

/**
 * Tie the client's GA or Search Console to one of its agency's reporting logins:
 * the walk then uses that login alone (agencyLoginStep). Replaces any pin. The
 * login must be the client's own agency's and working.
 */
export async function tieToAgencyLogin(clientAccountId: string, service: GoogleService, loginId: string): Promise<Result> {
  if (!REPORTING_LOGIN_SERVICES.includes(service)) {
    return { ok: false, error: "Only Analytics and Search Console can use a reporting login here" };
  }
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { agencyId: true } });
  if (!client) return { ok: false, error: "Client not found" };
  const login = await prisma.agencyGoogleLogin.findUnique({
    where: { id: String(loginId ?? "") },
    select: { agencyId: true, status: true, oauthClientId: true },
  });
  if (!login || login.agencyId !== client.agencyId) return { ok: false, error: "Login not found" };
  if (!loginWorks(login)) return { ok: false, error: "That login needs signing in again on the agency's Accounts tab" };
  await prisma.clientDataSource.upsert({
    where: { clientAccountId_service: { clientAccountId, service } },
    create: { clientAccountId, service, agencyLoginId: loginId },
    update: { agencyLoginId: loginId, pinned: null },
    select: { id: true },
  });
  clearAgencyGoogleCache();
  await reconcileAfterFix(clientFixSelectors(clientAccountId));
  return { ok: true };
}

/** Make the client's ids for this service exactly these (others are deactivated, never deleted). */
export async function saveDataSourceIds(
  clientAccountId: string,
  service: GoogleService,
  items: { id: string; label?: string | null }[],
): Promise<Result> {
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
  // A newly added id gets its 60 days of history now (when backfills run here).
  backfillNewSources();
  return { ok: true };
}
