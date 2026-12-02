// getPulse: same numbers as the old page computation, in a constant number of queries.
// Runs against a real platform_* database only when TENANT_TEST_DATABASE_URL is set
// (npm run test:pulse). Fixtures are uniquely prefixed and removed afterwards; nothing
// here inserts at scale (the query count is shown constant across fixture sizes).
import pg, { Pool } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import type { CompanyPulseData, ProjectAttentionRow } from "@/components/dashboard/company-pulse";

pg.defaults.parseInputDatesAsUTC = true;
pg.types.setTypeParser(1114, (v: string) => new Date(`${v.replace(" ", "T")}Z`));

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(120_000);

jest.mock("@/lib/prisma", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createCountingPrisma } = require("@/lib/__tests__/helpers/query-counter");
  const c = createCountingPrisma(process.env.TENANT_TEST_DATABASE_URL);
  return { __esModule: true, default: c.prisma, prisma: c.prisma, __counter: c };
});

// The old page used date-fns in server-local time (production runs UTC). The reference
// uses the same semantics in UTC so the suite passes in any timezone.
const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- mirrors the date-fns signature
const startOfWeek = (d: Date, _o: { weekStartsOn: 1 }) => new Date(startOfDay(d).getTime() - ((d.getUTCDay() + 6) % 7) * DAY);
const startOfMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const subDays = (d: Date, n: number) => new Date(d.getTime() - n * DAY);
const subWeeks = (d: Date, n: number) => subDays(d, 7 * n);
const subMonths = (d: Date, n: number) => {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() - n);
  r.setUTCDate(Math.min(day, new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate()));
  return r;
};

/** The page's computation before A5 (queries and bucketing copied verbatim), the reference. */
async function oldPulse(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the counting PrismaClient
  prisma: any,
  agencyId: string,
  now: Date,
): Promise<CompanyPulseData> {
  const statsProjectFilter = { AND: [{}, { agencyId }] };
  const oneYearAgo = subMonths(now, 12);
  const [pulseOverdueTotal, pulseProjectStatuses, pulseOpenTasksWithAssignees, pulseProjectsWithTasks, pulseCompletions] =
    await Promise.all([
      prisma.task.count({
        where: { project: { ...statsProjectFilter, status: { not: "COMPLETED" } }, completedAt: null, dueDate: { lt: now } },
      }),
      prisma.project.groupBy({ by: ["status"], where: statsProjectFilter, _count: { id: true } }),
      prisma.task.findMany({
        where: { project: { ...statsProjectFilter, status: { not: "COMPLETED" } }, completedAt: null },
        select: { assignees: { select: { id: true, name: true, image: true, isActive: true } } },
      }),
      prisma.project.findMany({
        where: { ...statsProjectFilter, status: { not: "COMPLETED" } },
        select: {
          id: true,
          name: true,
          owner: { select: { name: true, image: true } },
          tasks: { select: { priority: true, dueDate: true, completedAt: true } },
        },
      }),
      prisma.task.findMany({
        where: { project: statsProjectFilter, completedAt: { gte: oneYearAgo } },
        select: { completedAt: true },
      }),
    ]);

  const assigneeMap = new Map<string, { name: string | null; image: string | null; count: number; isDeactivated: boolean }>();
  for (const task of pulseOpenTasksWithAssignees) {
    for (const a of task.assignees) {
      const entry = assigneeMap.get(a.id);
      if (entry) entry.count++;
      else assigneeMap.set(a.id, { name: a.name, image: a.image, count: 1, isDeactivated: !a.isActive });
    }
  }
  const workload = Array.from(assigneeMap.entries())
    .map(([id, v]) => ({ id, name: v.name ?? "Unknown", image: v.image, count: v.count, isDeactivated: v.isDeactivated }))
    .sort((a, b) => b.count - a.count);
  const pipeline = pulseProjectStatuses.map((g: { status: string; _count: { id: number } }) => ({
    status: g.status,
    count: g._count.id,
  }));
  const projectMetrics = pulseProjectsWithTasks.map(
    (p: {
      id: string;
      name: string;
      owner: { name: string | null; image: string | null };
      tasks: { priority: string; dueDate: Date | null; completedAt: Date | null }[];
    }) => ({
      id: p.id,
      name: p.name,
      ownerName: p.owner.name,
      ownerImage: p.owner.image,
      totalTasks: p.tasks.length,
      overdueCount: p.tasks.filter((t) => t.dueDate && t.dueDate < now && !t.completedAt).length,
      urgentCount: p.tasks.filter((t) => (t.priority === "URGENT" || t.priority === "HIGH") && !t.completedAt).length,
    }),
  );
  type M = (typeof projectMetrics)[number];
  const top = (key: "overdueCount" | "urgentCount"): ProjectAttentionRow[] =>
    projectMetrics
      .filter((p: M) => p[key] > 0)
      .sort((a: M, b: M) => b[key] - a[key])
      .slice(0, 5)
      .map((p: M) => ({
        id: p.id,
        name: p.name,
        ownerName: p.ownerName,
        ownerImage: p.ownerImage,
        count: p[key],
        totalTasks: p.totalTasks,
      }));

  const dailyMap = new Map<string, number>();
  const weeklyMap = new Map<string, number>();
  const monthlyMap = new Map<string, number>();
  for (const t of pulseCompletions as { completedAt: Date | null }[]) {
    if (!t.completedAt) continue;
    const dKey = startOfDay(t.completedAt).toISOString();
    const wKey = startOfWeek(t.completedAt, { weekStartsOn: 1 }).toISOString();
    const mKey = startOfMonth(t.completedAt).toISOString();
    dailyMap.set(dKey, (dailyMap.get(dKey) ?? 0) + 1);
    weeklyMap.set(wKey, (weeklyMap.get(wKey) ?? 0) + 1);
    monthlyMap.set(mKey, (monthlyMap.get(mKey) ?? 0) + 1);
  }
  const daily: { date: string; count: number }[] = [];
  for (let i = 29; i >= 0; i--) {
    const date = startOfDay(subDays(now, i)).toISOString();
    daily.push({ date, count: dailyMap.get(date) ?? 0 });
  }
  const weekly: { date: string; count: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const date = startOfWeek(subWeeks(now, i), { weekStartsOn: 1 }).toISOString();
    weekly.push({ date, count: weeklyMap.get(date) ?? 0 });
  }
  const monthly: { date: string; count: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const date = startOfMonth(subMonths(now, i)).toISOString();
    monthly.push({ date, count: monthlyMap.get(date) ?? 0 });
  }
  return {
    totalOverdue: pulseOverdueTotal,
    topOverdue: top("overdueCount"),
    topUrgent: top("urgentCount"),
    workload,
    pipeline,
    throughput: { daily, weekly, monthly },
  };
}

