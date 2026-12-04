// Board against a real platform_* database seeded with `npm run db:seed:canary`.
// Runs only when TENANT_TEST_DATABASE_URL is set (npm run test:tenant); skipped
// otherwise. Query bounds are covered with mocks in board.test.ts. Creates 20 CANARY_BOARD_ clients for Canary A and
// deletes them afterwards.
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;

run("getAgencyBoard against canary data", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, getAgencyBoard: any;
  let A: string, B: string;
  const ids: string[] = [];

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    ({ getAgencyBoard } = await import("../board"));
    A = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary A" } })).id;
    B = (await prisma.agency.findUniqueOrThrow({ where: { name: "Canary B" } })).id;
    await prisma.clientAccount.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({ businessName: `CANARY_BOARD_${i}`, agencyId: A })),
    });
    ids.push(...(await prisma.clientAccount.findMany({ where: { businessName: { startsWith: "CANARY_BOARD_" } }, select: { id: true } })).map((c: { id: string }) => c.id));
  }, 60_000);

  afterAll(async () => {
    await prisma?.clientAccount.deleteMany({ where: { businessName: { startsWith: "CANARY_BOARD_" } } });
    await prisma?.$disconnect?.();
  }, 60_000);

  it("returns only the agency's own clients", async () => {
    const a = await getAgencyBoard(A);
    const b = await getAgencyBoard(B);
    const aIds = a.rows.map((r: { clientAccountId: string }) => r.clientAccountId);
    const bIds = b.rows.map((r: { clientAccountId: string }) => r.clientAccountId);
    expect(ids.every((id) => aIds.includes(id))).toBe(true);
    expect(bIds.some((id: string) => ids.includes(id))).toBe(false);
    expect(a.counts.full + a.counts.partial + a.counts.none).toBe(a.rows.length);
  }, 60_000);
});
