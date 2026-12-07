// Which client owns a GBP location or an LSA (Google Ads) customer id, from
// ClientDataSourceId (parity spec §6.1, "Replaces, not duplicates"). This is the
// only id lookup the GBP and LSA paths use; the old ClientAccount.gbpLocationIds /
// lsaCustomerId columns are no longer read there. Writers that still fill those
// columns (client edit forms, the GBP backfill) mirror them here through
// syncClientDataSourceIds, so a new id is never lost before the data sources card
// (B5) exists.
//
// Normalized like the B1 backfill: GBP = the bare location id, Ads = digits only.
// GA = the property's digits (from `properties/123` or `123`), Search Console =
// the site as Google lists it (`https://example.com/` or `sc-domain:example.com`).
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";

// Non-Google analytics sources (C4): FACEBOOK_ADS = the ad account's digits (from
// `act_123` or `123`), CALLRAIL = the CallRail company id, GHL = the HighLevel
// location id (both trimmed, as the APIs return them). The names equal the
// analytics_meta.metric kinds, so the loader checks them like the Google ones.
export type DataSourceIdService =
  | "GOOGLE_GBP"
  | "GOOGLE_ADS"
  | "GOOGLE_GA"
  | "GOOGLE_GSC"
  | "FACEBOOK_ADS"
  | "CALLRAIL"
  | "GHL";

// The client or a transaction (PrismaClient is assignable to TransactionClient).
type Db = Prisma.TransactionClient;

/** The bare location id from a bare id, `locations/ID`, a full resource name or a post name. */
function gbpLocationId(raw: string): string {
  const m = raw.match(/locations\/([^/:?]+)/);
  return m ? m[1] : raw.trim();
}

export function normalizeExternalId(service: DataSourceIdService, raw: string): string {
  if (service === "GOOGLE_GBP") return gbpLocationId(raw);
  if (service === "GOOGLE_GSC" || service === "CALLRAIL" || service === "GHL") return raw.trim();
  return raw.replace(/\D/g, "");
}

/** What the id is, for messages. */
export const ID_NOUN: Record<DataSourceIdService, string> = {
  GOOGLE_GBP: "GBP location",
  GOOGLE_ADS: "LSA customer id",
  GOOGLE_GA: "Analytics property",
  GOOGLE_GSC: "Search Console site",
  FACEBOOK_ADS: "Facebook ad account",
  CALLRAIL: "CallRail company",
  GHL: "HighLevel location",
};

/** A comma-separated id field as unique, normalized, non-empty ids. */
export function parseExternalIds(service: DataSourceIdService, raw: string | null | undefined): string[] {
  if (!raw) return [];
  const ids = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => normalizeExternalId(service, s))
    .filter(Boolean);
  return [...new Set(ids)];
}

export type ExternalIdOwner = { clientAccountId: string; agencyId: string };

/** An active id's owner plus its grey Ads link status (null = never checked). */
export type ExternalIdRow = ExternalIdOwner & { externalId: string; linkStatus: string | null };

/**
 * The active row for this id: its client, the client's agency (read from the
 * database) and the grey Ads link status. Null when no client lists it.
 */
export async function externalIdRow(service: DataSourceIdService, raw: string): Promise<ExternalIdRow | null> {
  const externalId = normalizeExternalId(service, raw ?? "");
  if (!externalId) return null;
  const row = await prisma.clientDataSourceId.findUnique({
    where: { service_externalId: { service, externalId } },
    select: {
      active: true,
      linkStatus: true,
      dataSource: { select: { clientAccountId: true, clientAccount: { select: { agencyId: true } } } },
    },
  });
  if (!row?.active) return null;
  return {
    clientAccountId: row.dataSource.clientAccountId,
    agencyId: row.dataSource.clientAccount.agencyId,
    externalId,
    linkStatus: row.linkStatus ?? null,
  };
}

/**
 * The client whose row holds this id, active or not (an inactive row still
 * belongs to its client until released). Null when no row has it.
 */
