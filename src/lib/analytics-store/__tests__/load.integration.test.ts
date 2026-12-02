// Analytics load engine (Task C3) against a real platform_* database, as the
// writer role. Run with `npm run test:analytics-load`.
//
// Needs:
//   ANALYTICS_TEST_DATABASE_URL  the migration role (creates the app-table fixtures)
//   ANALYTICS_WRITER_URL         the writer login (loadWindow runs as it)
// and analytics-db/bootstrap-roles.sql run by a superuser plus migrations 0001–0008
// applied. Until then the suite SKIPS with a message; in CI (CI=true) it fails.
//
// Fixtures are prefixed C3_ (app tables) and removed afterwards together with
// every analytics row of their client keys.
import { execFileSync } from "child_process";
import { randomBytes } from "crypto";
import { Client } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import type * as LoadModule from "@/lib/analytics-store/load";
import type * as DbModule from "@/lib/analytics-store/db";

jest.setTimeout(240_000); // the platform database may be remote

const ADMIN_URL = process.env.ANALYTICS_TEST_DATABASE_URL;
const WRITER_URL = process.env.ANALYTICS_WRITER_URL;
const GROUPS = ["analytics_writer", "analytics_reader", "analytics_tenant", "analytics_backup"];
const LAST_MIGRATION = "0008";
const IN_CI = process.env.CI === "true";

if (ADMIN_URL) assertPlatformDatabase(ADMIN_URL);
if (WRITER_URL) assertPlatformDatabase(WRITER_URL);

/** Synchronous probe (jest decides skip/run while collecting). */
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
  const out = execFileSync(process.execPath, ["-e", script], { encoding: "utf8", env: process.env, cwd: process.cwd() });
  return JSON.parse(out);
}

const state = probe();
let skipReason = "";
if (!state) skipReason = "ANALYTICS_TEST_DATABASE_URL is not set";
else if (state.groups < GROUPS.length)
  skipReason =
    "the analytics group roles don't exist yet: a superuser must run analytics-db/bootstrap-roles.sql (analytics-db/README.md)";
else if (!state.applied)
  skipReason = `analytics migrations through ${LAST_MIGRATION} are not applied: run \`npx tsx analytics-db/migrate.ts\``;
else if (!WRITER_URL) skipReason = "ANALYTICS_WRITER_URL is not set";

if (IN_CI && skipReason) throw new Error(`the analytics load tests must run in CI, but ${skipReason}`);
if (skipReason) console.warn(`[analytics load] SKIPPED: ${skipReason}`);

const run = skipReason ? describe.skip : describe;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
}

