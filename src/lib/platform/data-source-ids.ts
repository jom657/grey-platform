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

export type DataSourceIdService = "GOOGLE_GBP" | "GOOGLE_ADS" | "GOOGLE_GA" | "GOOGLE_GSC";

// The client or a transaction (PrismaClient is assignable to TransactionClient).
type Db = Prisma.TransactionClient;

/** The bare location id from a bare id, `locations/ID`, a full resource name or a post name. */
function gbpLocationId(raw: string): string {
  const m = raw.match(/locations\/([^/:?]+)/);
  return m ? m[1] : raw.trim();
}

export function normalizeExternalId(service: DataSourceIdService, raw: string): string {
  if (service === "GOOGLE_GBP") return gbpLocationId(raw);
  if (service === "GOOGLE_GSC") return raw.trim();
  return raw.replace(/\D/g, "");
}

/** What the id is, for messages. */
export const ID_NOUN: Record<DataSourceIdService, string> = {
  GOOGLE_GBP: "GBP location",
  GOOGLE_ADS: "LSA customer id",
  GOOGLE_GA: "Analytics property",
  GOOGLE_GSC: "Search Console site",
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

/**
 * The client that lists this id (active rows only), with its agency read from
 * the database. Null when no client does: callers never guess another owner.
 */
export async function ownerOfExternalId(service: DataSourceIdService, raw: string): Promise<ExternalIdOwner | null> {
  const externalId = normalizeExternalId(service, raw ?? "");
  if (!externalId) return null;
  const row = await prisma.clientDataSourceId.findUnique({
    where: { service_externalId: { service, externalId } },
    select: { active: true, dataSource: { select: { clientAccountId: true, clientAccount: { select: { agencyId: true } } } } },
  });
  if (!row?.active) return null;
  return { clientAccountId: row.dataSource.clientAccountId, agencyId: row.dataSource.clientAccount.agencyId };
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

export type ClientIds = { clientAccountId: string; agencyId: string; ids: string[] };

/** Active ids for a service grouped by client, for the clients matching `client`. */
export async function externalIdsByClient(
  service: DataSourceIdService,
  client: Prisma.ClientAccountWhereInput = {},
): Promise<ClientIds[]> {
  const rows = await prisma.clientDataSourceId.findMany({
    where: { service, active: true, dataSource: { clientAccount: client } },
    select: { externalId: true, dataSource: { select: { clientAccountId: true, clientAccount: { select: { agencyId: true } } } } },
    orderBy: { createdAt: "asc" },
  });
  const byClient = new Map<string, ClientIds>();
  for (const r of rows) {
    const id = r.dataSource.clientAccountId;
    const entry = byClient.get(id) ?? { clientAccountId: id, agencyId: r.dataSource.clientAccount.agencyId, ids: [] };
    entry.ids.push(r.externalId);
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