run("getPulse", () => {
  const tag = `A5_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let pool: Pool;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let counter: any;
  const now = new Date();
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);

  async function agency(name: string) {
    await pool.query(
      `INSERT INTO "Agency" (id, name, "brandName", kind, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', now())`,
      [id(name)],
    );
  }
  async function project(agencyName: string, name: string, status: string, owner: string) {
    const pid = id(name);
    await pool.query(
      `INSERT INTO "Project" (id, name, "ownerId", "agencyId", status, "updatedAt") VALUES ($1, $1, $2, $3, $4::"ProjectStatus", now())`,
      [pid, owner, id(agencyName), status],
    );
    await pool.query(`INSERT INTO "Subproject" (id, name, "projectId", "updatedAt") VALUES ($1, $1, $2, now())`, [id(`${name}_sp`), pid]);
    for (const [suffix, pos, isDone] of [["todo", 0, false], ["done", 1, true]] as const) {
      await pool.query(
        `INSERT INTO "Column" (id, name, position, "projectId", "subprojectId", "isDone") VALUES ($1, $1, $2, $3, $4, $5)`,
        [id(`${name}_${suffix}`), pos, pid, id(`${name}_sp`), isDone],
      );
    }
    return name;
  }
  async function task(
    p: string,
    name: string,
    o: { done?: Date; due?: Date; priority?: string; assignees?: string[] } = {},
  ) {
    const tid = id(name);
    await pool.query(
      `INSERT INTO "Task" (id, title, position, priority, "dueDate", "completedAt", "columnId", "projectId", "subprojectId", "creatorId", "updatedAt")
       VALUES ($1, $1, 0, $2::"Priority", $3, $4, $5, $6, $7, $8, now())`,
      [tid, o.priority ?? "MEDIUM", o.due ?? null, o.done ?? null, id(`${p}_${o.done ? "done" : "todo"}`), id(p), id(`${p}_sp`), owner1],
    );
    for (const a of o.assignees ?? []) {
      await pool.query(`INSERT INTO "_TaskAssignees" ("A", "B") VALUES ($1, $2)`, [tid, a]);
    }
  }

  let owner1: string;
  let owner2: string;

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.OUTBOUND_MODE = "off";
    delete process.env.MAGNET_DATABASE_URL;
    pool = new Pool({ connectionString: URL_, max: 4 });
    counter = (jest.requireMock("@/lib/prisma") as { __counter: unknown }).__counter;
    owner1 = id("owner1");
    owner2 = id("owner2");
    await pool.query(`INSERT INTO "User" (id, email, name, "updatedAt") VALUES ($1, $2, 'Owner One', now())`, [owner1, `${owner1}@example.invalid`]);
    await pool.query(
      `INSERT INTO "User" (id, email, name, "isActive", "updatedAt") VALUES ($1, $2, 'Owner Two', false, now())`,
      [owner2, `${owner2}@example.invalid`],
    );
    await agency("main");
    await agency("other");

    // Main agency: three active projects and one completed one.
    const p1 = await project("main", "p1", "IN_PROGRESS", owner1);
    const p2 = await project("main", "p2", "ONBOARDING", owner2);
    const p3 = await project("main", "p3", "IN_REVIEW", owner1);
    const p4 = await project("main", "p4", "COMPLETED", owner1);
    for (let i = 0; i < 3; i++) await task(p1, `p1_od${i}`, { due: ago(3 + i), priority: "LOW", assignees: [owner1] });
    await task(p1, "p1_u", { due: ago(-5), priority: "URGENT", assignees: [owner1, owner2] });
    await task(p2, "p2_od", { due: ago(1), assignees: [owner2] });
    await task(p2, "p2_h", { priority: "HIGH", assignees: [owner2] });
    await task(p2, "p2_u", { priority: "URGENT" });
    await task(p3, "p3_h", { due: ago(-1), priority: "HIGH", assignees: [owner1] });
    await task(p3, "p3_h2", { due: ago(2), priority: "HIGH", assignees: [owner1] });
    // Completions (in done columns). One past 12 months, one in the completed project.
    // completedAt is the truth here; the old page used the same column, so they agree.
    for (const [n, days] of [["c1", 1], ["c2", 2], ["c3", 2], ["c4", 9], ["c5", 40], ["c6", 100], ["c7", 400]] as const) {
      await task(p1, n, { done: ago(days), due: ago(days + 1) });
    }
    await task(p4, "c8", { done: ago(5) });
    await task(p4, "c9_open_in_completed", { due: ago(10), priority: "URGENT" });

    // Another agency: must not leak into the main agency's numbers.
    const q1 = await project("other", "q1", "IN_PROGRESS", owner1);
    for (let i = 0; i < 6; i++) await task(q1, `q1_od${i}`, { due: ago(2), priority: "URGENT", assignees: [owner1] });
    await task(q1, "q1_done", { done: ago(1) });
  });

  afterAll(async () => {
    if (pool) {
      await pool.query(`DELETE FROM "Project" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "User" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.end();
    }
    if (counter) await counter.close();
  });

  // The old order was unspecified for equal counts (unordered findMany), so compare
  // the lists sorted by (count desc, id); the pipeline sorted by status.
  const byCountThenId = (a: ProjectAttentionRow, b: ProjectAttentionRow) => b.count - a.count || a.id.localeCompare(b.id);
  const sortPipeline = (d: CompanyPulseData) => ({
    ...d,
    topOverdue: [...d.topOverdue].sort(byCountThenId),
    topUrgent: [...d.topUrgent].sort(byCountThenId),
    pipeline: [...d.pipeline].sort((a, b) => a.status.localeCompare(b.status)),
  });

  it("equals the old page computation on a fixture", async () => {
    const { getPulse } = await import("@/lib/dashboard/pulse");
    const expected = await oldPulse(counter.prisma, id("main"), now);
    const actual = await getPulse(id("main"), now);
    expect(actual.totalOverdue).toBe(5); // p1 x3, p2 x1, p3 x1 (the completed project is excluded)
    expect(actual.topOverdue.map((r) => r.count)).toEqual([3, 1, 1]);
    expect(sortPipeline(actual)).toEqual(sortPipeline(expected));
    // The dated JSON shape the page hands to the client is identical too.
    expect(JSON.parse(JSON.stringify(actual.throughput))).toEqual(JSON.parse(JSON.stringify(expected.throughput)));
  });

  it("scopes by agency: the other agency's tasks never show up", async () => {
    const { getPulse } = await import("@/lib/dashboard/pulse");
    const a = await getPulse(id("main"), now);
    const b = await getPulse(id("other"), now);
    expect(a.topUrgent.every((r) => !r.id.endsWith("q1"))).toBe(true);
    expect(b.totalOverdue).toBe(6);
    expect(b.topOverdue.map((r) => r.id)).toEqual([id("q1")]);
  });

  it("builds the 12-month trend from GROUP BY date_trunc('week', completedAt), zero-filled", async () => {
    const { getPulse } = await import("@/lib/dashboard/pulse");
    counter.reset();
    const d = await getPulse(id("main"), now);
    expect(counter.statements().some((s: string) => /date_trunc\('week',\s*ts\)|date_trunc\('week'/.test(s))).toBe(true);
    expect(d.throughput.weekly).toHaveLength(12);
    expect(d.throughput.monthly).toHaveLength(12);
    expect(d.throughput.daily).toHaveLength(30);
    const total = d.throughput.monthly.reduce((s, b) => s + b.count, 0);
    expect(total).toBeGreaterThan(0);
    expect(d.throughput.weekly.some((b) => b.count === 0)).toBe(true);
    // Daily window is 30 days: c1-c4 and c8 count; c5 (40d), c6 (100d) and c7 (400d) do not.
    expect(d.throughput.daily.reduce((s, b) => s + b.count, 0)).toBe(5); // c1-c4 + c8 (c5 is 40d old, outside the 30-day window)
  });

  it("uses at most 8 queries, the same number for 2x3 and 20x10 tasks (so 500x100 is no more)", async () => {
    const { getPulse } = await import("@/lib/dashboard/pulse");
    await agency("small");
    await agency("large");
    async function seed(agencyName: string, projects: number, tasksPer: number) {
      await pool.query(
        `INSERT INTO "Project" (id, name, "ownerId", "agencyId", "updatedAt")
         SELECT $1 || '_p' || g, 'p', $2, $3, now() FROM generate_series(1, $4) g`,
        [id(agencyName), owner1, id(agencyName), projects],
      );
      await pool.query(
        `INSERT INTO "Subproject" (id, name, "projectId", "updatedAt")
         SELECT $1 || '_p' || g || '_sp', 'sp', $1 || '_p' || g, now() FROM generate_series(1, $2) g`,
        [id(agencyName), projects],
      );
      await pool.query(
        `INSERT INTO "Column" (id, name, position, "projectId", "subprojectId")
         SELECT $1 || '_p' || g || '_c', 'c', 0, $1 || '_p' || g, $1 || '_p' || g || '_sp' FROM generate_series(1, $2) g`,
        [id(agencyName), projects],
      );
      await pool.query(
        `INSERT INTO "Task" (id, title, position, priority, "dueDate", "columnId", "projectId", "subprojectId", "creatorId", "updatedAt")
         SELECT $1 || '_p' || p || '_t' || t, 't', 0, 'HIGH', now() - interval '1 day', $1 || '_p' || p || '_c',
                $1 || '_p' || p, $1 || '_p' || p || '_sp', $2, now()
         FROM generate_series(1, $3) p, generate_series(1, $4) t`,
        [id(agencyName), owner1, projects, tasksPer],
      );
    }
    await seed("small", 2, 3);
    await seed("large", 20, 10);

    counter.reset();
    const small = await getPulse(id("small"), now);
    const smallCount = counter.count();
    counter.reset();
    const large = await getPulse(id("large"), now);
    const largeCount = counter.count();

    expect(small.totalOverdue).toBe(6);
    expect(large.totalOverdue).toBe(200);
    expect(large.topOverdue).toHaveLength(5);
    expect(largeCount).toBe(smallCount);
    expect(largeCount).toBeLessThanOrEqual(8);
  });
});
