// Fetchers into the load engine (Task C4) against a real platform_* database:
// recorded Search Console and GA4 responses → fetchDay → loadWindow, as the
// writer role. No API is called (fetch is mocked). Run with
// `npm run test:analytics-fetch`.
//
// Needs ANALYTICS_TEST_DATABASE_URL (migration role, app-table fixtures) and
// ANALYTICS_WRITER_URL, with the analytics roles and migrations 0001–0008 in
// place; otherwise it SKIPS (and fails in CI). Fixtures are prefixed C4_ and
// removed afterwards with every analytics row of their client keys.
jest.mock("@/lib/platform/client-login", () => ({
  accessTokenOf: (l: { auth: { credentials: { access_token: string } } }) => l.auth.credentials.access_token,
}));
jest.mock("../login", () => ({ refreshFetchLogin: jest.fn(), markFetchLoginBroken: jest.fn() }));

import { execFileSync } from "child_process";
import { randomBytes } from "crypto";
import { Client } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import type * as LoadModule from "@/lib/analytics-store/load";
import type * as DbModule from "@/lib/analytics-store/db";
import { fetchDay as gaFetchDay } from "../ga4";
import { fetchDay as gscFetchDay, queryUrl } from "../gsc";
import { rateLimiter } from "../rate-limit";
import { loadInputsFor } from "../types";
import { fixture, googleLogin, mockFetch, source } from "./fixture";

jest.setTimeout(240_000);

