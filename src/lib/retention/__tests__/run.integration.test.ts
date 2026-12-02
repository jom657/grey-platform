// Retention rules against a real platform_* database. Runs only when
// TENANT_TEST_DATABASE_URL is set (npm run test:retention).
//
// SAFETY: this deletes data and the database holds real dev rows. Every runRetention call
// here passes { idPrefix } = this test's unique tag, so only fixture rows (ids start with
// the tag) can be touched; one expired row WITHOUT the tag proves the scope holds.
// Fixtures are removed afterwards.
import pg, { Pool } from "pg";

// Columns are timestamp without time zone holding UTC; read and write them as UTC whatever the machine's zone.
pg.defaults.parseInputDatesAsUTC = true;
pg.types.setTypeParser(1114, (v: string) => new Date(`${v.replace(" ", "T")}Z`));
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
jest.setTimeout(180_000); // the platform database is remote

jest.mock("@/lib/prisma", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createCountingPrisma } = require("@/lib/__tests__/helpers/query-counter");
  const c = createCountingPrisma(process.env.TENANT_TEST_DATABASE_URL);
  return { __esModule: true, default: c.prisma, prisma: c.prisma, __counter: c };
});

run("retention rules", () => {
  const tag = `A7_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  const unscopedId = `zz_${tag}_unscoped`; // an expired row outside the test's scope
  const T0 = new Date("2030-06-15T12:00:00.000Z");
  const ago = (days: number) => new Date(T0.getTime() - days * 86_400_000);
  let pool: Pool;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after env is set
  let counter: any;
  let runRetention: (now: Date, opts?: { idPrefix?: string; pauseMs?: number }) => Promise<Record<string, number>>;
  let result: Record<string, number>;

  const agency = id("agency");
  const project = id("project");
  const sub = id("sub");
  const col = id("col");
  const doneCol = id("donecol");
  const user = id("user");
  const clientId = id("client");
  const agentId = id("agent");
  const account = id("account");
  const vproject = id("vproject");
  const group = id("group");

  const exists = async (table: string, rid: string) =>
    (await pool.query(`SELECT 1 FROM "${table}" WHERE id = $1`, [rid])).rowCount === 1;
  const val = async (table: string, rid: string, column: string) =>
    (await pool.query(`SELECT "${column}" AS v FROM "${table}" WHERE id = $1`, [rid])).rows[0].v;

  async function mkTask(name: string, column: string) {
    const tid = id(name);
    await pool.query(
      `INSERT INTO "Task" (id, title, position, "columnId", "projectId", "subprojectId", "creatorId", "updatedAt")
       VALUES ($1, $1, 0, $2, $3, $4, $5, now())`,
      [tid, column, project, sub, user],
    );
    return tid;
  }
  async function mkNotification(name: string, o: { createdAt: Date; isRead: boolean; type?: string; taskId?: string }) {
    await pool.query(
      `INSERT INTO "Notification" (id, type, title, message, "isRead", "taskId", "userId", "createdAt")
       VALUES ($1, $2::"NotificationType", 't', 'm', $3, $4, $5, $6)`,
      [id(name), o.type ?? "TASK_UPDATED", o.isRead, o.taskId ?? null, user, o.createdAt],
    );
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.OUTBOUND_MODE = "off";
    delete process.env.MAGNET_DATABASE_URL;
    process.env.DATABASE_URL = URL_;
    pool = new Pool({ connectionString: URL_, max: 4 });
    counter = (jest.requireMock("@/lib/prisma") as { __counter: unknown }).__counter;
    ({ runRetention } = await import("@/lib/retention/run"));

    await pool.query(`INSERT INTO "User" (id, email, role, "updatedAt") VALUES ($1, $2, 'MEMBER', now())`, [user, `${user}@example.invalid`]);
    await pool.query(`INSERT INTO "Agency" (id, name, "brandName", kind, "updatedAt") VALUES ($1, $1, $1, 'WHITE_LABEL', now())`, [agency]);
    await pool.query(`INSERT INTO "Project" (id, name, "ownerId", "agencyId", "updatedAt") VALUES ($1, $1, $2, $3, now())`, [project, user, agency]);
    await pool.query(`INSERT INTO "Subproject" (id, name, "projectId", "updatedAt") VALUES ($1, $1, $2, now())`, [sub, project]);
    await pool.query(`INSERT INTO "Column" (id, name, position, "projectId", "subprojectId", "isDone") VALUES ($1, $1, 0, $2, $3, false)`, [col, project, sub]);
    await pool.query(`INSERT INTO "Column" (id, name, position, "projectId", "subprojectId", "isDone") VALUES ($1, $1, 1, $2, $3, true)`, [doneCol, project, sub]);
    await pool.query(`INSERT INTO "Client" (id, name, slug, "createdById", "updatedAt") VALUES ($1, $1, $1, $2, now())`, [clientId, user]);
    await pool.query(
      `INSERT INTO "Agent" (id, name, role, "systemPrompt", model, "updatedAt") VALUES ($1, $1, 'r', 's', 'm', now())`,
      [agentId],
    );
    await pool.query(`INSERT INTO "ClientAccount" (id, "businessName", "updatedAt") VALUES ($1, $1, now())`, [account]);
    await pool.query(
      `INSERT INTO "VideoProject" (id, title, "createdById", settings, "sourceLinks", "outputDriveFolderId", "updatedAt")
       VALUES ($1, $1, $2, '{}', '[]', 'x', now())`,
      [vproject, user],
    );
    await pool.query(`INSERT INTO "WhatsappGroup" (id, "waGroupId", name, "projectId") VALUES ($1, $1, $1, $2)`, [group, project]);

    // --- GhlWebhookEvent: payload reset after 30 days past processedAt, row deleted after 90 ---
    const ghl = (n: string, processedAt: Date) =>
      pool.query(
        `INSERT INTO "GhlWebhookEvent" (id, "webhookId", "eventType", payload, "processedAt") VALUES ($1, $1, 'e', '{"a":1}', $2)`,
        [id(n), processedAt],
      );
    await ghl("ghl_old", ago(91));
    await ghl("ghl_mid", ago(31));
    await ghl("ghl_young", ago(29));
    await pool.query(`INSERT INTO "GhlWebhookEvent" (id, "webhookId", "eventType", payload) VALUES ($1, $1, 'e', '{"a":1}')`, [id("ghl_unprocessed")]);

    // --- EmailQueue: SENT/FAILED deleted after 90 days; PENDING kept ---
    const eq = (n: string, status: string, createdAt: Date) =>
      pool.query(
        `INSERT INTO "EmailQueue" (id, "userId", type, subject, status, "createdAt") VALUES ($1, $2, 'TASK_ASSIGNED', 's', $3::"EmailStatus", $4)`,
        [id(n), user, status, createdAt],
      );
    await eq("eq_sent_old", "SENT", ago(91));
    await eq("eq_failed_old", "FAILED", ago(91));
    await eq("eq_pending_old", "PENDING", ago(91));
    await eq("eq_sent_young", "SENT", ago(89));

    // --- Verification codes and reset tokens: 1 day after expiry ---
    for (const [n, exp] of [["old", ago(2)], ["young", ago(0)]] as const) {
      await pool.query(`INSERT INTO "EmailVerificationCode" (id, email, "codeHash", "expiresAt") VALUES ($1, 'a@example.invalid', 'h', $2)`, [id(`evc_${n}`), exp]);
      await pool.query(`INSERT INTO "PasswordResetToken" (id, email, token, "expiresAt") VALUES ($1, 'a@example.invalid', $1, $2)`, [id(`prt_${n}`), exp]);
    }
    await pool.query(`INSERT INTO "PasswordResetToken" (id, email, token, "expiresAt") VALUES ($1, 'a@example.invalid', $1, $2)`, [unscopedId, ago(5)]);

    // --- Notification: read 90d, unread 365d, OVERDUE kept while its task is open ---
    const openTask = await mkTask("task_open", col);
    const doneTask = await mkTask("task_done", doneCol);
    await mkNotification("n_read_old", { createdAt: ago(91), isRead: true });
    await mkNotification("n_read_young", { createdAt: ago(89), isRead: true });
    await mkNotification("n_unread_91", { createdAt: ago(91), isRead: false }); // unread: kept to 365
    await mkNotification("n_unread_old", { createdAt: ago(366), isRead: false });
    await mkNotification("n_unread_young", { createdAt: ago(364), isRead: false });
    await mkNotification("n_overdue_open", { createdAt: ago(400), isRead: true, type: "OVERDUE", taskId: openTask });
    await mkNotification("n_overdue_open_unread", { createdAt: ago(400), isRead: false, type: "OVERDUE", taskId: openTask });
    await mkNotification("n_overdue_done", { createdAt: ago(400), isRead: true, type: "OVERDUE", taskId: doneTask });
    await mkNotification("n_other_open_task", { createdAt: ago(400), isRead: true, type: "TASK_UPDATED", taskId: openTask });

    // --- MuseAuditLog: responseBody reset after 30d, row deleted after 180 ---
    for (const [n, d] of [["old", 181], ["mid", 31], ["young", 29]] as const) {
      await pool.query(
        `INSERT INTO "MuseAuditLog" (id, method, path, status, "durationMs", "responseBody", "createdAt") VALUES ($1, 'GET', '/', 200, 1, 'body', $2)`,
        [id(`muse_${n}`), ago(d)],
      );
    }

    // --- AgentConversation (+ messages by cascade): AGENTS_TAB idle 2 years ---
    const conv = async (n: string, origin: string, updatedDays: number, lastMessageDays: number) => {
      await pool.query(
        `INSERT INTO "AgentConversation" (id, "clientId", "agentId", origin, "startedById", "updatedAt")
         VALUES ($1, $2, $3, $4::"UsageOrigin", $5, $6)`,
        [id(n), clientId, agentId, origin, user, ago(updatedDays)],
      );
      await pool.query(
        `INSERT INTO "AgentMessage" (id, "conversationId", role, content, "createdAt") VALUES ($1, $2, 'USER', 'hi', $3)`,
        [id(`${n}_msg`), id(n), ago(lastMessageDays)],
      );
    };
    await conv("conv_old", "AGENTS_TAB", 731, 731);
    await conv("conv_young", "AGENTS_TAB", 729, 729);
    await conv("conv_project_old", "PROJECT_TAB", 731, 731);
    await conv("conv_recent_message", "AGENTS_TAB", 731, 10);

    // --- WhatsappMessage / ActivityLog / VaultAudit: 24 months / 24 months / 2 years ---
    for (const [n, d] of [["old", 731], ["young", 729]] as const) {
      await pool.query(
        `INSERT INTO "WhatsappMessage" (id, "waMessageId", "groupId", "senderName", "senderPhone", content, timestamp) VALUES ($1, $1, $2, 's', 'p', 'c', $3)`,
        [id(`wa_${n}`), group, ago(d)],
      );
      await pool.query(`INSERT INTO "ActivityLog" (id, "projectId", "userId", type, "createdAt") VALUES ($1, $2, $3, 't', $4)`, [id(`act_${n}`), project, user, ago(d)]);
      await pool.query(`INSERT INTO "VaultAudit" (id, action, role, source, "createdAt") VALUES ($1, 'CREATE', 'ADMIN', 'ui', $2)`, [id(`vault_${n}`), ago(d)]);
    }

    // --- Run history: fields reset after 180 days, rows kept ---
    for (const [n, d, status] of [["old", 181, "COMPLETED"], ["young", 179, "COMPLETED"], ["running", 181, "RUNNING"]] as const) {
      await pool.query(
        `INSERT INTO "SkillRun" (id, "skillName", input, output, error, status, "queuedAt") VALUES ($1, 's', '{"x":1}', '{"y":2}', 'err', $2::"RunStatus", $3)`,
        [id(`sr_${n}`), status, ago(d)],
      );
      await pool.query(
        `INSERT INTO "BlogContentRun" (id, "clientAccountId", kind, label, message, status, "startedById", "startedAt")
         VALUES ($1, $2, (SELECT (enum_range(NULL::"BlogContentRunKind"))[1]), 'l', 'msg', $3::"BlogContentRunStatus", $4, $5)`,
        [id(`bcr_${n}`), account, status === "RUNNING" ? "RUNNING" : "DONE", user, ago(d)],
      );
      await pool.query(
        `INSERT INTO "VideoRun" (id, "projectId", kind, status, error, summary, "createdAt") VALUES ($1, $2, 'EDIT', $3, 'err', 'sum', $4)`,
        [id(`vr_${n}`), vproject, status === "RUNNING" ? "RUNNING" : "DONE", ago(d)],
      );
      await pool.query(
        `INSERT INTO "SeoScan" (id, "clientAccountId", status, candidates, message, "startedAt") VALUES ($1, $2, $3::"SeoScanStatus", '[1]', 'msg', $4)`,
        [id(`ss_${n}`), account, status === "RUNNING" ? "RUNNING" : "DONE", ago(d)],
      );
      await pool.query(
        `INSERT INTO "MapGridRun" (id, "snapshotId", "reportId", "ranAt", "gridSize", "pointCount", points, competitors)
         VALUES ($1, $2, 1, $3, 3, 9, '[[1,2]]', '[{"a":1}]')`,
        [id(`mg_${n}`), 1_000_000_000 + Math.floor(Math.random() * 1_000_000_000), ago(d)],
      );
    }

    // One run does the work for the per-rule assertions below.
    result = await runRetention(T0, { idPrefix: tag, pauseMs: 0 });
  });

  afterAll(async () => {
    if (pool) {
      const like = `${tag}%`;
      await pool.query(`DELETE FROM "PasswordResetToken" WHERE id LIKE $1 OR id = $2`, [like, unscopedId]);
      for (const t of ["GhlWebhookEvent", "EmailQueue", "EmailVerificationCode", "Notification", "MuseAuditLog", "AgentConversation", "ActivityLog", "VaultAudit", "SkillRun", "BlogContentRun", "VideoRun", "SeoScan", "MapGridRun", "VideoProject", "WhatsappGroup"]) {
        await pool.query(`DELETE FROM "${t}" WHERE id LIKE $1`, [like]);
      }
      await pool.query(`DELETE FROM "Project" WHERE id LIKE $1`, [like]);
      await pool.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [like]);
      await pool.query(`DELETE FROM "Agent" WHERE id LIKE $1`, [like]);
      await pool.query(`DELETE FROM "Client" WHERE id LIKE $1`, [like]);
      await pool.query(`DELETE FROM "User" WHERE id LIKE $1`, [like]);
      await pool.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [like]);
      await pool.end();
    }
    if (counter) await counter.close();
  });

  it("GhlWebhookEvent: payload reset after 30 days, row deleted after 90, unprocessed kept", async () => {
    expect(await exists("GhlWebhookEvent", id("ghl_old"))).toBe(false);
    expect(await val("GhlWebhookEvent", id("ghl_mid"), "payload")).toEqual({});
    expect(await val("GhlWebhookEvent", id("ghl_young"), "payload")).toEqual({ a: 1 });
    expect(await val("GhlWebhookEvent", id("ghl_unprocessed"), "payload")).toEqual({ a: 1 });
  });

  it("EmailQueue: sent and failed deleted after 90 days, pending and younger kept", async () => {
    expect(await exists("EmailQueue", id("eq_sent_old"))).toBe(false);
    expect(await exists("EmailQueue", id("eq_failed_old"))).toBe(false);
    expect(await exists("EmailQueue", id("eq_pending_old"))).toBe(true);
    expect(await exists("EmailQueue", id("eq_sent_young"))).toBe(true);
  });

  it("verification codes and reset tokens: deleted 1 day after expiry", async () => {
    for (const t of ["EmailVerificationCode", "PasswordResetToken"]) {
      const prefix = t === "EmailVerificationCode" ? "evc" : "prt";
      expect(await exists(t, id(`${prefix}_old`))).toBe(false);
      expect(await exists(t, id(`${prefix}_young`))).toBe(true);
    }
  });

  it("Notification: read 90 days, unread 365 days, OVERDUE kept while its task is open", async () => {
    expect(await exists("Notification", id("n_read_old"))).toBe(false);
    expect(await exists("Notification", id("n_read_young"))).toBe(true);
    expect(await exists("Notification", id("n_unread_91"))).toBe(true);
    expect(await exists("Notification", id("n_unread_old"))).toBe(false);
    expect(await exists("Notification", id("n_unread_young"))).toBe(true);
    expect(await exists("Notification", id("n_overdue_open"))).toBe(true);
    expect(await exists("Notification", id("n_overdue_open_unread"))).toBe(true);
    expect(await exists("Notification", id("n_overdue_done"))).toBe(false);
    expect(await exists("Notification", id("n_other_open_task"))).toBe(false); // only OVERDUE is protected
  });

  it("MuseAuditLog: responseBody reset after 30 days, row deleted after 180", async () => {
    expect(await exists("MuseAuditLog", id("muse_old"))).toBe(false);
    expect(await val("MuseAuditLog", id("muse_mid"), "responseBody")).toBeNull();
    expect(await val("MuseAuditLog", id("muse_young"), "responseBody")).toBe("body");
  });

  it("AgentConversation: idle AGENTS_TAB conversations go with their messages (no orphans)", async () => {
    expect(await exists("AgentConversation", id("conv_old"))).toBe(false);
    expect(await exists("AgentMessage", id("conv_old_msg"))).toBe(false);
    expect(await exists("AgentConversation", id("conv_young"))).toBe(true);
    expect(await exists("AgentMessage", id("conv_young_msg"))).toBe(true);
    expect(await exists("AgentConversation", id("conv_project_old"))).toBe(true);
    expect(await exists("AgentConversation", id("conv_recent_message"))).toBe(true);
    const orphans = await pool.query(
      `SELECT 1 FROM "AgentMessage" m WHERE m.id LIKE $1 AND NOT EXISTS (SELECT 1 FROM "AgentConversation" c WHERE c.id = m."conversationId")`,
      [`${tag}%`],
    );
    expect(orphans.rowCount).toBe(0);
  });

  it("WhatsappMessage, ActivityLog, VaultAudit: 24 months", async () => {
    for (const [t, p] of [["WhatsappMessage", "wa"], ["ActivityLog", "act"], ["VaultAudit", "vault"]] as const) {
      expect(await exists(t, id(`${p}_old`))).toBe(false);
      expect(await exists(t, id(`${p}_young`))).toBe(true);
    }
  });

  it("run history: large fields reset after 180 days, rows kept, running runs untouched", async () => {
    expect(await val("SkillRun", id("sr_old"), "input")).toEqual({});
    expect(await val("SkillRun", id("sr_old"), "output")).toBeNull();
    expect(await val("SkillRun", id("sr_old"), "error")).toBeNull();
    expect(await val("SkillRun", id("sr_young"), "input")).toEqual({ x: 1 });
    expect(await val("SkillRun", id("sr_running"), "input")).toEqual({ x: 1 });
    expect(await val("BlogContentRun", id("bcr_old"), "message")).toBeNull();
    expect(await val("BlogContentRun", id("bcr_young"), "message")).toBe("msg");
    expect(await val("BlogContentRun", id("bcr_running"), "message")).toBe("msg");
    expect(await val("VideoRun", id("vr_old"), "error")).toBeNull();
    expect(await val("VideoRun", id("vr_old"), "summary")).toBeNull();
    expect(await val("VideoRun", id("vr_young"), "summary")).toBe("sum");
    expect(await val("VideoRun", id("vr_running"), "summary")).toBe("sum");
    expect(await val("SeoScan", id("ss_old"), "candidates")).toBeNull();
    expect(await val("SeoScan", id("ss_old"), "message")).toBeNull();
    expect(await val("SeoScan", id("ss_young"), "message")).toBe("msg");
    expect(await val("SeoScan", id("ss_running"), "message")).toBe("msg");
    expect(await val("MapGridRun", id("mg_old"), "points")).toEqual([]);
    expect(await val("MapGridRun", id("mg_old"), "competitors")).toEqual([]);
    expect(await val("MapGridRun", id("mg_young"), "points")).toEqual([[1, 2]]);
  });

  it("a second run changes nothing (reset rows are not picked again)", async () => {
    const again = await runRetention(T0, { idPrefix: tag, pauseMs: 0 });
    expect(Object.values(again).every((n) => n === 0)).toBe(true);
    expect(Object.keys(again).sort()).toEqual(Object.keys(result).sort());
  });

  it("scope: an expired row outside the test's id prefix is never touched", async () => {
    expect(await exists("PasswordResetToken", unscopedId)).toBe(true);
  });

  it("deletes in batches of at most 5000, each in a transaction that sets lock_timeout", async () => {
    await pool.query(
      `INSERT INTO "PasswordResetToken" (id, email, token, "expiresAt")
       SELECT $1 || '_bulk_' || g, 'b@example.invalid', $1 || '_bulk_' || g, $2::timestamp FROM generate_series(1, 5003) g`,
      [tag, ago(10)],
    );
    counter.reset();
    const r = await runRetention(T0, { idPrefix: tag, pauseMs: 0 });
    expect(r.PasswordResetToken).toBe(5003);
    const stmts: string[] = counter.statements();
    const deletes = stmts.filter((s) => s.startsWith('DELETE FROM "PasswordResetToken"'));
    expect(deletes).toHaveLength(2); // 5000 then 3
    expect(deletes.every((s) => s.includes("LIMIT $2"))).toBe(true);
    // Every DELETE/UPDATE batch is preceded by its own SET LOCAL lock_timeout.
    stmts.forEach((s, i) => {
      if (/^(DELETE FROM|UPDATE) "/.test(s)) expect(stmts[i - 1] ?? "").toMatch(/SET LOCAL lock_timeout/);
    });
    const left = await pool.query(`SELECT count(*)::int AS n FROM "PasswordResetToken" WHERE id LIKE $1`, [`${tag}_bulk_%`]);
    expect(left.rows[0].n).toBe(0);
  });
});
