// A6: My Tasks and the Projects list are keyset-paginated and constant-query.
// Runs against a real platform_* database only when TENANT_TEST_DATABASE_URL is set
// (npm run test:lists). Fixtures are uniquely prefixed and removed afterwards. Nothing
// here inserts at scale: the query count is shown constant across fixture sizes, and
// the budget (<= 4 / <= 5) is asserted at both.
import { Pool } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(120_000);

jest.mock("@/lib/prisma", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createCountingPrisma } = require("@/lib/__tests__/helpers/query-counter");
  const c = createCountingPrisma(process.env.TENANT_TEST_DATABASE_URL);
  return { __esModule: true, default: c.prisma, prisma: c.prisma, __counter: c };
});

run("bounded lists", () => {
  const tag = `A6_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let pool: Pool;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let counter: any;
  const u1 = id("u1");
  const u2 = id("u2");
  const D = (day: number) => new Date(Date.UTC(2030, 0, day));

  async function agency(name: string) {
    await pool.query(
      `INSERT INTO "Agency" (id, name, "brandName", kind, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', now())`,
      [id(name)],
    );
  }
  async function project(agencyName: string, name: string, status = "IN_PROGRESS", displayName = name) {
    const pid = id(name);
    await pool.query(
      `INSERT INTO "Project" (id, name, "ownerId", "agencyId", status, "updatedAt") VALUES ($1, $2, $3, $4, $5::"ProjectStatus", now())`,
      [pid, displayName, u1, id(agencyName), status],
    );
    await pool.query(`INSERT INTO "Subproject" (id, name, "projectId", "updatedAt") VALUES ($1, $1, $2, now())`, [id(`${name}_sp`), pid]);
    for (const [suffix, pos, isDone] of [["todo", 0, false], ["done", 1, true]] as const) {
      await pool.query(
        `INSERT INTO "Column" (id, name, position, "projectId", "subprojectId", "isDone") VALUES ($1, $2, $3, $4, $5, $6)`,
        [id(`${name}_${suffix}`), suffix === "done" ? "Shipped" : "Backlog", pos, pid, id(`${name}_sp`), isDone],
      );
    }
    return name;
  }
  async function task(p: string, name: string, o: { due?: Date | null; done?: boolean; assignees?: string[] } = {}) {
    const tid = id(name);
    await pool.query(
      `INSERT INTO "Task" (id, title, position, priority, "dueDate", "columnId", "projectId", "subprojectId", "creatorId", "updatedAt")
       VALUES ($1, $1, 0, 'MEDIUM', $2, $3, $4, $5, $6, now())`,
      [tid, o.due ?? null, id(`${p}_${o.done ? "done" : "todo"}`), id(p), id(`${p}_sp`), u1],
    );
    for (const a of o.assignees ?? [u1]) {
      await pool.query(`INSERT INTO "_TaskAssignees" ("A", "B") VALUES ($1, $2)`, [tid, a]);
    }
    return tid;
  }
  async function subtask(t: string, name: string, assignee: string | null) {
    await pool.query(
      `INSERT INTO "Subtask" (id, title, position, "taskId", "assigneeId") VALUES ($1, $1, 0, $2, $3)`,
      [id(name), id(t), assignee],
    );
  }

  const myTasks = async (o: Record<string, unknown> = {}) => {
    const { queryMyTasks } = await import("@/lib/tasks/my-tasks");
    return queryMyTasks({ userId: u1, isAdminOrManager: false, agencyScope: null, ...o } as never);
  };
  const ids = (r: { items: { id: string }[] }) => r.items.map((t) => t.id.replace(`${tag}_`, ""));

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.OUTBOUND_MODE = "off";
    delete process.env.MAGNET_DATABASE_URL;
    pool = new Pool({ connectionString: URL_, max: 4 });
    counter = (jest.requireMock("@/lib/prisma") as { __counter: unknown }).__counter;
    for (const u of [u1, u2]) {
      await pool.query(`INSERT INTO "User" (id, email, name, "updatedAt") VALUES ($1, $2, $1, now())`, [u, `${u}@example.invalid`]);
    }
    await agency("main");
    await agency("other");
    await project("main", "pm");
    await project("other", "po");
    await project("main", "pdone", "COMPLETED");
  });

  afterAll(async () => {
    if (pool) {
      await pool.query(`DELETE FROM "Project" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "Department" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "User" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.end();
    }
    if (counter) await counter.close();
  });

  describe("my tasks", () => {
    beforeAll(async () => {
      await task("pm", "d3", { due: D(3) });
      await task("pm", "d1", { due: D(1) });
      await task("pm", "tie_b", { due: D(2) });
      await task("pm", "tie_a", { due: D(2) });
      await task("pm", "tie_c", { due: D(2) });
      await task("pm", "n1");
      await task("pm", "n2");
      await task("pm", "n3");
      await task("pm", "finished", { due: D(1), done: true });
      await task("po", "other_agency", { due: D(1) });
      await task("pdone", "in_completed_project", { due: D(1) });
      await task("pm", "not_mine", { due: D(1), assignees: [u2] });
    });

    const ORDER = ["d1", "tie_a", "tie_b", "tie_c", "d3", "n1", "n2", "n3"];

    it("orders by due date then id, undated last, open tasks only, excluding completed projects", async () => {
      const r = await myTasks({ agencyScope: id("main") });
      expect(ids(r)).toEqual(ORDER);
      expect(r.nextCursor).toBeNull();
      expect(r.total).toBe(8);
    });

    it("pages across the dated/undated boundary without skipping or repeating (page size 3)", async () => {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 10; i++) {
        const r = await myTasks({ agencyScope: id("main"), cursor, pageSize: 3 });
        seen.push(...ids(r));
        if (!r.nextCursor) break;
        cursor = r.nextCursor;
      }
      expect(seen).toEqual(ORDER);
    });

    it("pages equal due dates stably (page size 1)", async () => {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 12; i++) {
        const r = await myTasks({ agencyScope: id("main"), cursor, pageSize: 1 });
        seen.push(...ids(r));
        if (!r.nextCursor) break;
        cursor = r.nextCursor;
      }
      expect(seen).toEqual(ORDER);
    });

    it("deleting the cursor row does not empty or break the next page", async () => {
      const first = await myTasks({ agencyScope: id("main"), pageSize: 3 });
      expect(ids(first)).toEqual(["d1", "tie_a", "tie_b"]);
      await pool.query(`DELETE FROM "Task" WHERE id = $1`, [id("tie_b")]);
      const next = await myTasks({ agencyScope: id("main"), cursor: first.nextCursor, pageSize: 3 });
      expect(ids(next)).toEqual(["tie_c", "d3", "n1"]);
      await task("pm", "tie_b", { due: D(2) });
    });

    it("a malformed cursor returns the first page", async () => {
      const r = await myTasks({ agencyScope: id("main"), cursor: "!!!garbage", pageSize: 3 });
      expect(ids(r)).toEqual(["d1", "tie_a", "tie_b"]);
    });

    it("includeCompleted adds finished tasks; scope narrows to the agency; All agencies spans them", async () => {
      expect(ids(await myTasks({ agencyScope: id("main"), includeCompleted: true }))).toContain("finished");
      const all = ids(await myTasks({ agencyScope: null }));
      expect(all).toContain("other_agency");
      expect(ids(await myTasks({ agencyScope: id("main") }))).not.toContain("other_agency");
    });

    it("applies the subtask visibility rules in SQL", async () => {
      await task("pm", "s_mine", { due: D(10), assignees: [u1, u2] });
      await subtask("s_mine", "sub_mine", u1);
      await subtask("s_mine", "sub_other", u2);
      await task("pm", "s_others", { due: D(10) });
      await subtask("s_others", "sub_o2", u2);
      await task("pm", "s_multi", { due: D(10), assignees: [u1, u2] });
      await subtask("s_multi", "sub_un", null);
      await task("pm", "s_single", { due: D(10) });
      await subtask("s_single", "sub_un2", null);
      const r = await myTasks({ agencyScope: id("main") });
      expect(ids(r)).toContain("s_mine");
      expect(ids(r)).not.toContain("s_others");
      expect(ids(r)).not.toContain("s_multi");
      expect(ids(r)).toContain("s_single");
      const mine = r.items.find((t: { id: string }) => t.id === id("s_mine"));
      expect(mine!.subtasks.map((s: { id: string }) => s.id)).toEqual([id("sub_mine")]);
      const admin = await myTasks({ agencyScope: id("main"), isAdminOrManager: true });
      expect(ids(admin)).toContain("s_multi");
    });

    it("runs in a constant number of queries (<= 4) and <= 50 items, however many tasks there are", async () => {
      counter.reset();
      const small = await myTasks({ agencyScope: id("main") });
      const smallCount = counter.count();
      for (let i = 0; i < 70; i++) await task("pm", `bulk${String(i).padStart(2, "0")}`, { due: D(20 + (i % 5)) });
      counter.reset();
      const big = await myTasks({ agencyScope: id("main") });
      const bigCount = counter.count();
      expect(small.items.length).toBeLessThanOrEqual(50);
      expect(big.items).toHaveLength(50);
      expect(big.nextCursor).not.toBeNull();
      expect(bigCount).toBe(smallCount);
      expect(bigCount).toBeLessThanOrEqual(4);
      expect(bigCount).toBe(3);
      expect(big.total).toBeGreaterThan(70);
    });
  });

  describe("projects list", () => {
    beforeAll(async () => {
      // Duplicate names exercise the (name, id) tiebreak.
      for (const [k, n] of [["pa1", "Alpha"], ["pa2", "Alpha"], ["pb", "Beta Roofing"], ["pc", "Gamma"], ["pd", "alpha roofing co"]] as const) {
        await project("main", k, "IN_PROGRESS", `${tag} ${n}`);
        await task(k, `${k}_t1`, { due: D(1) });
        await task(k, `${k}_t2`, { done: true });
      }
    });

    const list = async (o: Record<string, unknown> = {}) => {
      const { listProjectsPage } = await import("@/lib/projects/list-page");
      return listProjectsPage({ where: { agencyId: id("main"), name: { startsWith: tag } }, ...o } as never);
    };
    const names = (r: { items: { id: string }[] }) => r.items.map((p) => p.id.replace(`${tag}_`, ""));

    it("pages by (name, id) with no skips across duplicate names", async () => {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 10; i++) {
        const r = await list({ cursor, pageSize: 2 });
        seen.push(...names(r));
        if (!r.nextCursor) break;
        cursor = r.nextCursor;
      }
      expect(seen).toHaveLength(5);
      expect(new Set(seen).size).toBe(5);
      const all = await list();
      expect(names(all)).toEqual(seen);
      expect(all.total).toBe(5);
      expect(seen.indexOf("pa1")).toBeLessThan(seen.indexOf("pa2"));
    });

    it("returns per-column task counts from one groupBy", async () => {
      const r = await list({ q: "Gamma" });
      expect(r.items).toHaveLength(1);
      const p = r.items[0];
      const byName = Object.fromEntries(p.columns.map((c: { name: string; _count: { tasks: number } }) => [c.name, c._count.tasks]));
      expect(byName).toEqual({ Backlog: 1, Shipped: 1 });
      expect(p._count.tasks).toBe(2);
    });

    it("searches by name (case-insensitive, substring) and a malformed cursor gives the first page", async () => {
      expect(names(await list({ q: "roofing" })).sort()).toEqual(["pb", "pd"]);
      expect(names(await list({ q: "ROOFING", cursor: "@@" }))).toHaveLength(2);
    });

    it("filters server-side: matches beyond page 1 are still returned, and total counts matching rows", async () => {
      // Seven earlier-named projects fill page 1 (size 2); the matches sort after them.
      await project("main", "pz_review", "IN_REVIEW", `${tag} Zeta`);
      await project("main", "pz_onb", "ONBOARDING", `${tag} Zulu`);
      await pool.query(`INSERT INTO "Department" (id, name, "updatedAt") VALUES ($1, $1, now())`, [id("dept")]);
      await pool.query(`INSERT INTO "_ProjectDepartments" ("A", "B") VALUES ($1, $2)`, [id("dept"), id("pz_review")]);
      await pool.query(`INSERT INTO "_ProjectMembers" ("A", "B") VALUES ($1, $2)`, [id("pz_onb"), u2]);

      const byStatus = await list({ filters: { status: ["IN_REVIEW"] }, pageSize: 2 });
      expect(names(byStatus)).toEqual(["pz_review"]);
      expect(byStatus.total).toBe(1);
      expect(byStatus.nextCursor).toBeNull();

      const byMember = await list({ filters: { members: [u2] }, pageSize: 2 });
      expect(names(byMember)).toEqual(["pz_onb"]);
      expect(byMember.items[0].members.map((m: { id: string }) => m.id)).toEqual([u2]);

      expect(names(await list({ filters: { status: ["ONBOARDING"] }, pageSize: 2 }))).toEqual(["pz_onb"]);
      expect(names(await list({ filters: { kind: ["INTERNAL"] }, pageSize: 2 }))).toEqual([]);
      const both = await list({ filters: { status: ["IN_REVIEW", "ONBOARDING"] }, pageSize: 1 });
      expect(both.total).toBe(2);
      expect(both.nextCursor).not.toBeNull();
      const dept = await list({ filters: { departments: [id("dept")] } });
      expect(names(dept)).toEqual(["pz_review"]);
      // Unknown values are ignored, not an error.
      expect((await list({ filters: { status: ["NOPE"] } })).total).toBeGreaterThanOrEqual(7);

      counter.reset();
      await list({ filters: { status: ["IN_REVIEW"], members: [u2], kind: ["CLIENT"], departments: [id("dept")] } });
      expect(counter.count()).toBeLessThanOrEqual(5);
    });

    it("runs in <= 5 queries, constant as the list grows (trigram search included)", async () => {
      counter.reset();
      await list({ q: "roofing" });
      const smallCount = counter.count();
      for (let i = 0; i < 60; i++) await project("main", `pbulk${i}`, "IN_PROGRESS", `${tag} Bulk ${String(i).padStart(2, "0")} roofing`);
      counter.reset();
      const big = await list({ q: "roofing" });
      const bigCount = counter.count();
      expect(big.items).toHaveLength(50);
      expect(big.nextCursor).not.toBeNull();
      expect(bigCount).toBe(smallCount);
      expect(bigCount).toBeLessThanOrEqual(5);
      counter.reset();
      await list();
      expect(counter.count()).toBeLessThanOrEqual(5);
    });
  });
});
