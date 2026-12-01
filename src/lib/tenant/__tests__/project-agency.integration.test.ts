// Project.agencyId is kept equal to its client's agency by the database itself
// (composite FK Project(clientAccountId, agencyId) → ClientAccount(id, agencyId),
// ON UPDATE CASCADE ON DELETE RESTRICT). Runs against a real platform_* database
// only when TENANT_TEST_DATABASE_URL is set (npm run test:tenant); skipped otherwise.
// Builds its own throwaway agencies, clients and projects and removes them after.
import { Pool, type PoolClient } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;

const FK_VIOLATION = "23503";
const NOT_NULL_VIOLATION = "23502";

run("Project.agencyId enforced by the database", () => {
  const tag = `A2_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let pool: Pool;
  let ownerId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any;

  async function newClient(name: string, agencyId: string): Promise<string> {
    const cid = id(name);
    await pool.query(
      `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $2, $3, now())`,
      [cid, cid, agencyId],
    );
    return cid;
  }

  async function newProject(name: string, clientAccountId: string | null, agencyId: string | null, db: Pool | PoolClient = pool): Promise<string> {
    const pid = id(name);
    await db.query(
      `INSERT INTO "Project" (id, name, "ownerId", "clientAccountId", "agencyId", "updatedAt") VALUES ($1, $1, $2, $3, $4, now())`,
      [pid, ownerId, clientAccountId, agencyId],
    );
    return pid;
  }

  const agencyOf = async (projectId: string) =>
    (await pool.query(`SELECT "agencyId" FROM "Project" WHERE id = $1`, [projectId])).rows[0]?.agencyId;

  const A = id("agencyA");
  const B = id("agencyB");

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    pool = new Pool({ connectionString: URL_, max: 4 });
    ownerId = (await pool.query(`SELECT id FROM "User" WHERE role = 'ADMIN' ORDER BY "createdAt" LIMIT 1`)).rows[0].id;
    for (const a of [A, B]) {
      await pool.query(
        `INSERT INTO "Agency" (id, name, "brandName", kind, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', now())`,
        [a],
      );
    }
    prisma = (await import("@/lib/prisma")).default;
  });

  afterAll(async () => {
    if (pool) {
      await pool.query(`DELETE FROM "Project" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.end();
    }
    await prisma?.$disconnect?.();
  });

  it("moving a client cascades to its project in the same statement", async () => {
    const c = await newClient("move", A);
    const p = await newProject("move", c, A);
    const conn = await pool.connect();
    try {
      await conn.query("BEGIN");
      await conn.query(`UPDATE "ClientAccount" SET "agencyId" = $1 WHERE id = $2`, [B, c]);
      // Same transaction, right after the one UPDATE: the project already follows.
      const { rows } = await conn.query(`SELECT "agencyId" FROM "Project" WHERE id = $1`, [p]);
      expect(rows[0].agencyId).toBe(B);
      await conn.query("COMMIT");
    } finally {
      conn.release();
    }
    expect(await agencyOf(p)).toBe(B);
  });

  it("a project inserted while its client moves ends with the new agency or fails", async () => {
    const c = await newClient("race", A);
    const mover = await pool.connect();
    const inserter = await pool.connect();
    try {
      await mover.query("BEGIN");
      await mover.query(`UPDATE "ClientAccount" SET "agencyId" = $1 WHERE id = $2`, [B, c]);
      // Connection 2 creates a project for the client with the OLD agency while
      // the move is uncommitted. The FK check has to wait on the client row.
      const insert = newProject("race", c, A, inserter).then(
        () => ({ ok: true as const }),
        (e: { code?: string }) => ({ ok: false as const, code: e.code }),
      );
      // Give the insert time to reach the row lock, then commit the move.
      await new Promise((r) => setTimeout(r, 500));
      await mover.query("COMMIT");
      const result = await insert;
      if (result.ok) {
        expect(await agencyOf(id("race"))).toBe(B);
      } else {
        expect(result.code).toBe(FK_VIOLATION);
        expect(await agencyOf(id("race"))).toBeUndefined();
      }
    } finally {
      await mover.query("ROLLBACK").catch(() => {});
      mover.release();
      inserter.release();
    }
  });

  it("rejects a project whose agencyId differs from its client's", async () => {
    const c = await newClient("mismatch", A);
    await expect(newProject("mismatch", c, B)).rejects.toMatchObject({ code: FK_VIOLATION });
    await expect(prisma.project.create({ data: { name: id("mismatch2"), ownerId, clientAccountId: c, agencyId: B } })).rejects.toThrow();
  });

  it("can't change a client-linked project's agency on its own", async () => {
    const c = await newClient("pin", A);
    const p = await newProject("pin", c, A);
    await expect(pool.query(`UPDATE "Project" SET "agencyId" = $1 WHERE id = $2`, [B, p])).rejects.toMatchObject({ code: FK_VIOLATION });
    expect(await agencyOf(p)).toBe(A);
  });

  it("a project without a client needs an explicit, real agency", async () => {
    await expect(newProject("noagency", null, null)).rejects.toMatchObject({ code: NOT_NULL_VIOLATION });
    await expect(newProject("ghost", null, id("no_such_agency"))).rejects.toMatchObject({ code: FK_VIOLATION });
    const p = await newProject("internal", null, A);
    expect(await agencyOf(p)).toBe(A);
  });

  it("a client with projects can't be hard-deleted", async () => {
    const c = await newClient("restrict", A);
    await newProject("restrict", c, A);
    await expect(pool.query(`DELETE FROM "ClientAccount" WHERE id = $1`, [c])).rejects.toMatchObject({ code: FK_VIOLATION });
  });

  it("deleting a client archives it and its projects", async () => {
    const c = await newClient("archive", A);
    const p = await newProject("archive", c, A);
    const { archiveClientAccount } = await import("@/lib/clients/archive");
    await archiveClientAccount(c);
    const client = (await pool.query(`SELECT status, "agencyId" FROM "ClientAccount" WHERE id = $1`, [c])).rows[0];
    const project = (await pool.query(`SELECT status, "agencyId", "clientAccountId" FROM "Project" WHERE id = $1`, [p])).rows[0];
    expect(client).toEqual({ status: "ARCHIVED", agencyId: A });
    expect(project).toEqual({ status: "CANCELED", agencyId: A, clientAccountId: c });
  });

  it("tenantDb pins a project's agency to the caller's", async () => {
    const { tenantDb } = await import("@/lib/tenant/db");
    const { TenantModelError } = await import("@/lib/tenant/model-paths");
    const cB = await newClient("tenantB", B);
    const cA = await newClient("tenantA", A);
    // B can't create a project carrying another agency, nor for A's client.
    await expect(
      tenantDb(B).project.create({ data: { name: id("t1"), ownerId, clientAccountId: cB, agencyId: A } }),
    ).rejects.toBeInstanceOf(TenantModelError);
    await expect(tenantDb(B).project.create({ data: { name: id("t2"), ownerId, clientAccountId: cA, agencyId: B } })).rejects.toBeInstanceOf(TenantModelError);
    // Its own client and agency work.
    const ok = await tenantDb(B).project.create({ data: { id: id("t3"), name: id("t3"), ownerId, clientAccountId: cB, agencyId: B } });
    expect(ok.agencyId).toBe(B);
    // Changing the agency directly is refused.
    await expect(tenantDb(B).project.update({ where: { id: ok.id }, data: { agencyId: A } })).rejects.toBeInstanceOf(TenantModelError);
    // A sees its own client-less project; B doesn't.
    const internal = await newProject("tenantInternal", null, A);
    await expect(tenantDb(A).project.findUnique({ where: { id: internal } })).resolves.toMatchObject({ id: internal });
    await expect(tenantDb(B).project.findUnique({ where: { id: internal } })).resolves.toBeNull();
  }, 30_000);
});
