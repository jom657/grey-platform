// Analytics store reader (Task C6a) against a real platform_* database:
// rows loaded with loadWindow read back through analytics_api for a Magnet
// client and a grey-account agency's client alike, and the tenant login of
// agency B reads none of agency A's client. Run with `npm run test:analytics-read`.
//
// Needs ANALYTICS_TEST_DATABASE_URL (creates the app-table fixtures) plus the
// writer, reader and tenant logins (ANALYTICS_WRITER_URL / _READER_URL /
// _TENANT_URL), bootstrap-roles.sql and migrations 0001–0008. Until then the
// suite SKIPS with a message; in CI (CI=true) it fails.
import { randomBytes } from "crypto";
import { Client } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import type * as LoadModule from "@/lib/analytics-store/load";
import type * as DbModule from "@/lib/analytics-store/db";
import type * as ReadModule from "@/lib/analytics-store/read";
import type { WindowRange } from "@/lib/analytics/types";

jest.setTimeout(240_000);

const URLS = {
  admin: process.env.ANALYTICS_TEST_DATABASE_URL,
  writer: process.env.ANALYTICS_WRITER_URL,
  reader: process.env.ANALYTICS_READER_URL,
  tenant: process.env.ANALYTICS_TENANT_URL,
};
const IN_CI = process.env.CI === "true";
for (const u of Object.values(URLS)) if (u) assertPlatformDatabase(u);

const missing = Object.entries(URLS)
  .filter(([, v]) => !v)
  .map(([k]) => k);
const skipReason = missing.length ? `missing database URLs: ${missing.join(", ")}` : "";
if (IN_CI && skipReason) throw new Error(`the analytics read tests must run in CI, but ${skipReason}`);
if (skipReason) console.warn(`[analytics read] SKIPPED: ${skipReason}`);
const run = skipReason ? describe.skip : describe;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
}

