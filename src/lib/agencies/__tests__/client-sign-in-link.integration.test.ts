/**
 * @jest-environment node
 */
// B4: per-client sign-in links and the reconnect flag against a real platform_*
// database. Runs only when TENANT_TEST_DATABASE_URL is set (npm run
// test:data-sources); skipped otherwise. Fixtures are prefixed B4_ and removed
// afterwards. No Google calls: the token endpoint is a local stub.
import { Pool } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(120_000); // the platform database is remote

run("per-client sign-in link (real database)", () => {
  const tag = `B4_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  const agencyA = id("agencyA");
  const agencyB = id("agencyB");
  const clientA = id("clientA");
  const clientB = id("clientB");
  let pool: Pool;
  /* eslint-disable @typescript-eslint/no-explicit-any -- loaded after the env is set */
  let prisma: any, links: any, resolveClientLogin: any, ClientLoginError: any, decryptKey: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const ENV = { ...process.env };
  const fetchMock = jest.fn();
  const sql = (q: string, p: unknown[] = []) => pool.query(q, p);

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    delete process.env.MAGNET_DATABASE_URL;
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${randomBytes(32).toString("hex")}`;
    process.env.PLATFORM_GOOGLE_CLIENT_ID = "b4-platform-client";
    process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "b4-platform-secret";
    fetchMock.mockImplementation(async (_url: string, init: { body: URLSearchParams }) => ({
      ok: true,
      status: 200,
      json: async () => ({ access_token: `tok:${init.body.get("refresh_token")}`, expires_in: 3600 }),
      text: async () => "",
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    pool = new Pool({ connectionString: URL_, max: 2 });
    prisma = (await import("@/lib/prisma")).default;
    links = await import("@/lib/agencies/sign-in-links");
    ({ resolveClientLogin, ClientLoginError } = await import("@/lib/platform/client-login"));
    ({ decryptKey } = await import("@/lib/agents/security/crypto"));
    const { encryptKey } = await import("@/lib/agents/security/crypto");

    for (const a of [agencyA, agencyB]) {
      await sql(
        `INSERT INTO "Agency" (id, name, "brandName", kind, features, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', ARRAY['tool:gbp','tool:analytics'], now())`,
        [a],
      );
    }
    for (const [c, a] of [[clientA, agencyA], [clientB, agencyB]]) {
      await sql(`INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now())`, [c, a]);
    }
    // Agency A's GBP login was made on Magnet's old OAuth client: reconnect needed.
    await sql(
      `INSERT INTO "AgencyConnection" (id, "agencyId", service, "secretsEnc", "oauthClientId", "updatedAt") VALUES ($1, $2, 'GOOGLE_GBP', $3, 'magnet-old-client', now())`,
      [id("acA"), agencyA, encryptKey(JSON.stringify({ refreshToken: "old-rt" }))],
    );
  });

  afterAll(async () => {
    await sql(`DELETE FROM "ClientAccount" WHERE id = ANY($1)`, [[clientA, clientB]]);
    await sql(`DELETE FROM "Agency" WHERE id = ANY($1)`, [[agencyA, agencyB]]);
    const left = await sql(`SELECT count(*)::int AS n FROM "AgencySignInLink" WHERE "agencyId" LIKE $1`, [`${tag}%`]);
    expect(left.rows[0].n).toBe(0);
    await pool?.end();
    await prisma?.$disconnect?.();
    process.env = ENV;
  });

  it("an agency login on another OAuth client is refused as broken, never used", async () => {
    fetchMock.mockClear();
    const err = await resolveClientLogin(clientA, "GOOGLE_GBP").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClientLoginError);
    expect(err.code).toBe("broken");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await links.hasWorkingConnection(agencyA, "GOOGLE_GBP")).toBe(false);
  });

  it("a link is made for the client's own agency; agency B can't make one for A's client", async () => {
    const refused = await links.createClientSignInLink({
      clientAccountId: clientA,
      service: "GOOGLE_GA",
      createdById: "b4-user",
      actorAgencyId: agencyB,
    });
    expect(refused.ok).toBe(false);

    const made = await links.createClientSignInLink({ clientAccountId: clientA, service: "GOOGLE_GA", createdById: "b4-user" });
    expect(made.ok).toBe(true);
    const open = await links.findOpenSignInLink(made.token);
    expect(open).toMatchObject({ kind: "client", clientAccountId: clientA, agencyId: agencyA, service: "GOOGLE_GA" });
    // Per-client links never show on the agency page.
    expect(await links.listOpenSignInLinks(agencyA)).toEqual([]);
  });

  it("stores the grant as the client's own login in B2's shape, which the resolver then uses", async () => {
    const saved = await links.saveClientGrant(clientA, "GOOGLE_GA", {
      refreshToken: "client-a-rt",
      email: "owner@b4.test",
      oauthClientId: "b4-platform-client",
    });
    expect(saved).toBe(true);
    const row = await prisma.clientConnection.findUnique({
      where: { clientAccountId_service: { clientAccountId: clientA, service: "GOOGLE_GA" } },
    });
    expect(row).toMatchObject({ status: "CONNECTED", accountEmail: "owner@b4.test", oauthClientId: "b4-platform-client" });
    expect(JSON.parse(decryptKey(row.secretsEnc))).toEqual({ refreshToken: "client-a-rt", accountEmail: "owner@b4.test" });

    const login = await resolveClientLogin(clientA, "GOOGLE_GA");
    expect(login.kind).toBe("CLIENT");
    expect(login.auth.credentials.access_token).toBe("tok:client-a-rt");
  });

  it("can't overwrite a CONNECTED client login; a BROKEN one can be replaced", async () => {
    expect(
      await links.saveClientGrant(clientA, "GOOGLE_GA", { refreshToken: "other-rt", email: null, oauthClientId: "b4-platform-client" }),
    ).toBe(false);
    const made = await links.createClientSignInLink({ clientAccountId: clientA, service: "GOOGLE_GA", createdById: "b4-user" });
    expect(made.ok).toBe(false);

    await sql(`UPDATE "ClientConnection" SET status = 'BROKEN' WHERE "clientAccountId" = $1 AND service = 'GOOGLE_GA'`, [clientA]);
    expect(
      await links.saveClientGrant(clientA, "GOOGLE_GA", { refreshToken: "new-rt", email: null, oauthClientId: "b4-platform-client" }),
    ).toBe(true);
    const row = await prisma.clientConnection.findUnique({
      where: { clientAccountId_service: { clientAccountId: clientA, service: "GOOGLE_GA" } },
    });
    expect(row.status).toBe("CONNECTED");
    expect(JSON.parse(decryptKey(row.secretsEnc)).refreshToken).toBe("new-rt");
  });

  it("an expired or used link is refused", async () => {
    const made = await links.createClientSignInLink({ clientAccountId: clientB, service: "GOOGLE_GSC", createdById: "b4-user" });
    const open = await links.findOpenSignInLink(made.token);
    expect(await links.claimSignInLink(open.id)).toBe(true);
    expect(await links.claimSignInLink(open.id)).toBe(false);
    expect(await links.findOpenSignInLink(made.token)).toBeNull();

    const old = await links.createClientSignInLink({
      clientAccountId: clientB,
      service: "GOOGLE_GBP",
      createdById: "b4-user",
      now: Date.now() - 8 * 24 * 60 * 60 * 1000,
    });
    expect(await links.findOpenSignInLink(old.token)).toBeNull();
  });
});
