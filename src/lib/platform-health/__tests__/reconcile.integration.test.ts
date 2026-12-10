// Reconcile engine (operator console Task 3) against a real platform_* database.
// Run with `npm run test:health` (CI step "Platform health reconcile").
//
// Needs TENANT_TEST_DATABASE_URL (the migration role: writes app fixtures and the
// analytics_meta watermark rows) and ANALYTICS_READER_URL (reconcile reads
// analytics_meta on the reader login only).
//
// Two agencies, A and B (plus C for the query-count check), all named with this
// run's tag. Reconcile runs over the whole database, so every assertion filters
// on fixture ids; PlatformIssue rows that didn't exist before the run are
// deleted afterwards, with every fixture row.
import pg, { Pool } from "pg";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

pg.defaults.parseInputDatesAsUTC = true;
pg.types.setTypeParser(1114, (v: string) => new Date(`${v.replace(" ", "T")}Z`));

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const READER = process.env.ANALYTICS_READER_URL;
const IN_CI = process.env.CI === "true";
let skipReason = "";
if (!URL_) skipReason = "TENANT_TEST_DATABASE_URL is not set";
else if (!READER) skipReason = "ANALYTICS_READER_URL is not set";
if (IN_CI && skipReason) throw new Error(`the platform health tests must run in CI, but ${skipReason}`);
if (skipReason) console.warn(`[platform health] SKIPPED: ${skipReason}`);
const run = skipReason ? describe.skip : describe;
jest.setTimeout(300_000); // the platform database is remote

jest.mock("@/lib/prisma", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createCountingPrisma } = require("@/lib/__tests__/helpers/query-counter");
  const c = createCountingPrisma(process.env.TENANT_TEST_DATABASE_URL);
  return { __esModule: true, default: c.prisma, prisma: c.prisma, __counter: c };
});

jest.mock("@/lib/notifications/discord", () => ({ notifyDiscordResult: jest.fn(async () => false), notifyDiscord: jest.fn(async () => {}) }));

type Issue = { subjectKey: string; kind: string; agencyId: string | null; clientAccountId: string | null; resolvedAt: Date | null };