run("analytics store reader (C6a)", () => {
  const tag = `C6_${randomBytes(3).toString("hex")}`;
  const id = (s: string) => `${tag}_${s}`;
  let admin: Client;
  let load: typeof LoadModule;
  let db: typeof DbModule;
  let read: typeof ReadModule;
  const agencyKey: Record<string, number> = {};
  const clientKey: Record<string, number> = {};
  const sourceId: Record<string, number> = {};

  // Days in the current month (ensure_partitions covers it).
  const now = new Date();
  const m0 = isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const d1 = m0;
  const d2 = addDays(m0, 1);
  const win: WindowRange = { currentStart: d2, currentEnd: addDays(d2, 1), priorStart: d1, priorEnd: d2, days: 1 };

  async function addSource(client: string, service: string, key: string) {
    await admin.query(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, $3, now())
       ON CONFLICT ("clientAccountId", service) DO NOTHING`,
      [id(`ds_${client}_${service}`), id(client), service],
    );
    const r = await admin.query(
      `INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", "updatedAt")
       VALUES ($1, (SELECT id FROM "ClientDataSource" WHERE "clientAccountId" = $2 AND service = $3), $3, $4, now())
       RETURNING "analyticsKey" AS k`,
      [id(`src_${key}`), id(client), service, `${tag.toLowerCase()}-${key}`],
    );
    sourceId[key] = r.rows[0].k;
  }

  const storeClient = (c: "magnetClient" | "greyClient", a: "magnet" | "grey", src: string): ReadModule.StoreClient => ({
    id: id(c),
    clientKey: clientKey[c],
    agencyId: id(a),
    agencyKey: agencyKey[a],
    businessName: c,
    website: null,
    status: "ACTIVE",
    lsaCustomerIds: [],
    sources: [{ sourceId: sourceId[src], kind: "GOOGLE_GSC", externalId: `${tag.toLowerCase()}-${src}`, label: null }],
  });

  beforeAll(async () => {
    admin = new Client({ connectionString: URLS.admin });
    await admin.connect();
    db = await import("@/lib/analytics-store/db");
    load = await import("@/lib/analytics-store/load");
    read = await import("@/lib/analytics-store/read");
    // "magnet" stands in for the house agency (a regular agency on the platform), "grey" for a white-label one.
    for (const a of ["magnet", "grey"]) {
      const r = await admin.query(
        `INSERT INTO "Agency" (id, name, "brandName", "updatedAt") VALUES ($1, $1, $1, now()) RETURNING "analyticsKey" AS k`,
        [id(a)],
      );
      agencyKey[a] = r.rows[0].k;
    }
    for (const [c, a] of [
      ["magnetClient", "magnet"],
      ["greyClient", "grey"],
    ]) {
      const r = await admin.query(
        `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now()) RETURNING "analyticsKey" AS k`,
        [id(c), id(a)],
      );
      clientKey[c] = r.rows[0].k;
    }
    await addSource("magnetClient", "GOOGLE_GSC", "gscM");
    await addSource("greyClient", "GOOGLE_GSC", "gscG");
    await addSource("magnetClient", "GOOGLE_ADS", "adsM");
    await addSource("magnetClient", "FACEBOOK_ADS", "fbM");
    // Every other kind on the grey client, without data: every statement runs.
    for (const kind of ["GOOGLE_GA", "GOOGLE_ADS", "GOOGLE_GBP", "FACEBOOK_ADS", "CALLRAIL", "GHL"]) {
      await addSource("greyClient", kind, kind.toLowerCase());
    }
    await db.withWriter((q) => q.query("SELECT analytics_meta.ensure_partitions()"));
    const totals = (clicks: number) => [
      { day: d1, clicks, impressions: clicks * 10, position_x_impr: clicks * 40 },
      { day: d2, clicks: clicks * 2, impressions: clicks * 20, position_x_impr: clicks * 60 },
    ];
    const rows = (q: string) => [
      { day: d2, query_text: q, page_url: "https://x.example/", clicks: 3, impressions: 30, position_x_impr: 90 },
    ];
    await load.loadWindow({ sourceId: sourceId.gscM, table: "gsc_query_page_day", from: d1, to: d2, rows: rows("c6 magnet"), totals: totals(5) });
    await load.loadWindow({ sourceId: sourceId.gscG, table: "gsc_query_page_day", from: d1, to: d2, rows: rows("c6 grey"), totals: totals(7) });
  });

  afterAll(async () => {
    const keys = Object.values(clientKey);
    if (db && keys.length) {
      await db
        .withWriter(async (q) => {
          const t = await q.query(
            `SELECT n.nspname || '.' || c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname IN ('analytics_dim', 'analytics_fact', 'analytics_agg') AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
          );
          for (const r of t.rows) await q.query(`DELETE FROM ${r.t} WHERE client_key = ANY($1)`, [keys]);
          for (const m of ["fetch_run", "source_watermark", "source_day_status"]) {
            await q.query(`DELETE FROM analytics_meta.${m} WHERE client_key = ANY($1)`, [keys]);
          }
        })
        .catch((e) => console.error("[analytics read] cleanup failed", e));
    }
    if (admin) {
      await admin.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}\\_%`]).catch(() => {});
      await admin.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}\\_%`]).catch(() => {});
      await admin.end().catch(() => {});
    }
    await db?.closeAnalyticsPools();
  });

  it("the team reads Magnet's client and the grey agency's client the same way", async () => {
    const m = storeClient("magnetClient", "magnet", "gscM");
    const g = storeClient("greyClient", "grey", "gscG");
    const k = await read.withStore({ kind: "team" }, (q) => read.readKpis(q, [m, g], win));
    expect(k.gscClicks).toEqual({ current: 24, prior: 12, deltaPct: 100 });
    const rows = await read.withStore({ kind: "team" }, (q) => read.readClientRows(q, [m, g], win));
    expect(rows.map((r) => [r.clientId, r.gscClicks])).toEqual([
      [m.id, 10],
      [g.id, 14],
    ]);
  });

  it("a client's own agency reads it on the tenant login, with the single-client reports", async () => {
    const g = storeClient("greyClient", "grey", "gscG");
    const d = await read.withStore(read.storeAccessFor([g], { team: false }), (q) => read.readDetailed(q, [g], win, "grey"));
    expect(d.gsc.summary).toEqual({ clicks: 14, impressions: 140, ctr: 0.1, avgPosition: 3 });
    expect(d.gsc.topQueries.map((r) => r.query)).toEqual(["c6 grey"]);
    expect(d.gsc.keywordMovement).not.toBeNull();
    expect(d.fbAds.perAccount).toEqual([]);
  });

  it("every reader statement runs on both logins for a client with every source kind", async () => {
    const kinds = ["GOOGLE_GA", "GOOGLE_ADS", "GOOGLE_GBP", "FACEBOOK_ADS", "CALLRAIL", "GHL"] as const;
    const g: ReadModule.StoreClient = {
      ...storeClient("greyClient", "grey", "gscG"),
      lsaCustomerIds: [`${tag.toLowerCase()}-google_ads`],
    };
    g.sources = [
      ...g.sources,
      ...kinds.map((kind) => ({ sourceId: sourceId[kind.toLowerCase()], kind, externalId: `${tag.toLowerCase()}-${kind.toLowerCase()}`, label: null })),
    ];
    const month: WindowRange = { currentStart: d1, currentEnd: addDays(d1, 30), priorStart: addDays(d1, -30), priorEnd: d1, days: 30 };
    for (const access of [{ kind: "team" } as const, read.storeAccessFor([g], { team: false })]) {
      await read.withStore(access, async (q) => {
        const d = await read.readDetailed(q, [g], month, "grey");
        expect(d.gsc.summary.clicks).toBe(21);
        expect(d.fbAds.summary.spend).toBe(0);
        expect(d.gbp.connected).toBe(true);
        expect(d.gbp.hasData).toBe(false);
        expect(d.ghlCalls.summary.total).toBe(0);
        expect(d.lsa.customerIds).toEqual([`${tag.toLowerCase()}-google_ads`]);
        const k = await read.readKpis(q, [g], month);
        expect(k.leadsByDay).toHaveLength(30);
        const h = await read.readHealthInputs(q, [g], month);
        expect(h[0].present).toEqual({ gsc: true, ga: true, ads: true, lsa: true, gbp: true });
        const t = await read.readTrends(q, g, month);
        expect(t.series.gscClicks.filter((v) => v != null).length).toBeGreaterThan(0);
        expect(await read.readRecentLeads(q, g, month)).toEqual([]);
        expect(await read.readChannelCosts(q, g, month)).toEqual([]);
        const sp = await read.readSearchAndProfile(q, g, month);
        expect(sp.gsc?.summary.clicks).toBe(21);
        expect(await read.readTopQueries(q, g, 60, 15, new Date(`${d2}T12:00:00Z`))).toEqual(["c6 grey"]);
        await read.readClientRows(q, [g], month);
      });
    }
  });

  it("agency B's tenant login reads nothing of agency A's client, even when asked by key", async () => {
    const m = storeClient("magnetClient", "magnet", "gscM");
    const k = await read.withStore({ kind: "tenant", agencyKey: agencyKey.grey }, (q) => read.readKpis(q, [m], win));
    expect(k.gscClicks.current).toBe(0);
    expect(k.gscClicks.prior).toBe(0);
    const d = await read.withStore({ kind: "tenant", agencyKey: agencyKey.grey }, (q) => read.readDetailed(q, [m], win, "x"));
    expect(d.gsc.topQueries).toEqual([]);
  });

  it("agency B's tenant login reads none of agency A's campaigns", async () => {
    const adsId = sourceId.adsM;
    const fbId = sourceId.fbM;
    const m: ReadModule.StoreClient = {
      ...storeClient("magnetClient", "magnet", "gscM"),
      sources: [
        { sourceId: adsId, kind: "GOOGLE_ADS", externalId: `${tag.toLowerCase()}-adsM`, label: null },
        { sourceId: fbId, kind: "FACEBOOK_ADS", externalId: `${tag.toLowerCase()}-fbM`, label: null },
      ],
    };
    const adsRow = { day: d2, campaign_external_id: "c1", campaign_name: "Search", campaign_type: "SEARCH", cost_micros: 5_000_000, clicks: 3, impressions: 30, interactions: 3, conversions: 2, conversions_value: 10, phone_calls: 0 };
    const fbRow = { day: d2, campaign_external_id: "f1", campaign_name: "Leads", objective: "LEADS", cost_micros: 7_000_000, clicks: 3, impressions: 30, leads: 1, conversions: 0, conversions_value: 0, reach_distinct: 20 };
    await load.loadWindow({ sourceId: adsId, table: "ads_campaign_day", from: d2, to: d2, rows: [adsRow], totals: [{ day: d2, cost_micros: 5_000_000, clicks: 3, impressions: 30, interactions: 3, conversions: 2, conversions_value: 10, phone_calls: 0 }] });
    await load.loadWindow({ sourceId: fbId, table: "fb_campaign_day", from: d2, to: d2, rows: [fbRow], totals: [{ day: d2, cost_micros: 7_000_000, clicks: 3, impressions: 30, leads: 1, conversions: 0, conversions_value: 0, reach_distinct: 20 }] });
    const own = await read.withStore({ kind: "tenant", agencyKey: agencyKey.magnet }, (q) => read.readCampaigns(q, [m], win));
    expect(own.map((r) => r.channel)).toEqual(["facebook-ads", "google-ads"]);
    expect(own[0]).toMatchObject({ clientId: m.id, spend: 7, results: 1, spendPrior: null });
    const other = await read.withStore({ kind: "tenant", agencyKey: agencyKey.grey }, (q) => read.readCampaigns(q, [m], win));
    expect(other).toEqual([]);
  });

  it("readCoverage runs on the tenant login and sees only the agency's sources", async () => {
    const m = storeClient("magnetClient", "magnet", "gscM");
    const cov = await read.withStore({ kind: "tenant", agencyKey: agencyKey.grey }, (q) => read.readCoverage(q, [m], win));
    // Agency A's rows are invisible to B: its GSC source has no readable day, so never "covered".
    expect(cov.get(m.id)?.gsc).not.toBe(true);
  });
});
