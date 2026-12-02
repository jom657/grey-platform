// B1: ClientConnection / ClientDataSource / ClientDataSourceId against a real platform_*
// database. Runs only when TENANT_TEST_DATABASE_URL is set (npm run test:data-sources);
// skipped otherwise. Fixtures are prefixed B1_ and removed afterwards; the backfill
// runs inside a transaction that is rolled back.
import { Pool } from "pg";
import { readFileSync } from "fs";
import path from "path";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(120_000); // the platform database is remote

const UNIQUE_VIOLATION = "23505";
const FK_VIOLATION = "23503";

run("per-client data sources", () => {
  const tag = `B1_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let pool: Pool;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, tenantDb: any;
  const agencyA = id("agencyA");
  const agencyB = id("agencyB");
  const clientA = id("clientA");
  const clientA2 = id("clientA2");
  const clientB = id("clientB");

  const sql = (q: string, p: unknown[] = []) => pool.query(q, p);

  async function newAgency(aid: string) {
    await sql(`INSERT INTO "Agency" (id, name, "brandName", "updatedAt") VALUES ($1, $1, $1, now())`, [aid]);
  }
  async function newClient(cid: string, agencyId: string) {
    await sql(`INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now())`, [cid, agencyId]);
  }
  async function newSource(sid: string, clientId: string, service: string) {
    await sql(`INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, $3, now())`, [sid, clientId, service]);
    return sid;
  }
  async function newId(iid: string, dsId: string, service: string, externalId: string) {
    await sql(
      `INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", "updatedAt") VALUES ($1, $2, $3, $4, now())`,
      [iid, dsId, service, externalId],
    );
  }
  const newConn = (cid: string, clientId: string, service: string) =>
    sql(
      `INSERT INTO "ClientConnection" (id, "clientAccountId", service, "secretsEnc", "updatedAt") VALUES ($1, $2, $3, 'k1:aa:bb:cc', now())`,
      [cid, clientId, service],
    );
  const code = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code ?? "other");

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    pool = new Pool({ connectionString: URL_, max: 2 });
    prisma = (await import("@/lib/prisma")).default;
    ({ tenantDb } = await import("@/lib/tenant/db"));
    await newAgency(agencyA);
    await newAgency(agencyB);
    await newClient(clientA, agencyA);
    await newClient(clientA2, agencyA);
    await newClient(clientB, agencyB);
  });

  afterAll(async () => {
    const clients = [clientA, clientA2, clientB];
    await sql(`DELETE FROM "ClientDataSourceId" WHERE "dataSourceId" IN (SELECT id FROM "ClientDataSource" WHERE "clientAccountId" = ANY($1))`, [clients]);
    await sql(`DELETE FROM "ClientDataSource" WHERE "clientAccountId" = ANY($1)`, [clients]);
    await sql(`DELETE FROM "ClientConnection" WHERE "clientAccountId" = ANY($1)`, [clients]);
    await sql(`DELETE FROM "ClientAccount" WHERE id = ANY($1)`, [clients]);
    await sql(`DELETE FROM "Agency" WHERE id = ANY($1)`, [[agencyA, agencyB]]);
    await pool?.end();
    await prisma?.$disconnect?.();
  });

  it("an external id belongs to one client", async () => {
    const dsA = await newSource(id("dsA"), clientA, "GOOGLE_GBP");
    const dsB = await newSource(id("dsB"), clientB, "GOOGLE_GBP");
    await newId(id("idA"), dsA, "GOOGLE_GBP", `${tag}_loc1`);
    expect(await code(newId(id("idB"), dsB, "GOOGLE_GBP", `${tag}_loc1`))).toBe(UNIQUE_VIOLATION);
    // The same id under another service is a different identity.
    const dsAds = await newSource(id("dsAds"), clientB, "GOOGLE_ADS");
    expect(await code(newId(id("idC"), dsAds, "GOOGLE_ADS", `${tag}_loc1`))).toBeNull();
  });

  it("one data source and one connection per client and service", async () => {
    expect(await code(newSource(id("dsA_dup"), clientA, "GOOGLE_GBP"))).toBe(UNIQUE_VIOLATION);
    expect(await code(newConn(id("conn_A"), clientA, "GOOGLE_GA"))).toBeNull();
    expect(await code(newConn(id("conn_dup"), clientA, "GOOGLE_GA"))).toBe(UNIQUE_VIOLATION);
  });

  it("an id's service always equals its data source's", async () => {
    expect(await code(newId(id("idMismatch"), id("dsA"), "GOOGLE_ADS", `${tag}_mismatch`))).toBe(FK_VIOLATION);
  });

  it("analytics keys are unique integers on agencies, clients and ids", async () => {
    const keys = async (table: string, ids: string[]) =>
      (await sql(`SELECT "analyticsKey" k FROM "${table}" WHERE id = ANY($1)`, [ids])).rows.map((r) => r.k as number);
    const a = await keys("Agency", [agencyA, agencyB]);
    const c = await keys("ClientAccount", [clientA, clientA2, clientB]);
    const i = await keys("ClientDataSourceId", [id("idA"), id("idC")]);
    expect([a.length, c.length, i.length]).toEqual([2, 3, 2]);
    for (const ks of [a, c, i]) {
      expect(ks.every((k) => Number.isInteger(k) && k > 0)).toBe(true);
      expect(new Set(ks).size).toBe(ks.length);
    }
  });

  it("agency B can't read agency A's rows by id through tenantDb", async () => {
    const rows = [
      ["clientConnection", id("conn_A")],
      ["clientDataSource", id("dsA")],
      ["clientDataSourceId", id("idA")],
    ] as const;
    for (const [model, rowId] of rows) {
      await expect(tenantDb(agencyB)[model].findUnique({ where: { id: rowId } })).resolves.toBeNull();
      await expect(tenantDb(agencyB)[model].findFirst({ where: { id: rowId } })).resolves.toBeNull();
      // A sees its own, so the null above is isolation and not an empty table.
      await expect(tenantDb(agencyA)[model].findUnique({ where: { id: rowId } })).resolves.not.toBeNull();
    }
  });

  describe("backfill from the old columns", () => {
    const backfill = readFileSync(
      path.join(process.cwd(), "prisma/migrations/20261204000000_client_data_sources/migration.sql"),
      "utf8",
    ).split("-- Backfill")[1] as string;

    it("moves every comma-separated id, skips empties, and keeps the first client on a conflict", async () => {
      const conn = await pool.connect();
      const notices: string[] = [];
      conn.on("notice", (n) => notices.push(n.message ?? ""));
      try {
        await conn.query("BEGIN");
        const mk = (cid: string, agency: string, gbp: string | null, lsa: string | null, createdAt: string) =>
          conn.query(
            `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "gbpLocationIds", "lsaCustomerId", "createdAt", "updatedAt") VALUES ($1, $1, $2, $3, $4, $5::timestamp, now())`,
            [cid, agency, gbp, lsa, createdAt],
          );
        const first = id("bfFirst");
        const second = id("bfSecond");
        await mk(first, agencyA, ` accounts/9/locations/${tag}1 , ,${tag}2,`, "123-456-7890, ,  111 ", "2020-01-01");
        await mk(second, agencyB, `${tag}2,${tag}3`, "1234567890", "2021-01-01");
        await conn.query(`INSERT INTO "GbpLocationLink" (id, "locationName", "clientAccountId", title, "updatedAt") VALUES ($1, $2, $3, 'Main', now())`, [
          id("lnk"), `accounts/9/locations/${tag}4`, second,
        ]);
        await conn.query(backfill);

        const rows = (
          await conn.query(
            `SELECT d."clientAccountId" c, i.service, i."externalId" e, i.label FROM "ClientDataSourceId" i JOIN "ClientDataSource" d ON d.id = i."dataSourceId"
             WHERE d."clientAccountId" = ANY($1) ORDER BY 1, 2, 3`,
            [[first, second]],
          )
        ).rows;
        const of = (c: string, svc: string) => rows.filter((r) => r.c === c && r.service === svc).map((r) => r.e);
        expect(of(first, "GOOGLE_GBP")).toEqual([`${tag}1`, `${tag}2`]);
        expect(of(first, "GOOGLE_ADS")).toEqual(["111", "1234567890"]);
        expect(of(second, "GOOGLE_GBP")).toEqual([`${tag}3`, `${tag}4`]); // tag2 and the ads id went to the first client
        expect(of(second, "GOOGLE_ADS")).toEqual([]);
        expect(rows.find((r) => r.e === `${tag}4`)?.label).toBe("Main");
        expect(notices.some((n) => n.includes(`${tag}2`) && n.includes(second))).toBe(true);
        expect(notices.some((n) => n.includes("1234567890") && n.includes(second))).toBe(true);
      } finally {
        await conn.query("ROLLBACK");
        conn.release();
      }
    });
  });
});