run("platform health reconcile", () => {
  const tag = `H3_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  const PLATFORM_CLIENT = `${tag}.apps.googleusercontent.com`;
  let pool: Pool;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after env is set
  let counter: any;
  let health: typeof import("@/lib/platform-health/reconcile");
  let db: typeof import("@/lib/analytics-store/db");
  const preexisting = new Set<string>();
  const clientKeys: number[] = [];
  const clients: string[] = [];
  const agencies = { A: id("agA"), B: id("agB"), C: id("agC"), D: id("agD") };
  let greyExists = false;

  async function mkAgency(agencyId: string) {
    await pool.query(
      `INSERT INTO "Agency" (id, name, "brandName", "replyToEmail", features, "updatedAt")
       VALUES ($1, $1, $1, 'reply@example.invalid', ARRAY['tool:analytics'], now())`,
      [agencyId],
    );
  }
  async function mkClient(name: string, agencyId: string): Promise<string> {
    const cid = id(name);
    const r = await pool.query(
      `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now()) RETURNING "analyticsKey" AS k`,
      [cid, agencyId],
    );
    clientKeys.push(r.rows[0].k);
    clients.push(cid);
    return cid;
  }
  /** One ClientDataSourceId (and its parent) per call; returns the source's analyticsKey. */
  async function mkSource(clientId: string, service: string, n: number): Promise<number> {
    const ds = `${clientId}_ds_${service}`;
    await pool.query(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING`,
      [ds, clientId, service],
    );
    const s = await pool.query(
      `INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", "updatedAt")
       VALUES ($1, $2, $3, $4, now()) RETURNING "analyticsKey" AS k`,
      [`${ds}_${n}`, ds, service, `${tag.toLowerCase()}-${clientId}-${service}-${n}`],
    );
    return s.rows[0].k;
  }
  async function clientKeyOf(clientId: string): Promise<number> {
    return (await pool.query(`SELECT "analyticsKey" AS k FROM "ClientAccount" WHERE id = $1`, [clientId])).rows[0].k;
  }
  async function watermark(clientId: string, sourceKey: number, lastError: string | null, loadedThrough: string | null = null) {
    await pool.query(
      `INSERT INTO analytics_meta.source_watermark (client_key, source_id, loaded_through, last_attempt_at, last_error)
       VALUES ($1, $2, $3::date, now(), $4)`,
      [await clientKeyOf(clientId), sourceKey, loadedThrough, lastError],
    );
  }
  async function issues(): Promise<Issue[]> {
    return (
      await pool.query(
        `SELECT "subjectKey", kind, "agencyId", "clientAccountId", "resolvedAt" FROM "PlatformIssue"
          WHERE "agencyId" LIKE $1 OR "clientAccountId" LIKE $1 OR "subjectKey" LIKE $2 OR "subjectKey" = 'grey:GOOGLE'`,
        [`${tag}%`, `%${tag}%`],
      )
    ).rows;
  }
  const open = (rows: Issue[]) => rows.filter((r) => r.resolvedAt === null);

  // Fixture ids reused across tests.
  const a1 = id("a1");
  const b1 = id("b1");
  const user = id("user");
  const skill = id("skill");
  const automation = id("automation");

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.OUTBOUND_MODE = "off";
    delete process.env.MAGNET_DATABASE_URL;
    process.env.DATABASE_URL = URL_;
    process.env.PLATFORM_GOOGLE_CLIENT_ID = PLATFORM_CLIENT;
    process.env.PLATFORM_GOOGLE_CLIENT_SECRET = "test-secret-only";
    pool = new Pool({ connectionString: URL_, max: 4 });
    counter = (jest.requireMock("@/lib/prisma") as { __counter: unknown }).__counter;
    health = await import("@/lib/platform-health/reconcile");
    db = await import("@/lib/analytics-store/db");

    for (const r of (await pool.query(`SELECT id FROM "PlatformIssue"`)).rows) preexisting.add(r.id);
    greyExists = (await pool.query(`SELECT 1 FROM "PlatformConnection" WHERE service = 'GOOGLE'`)).rowCount === 1;

    await mkAgency(agencies.A);
    await mkAgency(agencies.B);

    // A: one client whose own GA login is BROKEN; 2 GA + 1 GSC sources all login-skipped.
    await mkClient("a1", agencies.A);
    await pool.query(
      `INSERT INTO "ClientConnection" (id, "clientAccountId", service, "secretsEnc", status, "lastError", "oauthClientId", "updatedAt")
       VALUES ($1, $2, 'GOOGLE_GA', 'x', 'BROKEN', 'refresh refused', $3, now())`,
      [id("conn_a1"), a1, PLATFORM_CLIENT],
    );
    for (const [svc, n, fetcher] of [
      ["GOOGLE_GA", 1, "ga4"],
      ["GOOGLE_GA", 2, "ga4"],
      ["GOOGLE_GSC", 1, "gsc"],
    ] as const) {
      const k = await mkSource(a1, svc, n);
      await watermark(a1, k, `${fetcher}: login broken: GOOGLE_GA broken`);
    }

    // B: agency Gmail BROKEN (on the platform client); a client whose every source is login-skipped.
    await pool.query(
      `INSERT INTO "AgencyConnection" (id, "agencyId", service, "secretsEnc", status, "lastError", "oauthClientId", "updatedAt")
       VALUES ($1, $2, 'GOOGLE_GMAIL', 'x', 'BROKEN', $4, $3, now())`,
      [id("gmail_b"), agencies.B, PLATFORM_CLIENT, `invalid_grant ${tag}`],
    );
    await mkClient("b1", agencies.B);
    for (const [svc, fetcher] of [
      ["GOOGLE_GA", "ga4"],
      ["GOOGLE_GSC", "gsc"],
    ] as const) {
      const k = await mkSource(b1, svc, 1);
      await watermark(b1, k, `${fetcher}: login not_connected: no login`);
    }

    // An automation for the SkillRun checks.
    await pool.query(`INSERT INTO "User" (id, email, "updatedAt") VALUES ($1, $2, now())`, [user, `${user}@example.invalid`]);
    await pool.query(
      `INSERT INTO "Skill" (id, name, "displayName", description, "skillType", "inputSchema", "updatedAt")
       VALUES ($1, $1, $1, 'd', 'PROMPT_ONLY', '{}'::jsonb, now())`,
      [skill],
    );
    await pool.query(
      `INSERT INTO "Automation" (id, key, name, "skillId", "cronExpr", "createdById", "updatedAt")
       VALUES ($1, $1, 'Blog posts', $2, '0 0 * * *', $3, now())`,
      [automation, skill, user],
    );
    await pool.query(
      `INSERT INTO "SkillRun" (id, "clientAccountId", "automationId", "skillName", input, status, error, "queuedAt")
       VALUES ($1, $2, $3, 'blog', '{}'::jsonb, 'FAILED', 'sidecar timed out', now() - interval '2 hours')`,
      [id("run1"), a1, automation],
    );
  });

  afterAll(async () => {
    if (!pool) return;
    try {
      const fresh = (await pool.query(`SELECT id FROM "PlatformIssue"`)).rows.map((r) => r.id).filter((x: string) => !preexisting.has(x));
      if (fresh.length) await pool.query(`DELETE FROM "PlatformIssue" WHERE id = ANY($1)`, [fresh]);
      await pool.query(`DELETE FROM "PlatformIssue" WHERE "agencyId" LIKE $1 OR "clientAccountId" LIKE $1 OR "subjectKey" LIKE $2`, [
        `${tag}%`,
        `%${tag}%`,
      ]);
      if (clientKeys.length) {
        await pool.query(`DELETE FROM analytics_meta.source_watermark WHERE client_key = ANY($1)`, [clientKeys]);
        await pool.query(`DELETE FROM analytics_meta.fetch_run WHERE client_key = ANY($1)`, [clientKeys]);
      }
      await pool.query(`DELETE FROM "SkillRun" WHERE id LIKE $1`, [`${tag}%`]);
      // Blog posts, social posts, SEO scans and fixes go with their client (cascade).
      await pool.query(`DELETE FROM "Automation" WHERE id = $1`, [automation]);
      await pool.query(`DELETE FROM "Skill" WHERE id = $1`, [skill]);
      await pool.query(`DELETE FROM "User" WHERE id = $1`, [user]);
      await pool.query(`DELETE FROM "ClientConnection" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "AgencyConnection" WHERE id LIKE $1`, [`${tag}%`]);
      // Data sources and their ids go with the client (cascade; they're never deleted on their own).
      await pool.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}%`]);
      await pool.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}%`]);
    } finally {
      await pool.end();
      await counter?.close();
      await db?.closeAnalyticsPools?.();
    }
  });

  it("one broken client login with three skipped GA/GSC sources is exactly one problem", async () => {
    await health.reconcileIssues();
    const mine = open(await issues()).filter((r) => r.clientAccountId === a1);
    const logins = mine.filter((r) => r.kind === "LOGIN_BROKEN");
    expect(logins).toHaveLength(1);
    expect(logins[0].subjectKey).toBe(`login:ClientConnection:${id("conn_a1")}`);
    expect(mine.filter((r) => r.kind.startsWith("ANALYTICS_"))).toEqual([]);
  });

  it("B's broken agency Gmail turns client email off for B (not for A)", async () => {
    const rows = open(await issues());
    expect(rows.find((r) => r.subjectKey === `sender:${agencies.B}`)?.kind).toBe("CLIENT_EMAIL_OFF");
    expect(rows.find((r) => r.subjectKey === `login:AgencyConnection:${id("gmail_b")}`)?.kind).toBe("LOGIN_BROKEN");
    if (greyExists) expect(rows.find((r) => r.subjectKey === `sender:${agencies.A}`)).toBeUndefined();
  });

  it("no grey account row → GREY_NOT_CONNECTED", async () => {
    const grey = open(await issues()).find((r) => r.subjectKey === "grey:GOOGLE");
    if (greyExists) expect(grey).toBeUndefined();
    else expect(grey?.kind).toBe("GREY_NOT_CONNECTED");
  });

  it("every source skipped still shows problems, never all clear", async () => {
    const rows = open(await issues());
    const forB1 = rows.filter((r) => r.clientAccountId === b1 || r.agencyId === agencies.B || r.subjectKey === "grey:GOOGLE");
    expect(forB1.filter((r) => r.kind !== "CLIENT_EMAIL_OFF").length).toBeGreaterThan(0);
    // The skips belong to a login problem, not to analytics rows.
    expect(rows.filter((r) => r.clientAccountId === b1 && r.kind.startsWith("ANALYTICS_"))).toEqual([]);
    if (greyExists) expect(rows.find((r) => r.subjectKey === `login:ClientAccount:${b1}`)?.kind).toBe("LOGIN_BROKEN");
  });

  it("a later COMPLETED SkillRun resolves the earlier FAILED one", async () => {
    const key = `run:${a1}:${automation}`;
    expect(open(await issues()).find((r) => r.subjectKey === key)?.kind).toBe("AUTOMATION_FAILED");
    await pool.query(
      `INSERT INTO "SkillRun" (id, "clientAccountId", "automationId", "skillName", input, status, "queuedAt", "completedAt")
       VALUES ($1, $2, $3, 'blog', '{}'::jsonb, 'COMPLETED', now() - interval '1 hour', now() - interval '50 minutes')`,
      [id("run2"), a1, automation],
    );
    const r = await health.reconcileIssues();
    expect(r.resolved).toBeGreaterThanOrEqual(1);
    const row = (await issues()).find((x) => x.subjectKey === key);
    expect(row?.resolvedAt).toBeInstanceOf(Date);
  });

  it("reconcileSubject re-checks one subject: a fixed login is gone at once", async () => {
    await pool.query(`UPDATE "ClientConnection" SET status = 'CONNECTED', "lastError" = NULL WHERE id = $1`, [id("conn_a1")]);
    const key = `login:ClientConnection:${id("conn_a1")}`;
    await health.reconcileSubject(key);
    expect((await issues()).find((r) => r.subjectKey === key)?.resolvedAt).toBeInstanceOf(Date);
    await pool.query(`UPDATE "ClientConnection" SET status = 'BROKEN', "lastError" = 'refresh refused' WHERE id = $1`, [id("conn_a1")]);
    await health.reconcileSubject(key);
    expect((await issues()).find((r) => r.subjectKey === key)?.resolvedAt).toBeNull();
  });


  it("a later QUEUED or RUNNING run never clears a failure (final review I2)", async () => {
    const key = `run:${b1}:${automation}`;
    await pool.query(
      `INSERT INTO "SkillRun" (id, "clientAccountId", "automationId", "skillName", input, status, error, "queuedAt")
       VALUES ($1, $2, $3, 'blog', '{}'::jsonb, 'FAILED', 'wordpress 401', now() - interval '3 hours'),
              ($4, $2, $3, 'blog', '{}'::jsonb, 'QUEUED', NULL, now() - interval '2 hours'),
              ($5, $2, $3, 'blog', '{}'::jsonb, 'RUNNING', NULL, now() - interval '1 hour')`,
      [id("runb_f"), b1, automation, id("runb_q"), id("runb_r")],
    );
    await health.reconcileIssues();
    expect(open(await issues()).find((r) => r.subjectKey === key)?.kind).toBe("AUTOMATION_FAILED");
    // CANCELLED isn't a success either.
    await pool.query(`UPDATE "SkillRun" SET status = 'CANCELLED' WHERE id = $1`, [id("runb_r")]);
    await health.reconcileIssues();
    expect(open(await issues()).find((r) => r.subjectKey === key)).toBeDefined();
  });

  it("a failure older than 7 days stays open until a later success", async () => {
    const old = await mkClient("a_old", agencies.A);
    const key = `run:${old}:${automation}`;
    await pool.query(
      `INSERT INTO "SkillRun" (id, "clientAccountId", "automationId", "skillName", input, status, error, "queuedAt")
       VALUES ($1, $2, $3, 'blog', '{}'::jsonb, 'COMPLETED', NULL, now() - interval '30 days'),
              ($4, $2, $3, 'blog', '{}'::jsonb, 'FAILED', 'monthly run failed', now() - interval '20 days')`,
      [id("runo_ok"), old, automation, id("runo_f")],
    );
    await health.reconcileIssues();
    expect(open(await issues()).find((r) => r.subjectKey === key)?.kind).toBe("AUTOMATION_FAILED");
    await pool.query(
      `INSERT INTO "SkillRun" (id, "clientAccountId", "automationId", "skillName", input, status, "queuedAt", "completedAt")
       VALUES ($1, $2, $3, 'blog', '{}'::jsonb, 'COMPLETED', now() - interval '1 day', now() - interval '1 day')`,
      [id("runo_ok2"), old, automation],
    );
    await health.reconcileIssues();
    expect((await issues()).find((r) => r.subjectKey === key)?.resolvedAt).toBeInstanceOf(Date);
  });

  it("failed publishes are problems until the same item succeeds (final review I7)", async () => {
    const post = id("post1");
    await pool.query(
      `INSERT INTO "BlogPost" (id, "clientAccountId", "topicSource", topic, keyword, title, slug, "metaDescription", html, status, error, "updatedAt")
       VALUES ($1, $2, 'AGENT', 't', 'k', 'Spring tune-up', 'spring', 'm', '<p>x</p>', 'PARTIAL', 'WordPress 401', now())`,
      [post, a1],
    );
    await pool.query(
      `INSERT INTO "SocialPost" (id, "blogPostId", channel, text, status, error) VALUES ($1, $2, 'FACEBOOK', 'hi', 'FAILED', 'token expired')`,
      [id("social1"), post],
    );
    await pool.query(`INSERT INTO "SeoScan" (id, "clientAccountId", status) VALUES ($1, $2, 'DONE')`, [id("scan1"), a1]);
    await pool.query(
      `INSERT INTO "SeoFix" (id, "clientAccountId", "scanId", type, status, "pageUrl", "pageUrlRaw", evidence, current, draft, "liveCheck", "liveCheckTries", "doneAt", "updatedAt")
       VALUES ($1, $2, $3, 'TITLE_META', 'DONE', 'https://a1.test/x', 'https://a1.test/x', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, 'NOT_FOUND', 7, now() - interval '3 days', now())`,
      [id("fix1"), a1, id("scan1")],
    );
    await health.reconcileIssues();
    const rows = open(await issues());
    for (const key of [`publish:blog:${post}`, `publish:social:${id("social1")}`, `seofix:${id("fix1")}`]) {
      const r = rows.find((x) => x.subjectKey === key);
      expect(r).toMatchObject({ kind: "AUTOMATION_FAILED", agencyId: agencies.A, clientAccountId: a1 });
    }
    // Fix links open the client's agency's portal tool page (Task 10 M3).
    const hrefs = await pool.query(`SELECT "subjectKey", "fixHref" FROM "PlatformIssue" WHERE "subjectKey" = ANY($1)`, [
      [`publish:blog:${post}`, `publish:social:${id("social1")}`, `seofix:${id("fix1")}`],
    ]);
    const hrefOf = new Map(hrefs.rows.map((r: { subjectKey: string; fixHref: string }) => [r.subjectKey, r.fixHref]));
    expect(hrefOf.get(`publish:blog:${post}`)).toBe(`/admin/agencies/${agencies.A}/tools/content`);
    expect(hrefOf.get(`publish:social:${id("social1")}`)).toBe(`/admin/agencies/${agencies.A}/tools/content`);
    expect(hrefOf.get(`seofix:${id("fix1")}`)).toBe(`/admin/agencies/${agencies.A}/tools/seo-fixes`);

    await pool.query(`UPDATE "BlogPost" SET status = 'PUBLISHED', "wpPostId" = 1, "wpUrl" = 'https://a1.test/spring', error = NULL WHERE id = $1`, [post]);
    await pool.query(`UPDATE "SocialPost" SET status = 'PUBLISHED', error = NULL WHERE id = $1`, [id("social1")]);
    await pool.query(`UPDATE "SeoFix" SET "liveCheck" = 'LIVE' WHERE id = $1`, [id("fix1")]);
    await health.reconcileSubjects([`publish:blog:${post}`, `publish:social:${id("social1")}`, `seofix:${id("fix1")}`]);
    const after = await issues();
    for (const key of [`publish:blog:${post}`, `publish:social:${id("social1")}`, `seofix:${id("fix1")}`]) {
      expect(after.find((x) => x.subjectKey === key)?.resolvedAt).toBeInstanceOf(Date);
    }
  });

  it("a failed Drive delivery with no WordPress error is a publish problem until it is delivered", async () => {
    const post = id("post_drive");
    await pool.query(
      `INSERT INTO "BlogPost" (id, "clientAccountId", "topicSource", topic, keyword, title, slug, "metaDescription", html, status, "driveError", "updatedAt")
       VALUES ($1, $2, 'AGENT', 't', 'k', 'Drive only', 'drive-only', 'm', '<p>x</p>', 'FAILED', 'This client has no Drive folder yet.', now())`,
      [post, a1],
    );
    await health.reconcileIssues();
    const row = open(await issues()).find((x) => x.subjectKey === `publish:blog:${post}`);
    expect(row).toMatchObject({ kind: "AUTOMATION_FAILED", agencyId: agencies.A, clientAccountId: a1 });
    const msg = await pool.query(`SELECT message FROM "PlatformIssue" WHERE "subjectKey" = $1`, [`publish:blog:${post}`]);
    expect(msg.rows[0].message).toContain("no Drive folder");
    await pool.query(`UPDATE "BlogPost" SET status = 'PUBLISHED', "driveError" = NULL, "driveDeliveredAt" = now() WHERE id = $1`, [post]);
    await health.reconcileSubjects([`publish:blog:${post}`]);
    expect((await issues()).find((x) => x.subjectKey === `publish:blog:${post}`)?.resolvedAt).toBeInstanceOf(Date);
  });

  it("a reconnected agency login clears at once through the Fix hook (final review I3)", async () => {
    const key = `login:AgencyConnection:${id("gmail_b")}`;
    await health.reconcileIssues();
    expect(open(await issues()).find((r) => r.subjectKey === key)).toBeDefined();
    await pool.query(`UPDATE "AgencyConnection" SET status = 'CONNECTED', "lastError" = NULL WHERE id = $1`, [id("gmail_b")]);
    const { reconcileAfterFix, agencyFixSelectors } = await import("@/lib/platform-health/after-fix");
    await reconcileAfterFix(agencyFixSelectors(agencies.B));
    expect((await issues()).find((r) => r.subjectKey === key)?.resolvedAt).toBeInstanceOf(Date);
    // A resolved issue is never in the digest (it reads open rows only).
    const sent: string[] = [];
    const discord = jest.requireMock("@/lib/notifications/discord") as { notifyDiscordResult: jest.Mock };
    discord.notifyDiscordResult.mockImplementation(async (_c: string, p: { content: string }) => {
      sent.push(p.content);
      return false; // nothing is marked alerted
    });
    const { sendHealthDigest } = await import("@/lib/platform-health/alerts");
    const openRows = await pool.query(`SELECT id FROM "PlatformIssue" WHERE "subjectKey" = $1 AND "resolvedAt" IS NULL`, [key]);
    expect(openRows.rowCount).toBe(0);
    await sendHealthDigest();
    expect(sent.join("\n")).not.toContain(`invalid_grant ${tag}`);
    // Put it back for the tests below.
    await pool.query(`UPDATE "AgencyConnection" SET status = 'BROKEN', "lastError" = $2 WHERE id = $1`, [id("gmail_b"), `invalid_grant ${tag}`]);
  });

  it("query count is the same for 2 and for 20 clients", async () => {
    await mkAgency(agencies.C);
    const addClients = async (from: number, to: number) => {
      for (let i = from; i < to; i++) {
        const cid = await mkClient(`c${i}`, agencies.C);
        const k = await mkSource(cid, "GOOGLE_GA", 1);
        await watermark(cid, k, "ga4: permission denied", null);
        await pool.query(
          `INSERT INTO "SkillRun" (id, "clientAccountId", "automationId", "skillName", input, status, error, "queuedAt")
           VALUES ($1, $2, $3, 'blog', '{}'::jsonb, 'TIMEOUT', 'timed out', now() - interval '3 hours')`,
          [id(`run_c${i}`), cid, automation],
        );
      }
    };
    const readerCalls = jest.spyOn(db, "withReader");
    const measure = async () => {
      counter.reset();
      readerCalls.mockClear();
      await health.reconcileIssues();
      return { prisma: counter.count(), reader: readerCalls.mock.calls.length };
    };

    await health.reconcileIssues(); // settle earlier tests' state
    await addClients(0, 2);
    const two = await measure();
    await addClients(2, 20);
    const twenty = await measure();
    readerCalls.mockRestore();

    expect(twenty).toEqual(two);
    const rows = open(await issues()).filter((r) => r.agencyId === agencies.C);
    expect(rows.filter((r) => r.kind === "ANALYTICS_FAILING")).toHaveLength(20);
    expect(rows.filter((r) => r.kind === "AUTOMATION_FAILED")).toHaveLength(20);
  });
  it("onboarding summary: same query count for 2 and 20 clients, and the same counts as the matrix (I8, I9)", async () => {
    const onboarding = await import("@/lib/platform-health/onboarding");
    await mkAgency(agencies.D);
    const addClients = async (from: number, to: number) => {
      for (let i = from; i < to; i++) {
        const cid = await mkClient(`d${i}`, agencies.D);
        // Every third client lacks Drive; the rest have every required service.
        await pool.query(`UPDATE "ClientAccount" SET website = 'https://d.test', "clientDrive" = $2 WHERE id = $1`, [cid, i % 3 === 0 ? null : "drive"]);
        for (const svc of ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA"]) await mkSource(cid, svc, 1);
        // Client d1 has its own working GA login: the agency's broken one doesn't touch it.
        if (i === 1) {
          await pool.query(
            `INSERT INTO "ClientConnection" (id, "clientAccountId", service, "secretsEnc", status, "oauthClientId", "updatedAt")
             VALUES ($1, $2, 'GOOGLE_GA', 'x', 'CONNECTED', $3, now())`,
            [id("conn_d1"), cid, PLATFORM_CLIENT],
          );
        }
      }
    };
    const measure = async () => {
      counter.reset();
      const s = await onboarding.onboardingSummary({ agencyId: agencies.D });
      return { s, n: counter.count() };
    };
    const fromMatrix = async () => {
      const m = (await onboarding.onboardingMatrix({ agencyId: agencies.D }))[0];
      return { complete: m.clients.filter((c) => c.complete).length, total: m.clients.length };
    };

    await addClients(0, 2);
    const two = await measure();
    expect(two.s[0]).toMatchObject({ agencyId: agencies.D, ...(await fromMatrix()) });
    expect(two.s[0].total).toBe(2);
    await addClients(2, 20);
    const twenty = await measure();
    expect(twenty.n).toBe(two.n);
    expect(twenty.s[0]).toMatchObject(await fromMatrix());
    expect(twenty.s[0].total).toBe(20);

    // The agency's own GA login breaks: every client resolving to it shows BROKEN.
    await pool.query(
      `INSERT INTO "AgencyConnection" (id, "agencyId", service, "secretsEnc", status, "lastError", "oauthClientId", "updatedAt")
       VALUES ($1, $2, 'GOOGLE_GA', 'x', 'BROKEN', 'invalid_grant', $3, now())`,
      [id("ga_d"), agencies.D, PLATFORM_CLIENT],
    );
    await health.reconcileIssues();
    const m = (await onboarding.onboardingMatrix({ agencyId: agencies.D }))[0];
    const d1 = m.clients.find((c) => c.id === id("d1"))!;
    const d2 = m.clients.find((c) => c.id === id("d2"))!;
    expect(d1.cells.GOOGLE_GA).toBe("CONNECTED");
    expect(d2.cells.GOOGLE_GA).toBe("BROKEN");
    const after = await onboarding.onboardingSummary({ agencyId: agencies.D });
    expect(after[0]).toMatchObject({ total: 20, complete: m.clients.filter((c) => c.complete).length });
    // Only d1 (Drive and its own GA login), unless the grey account (GBP and GSC here) is down too.
    const greyDown =
      open(await issues()).some((r) => r.subjectKey === "grey:GOOGLE") ||
      ((await pool.query(`SELECT 1 FROM "PlatformConnection" WHERE service = 'GOOGLE' AND status <> 'CONNECTED'`)).rowCount ?? 0) > 0;
    expect(after[0].complete).toBe(greyDown ? 0 : 1);
  });
});
