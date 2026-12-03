// Task C5 against a real platform_* database: retention drops a detail
// partition older than 16 months, nulls personal fields older than 25 months
// (rows kept), prunes unreferenced old dictionary entries, and the fetch worker
// records a failed fetch_run outside the load transaction.
// Run with `npm run test:analytics-jobs`.
//
// Needs:
//   ANALYTICS_TEST_DATABASE_URL  the migration role (owns the analytics tables:
//                                creates the fixture partitions, and is the
//                                maintenance login for DETACH/DROP)
//   ANALYTICS_WRITER_URL         the writer login
// Safety: every row belongs to C5_ fixture clients; the two partitions are
// created here for months in the year 2000 (no real data is that old) and are
// the only leaves retention may touch (opts.leaves); nulling and pruning are
// scoped to the fixture client keys. Everything is removed afterwards.
import { execFileSync } from "child_process";
import { randomBytes } from "crypto";
import { Client } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import type * as DbModule from "@/lib/analytics-store/db";
import type * as MaintModule from "@/lib/analytics-store/maintenance";
import type * as WorkerModule from "@/lib/analytics-store/fetch-worker";

jest.setTimeout(240_000);

const ADMIN_URL = process.env.ANALYTICS_TEST_DATABASE_URL;
const WRITER_URL = process.env.ANALYTICS_WRITER_URL;
const GROUPS = ["analytics_writer", "analytics_reader", "analytics_tenant", "analytics_backup"];
const LAST_MIGRATION = "0008";
const IN_CI = process.env.CI === "true";

if (ADMIN_URL) assertPlatformDatabase(ADMIN_URL);
if (WRITER_URL) assertPlatformDatabase(WRITER_URL);

function probe(): { groups: number; applied: boolean } | null {
  if (!ADMIN_URL) return null;
  const script = `
    const { Client } = require("pg");
    (async () => {
      const c = new Client({ connectionString: process.env.ANALYTICS_TEST_DATABASE_URL });
      await c.connect();
      const g = await c.query("SELECT count(*)::int AS n FROM pg_roles WHERE rolname = ANY($1)", [${JSON.stringify(GROUPS)}]);
      const t = await c.query("SELECT to_regclass('analytics_meta.migrations') IS NOT NULL AS t");
      let applied = false;
      if (t.rows[0].t) {
        const a = await c.query("SELECT 1 FROM analytics_meta.migrations WHERE version = '${LAST_MIGRATION}'");
        applied = a.rowCount === 1;
      }
      await c.end();
      process.stdout.write(JSON.stringify({ groups: g.rows[0].n, applied }));
    })().catch((e) => { process.stderr.write(String(e && e.message)); process.exit(1); });
  `;
  return JSON.parse(execFileSync(process.execPath, ["-e", script], { encoding: "utf8", env: process.env, cwd: process.cwd() }));
}

const state = probe();
let skipReason = "";
if (!state) skipReason = "ANALYTICS_TEST_DATABASE_URL is not set";
else if (state.groups < GROUPS.length) skipReason = "the analytics group roles don't exist yet (analytics-db/bootstrap-roles.sql)";
else if (!state.applied) skipReason = `analytics migrations through ${LAST_MIGRATION} are not applied`;
else if (!WRITER_URL) skipReason = "ANALYTICS_WRITER_URL is not set";
if (IN_CI && skipReason) throw new Error(`the analytics jobs tests must run in CI, but ${skipReason}`);
if (skipReason) console.warn(`[analytics jobs] SKIPPED: ${skipReason}`);
const run = skipReason ? describe.skip : describe;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

