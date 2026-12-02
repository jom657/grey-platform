// Task.completedAt is maintained by Postgres triggers (trg_task_completed_at on Task,
// trg_column_is_done on Column), so every write path gets it. Runs against a real
// platform_* database only when TENANT_TEST_DATABASE_URL is set (npm run test:completion).
// Creates its own uniquely-prefixed fixtures and removes them afterwards.
import { Pool } from "pg";
import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(90_000); // copyProject loads the whole actions module graph

jest.mock("next/cache", () => ({ revalidatePath: jest.fn(), revalidateTag: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: process.env.A3_COPY_USER } })) }));

run("task completion maintained by the database", () => {
  const tag = `A3_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let pool: Pool;
  let ownerId: string;
  const agency = id("agency");
  const project = id("project");
  const sub = id("sub");
  const todo = id("todo");
  const done = id("done");
  const done2 = id("done2");

  const completedAt = async (taskId: string): Promise<Date | null> =>
    (await pool.query(`SELECT "completedAt" FROM "Task" WHERE id = $1`, [taskId])).rows[0].completedAt;

  async function newTask(name: string, columnId: string, extra = ""): Promise<string> {
    const tid = id(name);
    await pool.query(
      `INSERT INTO "Task" (id, title, position, "columnId", "projectId", "subprojectId", "creatorId", "updatedAt")
       VALUES ($1, $1, 0, $2, $3, $4, $5, now())`,
      [tid, columnId, project, sub, ownerId],
    );
    void extra;
    return tid;
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.OUTBOUND_MODE = "off";
    delete process.env.MAGNET_DATABASE_URL;
    pool = new Pool({ connectionString: URL_, max: 4 });
    ownerId = (await pool.query(`SELECT id FROM "User" WHERE role = 'ADMIN' ORDER BY "createdAt" LIMIT 1`)).rows[0].id;
    await pool.query(
      `INSERT INTO "Agency" (id, name, "brandName", kind, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', now())`,
      [agency],
    );
    await pool.query(
      `INSERT INTO "Project" (id, name, "ownerId", "agencyId", "updatedAt") VALUES ($1, $1, $2, $3, now())`,
      [project, ownerId, agency],
    );
    await pool.query(`INSERT INTO "Subproject" (id, name, "projectId", "updatedAt") VALUES ($1, $1, $2, now())`, [sub, project]);
    for (const [cid, pos, isDone] of [[todo, 0, false], [done, 1, true], [done2, 2, true]] as const) {
      await pool.query(
        `INSERT INTO "Column" (id, name, position, "projectId", "subprojectId", "isDone") VALUES ($1, $1, $2, $3, $4, $5)`,
        [cid, pos, project, sub, isDone],
      );
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.query(`DELETE FROM "Project" WHERE id LIKE $1 OR "agencyId" = $2`, [`${tag}%`, agency]);
      await pool.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.end();
    }
  });

  it("inserting into a done column sets completedAt; into an open column leaves it null", async () => {
    const d = await newTask("ins_done", done);
    const o = await newTask("ins_open", todo);
    expect(await completedAt(d)).toBeInstanceOf(Date);
    expect(await completedAt(o)).toBeNull();
  });

  it("moving into a done column (raw SQL) sets it, moving out clears it", async () => {
    const t = await newTask("move", todo);
    await pool.query(`UPDATE "Task" SET "columnId" = $1 WHERE id = $2`, [done, t]);
    expect(await completedAt(t)).toBeInstanceOf(Date);
    await pool.query(`UPDATE "Task" SET "columnId" = $1 WHERE id = $2`, [todo, t]);
    expect(await completedAt(t)).toBeNull();
  });

  it("a bulk move sets completedAt for every row", async () => {
    const a = await newTask("bulk_a", todo);
    const b = await newTask("bulk_b", todo);
    await pool.query(`UPDATE "Task" SET "columnId" = $1 WHERE id = ANY($2)`, [done, [a, b]]);
    expect(await completedAt(a)).toBeInstanceOf(Date);
    expect(await completedAt(b)).toBeInstanceOf(Date);
    await pool.query(`UPDATE "Task" SET "columnId" = $1 WHERE id = ANY($2)`, [todo, [a, b]]);
    expect(await completedAt(a)).toBeNull();
    expect(await completedAt(b)).toBeNull();
  });

  it("moving between two done columns keeps the original completedAt", async () => {
    const t = await newTask("between", todo);
    await pool.query(`UPDATE "Task" SET "columnId" = $1 WHERE id = $2`, [done, t]);
    const first = await completedAt(t);
    await new Promise((r) => setTimeout(r, 30));
    await pool.query(`UPDATE "Task" SET "columnId" = $1 WHERE id = $2`, [done2, t]);
    expect((await completedAt(t))?.getTime()).toBe(first?.getTime());
  });

  it("works through Prisma too", async () => {
    process.env.DATABASE_URL = URL_;
    const prisma = (await import("@/lib/prisma")).default;
    try {
      const t = await newTask("prisma", todo);
      await prisma.task.update({ where: { id: t }, data: { columnId: done } });
      expect(await completedAt(t)).toBeInstanceOf(Date);
      await prisma.task.updateMany({ where: { id: t }, data: { columnId: todo } });
      expect(await completedAt(t)).toBeNull();
    } finally {
      await prisma.$disconnect();
    }
  });

  it("copyProject keeps a done task's original completedAt", async () => {
    process.env.DATABASE_URL = URL_;
    process.env.A3_COPY_USER = ownerId;
    const prisma = (await import("@/lib/prisma")).default;
    try {
      const t = await newTask("copy_src", done);
      const original = new Date("2026-03-04T05:06:07.000Z");
      await prisma.task.update({ where: { id: t }, data: { completedAt: original } });
      expect((await completedAt(t))?.toISOString()).toBe(original.toISOString());
      const { copyProject } = await import("@/actions/projects");
      expect(await copyProject(project)).toEqual({ success: true });
      const copies = await pool.query(
        `SELECT t."completedAt", t.title FROM "Task" t JOIN "Project" p ON p.id = t."projectId"
         WHERE p.name = $1 AND t.title = $2`,
        [`${project} (Copy)`, t],
      );
      expect(copies.rows).toHaveLength(1);
      expect(copies.rows[0].completedAt.toISOString()).toBe(original.toISOString());
    } finally {
      await pool.query(`DELETE FROM "Project" WHERE name = $1`, [`${project} (Copy)`]);
      await prisma.$disconnect();
    }
  });

  it("toggling Column.isDone updates its tasks, and only when the value changes", async () => {
    const col = id("toggle");
    await pool.query(
      `INSERT INTO "Column" (id, name, position, "projectId", "subprojectId") VALUES ($1, $1, 5, $2, $3)`,
      [col, project, sub],
    );
    const a = await newTask("tog_a", col);
    const b = await newTask("tog_b", col);
    expect(await completedAt(a)).toBeNull();
    await pool.query(`UPDATE "Column" SET "isDone" = true WHERE id = $1`, [col]);
    const ca = await completedAt(a);
    expect(ca).toBeInstanceOf(Date);
    expect(await completedAt(b)).toBeInstanceOf(Date);
    // Same value again: no change to timestamps.
    await new Promise((r) => setTimeout(r, 30));
    await pool.query(`UPDATE "Column" SET "isDone" = true WHERE id = $1`, [col]);
    expect((await completedAt(a))?.getTime()).toBe(ca?.getTime());
    await pool.query(`UPDATE "Column" SET "isDone" = false WHERE id = $1`, [col]);
    expect(await completedAt(a)).toBeNull();
    expect(await completedAt(b)).toBeNull();
  });
});

describe("no name-based done checks remain", () => {
  const SRC = path.join(process.cwd(), "src");
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === "generated" || e.name === "__tests__" ? [] : walk(p);
      return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
    });

  it("no source file matches /column\\.name.*(done|completed)/i, or a done-name word list", () => {
    const offenders: string[] = [];
    for (const f of walk(SRC)) {
      const text = fs.readFileSync(f, "utf8");
      text.split(/\r?\n/).forEach((line, i) => {
        if (
          /column\.name.*(done|completed)/i.test(line) ||
          /DONE_NAMES|isDoneColumnName|isDoneColumn\b/.test(line) ||
          /name:\s*\{\s*(not)?[iI]n:\s*\[\s*"(Done|Completed)"/.test(line)
        ) {
          offenders.push(`${path.relative(SRC, f)}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
