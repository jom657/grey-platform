// Overdue notices and reminders come from one set-based job. Runs against a real
// platform_* database only when TENANT_TEST_DATABASE_URL is set (npm run test:notifications).
// Creates its own uniquely-prefixed fixtures and removes them afterwards.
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

jest.mock("@/lib/prisma", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createCountingPrisma } = require("@/lib/__tests__/helpers/query-counter");
  const c = createCountingPrisma(process.env.TENANT_TEST_DATABASE_URL);
  return { __esModule: true, default: c.prisma, prisma: c.prisma, __counter: c };
});

run("overdue + reminders job", () => {
  const tag = `A4_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let pool: Pool;
  let ownerId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after env is set
  let counter: any;
  let runOverdueJob: (now: Date, scope?: { projectIds: string[] }) => Promise<{ created: number; reminders: number }>;
  // Every run is scoped to this test's own projects so the simulated clock never touches other data.
  let runJob: (now: Date) => Promise<{ created: number; reminders: number }>;

  const agency = id("agency");
  const project = id("project");
  const doneProject = id("doneproject");
  const canceledProject = id("canceledproject");
  const sub = id("sub");
  const col = id("col");
  const doneCol = id("donecol");
  const T0 = new Date("2030-01-10T12:00:00.000Z");
  const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);

  const userA = id("userA");
  const userB = id("userB");
  const agencyUser = id("agencyuser");
  const optedOut = id("optedout");

  async function mkUser(uid: string, role = "MEMBER") {
    await pool.query(
      `INSERT INTO "User" (id, email, role, "updatedAt") VALUES ($1, $2, $3::"Role", now())`,
      [uid, `${uid}@example.invalid`, role],
    );
  }

  async function mkTask(
    name: string,
    opts: { due: Date | null; assignees?: string[]; creator?: string; projectId?: string; column?: string },
  ) {
    const tid = id(name);
    await pool.query(
      `INSERT INTO "Task" (id, title, position, "columnId", "projectId", "subprojectId", "creatorId", "dueDate", "updatedAt")
       VALUES ($1, $1, 0, $2, $3, $4, $5, $6, now())`,
      [tid, opts.column ?? col, opts.projectId ?? project, sub, opts.creator ?? ownerId, opts.due],
    );
    for (const a of opts.assignees ?? []) {
      await pool.query(`INSERT INTO "_TaskAssignees" ("A", "B") VALUES ($1, $2)`, [tid, a]);
    }
    return tid;
  }

  const overdueRows = async (taskId: string, userId?: string) =>
    (
      await pool.query(
        `SELECT "userId", "dueDate", title, message FROM "Notification"
         WHERE type = 'OVERDUE' AND "taskId" = $1 AND ($2::text IS NULL OR "userId" = $2)`,
        [taskId, userId ?? null],
      )
    ).rows;

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.OUTBOUND_MODE = "off";
    delete process.env.MAGNET_DATABASE_URL;
    process.env.DATABASE_URL = URL_;
    pool = new Pool({ connectionString: URL_, max: 4 });
    ownerId = (await pool.query(`SELECT id FROM "User" WHERE role = 'ADMIN' ORDER BY "createdAt" LIMIT 1`)).rows[0].id;
    counter = (jest.requireMock("@/lib/prisma") as { __counter: unknown }).__counter;
    ({ runOverdueJob } = await import("@/lib/notifications/overdue-job"));
    runJob = (now) => runOverdueJob(now, { projectIds: [project, doneProject, canceledProject] });

    await pool.query(
      `INSERT INTO "Agency" (id, name, "brandName", kind, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', now())`,
      [agency],
    );
    for (const [pid, status] of [
      [project, "IN_PROGRESS"],
      [doneProject, "COMPLETED"],
      [canceledProject, "CANCELED"],
    ] as const) {
      await pool.query(
        `INSERT INTO "Project" (id, name, "ownerId", "agencyId", status, "updatedAt") VALUES ($1, $1, $2, $3, $4::"ProjectStatus", now())`,
        [pid, ownerId, agency, status],
      );
    }
    await pool.query(`INSERT INTO "Subproject" (id, name, "projectId", "updatedAt") VALUES ($1, $1, $2, now())`, [sub, project]);
    await pool.query(
      `INSERT INTO "Column" (id, name, position, "projectId", "subprojectId", "isDone") VALUES ($1, $1, 0, $2, $3, false)`,
      [col, project, sub],
    );
    await pool.query(
      `INSERT INTO "Column" (id, name, position, "projectId", "subprojectId", "isDone") VALUES ($1, $1, 1, $2, $3, true)`,
      [doneCol, project, sub],
    );
    for (const u of [userA, userB, optedOut]) await mkUser(u);
    await mkUser(agencyUser, "AGENCY");
    await pool.query(
      `INSERT INTO "UserNotificationPreference" (id, "userId", "enableOverdueReminders", "updatedAt") VALUES ($1, $2, false, now())`,
      [id("pref"), optedOut],
    );
  });

  afterAll(async () => {
    if (pool) {
      await pool.query(`DELETE FROM "Project" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "User" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.end();
    }
    if (counter) await counter.close();
  });

  it("five daily runs give one OVERDUE per (user, task, dueDate); a new past due date gives one more", async () => {
    const due = day(-3);
    const t = await mkTask("daily", { due, assignees: [userA] });
    for (let i = 0; i < 5; i++) await runJob(day(i));
    const rows = await overdueRows(t, userA);
    expect(rows).toHaveLength(1);
    expect(rows[0].dueDate.getTime()).toBe(due.getTime());
    expect(rows[0].title).toBe("Task Overdue");
    expect(rows[0].message).toBe(`"${t}" is overdue`);

    // Rescheduled to another past date: exactly one more notice, then no more.
    await pool.query(`UPDATE "Task" SET "dueDate" = $1 WHERE id = $2`, [day(-1), t]);
    await runJob(day(6));
    await runJob(day(7));
    expect(await overdueRows(t, userA)).toHaveLength(2);
  });

  it("notifies assignees and the creator, not agency users or users who opted out; skips tasks not yet due", async () => {
    const t = await mkTask("who", { due: day(-2), assignees: [userA, optedOut, agencyUser], creator: userB });
    const future = await mkTask("future", { due: day(30), assignees: [userA] });
    const noDue = await mkTask("nodue", { due: null, assignees: [userA] });
    await runJob(T0);
    expect((await overdueRows(t)).map((r) => r.userId).sort()).toEqual([userA, userB].sort());
    expect(await overdueRows(future)).toHaveLength(0);
    expect(await overdueRows(noDue)).toHaveLength(0);
  });

  it("completed tasks and tasks in completed or canceled projects get nothing", async () => {
    const completed = await mkTask("completed", { due: day(-2), assignees: [userA], column: doneCol });
    const inDone = await mkTask("indone", { due: day(-2), assignees: [userA], projectId: doneProject });
    const inCanceled = await mkTask("incanceled", { due: day(-2), assignees: [userA], projectId: canceledProject });
    await runJob(T0);
    expect(await overdueRows(completed)).toHaveLength(0);
    expect(await overdueRows(inDone)).toHaveLength(0);
    expect(await overdueRows(inCanceled)).toHaveLength(0);
  });

  it("fires due reminders once: DUE_SOON notice with the old text, reminder FIRED, recurring one re-armed, completed tasks skipped", async () => {
    const t = await mkTask("rem", { due: day(1), assignees: [userA] });
    const tDone = await mkTask("remdone", { due: day(1), assignees: [userA], column: doneCol });
    const trig = new Date(T0.getTime() - 60_000);
    await pool.query(
      `INSERT INTO "Reminder" (id, "taskId", "userId", type, "triggerAt", "isRecurring", "recurPattern")
       VALUES ($1, $2, $3, 'BEFORE_1_DAY', $4, true, 'daily'),
              ($5, $6, $3, 'BEFORE_1_HOUR', $4, false, NULL),
              ($7, $2, $3, 'BEFORE_1_WEEK', $8, false, NULL)`,
      [id("r1"), t, userA, trig, id("r2"), tDone, id("r3"), new Date(T0.getTime() + 3600_000)],
    );
    const first = await runJob(T0);
    expect(first.reminders).toBe(1);
    const n = (
      await pool.query(`SELECT title, message FROM "Notification" WHERE type = 'DUE_SOON' AND "taskId" = $1 AND "userId" = $2`, [t, userA])
    ).rows;
    expect(n).toEqual([{ title: "Task Due Soon", message: `"${t}" is due tomorrow` }]);
    expect((await pool.query(`SELECT 1 FROM "Notification" WHERE type = 'DUE_SOON' AND "taskId" = $1`, [tDone])).rowCount).toBe(0);
    const rs = (
      await pool.query(`SELECT id, status, type, "triggerAt" FROM "Reminder" WHERE "taskId" = ANY($1)`, [[t, tDone]])
    ).rows;
    expect(rs.find((r) => r.id === id("r1")).status).toBe("FIRED");
    expect(rs.find((r) => r.id === id("r2")).status).toBe("FIRED");
    expect(rs.find((r) => r.id === id("r3")).status).toBe("PENDING"); // not yet due
    const next = rs.find((r) => r.type === "RECURRING");
    expect(next.status).toBe("PENDING");
    expect(next.triggerAt.getTime()).toBe(trig.getTime() + 86_400_000);
    // Running again fires nothing twice.
    expect((await runJob(T0)).reminders).toBe(0);
  });

  it("stays within 5 queries however many tasks are overdue", async () => {
    for (const n of [3, 60]) {
      for (let i = 0; i < n; i++) await mkTask(`bulk${n}_${i}`, { due: day(-5), assignees: [userA, userB] });
      counter.reset();
      const r = await runJob(T0);
      expect(r.created).toBeGreaterThanOrEqual(n * 2);
      expect(counter.count()).toBeLessThanOrEqual(5);
    }
    // A quiet run (nothing to do) is also within budget.
    counter.reset();
    expect((await runJob(T0)).created).toBe(0);
    expect(counter.count()).toBeLessThanOrEqual(5);
  });
});