run("analytics retention and fetch failures (design §6–8)", () => {
  const tag = `C5_${randomBytes(3).toString("hex")}`;
  const lower = tag.toLowerCase();
  const id = (s: string) => `${tag}_${s}`;
  const gscLeaf = `gsc_query_page_day_${lower}`;
  const lsaLeaf = `lsa_lead_${lower}`;
  const createdLeaves: string[] = [];
  let admin: Client;
  let db: typeof DbModule;
  let maint: typeof MaintModule;
  let worker: typeof WorkerModule;
  let clientKey = 0;
  let gscSource = 0;
  const today = isoDay(new Date());
  const w = <T>(fn: (q: DbModule.Queryable) => Promise<T>) => db.withWriter(fn);

  beforeAll(async () => {
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    db = await import("@/lib/analytics-store/db");
    maint = await import("@/lib/analytics-store/maintenance");
    worker = await import("@/lib/analytics-store/fetch-worker");

    await admin.query(`INSERT INTO "Agency" (id, name, "brandName", "updatedAt") VALUES ($1, $1, $1, now())`, [id("agency")]);
    const c = await admin.query(
      `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now()) RETURNING "analyticsKey" AS k`,
      [id("client"), id("agency")],
    );
    clientKey = c.rows[0].k;
    await admin.query(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, 'GOOGLE_GSC', now())`,
      [id("ds"), id("client")],
    );
    const s = await admin.query(
      `INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", "updatedAt")
       VALUES ($1, $2, 'GOOGLE_GSC', $3, now()) RETURNING "analyticsKey" AS k`,
      [id("src"), id("ds"), `sc-domain:${lower}.example`],
    );
    gscSource = s.rows[0].k;

    // Fixture partitions in 2000 (the migration role owns the parents).
    await admin.query(
      `CREATE TABLE analytics_fact.${gscLeaf} PARTITION OF analytics_fact.gsc_query_page_day FOR VALUES FROM ('2000-01-01') TO ('2000-02-01')`,
    );
    createdLeaves.push(gscLeaf);
    await admin.query(
      `CREATE TABLE analytics_fact.${lsaLeaf} PARTITION OF analytics_fact.lsa_lead FOR VALUES FROM ('2000-02-01') TO ('2000-03-01')`,
    );
    createdLeaves.push(lsaLeaf);
    await w((q) => q.query("SELECT analytics_meta.ensure_partitions()"));

    // Dictionary: one old unreferenced entry, one old but still referenced, one recent.
    const dict = async (text: string, lastSeen: string) =>
      (
        await w((q) =>
          q.query(
            `INSERT INTO analytics_dim.gsc_query (client_key, query_text, text_hash, last_seen)
             VALUES ($1, $2, substring(sha256(convert_to($2, 'UTF8')) from 1 for 16), $3::date) RETURNING query_id`,
            [clientKey, text, lastSeen],
          ),
        )
      ).rows[0].query_id as string;
    const qOld = await dict(`${tag} old`, "2000-01-10");
    const qRef = await dict(`${tag} referenced`, "2000-01-10");
    await dict(`${tag} recent`, today);
    const pageId = (
      await w((q) =>
        q.query(
          `INSERT INTO analytics_dim.gsc_page (client_key, page_url, text_hash, last_seen)
           VALUES ($1, $2, substring(sha256(convert_to($2, 'UTF8')) from 1 for 16), $3::date) RETURNING page_id`,
          [clientKey, `https://${lower}.example/`, today],
        ),
      )
    ).rows[0].page_id;
    await w(async (q) => {
      // An old detail row (in the fixture partition) and a current one that keeps qRef referenced.
      await q.query(
        `INSERT INTO analytics_fact.gsc_query_page_day (client_key, source_id, day, query_id, page_id, clicks, impressions)
         VALUES ($1, $2, '2000-01-15', $3, $4, 1, 10), ($1, $2, $5::date, $6, $4, 2, 20)`,
        [clientKey, gscSource, qOld, pageId, today, qRef],
      );
      await q.query(
        `INSERT INTO analytics_fact.lsa_lead
           (client_key, source_id, day, lead_id, created_at, lead_type, category, charged, consumer_name, consumer_phone, consumer_email)
         VALUES ($1, $2, '2000-02-10', 'old', '2000-02-10T12:00:00Z', 'PHONE_CALL', 'plumber', true, 'Old Name', '+15550000', 'old@example.com'),
                ($1, $2, $3::date, 'new', now(), 'MESSAGE', 'plumber', false, 'New Name', '+15551111', 'new@example.com')`,
        [clientKey, gscSource, today],
      );
    });
  });

  afterAll(async () => {
    if (db && clientKey) {
      await w(async (q) => {
        const t = await q.query(
          `SELECT n.nspname || '.' || c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname IN ('analytics_dim', 'analytics_fact', 'analytics_agg') AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
        );
        for (const r of t.rows) await q.query(`DELETE FROM ${r.t} WHERE client_key = $1`, [clientKey]);
        for (const m of ["fetch_run", "source_watermark", "source_day_status"]) {
          await q.query(`DELETE FROM analytics_meta.${m} WHERE client_key = $1`, [clientKey]);
        }
      }).catch((e) => console.error("[analytics jobs] cleanup failed", e));
    }
    if (admin) {
      // Only the leaves this suite created, and only if retention left them.
      for (const leaf of createdLeaves) {
        if (!leaf.includes(lower)) continue;
        await admin.query(`DROP TABLE IF EXISTS analytics_fact.${leaf}`).catch((e) => console.error("[analytics jobs] drop failed", e));
      }
      await admin.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}\\_%`]).catch(() => {});
      await admin.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}\\_%`]).catch(() => {});
      const left = await admin.query(`SELECT count(*)::int AS n FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}\\_%`]);
      expect(left.rows[0].n).toBe(0);
      await admin.end().catch(() => {});
    }
    await db?.closeAnalyticsPools();
  });

  it("retention drops the >16-month partition, nulls >25-month personal fields and prunes the dictionary", async () => {
    const result = await maint.runAnalyticsRetention(new Date(), { leaves: [gscLeaf], clientKeys: [clientKey], maintUrl: ADMIN_URL! });

    expect(result.dropped).toEqual([gscLeaf]);
    const gone = await admin.query(`SELECT to_regclass($1) AS r`, [`analytics_fact.${gscLeaf}`]);
    expect(gone.rows[0].r).toBeNull();
    const detail = await w((q) => q.query(`SELECT day::text FROM analytics_fact.gsc_query_page_day WHERE client_key = $1`, [clientKey]));
    expect(detail.rows.map((r) => r.day)).toEqual([today]);
    // The real partitions are still there.
    const current = await admin.query(
      `SELECT count(*)::int AS n FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent
        WHERE p.oid = 'analytics_fact.gsc_query_page_day'::regclass`,
    );
    expect(current.rows[0].n).toBeGreaterThanOrEqual(4);

    // Personal fields: nulled on the old lead only; both rows (the counts) stay.
    expect(result.nulled.lsa_lead).toBe(1);
    const leads = await w((q) =>
      q.query(
        `SELECT lead_id, lead_type, category, charged, consumer_name, consumer_phone, consumer_email, personal_nulled_at IS NOT NULL AS nulled
           FROM analytics_fact.lsa_lead WHERE client_key = $1 ORDER BY lead_id`,
        [clientKey],
      ),
    );
    expect(leads.rows).toEqual([
      { lead_id: "new", lead_type: "MESSAGE", category: "plumber", charged: false, consumer_name: "New Name", consumer_phone: "+15551111", consumer_email: "new@example.com", nulled: false },
      { lead_id: "old", lead_type: "PHONE_CALL", category: "plumber", charged: true, consumer_name: null, consumer_phone: null, consumer_email: null, nulled: true },
    ]);

    // Dictionary: only the old, unreferenced entry went.
    const dict = await w((q) => q.query(`SELECT query_text FROM analytics_dim.gsc_query WHERE client_key = $1 ORDER BY 1`, [clientKey]));
    expect(dict.rows.map((r) => r.query_text)).toEqual([`${tag} recent`, `${tag} referenced`]);

    // A second run finds nothing more to do.
    const again = await maint.runAnalyticsRetention(new Date(), { leaves: [gscLeaf], clientKeys: [clientKey], maintUrl: ADMIN_URL! });
    expect(again.dropped).toEqual([]);
    expect(again.nulled.lsa_lead).toBe(0);
  });

  it("retention without a maintenance login still nulls and prunes, then reports the skipped drop", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await expect(maint.runAnalyticsRetention(new Date(), { leaves: [lsaLeaf], clientKeys: [clientKey], maintUrl: null })).rejects.toThrow(
      /ANALYTICS_MAINT_URL is not set/,
    );
    warn.mockRestore();
    const still = await admin.query(`SELECT to_regclass($1) AS r`, [`analytics_fact.${lsaLeaf}`]);
    expect(still.rows[0].r).not.toBeNull();
  });

  it("the partition monitor, disk check, month close and parent ANALYZE run against the real catalog", async () => {
    // ensure_partitions() is idempotent (the C2 migration already ran it); next month's leaf exists.
    expect(await maint.runPartitionMonitor()).toBeGreaterThanOrEqual(0);
    maint.__resetDiskCacheForTests();
    const disk = await maint.diskCheck();
    expect(disk.red).toBe(false);
    expect(disk.detail).toMatch(/^database \d+\.\d GB of 50 GB$/);
    // As the owner, on its own autocommit connection (no transaction block).
    const parents = await maint.withMaintenance("parent ANALYZE", (c) => maint.analyzeParents(c), ADMIN_URL!);
    expect(parents).toEqual(expect.arrayContaining(["gsc_query_page_day", "lsa_lead", "ghl_form"]));
    expect(Array.isArray(await maint.withMaintenance("month close", (c) => maint.vacuumClosedMonth(c, new Date()), ADMIN_URL!))).toBe(true);
    // The writer isn't the owner, so it is refused before any statement runs.
    await expect(maint.withMaintenance("parent ANALYZE", (c) => maint.analyzeParents(c), WRITER_URL!)).rejects.toThrow(/own/);
  });

  it("the worker records a failed fetch_run (and the watermark error) when a fetch fails", async () => {
    const source = {
      sourceId: gscSource,
      clientAccountId: id("client"),
      agencyId: id("agency"),
      kind: "GOOGLE_GSC" as const,
      externalId: "x",
      timeZone: null,
      currency: null,
      active: true,
      linkStatus: null,
    };
    const load = jest.fn();
    const deps = {
      loadSource: async () => source,
      fetch: async () => {
        throw new Error(`${tag} upstream 500`);
      },
      load,
      recordFailure: worker.recordFetchFailure,
      outboundMode: () => "off" as const,
    };
    const job = { sourceId: gscSource, fetcher: "gsc" as const, from: "2026-11-27", to: "2026-11-30", runKind: "nightly" as const, planDay: "2026-12-03" };
    // Not the last attempt: retried by BullMQ, nothing recorded yet.
    await expect(worker.runFetchJob(job, `${tag}-job`, deps, { final: false })).rejects.toThrow("upstream 500");
    // The last attempt is recorded.
    await expect(worker.runFetchJob(job, `${tag}-job`, deps, { final: true })).rejects.toThrow("upstream 500");
    expect(load).not.toHaveBeenCalled();

    const runs = await w((q) =>
      q.query(
        `SELECT source_id, job_id, run_kind, window_start::text AS ws, window_end::text AS we, status, error, finished_at IS NOT NULL AS done
           FROM analytics_meta.fetch_run WHERE client_key = $1 AND job_id = $2`,
        [clientKey, `${tag}-job`],
      ),
    );
    expect(runs.rows).toEqual([
      { source_id: gscSource, job_id: `${tag}-job`, run_kind: "nightly", ws: "2026-11-27", we: "2026-11-30", status: "failed", error: `gsc: ${tag} upstream 500`, done: true },
    ]);
    const wm = await w((q) => q.query(`SELECT last_error FROM analytics_meta.source_watermark WHERE client_key = $1 AND source_id = $2`, [clientKey, gscSource]));
    expect(wm.rows[0].last_error).toBe(`gsc: ${tag} upstream 500`);
  });

  it("a login refusal is recorded once per window as `skipped` (migration 0009)", async () => {
    const has0009 = (await admin.query("SELECT 1 FROM analytics_meta.migrations WHERE version = '0009'")).rowCount === 1;
    if (!has0009) {
      if (IN_CI) throw new Error("migration 0009 must be applied in CI");
      console.warn("[analytics jobs] SKIPPED the skipped-status check: migration 0009 isn't applied to this database yet");
      return;
    }
    const { ClientLoginError } = await import("@/lib/platform/client-login");
    const source = {
      sourceId: gscSource,
      clientAccountId: id("client"),
      agencyId: id("agency"),
      kind: "GOOGLE_GSC" as const,
      externalId: "x",
      timeZone: null,
      currency: null,
      active: true,
      linkStatus: null,
    };
    const out = await worker.runFetchJob(
      { sourceId: gscSource, fetcher: "gsc", from: "2026-11-27", to: "2026-11-30", runKind: "nightly", planDay: "2026-12-03" },
      `${tag}-job2`,
      {
        loadSource: async () => source,
        fetch: async () => {
          throw new ClientLoginError("broken", "GOOGLE_GSC", "GREY");
        },
        load: jest.fn(),
        recordFailure: worker.recordFetchFailure,
        outboundMode: () => "off",
      },
    );
    expect(out).toEqual({ status: "skipped", reason: "login broken" });
    const r2 = await w((q) => q.query(`SELECT status, error FROM analytics_meta.fetch_run WHERE client_key = $1 AND job_id = $2`, [clientKey, `${tag}-job2`]));
    expect(r2.rows).toHaveLength(1);
    expect(r2.rows[0].status).toBe("skipped");
    expect(r2.rows[0].error).toMatch(/^gsc: login broken/);
  });

  it("all tables of a window load in one transaction: a failure in a later table leaves none of them", async () => {
    const { loadWindows } = await import("@/lib/analytics-store/load");
    const day = today;
    const before = await w((q) =>
      q.query(`SELECT count(*)::int AS n FROM analytics_agg.gsc_day WHERE client_key = $1 AND source_id = $2 AND day = $3::date`, [clientKey, gscSource, day]),
    );
    await expect(
      loadWindows([
        { sourceId: gscSource, table: "gsc_query_page_day", from: day, to: day, rows: [], totals: [{ day, clicks: 9, impressions: 90, position_x_impr: 270 }] },
        // The source is Search Console: the CallRail table is refused after the first table's work.
        { sourceId: gscSource, table: "callrail_call", from: day, to: day, rows: [], totals: [{ day, calls: 0, answered_calls: 0, first_time_calls: 0, duration_seconds: 0 }] },
      ]),
    ).rejects.toThrow(/needs CALLRAIL/);
    const after = await w((q) =>
      q.query(`SELECT count(*)::int AS n FROM analytics_agg.gsc_day WHERE client_key = $1 AND source_id = $2 AND day = $3::date`, [clientKey, gscSource, day]),
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
    const status = await w((q) =>
      q.query(`SELECT count(*)::int AS n FROM analytics_meta.source_day_status WHERE client_key = $1 AND source_id = $2 AND day = $3::date`, [clientKey, gscSource, day]),
    );
    expect(status.rows[0].n).toBe(0);
    // Two loads in one transaction succeed together (the second recreates the temp stage).
    const input = { sourceId: gscSource, table: "gsc_query_page_day" as const, from: day, to: day, rows: [], totals: [{ day, clicks: 9, impressions: 90, position_x_impr: 270 }] };
    const res = await loadWindows([input, { ...input }]);
    expect(res).toHaveLength(2);
    const agg = await w((q) =>
      q.query(`SELECT clicks FROM analytics_agg.gsc_day WHERE client_key = $1 AND source_id = $2 AND day = $3::date`, [clientKey, gscSource, day]),
    );
    expect(agg.rows.map((r) => Number(r.clicks))).toEqual([9]);
  });
});