run("loadWindow (analytics store design §6)", () => {
  const tag = `C3_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let admin: Client;
  let load: typeof LoadModule;
  let db: typeof DbModule;
  const clientKeys: number[] = [];
  const src: Record<string, number> = {}; // gscA, gscA2, ga, gbp, ads, gscB
  const client: Record<string, number> = {};
  // Days inside the current month (ensure_partitions covers it plus 3 ahead).
  const now = new Date();
  const m0 = isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const m1 = isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
  const d1 = m0;
  const d2 = addDays(m0, 1);
  const d3 = addDays(m0, 2);

  const w = <T>(fn: (q: DbModule.Queryable) => Promise<T>) => db.withWriter(fn);
  const rowsOf = async (sql: string, params: unknown[]) => w(async (q) => (await q.query(sql, params)).rows);

  async function addSource(clientId: string, service: string, key: string) {
    await admin.query(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, $3, now())
       ON CONFLICT ("clientAccountId", service) DO NOTHING`,
      [id(`ds_${clientId}_${service}`), id(clientId), service],
    );
    const r = await admin.query(
      `INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", "updatedAt")
       VALUES ($1, (SELECT id FROM "ClientDataSource" WHERE "clientAccountId" = $2 AND service = $3), $3, $4, now())
       RETURNING "analyticsKey" AS k`,
      [id(`src_${key}`), id(clientId), service, `${tag.toLowerCase()}-${key}`],
    );
    src[key] = r.rows[0].k;
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    db = await import("@/lib/analytics-store/db");
    load = await import("@/lib/analytics-store/load");
    for (const a of ["agencyA", "agencyB"]) {
      await admin.query(`INSERT INTO "Agency" (id, name, "brandName", "updatedAt") VALUES ($1, $1, $1, now())`, [id(a)]);
    }
    for (const [c, a] of [
      ["clientA", "agencyA"],
      ["clientB", "agencyB"],
    ]) {
      const r = await admin.query(
        `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now()) RETURNING "analyticsKey" AS k`,
        [id(c), id(a)],
      );
      client[c] = r.rows[0].k;
      clientKeys.push(r.rows[0].k);
    }
    await addSource("clientA", "GOOGLE_GSC", "gscA");
    await addSource("clientA", "GOOGLE_GSC", "gscA2");
    await addSource("clientA", "GOOGLE_GA", "ga");
    await addSource("clientA", "GOOGLE_GBP", "gbp");
    await addSource("clientA", "GOOGLE_ADS", "ads");
    await addSource("clientB", "GOOGLE_GSC", "gscB");
    await w((q) => q.query("SELECT analytics_meta.ensure_partitions()"));
  });

  afterAll(async () => {
    if (db && clientKeys.length) {
      await w(async (q) => {
        const t = await q.query(
          `SELECT n.nspname || '.' || c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname IN ('analytics_dim', 'analytics_fact', 'analytics_agg') AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
        );
        for (const r of t.rows) await q.query(`DELETE FROM ${r.t} WHERE client_key = ANY($1)`, [clientKeys]);
        for (const m of ["fetch_run", "source_watermark", "source_day_status"]) {
          await q.query(`DELETE FROM analytics_meta.${m} WHERE client_key = ANY($1)`, [clientKeys]);
        }
      }).catch((e) => console.error("[analytics load] cleanup failed", e));
    }
    if (admin) {
      await admin.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}\\_%`]).catch(() => {});
      await admin.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}\\_%`]).catch(() => {});
      await admin.end().catch(() => {});
    }
    await db?.closeAnalyticsPools();
  });

  const gscRow = (day: string, q: string, page: string, clicks: number, impressions: number) => ({
    day,
    query_text: q,
    page_url: page,
    clicks,
    impressions,
    position_x_impr: impressions * 3.5,
  });
  const gscTotals = (days: string[], clicks: number) =>
    days.map((day) => ({ day, clicks, impressions: clicks * 20, position_x_impr: clicks * 70 }));

  const factGsc = (sourceId: number) =>
    rowsOf(
      `SELECT f.day::text AS day, q.query_text, p.page_url, f.clicks, f.impressions, f.position_x_impr
         FROM analytics_fact.gsc_query_page_day f
         JOIN analytics_dim.gsc_query q ON q.client_key = f.client_key AND q.query_id = f.query_id
         JOIN analytics_dim.gsc_page p ON p.client_key = f.client_key AND p.page_id = f.page_id
        WHERE f.source_id = $1 ORDER BY 1, 2, 3`,
      [sourceId],
    );

  it("loading the same window twice leaves identical rows", async () => {
    const rows = [
      gscRow(d1, "c3 plumber", "https://a.example/", 5, 50),
      gscRow(d1, "c3 drain", "https://a.example/drain", 2, 30),
      gscRow(d2, "c3 plumber", "https://a.example/", 4, 40),
    ];
    const input = { sourceId: src.gscA, table: "gsc_query_page_day" as const, from: d1, to: d2, rows, totals: gscTotals([d1, d2], 100) };
    const first = await load.loadWindow(input);
    expect(first.rows).toBe(3);
    const a = await factGsc(src.gscA);
    const aggA = await rowsOf(`SELECT * FROM analytics_agg.gsc_day WHERE source_id = $1 ORDER BY day`, [src.gscA]);
    const dictA = await rowsOf(`SELECT * FROM analytics_dim.gsc_query WHERE client_key = $1 ORDER BY query_id`, [client.clientA]);
    await load.loadWindow(input);
    expect(await factGsc(src.gscA)).toEqual(a);
    expect(await rowsOf(`SELECT * FROM analytics_agg.gsc_day WHERE source_id = $1 ORDER BY day`, [src.gscA])).toEqual(aggA);
    expect(await rowsOf(`SELECT * FROM analytics_dim.gsc_query WHERE client_key = $1 ORDER BY query_id`, [client.clientA])).toEqual(dictA);
    expect(a).toHaveLength(3);
  });

  it("a smaller pull removes the missing rows, and gsc_day equals the supplied totals, not the detail sum", async () => {
    await load.loadWindow({
      sourceId: src.gscA,
      table: "gsc_query_page_day",
      from: d1,
      to: d2,
      rows: [gscRow(d1, "c3 plumber", "https://a.example/", 5, 50)],
      totals: gscTotals([d1, d2], 77),
    });
    const f = await factGsc(src.gscA);
    expect(f.map((r) => [r.day, r.query_text])).toEqual([[d1, "c3 plumber"]]);
    const agg = await rowsOf(
      `SELECT day::text AS day, clicks::int AS clicks, impressions::int AS impressions, position_x_impr
         FROM analytics_agg.gsc_day WHERE source_id = $1 ORDER BY day`,
      [src.gscA],
    );
    expect(agg).toEqual([
      { day: d1, clicks: 77, impressions: 1540, position_x_impr: 5390 },
      { day: d2, clicks: 77, impressions: 1540, position_x_impr: 5390 },
    ]);
    // d2 has no detail rows but is a loaded day (explicit zeros, not "no data").
    const status = await rowsOf(
      `SELECT day::text AS day FROM analytics_meta.source_day_status WHERE source_id = $1 ORDER BY day`,
      [src.gscA],
    );
    expect(status.map((s) => s.day)).toEqual([d1, d2]);
    const month = await rowsOf(
      `SELECT m.name, sm.value::float AS v FROM analytics_agg.source_month sm
         JOIN analytics_meta.metric m ON m.metric_id = sm.metric_id
        WHERE sm.source_id = $1 AND sm.month = $2 ORDER BY m.name`,
      [src.gscA, m0],
    );
    expect(month).toEqual([
      { name: "clicks", v: 154 },
      { name: "impressions", v: 3080 },
      { name: "position_x_impr", v: 10780 },
    ]);
  });

  it("existing dictionary texts consume no identity values", async () => {
    const maxId = async () =>
      Number((await rowsOf(`SELECT coalesce(max(query_id), 0) AS m FROM analytics_dim.gsc_query`, []))[0].m);
    const base = [gscRow(d3, "c3 plumber", "https://a.example/", 1, 10), gscRow(d3, "c3 drain", "https://a.example/drain", 1, 10)];
    const input = { sourceId: src.gscA, table: "gsc_query_page_day" as const, from: d3, to: d3, rows: base, totals: gscTotals([d3], 2) };
    await load.loadWindow(input);
    const before = await maxId();
    await load.loadWindow(input);
    await load.loadWindow(input);
    await load.loadWindow({ ...input, rows: [...base, gscRow(d3, `c3 new ${tag}`, "https://a.example/", 1, 10)] });
    const fresh = await rowsOf(`SELECT query_id FROM analytics_dim.gsc_query WHERE client_key = $1 AND query_text = $2`, [
      client.clientA,
      `c3 new ${tag}`,
    ]);
    expect(Number(fresh[0].query_id)).toBe(before + 1);
    const lastSeen = await rowsOf(`SELECT last_seen::text AS d FROM analytics_dim.gsc_query WHERE client_key = $1 AND query_text = 'c3 drain'`, [
      client.clientA,
    ]);
    expect(lastSeen[0].d).toBe(d3);
  });

  it("two sources of one client load concurrently without overlap", async () => {
    const shared = Array.from({ length: 60 }, (_, i) => `c3 shared ${i}`);
    const mk = (sourceId: number, salt: number) => ({
      sourceId,
      table: "gsc_query_page_day" as const,
      from: d1,
      to: d3,
      rows: [d1, d2, d3].flatMap((day) =>
        shared.map((q, i) => gscRow(day, i % 2 ? q : `${q} s${salt}`, `https://a.example/p${i}`, i + salt, 10 * (i + salt))),
      ),
      totals: gscTotals([d1, d2, d3], 1000 + salt),
    });
    const a = mk(src.gscA, 1);
    const b = mk(src.gscA2, 2);
    const [ra, rb] = await Promise.all([load.loadWindow(a), load.loadWindow(b)]);
    expect([ra.rows, rb.rows]).toEqual([180, 180]);
    const fa = await factGsc(src.gscA);
    const fb = await factGsc(src.gscA2);
    expect(fa).toHaveLength(180);
    expect(fb).toHaveLength(180);
    expect(fa.every((r) => r.clicks % 1 === 0)).toBe(true);
    expect(new Set(fa.map((r) => r.query_text))).toEqual(new Set(a.rows.map((r) => r.query_text)));
    expect(new Set(fb.map((r) => r.query_text))).toEqual(new Set(b.rows.map((r) => r.query_text)));
    const dupes = await rowsOf(
      `SELECT query_text, count(*) FROM analytics_dim.gsc_query WHERE client_key = $1 GROUP BY 1 HAVING count(*) > 1`,
      [client.clientA],
    );
    expect(dupes).toEqual([]);
    const totals = await rowsOf(`SELECT source_id, sum(clicks)::int AS c FROM analytics_agg.gsc_day WHERE client_key = $1 GROUP BY 1 ORDER BY 1`, [
      client.clientA,
    ]);
    expect(totals).toEqual(
      [
        { source_id: src.gscA, c: 3003 },
        { source_id: src.gscA2, c: 3006 },
      ].sort((x, y) => x.source_id - y.source_id),
    );
  });

  it("two loads of the same source serialise on the per-source lock", async () => {
    const one = { sourceId: src.gscA2, table: "gsc_query_page_day" as const, from: d1, to: d1, totals: gscTotals([d1], 1) };
    await Promise.all([
      load.loadWindow({ ...one, rows: [gscRow(d1, "c3 x", "https://a.example/x", 1, 1)] }),
      load.loadWindow({ ...one, rows: [gscRow(d1, "c3 y", "https://a.example/y", 1, 1)] }),
    ]);
    const f = (await factGsc(src.gscA2)).filter((r) => r.day === d1);
    expect(f).toHaveLength(1); // one load won entirely; never a mix
  });

  it("another agency's client gets its own dictionary rows and A's rows are untouched", async () => {
    const before = await factGsc(src.gscA);
    await load.loadWindow({
      sourceId: src.gscB,
      table: "gsc_query_page_day",
      from: d1,
      to: d1,
      rows: [gscRow(d1, "c3 plumber", "https://b.example/", 9, 90)],
      totals: gscTotals([d1], 9),
    });
    const dict = await rowsOf(`SELECT client_key FROM analytics_dim.gsc_query WHERE query_text = 'c3 plumber' ORDER BY 1`, []);
    expect(dict.map((r) => r.client_key).sort()).toEqual([client.clientA, client.clientB].sort());
    expect(await factGsc(src.gscA)).toEqual(before);
  });

  it("*_distinct metrics are never summed into source_month; a month-range value survives", async () => {
    const usersId = Number(
      (await rowsOf(`SELECT metric_id FROM analytics_meta.metric WHERE kind = 'GOOGLE_GA' AND name = 'total_users_distinct'`, []))[0]
        .metric_id,
    );
    await w((q) =>
      q.query(`INSERT INTO analytics_agg.source_month (client_key, source_id, month, metric_id, value) VALUES ($1, $2, $3, $4, 321)`, [
        client.clientA,
        src.ga,
        m0,
        usersId,
      ]),
    );
    const gaTotals = (day: string, sessions: number) => ({
      day,
      sessions,
      engaged_sessions: 1,
      key_events: 1,
      screen_page_views: 2,
      total_users_distinct: 500,
      new_users_distinct: 400,
      active_users_distinct: 450,
      sampled: day === d2,
    });
    await load.loadWindow({
      sourceId: src.ga,
      table: "ga_channel_day",
      from: d1,
      to: d2,
      rows: [
        { day: d1, channel_name: "Organic Search", sessions: 10, engaged_sessions: 5, key_events: 1, total_users_distinct: 9, new_users_distinct: 3, active_users_distinct: 8 },
        { day: d1, channel_name: "Direct", sessions: 4, engaged_sessions: 2, key_events: 0, total_users_distinct: 4, new_users_distinct: 1, active_users_distinct: 4 },
      ],
      totals: [gaTotals(d1, 30), gaTotals(d2, 20)],
    });
    const month = await rowsOf(
      `SELECT m.name, sm.value::float AS v FROM analytics_agg.source_month sm JOIN analytics_meta.metric m ON m.metric_id = sm.metric_id
        WHERE sm.source_id = $1 ORDER BY m.name`,
      [src.ga],
    );
    expect(month).toEqual([
      { name: "engaged_sessions", v: 2 },
      { name: "key_events", v: 2 },
      { name: "screen_page_views", v: 4 },
      { name: "sessions", v: 50 },
      { name: "total_users_distinct", v: 321 }, // the month-range value, not 1000
    ]);
    const flags = await rowsOf(
      `SELECT day::text AS day, sampled FROM analytics_meta.source_day_status WHERE source_id = $1 ORDER BY day`,
      [src.ga],
    );
    expect(flags).toEqual([
      { day: d1, sampled: false },
      { day: d2, sampled: true },
    ]);
  });

  it("GBP: unknown metric names roll the whole load back; months are summed per metric across a month boundary", async () => {
    const last = addDays(m1, -1);
    const totals = [last, m1].map((day) => ({
      day,
      impressions_maps: 1,
      impressions_search: 1,
      call_clicks: 3,
      website_clicks: 0,
      direction_requests: 0,
      conversations: 0,
      bookings: 0,
    }));
    const rows = [last, m1].map((day) => ({ day, metric: "CALL_CLICKS", value: 3 }));
    await load.loadWindow({ sourceId: src.gbp, table: "gbp_metric_day", from: last, to: m1, rows, totals });
    await expect(
      load.loadWindow({ sourceId: src.gbp, table: "gbp_metric_day", from: last, to: m1, rows: [{ day: last, metric: "NOT_A_METRIC", value: 1 }], totals }),
    ).rejects.toThrow(/unknown GOOGLE_GBP metric/);
    expect(await rowsOf(`SELECT count(*)::int AS n FROM analytics_fact.gbp_metric_day WHERE source_id = $1`, [src.gbp])).toEqual([{ n: 2 }]);
    const month = await rowsOf(
      `SELECT sm.month::text AS month, m.name, sm.value::float AS v FROM analytics_agg.source_month sm
         JOIN analytics_meta.metric m ON m.metric_id = sm.metric_id WHERE sm.source_id = $1 ORDER BY 1`,
      [src.gbp],
    );
    expect(month).toEqual([
      { month: addDays(m1, -1).slice(0, 8) + "01", name: "CALL_CLICKS", v: 3 },
      { month: m1, name: "CALL_CLICKS", v: 3 },
    ]);
  });

  it("Ads: campaigns are keyed by external id and renamed by the latest pull", async () => {
    const totals = [{ day: d1, cost_micros: 1_000_000, clicks: 3, impressions: 30, interactions: 3, conversions: 1.5, conversions_value: 10, phone_calls: 0 }];
    const row = (name: string) => ({ day: d1, campaign_external_id: "123", campaign_name: name, campaign_type: "SEARCH", cost_micros: 1_000_000, clicks: 3, impressions: 30, interactions: 3, conversions: 1.5, conversions_value: 10, phone_calls: 0 });
    await load.loadWindow({ sourceId: src.ads, table: "ads_campaign_day", from: d1, to: d1, rows: [row("Old")], totals });
    await load.loadWindow({ sourceId: src.ads, table: "ads_campaign_day", from: d1, to: d1, rows: [row("New")], totals });
    const dict = await rowsOf(`SELECT external_id, campaign_name, campaign_type FROM analytics_dim.ads_campaign WHERE source_id = $1`, [src.ads]);
    expect(dict).toEqual([{ external_id: "123", campaign_name: "New", campaign_type: "SEARCH" }]);
  });

  it("records fetch_run and the watermark, and refuses a source of the wrong kind", async () => {
    const wm = await rowsOf(
      `SELECT loaded_through::text AS t, backfilled_from::text AS f, last_error FROM analytics_meta.source_watermark WHERE source_id = $1`,
      [src.gscA],
    );
    expect(wm).toEqual([{ t: d3, f: d1, last_error: null }]);
    const runs = await rowsOf(`SELECT status, rows_loaded FROM analytics_meta.fetch_run WHERE source_id = $1 ORDER BY run_id DESC LIMIT 1`, [
      src.gscA,
    ]);
    expect(runs[0]).toEqual({ status: "succeeded", rows_loaded: "180" });
    await expect(
      load.loadWindow({ sourceId: src.ga, table: "gsc_query_page_day", from: d1, to: d1, rows: [], totals: gscTotals([d1], 0) }),
    ).rejects.toThrow(/is GOOGLE_GA/);
  });
});