export async function anyOwnerOfExternalId(service: DataSourceIdService, raw: string): Promise<string | null> {
  const externalId = normalizeExternalId(service, raw ?? "");
  if (!externalId) return null;
  const row = await prisma.clientDataSourceId.findUnique({
    where: { service_externalId: { service, externalId } },
    select: { dataSource: { select: { clientAccountId: true } } },
  });
  return row?.dataSource.clientAccountId ?? null;
}

/**
 * The client that lists this id (active rows only), with its agency read from
 * the database. Null when no client does: callers never guess another owner.
 */
export async function ownerOfExternalId(service: DataSourceIdService, raw: string): Promise<ExternalIdOwner | null> {
  const row = await externalIdRow(service, raw);
  return row ? { clientAccountId: row.clientAccountId, agencyId: row.agencyId } : null;
}

/** One client's active ids for a service. */
export async function clientExternalIds(clientAccountId: string, service: DataSourceIdService): Promise<string[]> {
  const rows = await prisma.clientDataSourceId.findMany({
    where: { service, active: true, dataSource: { clientAccountId } },
    select: { externalId: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => r.externalId);
}

export type ClientIds = {
  clientAccountId: string;
  agencyId: string;
  ids: string[];
  /** Grey Ads link status per id (null = never checked). */
  linkStatus?: Record<string, string | null>;
};

/** Active ids for a service grouped by client, for the clients matching `client`. */
export async function externalIdsByClient(
  service: DataSourceIdService,
  client: Prisma.ClientAccountWhereInput = {},
): Promise<ClientIds[]> {
  const rows = await prisma.clientDataSourceId.findMany({
    where: { service, active: true, dataSource: { clientAccount: client } },
    select: {
      externalId: true,
      linkStatus: true,
      dataSource: { select: { clientAccountId: true, clientAccount: { select: { agencyId: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
  const byClient = new Map<string, ClientIds>();
  for (const r of rows) {
    const id = r.dataSource.clientAccountId;
    const entry = byClient.get(id) ?? { clientAccountId: id, agencyId: r.dataSource.clientAccount.agencyId, ids: [], linkStatus: {} };
    entry.ids.push(r.externalId);
    entry.linkStatus![r.externalId] = r.linkStatus ?? null;
    byClient.set(id, entry);
  }
  return [...byClient.values()];
}

/** The id is already recorded on another client (an external id belongs to one client). */
export class DataSourceIdTakenError extends Error {
  constructor(
    public service: DataSourceIdService,
    public externalId: string,
  ) {
    super(`${ID_NOUN[service]} ${externalId} already belongs to another client`);
    this.name = "DataSourceIdTakenError";
  }
}

/** The legacy id fields a patch sets, as the services they feed (undefined: not in the patch). */
export type LegacyIdFields = { gbpLocationIds?: string | null; lsaCustomerId?: string | null };

export function idFieldsOf(patch: LegacyIdFields): Partial<Record<DataSourceIdService, string | null>> | null {
  const out: Partial<Record<DataSourceIdService, string | null>> = {};
  if (patch.gbpLocationIds !== undefined) out.GOOGLE_GBP = patch.gbpLocationIds;
  if (patch.lsaCustomerId !== undefined) out.GOOGLE_ADS = patch.lsaCustomerId;
  return Object.keys(out).length ? out : null;
}

/**
 * Make the client's ids for each given service exactly the listed ones: new ids
 * are added, listed inactive ones come back, unlisted ones are deactivated (rows
 * are never deleted or moved). Throws DataSourceIdTakenError, before writing
 * anything, when an id belongs to another client. Run it in the same
 * transaction as the ClientAccount write.
 */
export async function syncClientDataSourceIds(
  db: Db,
  clientAccountId: string,
  fields: Partial<Record<DataSourceIdService, string | null>>,
): Promise<void> {
  const plan = (Object.entries(fields) as [DataSourceIdService, string | null][]).map(([service, raw]) => ({
    service,
    wanted: parseExternalIds(service, raw),
  }));
  for (const { service, wanted } of plan) {
    if (!wanted.length) continue;
    const taken = await db.clientDataSourceId.findFirst({
      where: { service, externalId: { in: wanted }, dataSource: { clientAccountId: { not: clientAccountId } } },
      select: { externalId: true },
    });
    if (taken) throw new DataSourceIdTakenError(service, taken.externalId);
  }
  for (const { service, wanted } of plan) {
    const source = await db.clientDataSource.upsert({
      where: { clientAccountId_service: { clientAccountId, service } },
      create: { clientAccountId, service },
      update: {},
      select: { id: true },
    });
    const have = await db.clientDataSourceId.findMany({
      where: { dataSourceId: source.id },
      select: { id: true, externalId: true, active: true },
    });
    const byId = new Map(have.map((r) => [r.externalId, r]));
    for (const externalId of wanted) {
      const row = byId.get(externalId);
      if (!row) {
        try {
          await db.clientDataSourceId.create({ data: { dataSourceId: source.id, service, externalId } });
        } catch (err) {
          // Another client claimed it in between.
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
            throw new DataSourceIdTakenError(service, externalId);
          }
          throw err;
        }
      } else if (!row.active) {
        await db.clientDataSourceId.update({ where: { id: row.id }, data: { active: true } });
      }
    }
    const dropped = have.filter((r) => r.active && !wanted.includes(r.externalId)).map((r) => r.id);
    if (dropped.length) {
      await db.clientDataSourceId.updateMany({ where: { id: { in: dropped } }, data: { active: false } });
    }
  }
}

/** Add one id to a client (keeps its others). Same ownership rule as syncClientDataSourceIds. */
export async function addClientDataSourceId(
  db: Db,
  clientAccountId: string,
  service: DataSourceIdService,
  raw: string,
): Promise<string> {
  const externalId = normalizeExternalId(service, raw);
  const current = await db.clientDataSourceId.findMany({
    where: { service, active: true, dataSource: { clientAccountId } },
    select: { externalId: true },
  });
  const ids = [...new Set([...current.map((r) => r.externalId), externalId])];
  await syncClientDataSourceIds(db, clientAccountId, { [service]: ids.join(",") });
  return externalId;
}

/**
 * Store the grey Ads manager's link status for one of this client's Ads ids.
 * Only the owning client's row is touched.
 */
export async function setAdsLinkStatus(
  db: Db,
  clientAccountId: string,
  rawCustomerId: string,
  status: string,
  at: Date = new Date(),
): Promise<void> {
  const externalId = normalizeExternalId("GOOGLE_ADS", rawCustomerId);
  await db.clientDataSourceId.updateMany({
    where: { service: "GOOGLE_ADS", externalId, dataSource: { clientAccountId } },
    data: { linkStatus: status, linkCheckedAt: at },
  });
}

export class DataSourceIdReleaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataSourceIdReleaseError";
  }
}

/** Suffix a released id carries, so (service, externalId) is free for its real owner. */
export const RELEASED_MARK = "~released~";

/**
 * Release one of this client's ids that is inactive and has never held data
 * (a mistyped or unused id). The C2 trigger forbids deleting the row or moving
 * it to another client, so the row stays with its client and keeps its
 * analyticsKey; its externalId is renamed `<id>~released~<row id>` and
 * `releasedAt` is set, which frees the real id for whoever owns it.
 * `hasData(analyticsKey, externalId)` says whether anything was ever loaded for
 * it; when it can't be answered, nothing is released.
 */
export async function releaseDataSourceId(
  clientAccountId: string,
  service: DataSourceIdService,
  raw: string,
  hasData: (analyticsKey: number, externalId: string) => Promise<boolean>,
): Promise<void> {
  const externalId = normalizeExternalId(service, raw ?? "");
  const row = await prisma.clientDataSourceId.findUnique({
    where: { service_externalId: { service, externalId } },
    select: { id: true, active: true, analyticsKey: true, dataSource: { select: { clientAccountId: true } } },
  });
  if (!row || row.dataSource.clientAccountId !== clientAccountId) {
    throw new DataSourceIdReleaseError(`${ID_NOUN[service]} ${externalId} isn't one of this client's ids`);
  }
  if (row.active) throw new DataSourceIdReleaseError("Remove the id from the client first; only an inactive id can be released");
  if (await hasData(row.analyticsKey, externalId)) {
    throw new DataSourceIdReleaseError("This id has data, so it stays with this client");
  }
  await prisma.clientDataSourceId.update({
    where: { id: row.id },
    data: { externalId: `${externalId}${RELEASED_MARK}${row.id}`, releasedAt: new Date(), linkStatus: null },
  });
}

/**
 * Whether anything was ever loaded for this id: analytics (a loaded day, a run
 * that loaded rows, or a successful watermark for its analyticsKey) or the app's
 * own rows (LSA leads, GBP reviews). Throws when the analytics store can't be
 * read, so an unanswerable check never releases an id.
 */
export async function externalIdHasData(
  service: DataSourceIdService,
  analyticsKey: number,
  externalId: string,
): Promise<boolean> {
  if (service === "GOOGLE_ADS" && (await prisma.lsaLead.count({ where: { lsaCustomerId: externalId } })) > 0) return true;
  if (
    service === "GOOGLE_GBP" &&
    (await prisma.gbpReviewRecord.count({ where: { locationName: { endsWith: `/locations/${externalId}` } } })) > 0
  ) {
    return true;
  }
  const { withReader } = await import("@/lib/analytics-store/db");
  return withReader(async (q) => {
    const res = await q.query<{ has: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM analytics_meta.source_day_status WHERE source_id = $1)
           OR EXISTS (SELECT 1 FROM analytics_meta.fetch_run WHERE source_id = $1 AND COALESCE(rows_loaded, 0) > 0)
           OR EXISTS (SELECT 1 FROM analytics_meta.source_watermark WHERE source_id = $1 AND last_success_at IS NOT NULL)
         AS has`,
      [analyticsKey],
    );
    return res.rows[0]?.has === true;
  });
}

/**
 * A client replaced the Google Ads id they typed on the access page with another one. The
 * earlier id, when it is still on this client and was never linked (linkStatus not ACTIVE),
 * is set inactive and then released if nothing was ever loaded for it, so a mistyped id that
 * belongs to someone else is free again for its real owner. A linked id is left alone; an id
 * with data (or an unanswerable data check) only goes inactive. Never throws: a failure is
 * logged and the id is left as it was.
 */
export async function retireReplacedAdsId(
  clientAccountId: string,
  previousRaw: string,
  hasData: (analyticsKey: number, externalId: string) => Promise<boolean> = (key, id) =>
    externalIdHasData("GOOGLE_ADS", key, id),
): Promise<"released" | "inactive" | "kept" | "none"> {
  try {
    const externalId = normalizeExternalId("GOOGLE_ADS", previousRaw ?? "");
    const row = await prisma.clientDataSourceId.findUnique({
      where: { service_externalId: { service: "GOOGLE_ADS", externalId } },
      select: { id: true, active: true, linkStatus: true, dataSource: { select: { clientAccountId: true } } },
    });
    if (!row || row.dataSource.clientAccountId !== clientAccountId) return "none";
    if (row.linkStatus === "ACTIVE") return "kept";
    if (row.active) await prisma.clientDataSourceId.update({ where: { id: row.id }, data: { active: false } });
    try {
      await releaseDataSourceId(clientAccountId, "GOOGLE_ADS", externalId, hasData);
      return "released";
    } catch (err) {
      console.warn(`[data-source-ids] replaced Ads id ${externalId} left inactive, not released:`, err instanceof Error ? err.message : err);
      return "inactive";
    }
  } catch (err) {
    console.error("[data-source-ids] could not retire a replaced Ads id:", err);
    return "none";
  }
}
