/**
 * @jest-environment node
 */
// B2: resolveClientLogin and tenantDb's secret redaction against a real platform_*
// database. Runs only when TENANT_TEST_DATABASE_URL is set (npm run test:data-sources);
// skipped otherwise. Fixtures are prefixed B2_ and removed afterwards. Google's token
// endpoint is a local stub; the walk never reaches the grey account here (pinned or
// stopped earlier), so the database's own PlatformConnection is never read.
import { Pool } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(120_000); // the platform database is remote

run("per-client login resolver (real database)", () => {
  const tag = `B2_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  const agencyA = id("agencyA");
  const agencyB = id("agencyB");
  const clientA = id("clientA");
  const clientA2 = id("clientA2");
  const clientB = id("clientB");
  let pool: Pool;
  /* eslint-disable @typescript-eslint/no-explicit-any -- loaded after the env is set */
  let prisma: any, tenantDb: any, resolveClientLogin: any, ClientLoginError: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const fetchMock = jest.fn();
  const ENV = { ...process.env };
  const sql = (q: string, p: unknown[] = []) => pool.query(q, p);
  const usedRefreshTokens = () => fetchMock.mock.calls.map((c) => (c[1].body as URLSearchParams).get("refresh_token"));

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    delete process.env.MAGNET_DATABASE_URL;
    // A throwaway key: the fixtures below are the only rows this test decrypts.
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${randomBytes(32).toString("hex")}`;
    process.env.PLATFORM_GOOGLE_CLIENT_ID = "b2-client-id";
    process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "b2-client-secret";
    fetchMock.mockImplementation(async (_url: string, init: { body: URLSearchParams }) => ({
      ok: true,
      status: 200,
      json: async () => ({ access_token: `tok:${init.body.get("refresh_token")}`, expires_in: 3600 }),
      text: async () => "",
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    pool = new Pool({ connectionString: URL_, max: 2 });
    prisma = (await import("@/lib/prisma")).default;
    ({ tenantDb } = await import("@/lib/tenant/db"));
    ({ resolveClientLogin, ClientLoginError } = await import("@/lib/platform/client-login"));
    const { encryptKey } = await import("@/lib/agents/security/crypto");

    for (const a of [agencyA, agencyB]) {
      await sql(
        `INSERT INTO "Agency" (id, name, "brandName", kind, features, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', ARRAY['tool:gbp','tool:analytics'], now())`,
        [a],
      );
    }
    for (const [c, a] of [[clientA, agencyA], [clientA2, agencyA], [clientB, agencyB]]) {
      await sql(`INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now())`, [c, a]);
    }
    await sql(
      `INSERT INTO "AgencyConnection" (id, "agencyId", service, "secretsEnc", "oauthClientId", "updatedAt") VALUES ($1, $2, 'GOOGLE_GBP', $3, 'b2-client-id', now())`,
      [id("acA"), agencyA, encryptKey(JSON.stringify({ refreshToken: "agency-a-rt" }))],
    );
    await sql(
      `INSERT INTO "ClientConnection" (id, "clientAccountId", service, "secretsEnc", "oauthClientId", "updatedAt") VALUES ($1, $2, 'GOOGLE_GA', $3, 'b2-client-id', now())`,
      [id("ccA2"), clientA2, encryptKey(JSON.stringify({ refreshToken: "client-a2-rt" }))],
    );
    // Agency B's client is pinned to its agency's login, which B doesn't have.
    await sql(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, pinned, "updatedAt") VALUES ($1, $2, 'GOOGLE_GBP', 'AGENCY', now())`,
      [id("dsB"), clientB],
    );
  });

  afterAll(async () => {
    // Deleting the clients cascades to their connections and data sources; the agencies to theirs.
    await sql(`DELETE FROM "ClientAccount" WHERE id = ANY($1)`, [[clientA, clientA2, clientB]]);
    await sql(`DELETE FROM "Agency" WHERE id = ANY($1)`, [[agencyA, agencyB]]);
    await pool?.end();
    await prisma?.$disconnect?.();
    process.env = ENV;
  });

  beforeEach(() => fetchMock.mockClear());

  it("agency A's client gets agency A's own login; the client's own login wins where it has one", async () => {
    const a = await resolveClientLogin(clientA, "GOOGLE_GBP");
    expect(a.kind).toBe("AGENCY");
    expect(a.credentialKey).toBe(`AGENCY:${id("acA")}`);
    expect(a.auth.credentials.access_token).toBe("tok:agency-a-rt");

    const a2 = await resolveClientLogin(clientA2, "GOOGLE_GA");
    expect(a2.kind).toBe("CLIENT");
    expect(a2.credentialKey).toBe(`CLIENT:${id("ccA2")}`);
  });

  it("agency B's client never receives agency A's login", async () => {
    const err = await resolveClientLogin(clientB, "GOOGLE_GBP").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClientLoginError);
    expect(err.code).toBe("not_connected");
    expect(usedRefreshTokens()).not.toContain("agency-a-rt");
  });

  it("tenantDb never returns secretsEnc, in reads, includes or write results", async () => {
    const own = await tenantDb(agencyA).clientConnection.findUnique({ where: { id: id("ccA2") } });
    expect(own).not.toBeNull();
    expect(own).not.toHaveProperty("secretsEnc");
    expect(own.service).toBe("GOOGLE_GA");

    const many = await tenantDb(agencyA).clientConnection.findMany({ where: { clientAccountId: clientA2 } });
    expect(many).toHaveLength(1);
    expect(many[0]).not.toHaveProperty("secretsEnc");

    const viaInclude = await tenantDb(agencyA).clientAccount.findUnique({
      where: { id: clientA2 },
      include: { clientConnections: true },
    });
    expect(viaInclude.clientConnections).toHaveLength(1);
    expect(viaInclude.clientConnections[0]).not.toHaveProperty("secretsEnc");

    const updated = await tenantDb(agencyA).clientConnection.update({ where: { id: id("ccA2") }, data: { lastError: null } });
    expect(updated).not.toHaveProperty("secretsEnc");

    // The column is still there for the resolver (plain prisma).
    const raw = await prisma.clientConnection.findUnique({ where: { id: id("ccA2") }, select: { secretsEnc: true } });
    expect(raw.secretsEnc).toMatch(/^k1:/);
  });

  it("tenantDb refuses selecting or filtering on secretsEnc", async () => {
    const db = tenantDb(agencyA);
    await expect(db.clientConnection.findMany({ select: { id: true, secretsEnc: true } })).rejects.toThrow(/secretsEnc/);
    await expect(db.clientConnection.findFirst({ where: { secretsEnc: { startsWith: "k1:" } } })).rejects.toThrow(/secretsEnc/);
    await expect(db.clientConnection.findMany({ orderBy: { secretsEnc: "asc" } })).rejects.toThrow(/secretsEnc/);
  });

  it("agency B can't read agency A's client connection by id", async () => {
    await expect(tenantDb(agencyB).clientConnection.findUnique({ where: { id: id("ccA2") } })).resolves.toBeNull();
  });
});
