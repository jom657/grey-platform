// createAndLinkClients against a real platform_* database with the canary agencies
// (npm run db:seed:canary). Runs only when TENANT_TEST_DATABASE_URL is set; skipped
// otherwise. Rows use the CANARY_CAL_ prefix and are removed in afterAll.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

jest.mock("@/lib/clients/post-create", () => ({ afterClientCreated: jest.fn() }));

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;

run("createAndLinkClients against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, createAndLinkClients: any, afterClientCreated: any;
  let A: string, B: string, actor: string, loginA: string, existingA: string, bClient: string;
  const P = "CANARY_CAL_";

  const countRows = async () => ({
    clients: await prisma.clientAccount.count({ where: { businessName: { startsWith: P } } }),
    ids: await prisma.clientDataSourceId.count({ where: { externalId: { startsWith: P } } }),
  });

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    ({ createAndLinkClients } = await import("../create-and-link"));
    ({ afterClientCreated } = await import("@/lib/clients/post-create"));
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    // Leftovers of an interrupted run (clients cascade through their ids).
    await prisma.clientAccount.deleteMany({ where: { agencyId: { in: [A, B] }, businessName: { startsWith: P } } });
    await prisma.agencyGoogleLogin.deleteMany({ where: { agencyId: A, accountEmail: { startsWith: P } } });
    actor = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id;
    loginA = (await prisma.agencyGoogleLogin.create({ data: { agencyId: A, accountEmail: `${P}login@example.test`, scopes: [], secretsEnc: "x" } })).id;
    existingA = (await prisma.clientAccount.create({ data: { businessName: `${P}Existing`, agencyId: A } })).id;
    bClient = (await prisma.clientAccount.create({ data: { businessName: `${P}BClient`, agencyId: B } })).id;
    const ds = await prisma.clientDataSource.create({ data: { clientAccountId: bClient, service: "GOOGLE_GBP" } });
    await prisma.clientDataSourceId.create({ data: { dataSourceId: ds.id, service: "GOOGLE_GBP", externalId: `${P}B1` } });
  }, 60_000);

  afterAll(async () => {
    if (prisma) {
      const agencyIds = [A, B].filter(Boolean);
      const cs = await prisma.clientAccount.findMany({ where: { agencyId: { in: agencyIds }, businessName: { startsWith: P } }, select: { id: true } });
      const ids = cs.map((c: { id: string }) => c.id);
      // Ids are never deleted directly; deleting the client cascades through its data sources.
      await prisma.clientAccount.deleteMany({ where: { id: { in: ids } } });
      await prisma.agencyGoogleLogin.deleteMany({ where: { agencyId: A, accountEmail: { startsWith: P } } });
      await prisma.$disconnect();
    }
  }, 60_000);

  const selections = () => [
    {
      clientAccountId: null,
      newClient: { businessName: `${P}New`, website: "https://new.example.test", reportDay: 5 },
      picks: [{ service: "GOOGLE_GBP", externalId: `${P}N1`, via: { kind: "grey" } }],
    },
    {
      clientAccountId: existingA,
      picks: [
        { service: "GOOGLE_GA", externalId: "9990001", via: { kind: "reporting", loginId: loginA } },
        { service: "GOOGLE_GSC", externalId: `sc-domain:${P}x.test`, via: { kind: "agency_service", service: "GOOGLE_GBP" } },
      ],
    },
  ];

  it("creates one client and links three ids, then does nothing the second time", async () => {
    const r = await createAndLinkClients(A, actor, selections());
    expect(r).toEqual({ created: 1, linked: 3, skipped: [] });
    expect(afterClientCreated).toHaveBeenCalledTimes(1);
    const before = await countRows();
    const again = await createAndLinkClients(A, actor, selections());
    expect(again).toEqual({ created: 0, linked: 0, skipped: [] });
    expect(await countRows()).toEqual(before);
    expect(afterClientCreated).toHaveBeenCalledTimes(1);
    const newClient = await prisma.clientAccount.findFirstOrThrow({ where: { agencyId: A, businessName: `${P}New` } });
    expect(newClient.website).toBe("https://new.example.test");
    expect(newClient.reportDay).toBe(5);
  }, 60_000);

  it("a reporting pick sets agencyLoginId; grey and agency_service leave it null", async () => {
    const rows = await prisma.clientDataSource.findMany({ where: { clientAccountId: existingA } });
    const by = Object.fromEntries(rows.map((x: { service: string; agencyLoginId: string | null }) => [x.service, x.agencyLoginId]));
    expect(by.GOOGLE_GA).toBe(loginA);
    expect(by.GOOGLE_GSC).toBeNull();
  });

  it("skips an id owned by agency B's client and leaves B's row alone", async () => {
    const r = await createAndLinkClients(A, actor, [{ clientAccountId: existingA, picks: [{ service: "GOOGLE_GBP", externalId: `${P}B1`, via: { kind: "grey" } }] }]);
    expect(r.linked).toBe(0);
    expect(r.skipped).toEqual([{ businessName: `${P}Existing`, reason: "Already linked to another client" }]);
    const row = await prisma.clientDataSourceId.findUniqueOrThrow({ where: { service_externalId: { service: "GOOGLE_GBP", externalId: `${P}B1` } }, include: { dataSource: true } });
    expect(row.dataSource.clientAccountId).toBe(bClient);
    expect(row.active).toBe(true);
  });

  it("skips a selection naming agency B's client", async () => {
    const r = await createAndLinkClients(A, actor, [{ clientAccountId: bClient, picks: [{ service: "GOOGLE_GA", externalId: "9990002", via: { kind: "grey" } }] }]);
    expect(r).toEqual({ created: 0, linked: 0, skipped: [{ businessName: "(unknown client)", reason: "Not this agency's client" }] });
    expect(await prisma.clientDataSourceId.count({ where: { externalId: "9990002" } })).toBe(0);
  });

  it("skips a reporting pick whose login belongs to another agency", async () => {
    const r = await createAndLinkClients(B, actor, [{ clientAccountId: bClient, picks: [{ service: "GOOGLE_GA", externalId: "9990003", via: { kind: "reporting", loginId: loginA } }] }]);
    expect(r.linked).toBe(0);
    expect(r.skipped[0].reason).toBe("Not available to this agency");
  });
});