const ADMIN_URL = process.env.ANALYTICS_TEST_DATABASE_URL;
const WRITER_URL = process.env.ANALYTICS_WRITER_URL;
const GROUPS = ["analytics_writer", "analytics_reader", "analytics_tenant", "analytics_backup"];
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
      if (t.rows[0].t) applied = (await c.query("SELECT 1 FROM analytics_meta.migrations WHERE version = '0008'")).rowCount === 1;
      await c.end();
      process.stdout.write(JSON.stringify({ groups: g.rows[0].n, applied }));
    })().catch((e) => { process.stderr.write(String(e && e.message)); process.exit(1); });
  `;
  return JSON.parse(execFileSync(process.execPath, ["-e", script], { encoding: "utf8", env: process.env, cwd: process.cwd() }));
}

const state = probe();
let skipReason = "";
if (!state) skipReason = "ANALYTICS_TEST_DATABASE_URL is not set";
else if (state.groups < GROUPS.length) skipReason = "the analytics group roles don't exist yet";
else if (!state.applied) skipReason = "analytics migrations through 0008 are not applied";
else if (!WRITER_URL) skipReason = "ANALYTICS_WRITER_URL is not set";
if (IN_CI && skipReason) throw new Error(`the analytics fetch tests must run in CI, but ${skipReason}`);
if (skipReason) console.warn(`[analytics fetch] SKIPPED: ${skipReason}`);

const run = skipReason ? describe.skip : describe;

run("fetchDay → loadWindow (Task C4)", () => {
  const tag = `C4_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let admin: Client;
  let load: typeof LoadModule;
  let db: typeof DbModule;
  const clientKeys: number[] = [];
  const src: Record<string, { key: number; externalId: string }> = {};
  // A day inside the current month (ensure_partitions covers it).
  const now = new Date();
  const DAY = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const SITE1 = `https://${tag.toLowerCase()}-one.test/`;
  const SITE2 = `sc-domain:${tag.toLowerCase()}-two.test`;
  const PROPERTY = `9${randomBytes(4).readUInt32BE(0)}`;

  const rowsOf = async (sql: string, params: unknown[]) => db.withWriter(async (q) => (await q.query(sql, params)).rows);

  async function addSource(service: string, key: string, externalId: string) {
    await admin.query(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, $3, now())
       ON CONFLICT ("clientAccountId", service) DO NOTHING`,
      [id(`ds_${service}`), id("client"), service],
    );
    const r = await admin.query(
      `INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", "updatedAt")
       VALUES ($1, (SELECT id FROM "ClientDataSource" WHERE "clientAccountId" = $2 AND service = $3), $3, $4, now())
       RETURNING "analyticsKey" AS k`,
      [id(`src_${key}`), id("client"), service, externalId],
    );
    src[key] = { key: r.rows[0].k, externalId };
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    db = await import("@/lib/analytics-store/db");
    load = await import("@/lib/analytics-store/load");
    await admin.query(`INSERT INTO "Agency" (id, name, "brandName", "updatedAt") VALUES ($1, $1, $1, now())`, [id("agency")]);
    const c = await admin.query(
      `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now()) RETURNING "analyticsKey" AS k`,
      [id("client"), id("agency")],
    );
    clientKeys.push(c.rows[0].k);
    await addSource("GOOGLE_GSC", "gsc1", SITE1);
    await addSource("GOOGLE_GSC", "gsc2", SITE2);
    await addSource("GOOGLE_GA", "ga", PROPERTY);
    await db.withWriter((q) => q.query("SELECT analytics_meta.ensure_partitions()"));
  });

  afterAll(async () => {
    if (db && clientKeys.length) {
      await db
        .withWriter(async (q) => {
          const t = await q.query(
            `SELECT n.nspname || '.' || c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname IN ('analytics_dim', 'analytics_fact', 'analytics_agg') AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
          );
          for (const r of t.rows) await q.query(`DELETE FROM ${r.t} WHERE client_key = ANY($1)`, [clientKeys]);
          for (const m of ["fetch_run", "source_watermark", "source_day_status"]) {
            await q.query(`DELETE FROM analytics_meta.${m} WHERE client_key = ANY($1)`, [clientKeys]);
          }
        })
        .catch((e) => console.error("[analytics fetch] cleanup failed", e));
    }
    if (admin) {
      await admin.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}\\_%`]).catch(() => {});
      await admin.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}\\_%`]).catch(() => {});
      const left = await admin.query(`SELECT count(*)::int AS n FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}\\_%`]);
      expect(left.rows[0].n).toBe(0);
      await admin.end().catch(() => {});
    }
    await db?.closeAnalyticsPools();
  });

  beforeEach(() => rateLimiter.reset());

  it("Search Console: two properties of one client load as two sources; gsc_day holds the date-only totals", async () => {
    const isTotals = (_u: string, b: unknown) => !(b as { dimensions?: unknown }).dimensions;
    mockFetch([
      { match: (u, b) => u === queryUrl(SITE1) && isTotals(u, b), json: fixture("gsc-totals") },
      { match: (u) => u === queryUrl(SITE1), json: fixture("gsc-detail") },
      { match: (u, b) => u === queryUrl(SITE2) && isTotals(u, b), json: { rows: [{ clicks: 3, impressions: 90, position: 9.5 }] } },
      { match: (u) => u === queryUrl(SITE2), json: { rows: [{ keys: ["other query", "https://two.test/"], clicks: 3, impressions: 90, position: 9.5 }] } },
    ]);
    for (const k of ["gsc1", "gsc2"]) {
      const s = source("GOOGLE_GSC", src[k].externalId, { sourceId: src[k].key });
      const res = await gscFetchDay(s, DAY, googleLogin("tok"));
      for (const input of loadInputsFor(s.sourceId, DAY, res)) await load.loadWindow({ ...input, runKind: "manual" });
    }

    const days = await rowsOf(
      `SELECT source_id, clicks::int, impressions::int, position_x_impr FROM analytics_agg.gsc_day WHERE client_key = $1 ORDER BY source_id`,
      [clientKeys[0]],
    );
    expect(days).toEqual([
      { source_id: src.gsc1.key, clicks: 412, impressions: 18350, position_x_impr: 11.82 * 18350 },
      { source_id: src.gsc2.key, clicks: 3, impressions: 90, position_x_impr: 9.5 * 90 },
    ]);
    const detail = await rowsOf(
      `SELECT f.source_id, count(*)::int AS n, sum(f.clicks)::int AS clicks
         FROM analytics_fact.gsc_query_page_day f WHERE f.client_key = $1 GROUP BY 1 ORDER BY 1`,
      [clientKeys[0]],
    );
    expect(detail).toEqual([
      { source_id: src.gsc1.key, n: 5, clicks: 92 },
      { source_id: src.gsc2.key, n: 1, clicks: 3 },
    ]);
    const status = await rowsOf(`SELECT data_final FROM analytics_meta.source_day_status WHERE source_id = $1`, [src.gsc1.key]);
    expect(status).toEqual([{ data_final: true }]);
  });

  it("re-pulling the same recorded day gives identical rows", async () => {
    const isTotals = (_u: string, b: unknown) => !(b as { dimensions?: unknown }).dimensions;
    mockFetch([
      { match: isTotals, json: fixture("gsc-totals") },
      { match: () => true, json: fixture("gsc-detail") },
    ]);
    const snapshot = () =>
      rowsOf(
        `SELECT q.query_text, p.page_url, f.clicks, f.impressions, f.position_x_impr FROM analytics_fact.gsc_query_page_day f
           JOIN analytics_dim.gsc_query q ON q.client_key = f.client_key AND q.query_id = f.query_id
           JOIN analytics_dim.gsc_page p ON p.client_key = f.client_key AND p.page_id = f.page_id
          WHERE f.source_id = $1 ORDER BY 1, 2`,
        [src.gsc1.key],
      );
    const before = await snapshot();
    const s = source("GOOGLE_GSC", SITE1, { sourceId: src.gsc1.key });
    const res = await gscFetchDay(s, DAY, googleLogin("tok"));
    for (const input of loadInputsFor(s.sourceId, DAY, res)) await load.loadWindow(input);
    expect(await snapshot()).toEqual(before);
  });

  it("GA4: five tables share the no-dimension totals; users stay *_distinct; flags reach source_day_status", async () => {
    const dim = (b: unknown) => (b as { dimensions?: { name: string }[] }).dimensions?.[0]?.name;
    mockFetch([
      { match: (_u, b) => !dim(b), json: fixture("ga4-totals") },
      { match: (_u, b) => dim(b) === "sessionDefaultChannelGroup", json: fixture("ga4-channel") },
      { match: (_u, b) => dim(b) === "eventName", json: fixture("ga4-event") },
      { match: () => true, json: fixture("ga4-empty") },
    ]);
    const s = source("GOOGLE_GA", PROPERTY, { sourceId: src.ga.key });
    const res = await gaFetchDay(s, DAY, googleLogin("tok"));
    const inputs = loadInputsFor(s.sourceId, DAY, res);
    expect(inputs).toHaveLength(5);
    for (const input of inputs) await load.loadWindow(input);

    const ga = await rowsOf(
      `SELECT sessions::int, key_events::int, total_users_distinct::int, sampled, thresholded FROM analytics_agg.ga_day WHERE source_id = $1`,
      [src.ga.key],
    );
    // ga_day carries the totals report's own flags (its report wasn't sampled; a detail report was).
    expect(ga).toEqual([{ sessions: 523, key_events: 17, total_users_distinct: 410, sampled: false, thresholded: true }]);
    const channels = await rowsOf(
      `SELECT c.channel_name, f.sessions::int FROM analytics_fact.ga_channel_day f
         JOIN analytics_dim.ga_channel c ON c.client_key = f.client_key AND c.channel_id = f.channel_id
        WHERE f.source_id = $1 ORDER BY 2 DESC`,
      [src.ga.key],
    );
    expect(channels).toEqual([
      { channel_name: "Organic Search", sessions: 310 },
      { channel_name: "Direct", sessions: 120 },
      { channel_name: "Paid Search", sessions: 93 },
    ]);
    const events = await rowsOf(`SELECT count(*)::int AS n FROM analytics_fact.ga_event_day WHERE source_id = $1`, [src.ga.key]);
    expect(events).toEqual([{ n: 4 }]);
    const status = await rowsOf(
      `SELECT sampled, thresholded, other_row FROM analytics_meta.source_day_status WHERE source_id = $1`,
      [src.ga.key],
    );
    expect(status).toEqual([{ sampled: true, thresholded: true, other_row: true }]);
    // Month totals: sessions summed from ga_day; users never summed into source_month.
    const month = await rowsOf(
      `SELECT m.name, sm.value::int AS value FROM analytics_agg.source_month sm
         JOIN analytics_meta.metric m ON m.metric_id = sm.metric_id
        WHERE sm.source_id = $1 ORDER BY 1`,
      [src.ga.key],
    );
    expect(month.map((r) => r.name)).not.toContain("total_users_distinct");
    expect(month.find((r) => r.name === "sessions")).toEqual({ name: "sessions", value: 523 });
  });
});
