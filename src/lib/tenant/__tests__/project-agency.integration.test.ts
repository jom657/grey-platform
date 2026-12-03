// Project.agencyId is kept equal to its client's agency by the database itself
// (composite FK Project(clientAccountId, agencyId) → ClientAccount(id, agencyId),
// ON UPDATE CASCADE ON DELETE RESTRICT). Runs against a real platform_* database
// only when TENANT_TEST_DATABASE_URL is set (npm run test:tenant); skipped otherwise.
// Builds its own throwaway agencies, clients and projects and removes them after.
import { Pool, type PoolClient } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

// copyProject / inviteClient are server actions: give them a signed-in admin
// and a no-op revalidatePath.
const mockSession = { user: { id: "" } };
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => mockSession) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn(), revalidateTag: jest.fn() }));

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

  /** Wait until backend `pid` is blocked on a lock (pg_stat_activity), so the race is real. */
  async function waitForLock(pid: number): Promise<void> {
    for (let i = 0; i < 100; i++) {
      const { rows } = await pool.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`, [pid]);
      if (rows[0]?.wait_event_type === "Lock") return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`backend ${pid} never waited on a lock`);
  }
  const pidOf = async (c: PoolClient): Promise<number> => (await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;

  const agencyOf = async (projectId: string) =>
    (await pool.query(`SELECT "agencyId" FROM "Project" WHERE id = $1`, [projectId])).rows[0]?.agencyId;

  const A = id("agencyA");
  const B = id("agencyB");

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    pool = new Pool({ connectionString: URL_, max: 4 });
    ownerId = (await pool.query(`SELECT id FROM "User" WHERE role = 'ADMIN' ORDER BY "createdAt" LIMIT 1`)).rows[0].id;
    mockSession.user.id = ownerId;
    // Real database, real send paths: nothing may leave (jest.setup defaults to live).
    process.env.OUTBOUND_MODE = "off";
    // Never reach the magnet database from here, even if a local .env sets it.
    delete process.env.MAGNET_DATABASE_URL;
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
      // Copies get generated ids, so match the name too (children cascade).
      await pool.query(`DELETE FROM "Project" WHERE id LIKE $1 OR name LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}%`]);
      // The CLIENT users the portal-access tests create (E2).
      await pool.query(`DELETE FROM "User" WHERE email LIKE $1 AND role = 'CLIENT'`, [`${tag.toLowerCase()}%@example.test`]);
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
      const inserterPid = await pidOf(inserter);
      const insert = newProject("race", c, A, inserter).then(
        () => ({ ok: true as const }),
        (e: { code?: string }) => ({ ok: false as const, code: e.code }),
      );
      await waitForLock(inserterPid);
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

  it("a client moved while a project insert is open drags the project along", async () => {
    const c = await newClient("race2", A);
    const mover = await pool.connect();
    const inserter = await pool.connect();
    try {
      // Connection 1 inserts a project with agency A and holds its transaction.
      await inserter.query("BEGIN");
      await newProject("race2", c, A, inserter);
      // Connection 2 moves the client; it has to wait for the inserter's key lock.
      const moverPid = await pidOf(mover);
      const move = mover.query(`UPDATE "ClientAccount" SET "agencyId" = $1 WHERE id = $2`, [B, c]);
      await waitForLock(moverPid);
      await inserter.query("COMMIT");
      await move;
      expect(await agencyOf(id("race2"))).toBe(B);
    } finally {
      await inserter.query("ROLLBACK").catch(() => {});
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
  }, 30_000); // loads the client edit path and makes several remote round trips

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

  it("a client-less project's address is its own agency's: blocked for the other agency's mail (E2)", async () => {
    const wl = await newProject("unlinkedB", null, B);
    const house = await newProject("unlinkedHouse", null, "agency_magnet");
    const wlEmail = `${tag.toLowerCase()}-b@example.test`;
    const houseEmail = `${tag.toLowerCase()}-house@example.test`;
    await pool.query(`UPDATE "Project" SET "clientEmail" = $1 WHERE id = $2`, [wlEmail, wl]);
    await pool.query(`UPDATE "Project" SET "clientEmail" = $1 WHERE id = $2`, [houseEmail, house]);
    const { findBlockedRecipients } = await import("@/lib/agencies/recipients");
    // Magnet's mail: B's project address is dropped, Magnet's own isn't.
    expect([...(await findBlockedRecipients([wlEmail, houseEmail], "agency_magnet"))]).toEqual([wlEmail]);
    // B's mail: the other way round.
    expect([...(await findBlockedRecipients([wlEmail, houseEmail], B))]).toEqual([houseEmail]);
  }, 30_000);

  it("a project moved to another client drops the previous client's portal users (E2 review ruling)", async () => {
    const c1 = await newClient("moveA", A);
    const c2 = await newClient("moveB", B);
    const p = await newProject("moveP", c1, A);
    const email = `${tag.toLowerCase()}-moved@example.test`;
    const u = await prisma.user.create({ data: { email, role: "CLIENT", isActive: true, clientOf: { connect: { id: p } } } });
    const { setClientAccountProject } = await import("@/actions/clients");
    await setClientAccountProject(c2, p, { reassign: true });
    const after = await prisma.project.findUnique({ where: { id: p }, select: { agencyId: true, clientAccountId: true, clientUsers: { select: { id: true } } } });
    expect(after).toMatchObject({ agencyId: B, clientAccountId: c2, clientUsers: [] });
    // No other project: switched off, so no sign-in code for the old client in the new agency.
    expect(await prisma.user.findUnique({ where: { id: u.id }, select: { isActive: true } })).toEqual({ isActive: false });
  }, 30_000);

  it("two agencies racing to connect the same Gmail address: exactly one is saved (E2 review)", async () => {
    // The rows are throwaway test logins: a test-only key when none is set.
    const hadKey = !!(process.env.AGENT_ENCRYPTION_KEY || process.env.AGENT_ENCRYPTION_KEYS);
    if (!hadKey) process.env.AGENT_ENCRYPTION_KEY = "ab".repeat(32);
    const { saveAgencyMailbox } = await import("@/lib/agencies/mailbox");
    const email = `${tag.toLowerCase()}-mailbox@example.test`;
    const results = await Promise.all([
      saveAgencyMailbox(A, { refreshToken: "rt-a", accountEmail: email }, "plat-id"),
      saveAgencyMailbox(B, { refreshToken: "rt-b", accountEmail: email.toUpperCase() }, "plat-id"),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const rows = (
      await pool.query(`SELECT "agencyId" FROM "AgencyConnection" WHERE service = 'GOOGLE_GMAIL' AND lower(label) = lower($1)`, [email])
    ).rows;
    expect(rows).toHaveLength(1);
    await pool.query(`DELETE FROM "AgencyConnection" WHERE "agencyId" IN ($1, $2) AND service = 'GOOGLE_GMAIL'`, [A, B]);
    if (!hadKey) delete process.env.AGENT_ENCRYPTION_KEY;
  }, 30_000);

  it("the client write and the portal release roll back together; the release is idempotent (E2 review)", async () => {
    const { releasePortalUsersOnClientChange, snapshotProjectClients } = await import("@/lib/agencies/portal-access");
    const c1 = await newClient("rbA", A);
    const c2 = await newClient("rbA2", A);
    const p = await newProject("rbP", c1, A);
    const email = `${tag.toLowerCase()}-rollback@example.test`;
    const u = await prisma.user.create({ data: { email, role: "CLIENT", isActive: true, clientOf: { connect: { id: p } } } });

    // A failure after both writes: neither the new client nor the release survives.
    await expect(
      prisma.$transaction(async (tx: typeof prisma) => {
        const before = await snapshotProjectClients([p], tx);
        await tx.project.update({ where: { id: p }, data: { clientAccountId: c2 } });
        expect(await releasePortalUsersOnClientChange(before, tx)).toBe(1);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const rolledBack = await prisma.project.findUnique({ where: { id: p }, select: { clientAccountId: true, clientUsers: { select: { id: true } } } });
    expect(rolledBack).toEqual({ clientAccountId: c1, clientUsers: [{ id: u.id }] });
    expect(await prisma.user.findUnique({ where: { id: u.id }, select: { isActive: true } })).toEqual({ isActive: true });

    // Committed: done once, and a second run changes nothing.
    const before = await snapshotProjectClients([p]);
    await prisma.$transaction(async (tx: typeof prisma) => {
      await tx.project.update({ where: { id: p }, data: { clientAccountId: c2 } });
      await releasePortalUsersOnClientChange(before, tx);
    });
    expect(await releasePortalUsersOnClientChange(before)).toBe(0);
    const after = await prisma.project.findUnique({ where: { id: p }, select: { clientAccountId: true, clientUsers: { select: { id: true } } } });
    expect(after).toEqual({ clientAccountId: c2, clientUsers: [] });
  }, 30_000);

  describe("a copied white-label project (no client, keeps its agency)", () => {
    let copyId: string;
    let copyTaskId: string;

    beforeAll(async () => {
      const c = await newClient("wl", A);
      const p = await newProject("wl", c, A);
      const sub = await prisma.subproject.create({ data: { name: id("wl board"), projectId: p } });
      const col = await prisma.column.create({ data: { name: "To do", position: 0, projectId: p, subprojectId: sub.id } });
      await prisma.task.create({ data: { title: id("wl task"), position: 0, columnId: col.id, projectId: p, subprojectId: sub.id, creatorId: ownerId } });
      const { copyProject } = await import("@/actions/projects");
      const res = await copyProject(p);
      expect(res).not.toHaveProperty("error");
      const copy = await prisma.project.findFirstOrThrow({
        where: { name: `${id("wl")} (Copy)` },
        select: { id: true, agencyId: true, clientAccountId: true, tasks: { select: { id: true } } },
      });
      expect(copy).toMatchObject({ agencyId: A, clientAccountId: null });
      copyId = copy.id;
      copyTaskId = copy.tasks[0].id;
    }, 30_000);

    it("resolves to its own agency, not the house", async () => {
      const { getAgencyForProject, isWhiteLabelTask } = await import("@/lib/agencies/agency");
      expect((await getAgencyForProject(copyId)).id).toBe(A);
      expect(await isWhiteLabelTask(copyTaskId)).toBe(true);
      const { whiteLabelAgencyId } = await import("@/lib/whatsapp/group-policy");
      expect(await whiteLabelAgencyId(copyId)).toBe(A);
    });

    it("its Drive is its own agency's, never the house agency's", async () => {
      const { driveAgencyFor, isHouseOwner, clientDriveOrNull } = await import("@/lib/platform/client-drive");
      expect(await driveAgencyFor({ projectId: copyId })).toBe(A);
      expect(await isHouseOwner({ projectId: copyId })).toBe(false);
      const prev = process.env.OUTBOUND_MODE;
      process.env.OUTBOUND_MODE = "off";
      try {
        await expect(clientDriveOrNull({ projectId: copyId }, "folder", "test")).resolves.toBeNull();
      } finally {
        process.env.OUTBOUND_MODE = prev;
      }
    });

    it("gets portal access like any agency's client (E2); OUTBOUND_MODE=off sends no welcome", async () => {
      const email = `${tag.toLowerCase()}@example.test`;
      const { inviteClient } = await import("@/actions/invitations");
      await expect(inviteClient({ email, projectIds: [copyId] })).resolves.toEqual({ success: true });
      const user = await prisma.user.findUnique({ where: { email }, select: { role: true, clientOf: { select: { id: true } } } });
      expect(user).toMatchObject({ role: "CLIENT", clientOf: [{ id: copyId }] });
      const { assignClientToProject } = await import("@/lib/onboarding/assign-client");
      await expect(assignClientToProject({ projectId: copyId, clientEmail: email })).resolves.toMatchObject({ clientUserId: expect.any(String) });
    }, 30_000);

    it("pickSender resolves the agency from Project.agencyId, never the house (E2 review)", async () => {
      const { agencyIdForContext, pickSender } = await import("@/lib/platform/sender");
      expect(await agencyIdForContext({ projectId: copyId })).toBe(A);
      // A stray agencyId never wins over the project.
      expect(await agencyIdForContext({ projectId: copyId, agencyId: "agency_magnet" })).toBe(A);
      const picked = await pickSender({ projectId: copyId, agencyId: "agency_magnet" });
      // platform_dev may have no sender for A: then NONE, never another agency's sender.
      if (picked.kind === "NONE") expect(picked.reason).not.toMatch(/not found/i);
      else expect(picked.agencyId).toBe(A);
      const { brandForContext } = await import("@/lib/platform/agency-brand");
      expect((await brandForContext({ projectId: copyId })).name).toBe(A);
    }, 30_000);

    it("MCP project reads report its agency", async () => {
      const { searchProjectsForAgent, getProjectForAgent } = await import("@/lib/projects/agent-read");
      const found = await searchProjectsForAgent(`${id("wl")} (Copy)`, 5);
      expect(found).toEqual([expect.objectContaining({ id: copyId, agency: expect.objectContaining({ id: A, kind: "WHITE_LABEL" }) })]);
      await expect(getProjectForAgent(copyId)).resolves.toMatchObject({ id: copyId, agency: { id: A, kind: "WHITE_LABEL" } });
    });
  });
});
