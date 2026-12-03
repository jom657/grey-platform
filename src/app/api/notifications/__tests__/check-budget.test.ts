// The notification check is a pure read: at most 3 queries (auth and tenant lookups
// included) and it writes nothing. Runs against a real platform_* database only
// when TENANT_TEST_DATABASE_URL is set (npm run test:notifications).
import pg, { Pool } from "pg";

// Columns are timestamp without time zone holding UTC (Prisma's convention). Make this
// test's own pg connection read and write them as UTC whatever the machine's zone is.
pg.defaults.parseInputDatesAsUTC = true;
pg.types.setTypeParser(1114, (v: string) => new Date(`${v.replace(" ", "T")}Z`));
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(120_000); // the platform database is remote

const mockSession = { user: { id: "", role: "MEMBER" } };
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => mockSession) }));
jest.mock("@/lib/prisma", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createCountingPrisma } = require("@/lib/__tests__/helpers/query-counter");
  const c = createCountingPrisma(process.env.TENANT_TEST_DATABASE_URL);
  return { __esModule: true, default: c.prisma, prisma: c.prisma, __counter: c };
});

run("GET /api/notifications/check", () => {
  const tag = `A4C_${randomBytes(3).toString("hex")}`;
  let pool: Pool;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let counter: any;
  const user = `${tag}_user`;

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.OUTBOUND_MODE = "off";
    delete process.env.MAGNET_DATABASE_URL;
    pool = new Pool({ connectionString: URL_, max: 2 });
    counter = (jest.requireMock("@/lib/prisma") as { __counter: unknown }).__counter;
    mockSession.user.id = user;
    await pool.query(`INSERT INTO "User" (id, email, "updatedAt") VALUES ($1, $2, now())`, [user, `${user}@example.invalid`]);
    for (let i = 0; i < 30; i++) {
      await pool.query(
        `INSERT INTO "Notification" (id, type, title, message, "userId", "isRead", "createdAt")
         VALUES ($1, 'CUSTOM', 't', 'm', $2, $3, now() - ($4 || ' minutes')::interval)`,
        [`${tag}_n${i}`, user, i % 3 === 0, String(i)],
      );
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.query(`DELETE FROM "User" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.end();
    }
    if (counter) await counter.close();
  });

  const counts = async () =>
    (
      await pool.query(
        `SELECT (SELECT count(*) FROM "Notification") AS n, (SELECT count(*) FROM "Reminder" WHERE status = 'FIRED') AS r`,
      )
    ).rows[0];

  it("returns { unread, latest } with at most 20 notices, in at most 3 queries, and writes nothing", async () => {
    const { GET } = await import("@/app/api/notifications/check/route");
    const before = await counts();
    counter.reset();
    const res = await GET();
    expect(counter.count()).toBeLessThanOrEqual(3);
    const body = await res.json();
    expect(body.unread).toBe(20); // 30 notices, every third one read
    expect(body.latest).toHaveLength(20);
    expect(Object.keys(body).sort()).toEqual(["latest", "unread"]);
    expect(body.latest[0].createdAt >= body.latest[19].createdAt).toBe(true);
    const writes = counter.statements().filter((s: string) => /^\s*(insert|update|delete)/i.test(s));
    expect(writes).toEqual([]);
    expect(await counts()).toEqual(before);
  });

  it("is 401 without a session", async () => {
    const { auth } = jest.requireMock("@/lib/auth") as { auth: jest.Mock };
    auth.mockResolvedValueOnce(null);
    const { GET } = await import("@/app/api/notifications/check/route");
    expect((await GET()).status).toBe(401);
  });
});
