/**
 * @jest-environment node
 */
// B3: the ClientDataSourceId id lookup and writer against a real platform_* database.
// Runs only when TENANT_TEST_DATABASE_URL is set (npm run test:data-sources); skipped
// otherwise. Fixtures are prefixed B3_ and removed afterwards (deleting the clients
// cascades to their data sources and ids). Ids are random so they can't clash with
// real rows. No Google call is made.
import { Pool } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(120_000); // the platform database is remote

run("ClientDataSourceId lookups (real database)", () => {
  const tag = `B3_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  const agencyA = id("agencyA");
  const agencyB = id("agencyB");
  const clientA = id("clientA");
  const clientB = id("clientB");
  // Random digits and location ids, unique per run.
  const digits = () => String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999));
  const adsA = digits();
  const gbpA = `9${digits()}`;
  const gbpB = `8${digits()}`;
  let pool: Pool;
  /* eslint-disable @typescript-eslint/no-explicit-any -- loaded after the env is set */
  let prisma: any, ids: any, locationUsableByClient: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const ENV = { ...process.env };
  const sql = (q: string, p: unknown[] = []) => pool.query(q, p);

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    delete process.env.MAGNET_DATABASE_URL;
    pool = new Pool({ connectionString: URL_, max: 2 });
    prisma = (await import("@/lib/prisma")).default;
    ids = await import("@/lib/platform/data-source-ids");
    ({ locationUsableByClient } = await import("@/lib/agencies/google"));
    for (const a of [agencyA, agencyB]) {
      await sql(
        `INSERT INTO "Agency" (id, name, "brandName", kind, features, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', ARRAY['tool:gbp','tool:lsa'], now())`,
        [a],
      );
    }
    for (const [c, a] of [[clientA, agencyA], [clientB, agencyB]]) {
      await sql(`INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now())`, [c, a]);
    }
  });

  afterAll(async () => {
    await sql(`DELETE FROM "ClientAccount" WHERE id = ANY($1)`, [[clientA, clientB]]);
    await sql(`DELETE FROM "Agency" WHERE id = ANY($1)`, [[agencyA, agencyB]]);
    const left = await sql(
      `SELECT count(*)::int AS n FROM "ClientDataSourceId" WHERE "externalId" = ANY($1) OR "externalId" LIKE $2`,
      [[adsA, gbpA, gbpB], `${gbpA}~released~%`],
    );
    expect(left.rows[0].n).toBe(0);
    await pool?.end();
    await prisma?.$disconnect?.();
    process.env = ENV;
  });

  it("the writer records ids normalized, and the lookup finds their client and agency", async () => {
    await prisma.$transaction((tx: unknown) =>
      ids.syncClientDataSourceIds(tx, clientA, {
        GOOGLE_GBP: `accounts/1/locations/${gbpA}`,
        GOOGLE_ADS: `${adsA.slice(0, 3)}-${adsA.slice(3, 6)}-${adsA.slice(6)}`,
      }),
    );
    expect(await ids.ownerOfExternalId("GOOGLE_GBP", `locations/${gbpA}`)).toEqual({ clientAccountId: clientA, agencyId: agencyA });
    expect(await ids.ownerOfExternalId("GOOGLE_ADS", adsA)).toEqual({ clientAccountId: clientA, agencyId: agencyA });
    expect(await ids.clientExternalIds(clientA, "GOOGLE_ADS")).toEqual([adsA]);
  });

  it("agency B can't take or use agency A's ids", async () => {
    await expect(
      prisma.$transaction((tx: unknown) => ids.syncClientDataSourceIds(tx, clientB, { GOOGLE_GBP: gbpB, GOOGLE_ADS: adsA })),
    ).rejects.toBeInstanceOf(ids.DataSourceIdTakenError);
    // Nothing of B's was written (the refusal comes before any write).
    expect(await ids.clientExternalIds(clientB, "GOOGLE_GBP")).toEqual([]);
    expect(await locationUsableByClient(clientB, `accounts/1/locations/${gbpA}`)).toBe(false);
    expect(await locationUsableByClient(clientA, `accounts/1/locations/${gbpA}`)).toBe(true);
    const bIds = await ids.externalIdsByClient("GOOGLE_ADS", { agencyId: agencyB });
    expect(bIds).toEqual([]);
  });

  it("a removed id is deactivated, stops resolving, and still can't move to another client", async () => {
    await prisma.$transaction((tx: unknown) => ids.syncClientDataSourceIds(tx, clientA, { GOOGLE_GBP: null }));
    expect(await ids.ownerOfExternalId("GOOGLE_GBP", gbpA)).toBeNull();
    const row = await prisma.clientDataSourceId.findUnique({
      where: { service_externalId: { service: "GOOGLE_GBP", externalId: gbpA } },
      select: { active: true },
    });
    expect(row.active).toBe(false);
    await expect(
      prisma.$transaction((tx: unknown) => ids.syncClientDataSourceIds(tx, clientB, { GOOGLE_GBP: gbpA })),
    ).rejects.toBeInstanceOf(ids.DataSourceIdTakenError);
  });

  it("release (B3 review): the C2 trigger allows renaming an inactive id; its real owner can then add it", async () => {
    // gbpA was deactivated above and is still A's.
    await ids.releaseDataSourceId(clientA, "GOOGLE_GBP", gbpA, async () => false);
    const released = await sql(
      `SELECT "externalId", "releasedAt", active, ds."clientAccountId" FROM "ClientDataSourceId" i
         JOIN "ClientDataSource" ds ON ds.id = i."dataSourceId"
        WHERE i."externalId" LIKE $1`,
      [`${gbpA}~released~%`],
    );
    expect(released.rows).toHaveLength(1);
    expect(released.rows[0]).toMatchObject({ active: false, clientAccountId: clientA });
    expect(released.rows[0].releasedAt).not.toBeNull();
    await prisma.$transaction((tx: unknown) => ids.syncClientDataSourceIds(tx, clientB, { GOOGLE_GBP: gbpA }));
    expect(await ids.ownerOfExternalId("GOOGLE_GBP", gbpA)).toEqual({ clientAccountId: clientB, agencyId: agencyB });
    // The renamed row still can't be moved or deleted (C2).
    await expect(sql(`DELETE FROM "ClientDataSourceId" WHERE "externalId" LIKE $1`, [`${gbpA}~released~%`])).rejects.toThrow();
  });

  it("link status is stored on the owning client's id only", async () => {
    await ids.setAdsLinkStatus(prisma, clientB, adsA, "ACTIVE");
    expect((await ids.externalIdRow("GOOGLE_ADS", adsA)).linkStatus).toBeNull();
    await ids.setAdsLinkStatus(prisma, clientA, adsA, "PENDING");
    expect((await ids.externalIdRow("GOOGLE_ADS", adsA)).linkStatus).toBe("PENDING");
  });

  it("agency B's own id resolves to agency B", async () => {
    await prisma.$transaction((tx: unknown) => ids.syncClientDataSourceIds(tx, clientB, { GOOGLE_GBP: gbpB }));
    expect(await ids.ownerOfExternalId("GOOGLE_GBP", gbpB)).toEqual({ clientAccountId: clientB, agencyId: agencyB });
  });
});
