/**
 * @jest-environment node
 */
// B5: the data sources card's write actions against a real platform_* database.
// Runs only when TENANT_TEST_DATABASE_URL is set (npm run test:data-sources).
// Fixtures are prefixed B5_ and removed afterwards. The team role check is
// mocked (no real user); no Google call is made.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({
  requireAdminOrManager: jest.fn(async () => ({ userId: "B5_team", role: "MANAGER" })),
}));
jest.mock("@/lib/agencies/google", () => ({ clearAgencyGoogleCache: jest.fn() }));

import { Pool } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(120_000);

run("data sources card writes (real database)", () => {
  const tag = `B5_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  const agencyA = id("agencyA");
  const agencyB = id("agencyB");
  const clientA = id("clientA");
  const clientB = id("clientB");
  const digits = () => String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999));
  const gaA = digits();
  const gscA = `sc-domain:${tag.toLowerCase()}.example`;
  const gbpA = `9${digits()}`;
  let pool: Pool;
  /* eslint-disable @typescript-eslint/no-explicit-any -- loaded after the env is set */
  let prisma: any, actions: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const ENV = { ...process.env };
  const sql = (q: string, p: unknown[] = []) => pool.query(q, p);

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    delete process.env.MAGNET_DATABASE_URL;
    pool = new Pool({ connectionString: URL_, max: 2 });
    prisma = (await import("@/lib/prisma")).default;
    actions = await import("@/actions/data-sources");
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
    const left = await sql(`SELECT count(*)::int AS n FROM "ClientDataSourceId" WHERE "externalId" = ANY($1)`, [[gaA, gscA, gbpA]]);
    expect(left.rows[0].n).toBe(0);
    await pool?.end();
    await prisma?.$disconnect?.();
    process.env = ENV;
  });

  it("stores GA and Search Console ids with labels, and GBP ids mirror into the client form's column", async () => {
    expect(await actions.setDataSourceIds(clientA, "GOOGLE_GA", [{ id: `properties/${gaA}`, label: "B5 site" }])).toEqual({ ok: true });
    expect(await actions.setDataSourceIds(clientA, "GOOGLE_GSC", [{ id: gscA }])).toEqual({ ok: true });
    expect(await actions.setDataSourceIds(clientA, "GOOGLE_GBP", [{ id: `accounts/1/locations/${gbpA}` }])).toEqual({ ok: true });
    const rows = await sql(
      `SELECT service, "externalId", label, active FROM "ClientDataSourceId" WHERE "externalId" = ANY($1) ORDER BY service`,
      [[gaA, gscA, gbpA]],
    );
    expect(rows.rows).toEqual([
      { service: "GOOGLE_GA", externalId: gaA, label: "B5 site", active: true },
      { service: "GOOGLE_GBP", externalId: gbpA, label: null, active: true },
      { service: "GOOGLE_GSC", externalId: gscA, label: null, active: true },
    ]);
    const client = await sql(`SELECT "gbpLocationIds" FROM "ClientAccount" WHERE id = $1`, [clientA]);
    expect(client.rows[0].gbpLocationIds).toBe(gbpA);
  });

  it("agency B's client can't take agency A's GA property; nothing of B's is written", async () => {
    const r = await actions.setDataSourceIds(clientB, "GOOGLE_GA", [{ id: gaA }]);
    expect(r).toEqual({ ok: false, error: `Analytics property ${gaA} already belongs to another client` });
    const b = await sql(
      `SELECT count(*)::int AS n FROM "ClientDataSourceId" i JOIN "ClientDataSource" s ON s.id = i."dataSourceId" WHERE s."clientAccountId" = $1`,
      [clientB],
    );
    expect(b.rows[0].n).toBe(0);
  });

  it("removing an id deactivates it, and the pin is stored per service", async () => {
    expect(await actions.setDataSourceIds(clientA, "GOOGLE_GSC", [])).toEqual({ ok: true });
    const row = await sql(`SELECT active FROM "ClientDataSourceId" WHERE service = 'GOOGLE_GSC' AND "externalId" = $1`, [gscA]);
    expect(row.rows[0].active).toBe(false);
    expect(await actions.setPinned(clientA, "GOOGLE_GSC", "GREY")).toEqual({ ok: true });
    const src = await sql(`SELECT pinned FROM "ClientDataSource" WHERE "clientAccountId" = $1 AND service = 'GOOGLE_GSC'`, [clientA]);
    expect(src.rows[0].pinned).toBe("GREY");
  });

  it("a pin replaces a tie to a reporting login, and the resolver follows the pin", async () => {
    const loginId = id("login");
    await sql(
      `INSERT INTO "AgencyGoogleLogin" (id, "agencyId", "accountEmail", scopes, "secretsEnc", status, "updatedAt") VALUES ($1, $2, $3, ARRAY[]::text[], 'x', 'BROKEN', now())`,
      [loginId, agencyA, `${tag.toLowerCase()}@reporting.example`],
    );
    await sql(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "agencyLoginId", "updatedAt") VALUES ($1, $2, 'GOOGLE_GBP', $3, now())
       ON CONFLICT ("clientAccountId", service) DO UPDATE SET "agencyLoginId" = $3, pinned = NULL`,
      [id("srcgbp"), clientA, loginId],
    );
    const { checkClientLogin } = await import("@/lib/platform/client-login");
    // Tied to a BROKEN reporting login: that login alone, so it is broken.
    expect(await checkClientLogin(clientA, "GOOGLE_GBP")).toEqual({ ok: false, code: "broken" });
    const view = await actions.getDataSources(clientA);
    expect(view.services.find((v: { service: string }) => v.service === "GOOGLE_GBP").reportingLogin).toEqual({
      id: loginId,
      email: `${tag.toLowerCase()}@reporting.example`,
    });

    // Pin the client's own login (the client has none): the tie is gone and the walk is the pin.
    expect(await actions.setPinned(clientA, "GOOGLE_GBP", "CLIENT")).toEqual({ ok: true });
    const src = await sql(`SELECT pinned, "agencyLoginId" FROM "ClientDataSource" WHERE "clientAccountId" = $1 AND service = 'GOOGLE_GBP'`, [clientA]);
    expect(src.rows[0]).toEqual({ pinned: "CLIENT", agencyLoginId: null });
    expect(await checkClientLogin(clientA, "GOOGLE_GBP")).toEqual({ ok: false, code: "not_connected" });
    const after = await actions.getDataSources(clientA);
    expect(after.services.find((v: { service: string }) => v.service === "GOOGLE_GBP").reportingLogin).toBeNull();
    await sql(`DELETE FROM "AgencyGoogleLogin" WHERE id = $1`, [loginId]);
  });
});
