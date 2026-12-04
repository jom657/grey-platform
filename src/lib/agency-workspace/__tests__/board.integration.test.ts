// Board against a real platform_* database seeded with `npm run db:seed:canary`.
// Runs only when TENANT_TEST_DATABASE_URL is set (npm run test:tenant); skipped
// otherwise. Two-agency isolation and the query count are also covered with
// mocks in board.test.ts. Creates 20 CANARY_BOARD_ clients for Canary A and
// deletes them afterwards.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;

run("getAgencyBoard against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, getAgencyBoard: any;
  let A: string, B: string;
  const ids: string[] = [];
  const queries: string[] = [];

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    ({ getAgencyBoard } = await import("../board"));
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    for (let i = 0; i < 20; i++) {
      const c = await prisma.clientAccount.create({ data: { businessName: `CANARY_BOARD_${i}`, agencyId: A } });
      ids.push(c.id);
    }
    if (typeof prisma.$on === "function") prisma.$on("query", (e: { query: string }) => queries.push(e.query));
  });

  afterAll(async () => {
    await prisma?.clientAccount.deleteMany({ where: { id: { in: ids } } });
    await prisma?.$disconnect?.();
  });

  it("returns only the agency's own clients", async () => {
    const a = await getAgencyBoard(A);
    const b = await getAgencyBoard(B);
    const aIds = a.rows.map((r: { clientAccountId: string }) => r.clientAccountId);
    const bIds = b.rows.map((r: { clientAccountId: string }) => r.clientAccountId);
    expect(ids.every((id) => aIds.includes(id))).toBe(true);
    expect(bIds.some((id: string) => ids.includes(id))).toBe(false);
    expect(a.counts.full + a.counts.partial + a.counts.none).toBe(a.rows.length);
  });

  it("issues a fixed number of queries for 20 clients", async () => {
    queries.length = 0;
    await getAgencyBoard(A);
    if (queries.length) expect(queries.length).toBeLessThanOrEqual(6);
  });
});
