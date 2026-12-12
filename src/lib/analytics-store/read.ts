// The analytics store reader (Task C6a; analytics store design §4.5, §7).
//
// The Analytics pages and the project Analytics tab read here, never the old
// magnet database. Every client is read the same way, whatever its agency:
//   - clients are ClientAccount rows (loadStoreClients) with their active
//     ClientDataSourceId rows; analytics_key / source_id come from those rows;
//   - every statement reads analytics_api views only, filtered by the clients'
//     keys ($1) and the sources' ids ($2);
//   - team reads run on the reader login, anything a client or agency user can
//     reach on the tenant login for that client's agency (withStore +
//     storeAccessFor), so row-level security backs up the app's own checks;
//   - a source kind the client hasn't connected is never queried and renders as
//     "not connected" (platformLinks), never as zero.
//
// Return shapes are the ones the pages consumed before (src/lib/analytics/*).
// What the store doesn't hold (Search Console device / country, GBP search
// keywords, LSA credit state, Ads impression share, GA page × source) comes back
// empty.
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOutboundMode } from "@/lib/platform/outbound";
import { buildGscReports, deriveBrandTerms, type QueryPageTotals } from "@/lib/analytics/gsc-reports";
import type { ClientHealthTotals } from "@/lib/analytics/analysis-types";
import type { ClientHealthInput, SourcePresence } from "@/lib/analytics/health-score";
import type {
  BingSection,
  CombinedTotals,
  DetailedAnalytics,
  FbAdsSection,
  FbAdsSummary,
  GaSection,
  GbpSection,
  GbpTotals,
  GhlCallsSection,
  GhlFormsSection,
  GoogleAdsSection,
  GoogleAdsSummary,
  GscSection,
  GscSummary,
  LlmTrafficSection,
  LlmTrafficSummary,
  LsaSection,
} from "@/lib/analytics/detailed-types";
import type { ClientRow, OverviewKpis, PlatformLinks, WindowRange } from "@/lib/analytics/types";
import { deltaPct, shiftDay } from "@/lib/analytics/window";
import { withReader, withTenantRead, type Queryable } from "./db";
import type { SourceKind } from "./fetch/types";

export type { Queryable } from "./db";

export { ANALYTICS_FEATURE } from "./feature";
import { ANALYTICS_FEATURE } from "./feature";

// ── Clients and access ───────────────────────────────────────────────────────

export type StoreSource = {
  /** ClientDataSourceId.analyticsKey = source_id in the store. */
  sourceId: number;
  kind: SourceKind;
  externalId: string;
  label: string | null;
};

export type StoreClient = {
  /** ClientAccount id. */
  id: string;
  /** ClientAccount.analyticsKey = client_key in the store. */
  clientKey: number;
  agencyId: string;
  /** Agency.analyticsKey (the tenant context). */
  agencyKey: number;
  businessName: string;
  website: string | null;
  status: string;
  /** LSA customer ids on the client (which of its Ads accounts run LSA). */
  lsaCustomerIds: string[];
  /** Active, unreleased sources only. */
  sources: StoreSource[];
};

export type ReadAccess = { kind: "team" } | { kind: "tenant"; agencyKey: number };

const SOURCE_KINDS: ReadonlySet<string> = new Set<SourceKind>([
  "GOOGLE_GSC",
  "GOOGLE_GA",
  "GOOGLE_ADS",
  "GOOGLE_GBP",
  "FACEBOOK_ADS",
  "CALLRAIL",
  "GHL",
]);

function splitIds(v: string | null | undefined): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The analytics clients matching `where`, limited to agencies with
 * tool:analytics (every agency the same way, house included). Callers add the access
 * scope (agency switcher, a CLIENT user's own clients) to `where`.
 */
export async function loadStoreClients(where: Prisma.ClientAccountWhereInput): Promise<StoreClient[]> {
  const rows = await prisma.clientAccount.findMany({
    // Same gate for every agency, the house one included (Magnet is a regular agency).
    where: { AND: [where, { agency: { features: { has: ANALYTICS_FEATURE } } }] },
    orderBy: { businessName: "asc" },
    select: { ...STORE_CLIENT_SELECT, agency: { select: { analyticsKey: true } } },
  });
  return rows.map((r) => toStoreClient(r, r.agency.analyticsKey));
}

/**
 * The ClientAccount fields a StoreClient is built from. Stays inside the
 * client (its data sources and ids), so the agency portal can read it through
 * tenantDb; the agency's analytics key comes separately.
 */
export const STORE_CLIENT_SELECT = {
  id: true,
  analyticsKey: true,
  agencyId: true,
  businessName: true,
  website: true,
  status: true,
  lsaCustomerId: true,
  dataSources: {
    select: {
      service: true,
      ids: {
        select: { analyticsKey: true, service: true, externalId: true, label: true, active: true, releasedAt: true },
      },
    },
  },
} as const;

export type StoreClientRow = {
  id: string;
  analyticsKey: number;
  agencyId: string;
  businessName: string;
  website: string | null;
  status: unknown;
  lsaCustomerId: string | null;
  dataSources: {
    ids: { analyticsKey: number; service: string; externalId: string; label: string | null; active: boolean; releasedAt: Date | null }[];
  }[];
};

/** A ClientAccount row (STORE_CLIENT_SELECT) → StoreClient, with its agency's analytics key. */
export function toStoreClient(r: StoreClientRow, agencyKey: number): StoreClient {
  return {
    id: r.id,
    clientKey: r.analyticsKey,
    agencyId: r.agencyId,
    agencyKey,
    businessName: r.businessName,
    website: r.website,
    status: String(r.status),
    lsaCustomerIds: splitIds(r.lsaCustomerId),
    sources: r.dataSources.flatMap((d) =>
      d.ids
        .filter((i) => i.active && !i.releasedAt && SOURCE_KINDS.has(i.service))
        .map((i) => ({ sourceId: i.analyticsKey, kind: i.service as SourceKind, externalId: i.externalId, label: i.label }))
    ),
  };
}

/** Id and name only (the client picker): same gate as loadStoreClients, no sources. */
export async function loadStoreClientNames(where: Prisma.ClientAccountWhereInput): Promise<{ id: string; businessName: string; website: string | null }[]> {
  return prisma.clientAccount.findMany({
    where: { AND: [where, { agency: { features: { has: ANALYTICS_FEATURE } } }] },
    orderBy: { businessName: "asc" },
    select: { id: true, businessName: true, website: true },
  });
}

/**
 * Which login a read uses. The team reads on the reader login; anything else
 * (a client user, an agency user) on the tenant login of the clients' agency,
 * which must be one agency.
 */
export function storeAccessFor(clients: StoreClient[], opts: { team: boolean }): ReadAccess {
  if (opts.team) return { kind: "team" };
  const keys = [...new Set(clients.map((c) => c.agencyKey))];
  if (keys.length !== 1) throw new Error("storeAccessFor: a tenant read must cover exactly one agency");
  return { kind: "tenant", agencyKey: keys[0] };
}

/** Run fn on the store with the given access. */
export function withStore<T>(access: ReadAccess, fn: (q: Queryable) => Promise<T>): Promise<T> {
  return access.kind === "team" ? withReader(fn) : withTenantRead(access.agencyKey, fn);
}

const hasKind = (c: StoreClient, ...kinds: SourceKind[]) => c.sources.some((s) => kinds.includes(s.kind));

/**
 * The one LSA rule: an Ads source is the client's LSA account when it is
 * listed in the client's LSA customer ids. "Connected", the LSA tab, the Leads
 * KPI, trends, recent leads and the health score all follow it.
 */
export function isLsaSource(c: StoreClient, s: StoreSource): boolean {
  if (s.kind !== "GOOGLE_ADS") return false;
  const id = s.externalId.replace(/\D/g, "");
  return c.lsaCustomerIds.some((x) => x.replace(/\D/g, "") === id);
}

/** Connected platforms for one client. */
export function platformLinks(c: StoreClient): PlatformLinks {
  return {
    fb: hasKind(c, "FACEBOOK_ADS"),
    googleAds: hasKind(c, "GOOGLE_ADS"),
    lsa: c.sources.some((s) => isLsaSource(c, s)),
    ghl: hasKind(c, "GHL", "CALLRAIL"),
    ga: hasKind(c, "GOOGLE_GA"),
    gsc: hasKind(c, "GOOGLE_GSC"),
    gbp: hasKind(c, "GOOGLE_GBP"),
    geogrid: false,
    adviceLocal: false,
  };
}

/** Scored sources the client has connected (the health score skips the rest). */
export function sourcePresence(c: StoreClient): SourcePresence {
  const l = platformLinks(c);
  return { gsc: l.gsc, ga: l.ga, ads: l.googleAds, lsa: l.lsa, gbp: l.gbp };
}

// ── Query building blocks ────────────────────────────────────────────────────

type Scope = {
  clientKeys: number[];
  sourceIds: number[];
  /** source_id → its client and source row. */
  bySource: Map<number, { client: StoreClient; source: StoreSource }>;
};

function scopeWhere(clients: StoreClient[], pick: (c: StoreClient, s: StoreSource) => boolean): Scope {
  const bySource = new Map<number, { client: StoreClient; source: StoreSource }>();
  for (const c of clients) {
    for (const s of c.sources) if (pick(c, s)) bySource.set(s.sourceId, { client: c, source: s });
  }
  const clientKeys = [...new Set([...bySource.values()].map((v) => v.client.clientKey))];
  return { clientKeys, sourceIds: [...bySource.keys()], bySource };
}

function scopeOf(clients: StoreClient[], kinds: SourceKind[]): Scope {
  return scopeWhere(clients, (_c, s) => kinds.includes(s.kind));
}

/** The clients' LSA accounts (isLsaSource). */
function lsaScope(clients: StoreClient[]): Scope {
  return scopeWhere(clients, isLsaSource);
}

/** Every Google Ads account, LSA accounts included (see googleAdsTotals). */
function googleAdsScope(clients: StoreClient[]): Scope {
  return scopeOf(clients, ["GOOGLE_ADS"]);
}

/** The Local Services campaigns, whose money and leads lsa_day holds. */
const LOCAL_SERVICES = "campaign_type = 'LOCAL_SERVICES'";

/**
 * Google Ads totals per source without the LSA money: a regular account's
 * ads_day as is; an LSA account's ads_day (the whole account) minus its Local
 * Services campaigns, so its Search / Performance Max spend counts once and the
 * LSA spend is read from lsa_day only. Every Google Ads spend read uses this
 * (readKpis, readClientRows, readChannelTotals); readCampaigns leaves the LSA
 * account's Local Services campaigns out the same way. (Parity review
 * 2026-12-12: the old rule dropped the LSA account's ads_day altogether, so an
 * account running both showed $942 of $4,519.) readHealthInputs keeps the plain
 * GOOGLE_ADS scope: Health Score is unchanged.
 */
async function googleAdsTotals(
  q: Queryable,
  clients: StoreClient[],
  cols: Record<string, string>,
  win: WindowRange
): Promise<{ scope: Scope; totals: Map<number, CurPri> }> {
  const scope = googleAdsScope(clients);
  const [all, local] = await Promise.all([
    windowTotals(q, "ads_day", cols, scope, win),
    windowTotals(q, "ads_campaign_day", cols, lsaScope(clients), win, { where: LOCAL_SERVICES, params: [] }),
  ]);
  for (const [sourceId, l] of local) {
    const a = all.get(sourceId);
    if (!a) continue;
    for (const k of Object.keys(cols)) {
      a.cur[k] = Math.max(0, (a.cur[k] ?? 0) - (l.cur[k] ?? 0));
      a.pri[k] = Math.max(0, (a.pri[k] ?? 0) - (l.pri[k] ?? 0));
    }
  }
  return { scope, totals: all };
}

/**
 * HighLevel is fetched into the store only when OUTBOUND_MODE=live (the C5
 * fetch plan), and its live revenue read follows the same rule. Until then
 * Calls and revenue are "not available", never 0.
 */
export function highLevelAvailable(): boolean {
  return getOutboundMode() === "live";
}

/**
 * Calls are HighLevel's call log only, as before (owner's decision, C6a fix
 * round): CallRail calls are not counted or shown here. Empty (nothing
 * queried) while HighLevel isn't available.
 */
function callScope(clients: StoreClient[]): Scope {
  return highLevelAvailable() ? scopeOf(clients, ["GHL"]) : scopeWhere(clients, () => false);
}

const empty = (s: Scope) => s.sourceIds.length === 0;

type AnyRow = Record<string, unknown>;
type Nums = Record<string, number>;
type CurPri = { cur: Nums; pri: Nums; priorRows: number };

const num = (v: unknown): number => {
  if (v == null) return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown, fallback = "(unknown)"): string => (v == null || v === "" ? fallback : String(v));

/** Standard WHERE: $1 client keys, $2 source ids. */
const SCOPE_WHERE = "client_key = ANY($1::int[]) AND source_id = ANY($2::int[])";

/** Appends extra params after `base` and rewrites $E1, $E2… to their positions. */
function bind(sql: string, base: unknown[], extra: unknown[] = []): [string, unknown[]] {
  const out = sql.replace(/\$E(\d+)/g, (_, n) => `$${base.length + Number(n)}`);
  return [out, [...base, ...extra]];
}

async function rows(q: Queryable, sql: string, params: unknown[]): Promise<AnyRow[]> {
  const r = await q.query(sql, params);
  return r.rows as AnyRow[];
}

/**
 * SELECT list: each column summed over the current ($3–$4) and prior ($5–$6)
 * windows, as c_<key> / p_<key>. Keys are the view's column names where the
 * expression is a plain column. An expression "max:<expr>" takes the largest
 * day instead of the sum.
 */
function curPriCols(cols: Record<string, string>): string {
  return Object.entries(cols)
    .map(([k, raw]) => {
      // "max:<expr>" takes the window's largest day instead of the sum (distinct counts).
      const [fn, e] = raw.startsWith("max:") ? ["MAX", raw.slice(4)] : ["SUM", raw];
      return (
        `COALESCE(${fn}(${e}) FILTER (WHERE day >= $3::date AND day < $4::date), 0)::float8 AS c_${k}, ` +
        `COALESCE(${fn}(${e}) FILTER (WHERE day >= $5::date AND day < $6::date), 0)::float8 AS p_${k}`
      );
    })
    .join(", ");
}

const winParams = (s: Scope, w: WindowRange) => [s.clientKeys, s.sourceIds, w.currentStart, w.currentEnd, w.priorStart, w.priorEnd];
const WIN_RANGE = "day >= LEAST($3::date, $5::date) AND day < GREATEST($4::date, $6::date)";

function splitCurPri(r: AnyRow, cols: Record<string, string>): CurPri {
  const cur: Nums = {};
  const pri: Nums = {};
  for (const k of Object.keys(cols)) {
    cur[k] = num(r[`c_${k}`]);
    pri[k] = num(r[`p_${k}`]);
  }
  return { cur, pri, priorRows: num(r.p__n) };
}

/** Per-source totals of `cols` for the current and prior window, one statement. */
async function windowTotals(
  q: Queryable,
  view: string,
  cols: Record<string, string>,
  scope: Scope,
  win: WindowRange,
  extra?: { where: string; params: unknown[] }
): Promise<Map<number, CurPri>> {
  const out = new Map<number, CurPri>();
  if (empty(scope)) return out;
  const [sql, params] = bind(
    `SELECT source_id, ${curPriCols(cols)}
       FROM analytics_api.${view} WHERE ${SCOPE_WHERE} AND ${WIN_RANGE}${extra ? ` AND (${extra.where})` : ""}
      GROUP BY source_id`,
    winParams(scope, win),
    extra?.params
  );
  for (const r of await rows(q, sql, params)) out.set(num(r.source_id), splitCurPri(r, cols));
  return out;
}

function zeroCurPri(cols: string[]): CurPri {
  const z: Nums = Object.fromEntries(cols.map((k) => [k, 0]));
  return { cur: { ...z }, pri: { ...z }, priorRows: 0 };
}

/** Sum per-source totals over the given sources (all when omitted). */
function sumOf(m: Map<number, CurPri>, cols: string[], only?: (sourceId: number) => boolean): CurPri {
  const t = zeroCurPri(cols);
  for (const [id, v] of m) {
    if (only && !only(id)) continue;
    for (const k of cols) {
      t.cur[k] += v.cur[k] ?? 0;
      t.pri[k] += v.pri[k] ?? 0;
    }
  }
  return t;
}

/** Per-client sums (keyed by ClientAccount id). */
function byClient(m: Map<number, CurPri>, scope: Scope, cols: string[]): Map<string, CurPri> {
  const out = new Map<string, CurPri>();
  for (const [id, v] of m) {
    const owner = scope.bySource.get(id)?.client.id;
    if (!owner) continue;
    const t = out.get(owner) ?? zeroCurPri(cols);
    for (const k of cols) {
      t.cur[k] += v.cur[k] ?? 0;
      t.pri[k] += v.pri[k] ?? 0;
    }
    out.set(owner, t);
  }
  return out;
}

/** Per-day sums of `cols` over [start, end). */
async function dailySums(
  q: Queryable,
  view: string,
  cols: Record<string, string>,
  scope: Scope,
  start: string,
  end: string,
  extra?: { where: string; params: unknown[] }
): Promise<Map<string, Nums>> {
  const out = new Map<string, Nums>();
  if (empty(scope)) return out;
  const sel = Object.entries(cols)
    .map(([k, e]) => `COALESCE(SUM(${e}), 0)::float8 AS ${k}`)
    .join(", ");
  const [sql, params] = bind(
    `SELECT day::text AS day, ${sel}
       FROM analytics_api.${view} WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date${extra ? ` AND (${extra.where})` : ""}
      GROUP BY day ORDER BY day`,
    [scope.clientKeys, scope.sourceIds, start, end],
    extra?.params
  );
  for (const r of await rows(q, sql, params)) {
    const v: Nums = {};
    for (const k of Object.keys(cols)) v[k] = num(r[k]);
    out.set(String(r.day), v);
  }
  return out;
}

/** Every day in [start, end). */
function daysIn(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d < end; d = shiftDay(d, 1)) out.push(d);
  return out;
}

type DimRow = { key: string; extra: Record<string, unknown>; cur: Nums; pri: Nums; hasPrior: boolean };

/**
 * Top `limit` groups of `keyExpr` by the current window's `order` column,
 * each with current and prior totals. `texts` are extra aggregated columns.
 */
async function dimTotals(
  q: Queryable,
  view: string,
  keyExpr: string,
  cols: Record<string, string>,
  scope: Scope,
  win: WindowRange,
  opts: { order: string; limit: number; texts?: Record<string, string>; where?: string; params?: unknown[] }
): Promise<DimRow[]> {
  if (empty(scope)) return [];
  const texts = Object.entries(opts.texts ?? {})
    .map(([k, e]) => `, ${e} AS t_${k}`)
    .join("");
  const [sql, params] = bind(
    `SELECT ${keyExpr} AS k${texts}, ${curPriCols(cols)},
            count(*) FILTER (WHERE day >= $5::date AND day < $6::date)::int AS p__n
       FROM analytics_api.${view} WHERE ${SCOPE_WHERE} AND ${WIN_RANGE}${opts.where ? ` AND (${opts.where})` : ""}
      GROUP BY 1
     HAVING count(*) FILTER (WHERE day >= $3::date AND day < $4::date) > 0
      ORDER BY c_${opts.order} DESC, 1
      LIMIT ${Math.max(1, Math.floor(opts.limit))}`,
    winParams(scope, win),
    opts.params
  );
  return (await rows(q, sql, params)).map((r) => {
    const { cur, pri, priorRows } = splitCurPri(r, cols);
    const extra: Record<string, unknown> = {};
    for (const k of Object.keys(opts.texts ?? {})) extra[k] = r[`t_${k}`];
    return { key: str(r.k), extra, cur, pri, hasPrior: priorRows > 0 };
  });
}

/** Counts of the current window grouped by `keyExpr`. */
async function countBy(
  q: Queryable,
  view: string,
  keyExpr: string,
  scope: Scope,
  win: WindowRange,
  limit = 20,
  where?: string
): Promise<{ key: string; count: number }[]> {
  if (empty(scope)) return [];
  const r = await rows(
    q,
    `SELECT COALESCE(NULLIF(${keyExpr}, ''), '(unknown)') AS k, count(*)::int AS n
       FROM analytics_api.${view} WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date${where ? ` AND (${where})` : ""}
      GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${limit}`,
    [scope.clientKeys, scope.sourceIds, win.currentStart, win.currentEnd]
  );
  return r.map((x) => ({ key: str(x.k), count: num(x.n) }));
}

const nullable = (hasPrior: boolean, v: number) => (hasPrior ? v : null);
const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

// ── GBP (staleness + reporting-lag alignment) ────────────────────────────────

const GBP_STALE_DAYS = 7;
const GBP_COLS: Record<string, string> = {
  dm: "CASE WHEN metric = 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS' THEN value ELSE 0 END",
  ds: "CASE WHEN metric = 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH' THEN value ELSE 0 END",
  mm: "CASE WHEN metric = 'BUSINESS_IMPRESSIONS_MOBILE_MAPS' THEN value ELSE 0 END",
  ms: "CASE WHEN metric = 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH' THEN value ELSE 0 END",
  calls: "CASE WHEN metric = 'CALL_CLICKS' THEN value ELSE 0 END",
  web: "CASE WHEN metric = 'WEBSITE_CLICKS' THEN value ELSE 0 END",
  dirs: "CASE WHEN metric = 'BUSINESS_DIRECTION_REQUESTS' THEN value ELSE 0 END",
  convs: "CASE WHEN metric = 'BUSINESS_CONVERSATIONS' THEN value ELSE 0 END",
  books: "CASE WHEN metric = 'BUSINESS_BOOKINGS' THEN value ELSE 0 END",
};
const GBP_KEYS = Object.keys(GBP_COLS);

export function emptyGbpTotals(): GbpTotals {
  return {
    views: 0,
    viewsSearch: 0,
    viewsMaps: 0,
    viewsMobile: 0,
    viewsDesktop: 0,
    calls: 0,
    websiteClicks: 0,
    directions: 0,
    conversations: 0,
    bookings: 0,
  };
}

function toGbpTotals(n: Nums): GbpTotals {
  const dm = n.dm ?? 0, ds = n.ds ?? 0, mm = n.mm ?? 0, ms = n.ms ?? 0;
  return {
    views: dm + ds + mm + ms,
    viewsSearch: ds + ms,
    viewsMaps: dm + mm,
    viewsMobile: mm + ms,
    viewsDesktop: dm + ds,
    calls: n.calls ?? 0,
    websiteClicks: n.web ?? 0,
    directions: n.dirs ?? 0,
    conversations: n.convs ?? 0,
    bookings: n.books ?? 0,
  };
}

/** Today (UTC, YYYY-MM-DD). */
const todayUtc = () => new Date().toISOString().slice(0, 10);

/**
 * Locations whose newest day is more than 7 days before `today`. Judged
 * against today, not against the other locations in view, so a client whose
 * only location stopped fetching is stale in every view.
 */
export function findStaleSources(latest: Map<number, string>, today: string = todayUtc()): Set<number> {
  const stale = new Set<number>();
  const cutoff = shiftDay(today, -GBP_STALE_DAYS);
  for (const [id, d] of latest) if (d < cutoff) stale.add(id);
  return stale;
}

/** GBP lags a few days: end the window at the most common latest day of the live locations. */
export function alignGbpWindow(
  win: WindowRange,
  latest: Map<number, string>,
  stale: Set<number>
): { win: WindowRange; dataThrough: string | null } {
  const counts = new Map<string, number>();
  for (const [id, d] of latest) if (!stale.has(id)) counts.set(d, (counts.get(d) ?? 0) + 1);
  if (counts.size === 0) return { win, dataThrough: null };
  let best: string | null = null;
  let bestN = 0;
  for (const [d, n] of counts) {
    if (n > bestN || (n === bestN && best != null && d > best)) [best, bestN] = [d, n];
  }
  const last = best as string;
  const end = shiftDay(last, 1);
  if (end >= win.currentEnd) {
    const lastDay = shiftDay(win.currentEnd, -1);
    return { win, dataThrough: last < lastDay ? last : lastDay };
  }
  const currentStart = shiftDay(end, -win.days);
  return {
    win: { ...win, currentStart, currentEnd: end, priorStart: shiftDay(currentStart, -win.days), priorEnd: currentStart },
    dataThrough: last,
  };
}

type GbpState = {
  scope: Scope;
  latest: Map<number, string>;
  stale: Set<number>;
  live: Set<number>;
  win: WindowRange;
  dataThrough: string | null;
};

async function gbpState(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<GbpState> {
  const scope = scopeOf(clients, ["GOOGLE_GBP"]);
  const latest = new Map<number, string>();
  if (!empty(scope)) {
    const r = await rows(
      q,
      `SELECT source_id, max(day)::text AS latest FROM analytics_api.gbp_metric_day WHERE ${SCOPE_WHERE} GROUP BY source_id`,
      [scope.clientKeys, scope.sourceIds]
    );
    for (const x of r) if (x.latest) latest.set(num(x.source_id), String(x.latest));
  }
  const stale = findStaleSources(latest);
  const aligned = alignGbpWindow(win, latest, stale);
  const live = new Set([...latest.keys()].filter((id) => !stale.has(id)));
  return { scope, latest, stale, live, win: aligned.win, dataThrough: aligned.dataThrough };
}

/** The live locations' scope (stale and data-less locations contribute nothing). */
function liveScope(g: GbpState): Scope {
  const bySource = new Map([...g.scope.bySource].filter(([id]) => g.live.has(id)));
  return {
    clientKeys: [...new Set([...bySource.values()].map((v) => v.client.clientKey))],
    sourceIds: [...bySource.keys()],
    bySource,
  };
}

async function gbpTotals(q: Queryable, g: GbpState): Promise<Map<number, CurPri>> {
  return windowTotals(q, "gbp_metric_day", GBP_COLS, liveScope(g), g.win);
}

// ── KPIs and client rows ─────────────────────────────────────────────────────

const MICROS = { cost_micros: "cost_micros" };

export type CoverageKind = "gsc" | "ga" | "ads" | "fb" | "lsa" | "gbp" | "forms";
/** Only kinds the client has a source for; true = every such source's earliest day ≤ win.priorStart (plus `coverageSlackDays`). */
export type ClientCoverage = Partial<Record<CoverageKind, boolean>>;

const COVERAGE_VIEWS: { kind: CoverageKind; view: string; pick: (c: StoreClient, s: StoreSource) => boolean }[] = [
  { kind: "gsc", view: "gsc_day", pick: (_c, s) => s.kind === "GOOGLE_GSC" },
  { kind: "ga", view: "ga_day", pick: (_c, s) => s.kind === "GOOGLE_GA" },
  { kind: "ads", view: "ads_day", pick: (c, s) => s.kind === "GOOGLE_ADS" && !isLsaSource(c, s) },
  { kind: "fb", view: "fb_day", pick: (_c, s) => s.kind === "FACEBOOK_ADS" },
  { kind: "lsa", view: "lsa_day", pick: isLsaSource },
  { kind: "gbp", view: "gbp_day", pick: (_c, s) => s.kind === "GOOGLE_GBP" },
  // HighLevel is fetched only once live; before that forms are 0 in both windows, so ignoring them is exact.
  { kind: "forms", view: "forms_day", pick: (_c, s) => s.kind === "GHL" && highLevelAvailable() },
];

/**
 * Days a source may start after the prior window's start and still count as
 * covered: a tenth of the window, at most 3. History is 60 days (Jom,
 * 2026-12-05) and a 30-day view snapped back to Search Console's last day
 * (3 days late) starts its prior period ~62 days ago; 2 missing days of 30
 * barely move the change, a whole missing week would.
 */
export const coverageSlackDays = (days: number): number => Math.min(3, Math.floor(days / 10));

/**
 * Per client and source kind: does the store hold data back to the prior
 * window's start (less `coverageSlackDays`)? A source with no rows counts as not covered. Reads the
 * analytics_api views only (the tenant login can't read analytics_meta).
 */
export async function readCoverage(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<Map<string, ClientCoverage>> {
  const out = new Map<string, ClientCoverage>(clients.map((c) => [c.id, {}]));
  const coveredFrom = shiftDay(win.priorStart, coverageSlackDays(win.days));
  await Promise.all(
    COVERAGE_VIEWS.map(async ({ kind, view, pick }) => {
      const scope = scopeWhere(clients, pick);
      if (empty(scope)) return;
      const r = await rows(
        q,
        `SELECT source_id, min(day)::text AS first FROM analytics_api.${view} WHERE ${SCOPE_WHERE} GROUP BY source_id`,
        [scope.clientKeys, scope.sourceIds]
      );
      const first = new Map(r.map((x) => [num(x.source_id), x.first == null ? null : String(x.first)]));
      for (const client of clients) {
        for (const source of client.sources) {
          if (!pick(client, source)) continue;
          const f = first.get(source.sourceId);
          const cov = out.get(client.id)!;
          cov[kind] = (cov[kind] ?? true) && f != null && f <= coveredFrom;
        }
      }
    })
  );
  return out;
}

/**
 * Per source kind the client holds: the newest stored day (a kind with several
 * sources takes the oldest of their newest days). A kind with no rows is left
 * out. Same views and picks as `readCoverage`; analytics_api only.
 */
export async function readLoadedThrough(q: Queryable, client: StoreClient): Promise<{ kind: CoverageKind; through: string }[]> {
  const out: { kind: CoverageKind; through: string }[] = [];
  await Promise.all(
    COVERAGE_VIEWS.map(async ({ kind, view, pick }) => {
      const scope = scopeWhere([client], pick);
      if (empty(scope)) return;
      const r = await rows(
        q,
        `SELECT source_id, max(day)::text AS last FROM analytics_api.${view} WHERE ${SCOPE_WHERE} GROUP BY source_id`,
        [scope.clientKeys, scope.sourceIds]
      );
      const days = r.filter((x) => x.last != null).map((x) => String(x.last));
      if (days.length) out.push({ kind, through: days.reduce((m, d) => (d < m ? d : m)) });
    })
  );
  const order = COVERAGE_VIEWS.map((v) => v.kind);
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/** The overview's headline KPIs over the clients' connected sources. */
export async function readKpis(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<OverviewKpis> {
  const fb = scopeOf(clients, ["FACEBOOK_ADS"]);
  const lsa = lsaScope(clients);
  const forms = scopeOf(clients, ["GHL"]);
  const calls = callScope(clients);
  const ga = scopeOf(clients, ["GOOGLE_GA"]);
  const gsc = scopeOf(clients, ["GOOGLE_GSC"]);

  const [fbT, adsT, formsT, lsaT, callsT, gaT, gscT, formsDaily, lsaDaily, gbp] = await Promise.all([
    windowTotals(q, "fb_day", { cost_micros: "cost_micros" }, fb, win),
    googleAdsTotals(q, clients, { cost_micros: "cost_micros" }, win).then((r) => r.totals),
    windowTotals(q, "forms_day", { submissions: "submissions" }, forms, win),
    windowTotals(q, "lsa_day", { leads: "leads", cost_micros: "cost_micros" }, lsa, win),
    windowTotals(q, "calls_day", { calls: "calls" }, calls, win),
    windowTotals(q, "ga_day", { sessions: "sessions" }, ga, win),
    windowTotals(q, "gsc_day", { clicks: "clicks", impressions: "impressions" }, gsc, win),
    dailySums(q, "forms_day", { n: "submissions" }, forms, win.currentStart, win.currentEnd),
    dailySums(q, "lsa_day", { n: "leads" }, lsa, win.currentStart, win.currentEnd),
    (async () => {
      const g = await gbpState(q, clients, win);
      return { g, totals: g.live.size ? await gbpTotals(q, g) : new Map<number, CurPri>() };
    })(),
  ]);

  const fbS = sumOf(fbT, ["cost_micros"]);
  const adsS = sumOf(adsT, ["cost_micros"]);
  const formsS = sumOf(formsT, ["submissions"]);
  const lsaS = sumOf(lsaT, ["leads", "cost_micros"]);
  const callsS = sumOf(callsT, ["calls"]);
  const gaS = sumOf(gaT, ["sessions"]);
  const gscS = sumOf(gscT, ["clicks", "impressions"]);
  const gbpS = sumOf(gbp.totals, GBP_KEYS);
  const act = (n: Nums) => (n.calls ?? 0) + (n.web ?? 0) + (n.dirs ?? 0);

  const fbCur = fbS.cur.cost_micros / 1e6;
  const fbPri = fbS.pri.cost_micros / 1e6;
  const gCur = adsS.cur.cost_micros / 1e6;
  const gPri = adsS.pri.cost_micros / 1e6;
  const lsaCur = lsaS.cur.cost_micros / 1e6;
  const lsaPri = lsaS.pri.cost_micros / 1e6;
  const kpi = (current: number, prior: number) => ({ current, prior, deltaPct: deltaPct(current, prior) });

  return {
    spend: { ...kpi(fbCur + gCur + lsaCur, fbPri + gPri + lsaPri), fb: fbCur, google: gCur, lsa: lsaCur },
    leads: {
      ...kpi(formsS.cur.submissions + lsaS.cur.leads, formsS.pri.submissions + lsaS.pri.leads),
      ghlForms: formsS.cur.submissions,
      lsa: lsaS.cur.leads,
    },
    calls: { ...kpi(callsS.cur.calls, callsS.pri.calls), available: highLevelAvailable() },
    sessions: kpi(gaS.cur.sessions, gaS.pri.sessions),
    gscClicks: kpi(gscS.cur.clicks, gscS.pri.clicks),
    gscImpressions: kpi(gscS.cur.impressions, gscS.pri.impressions),
    gbpActions: { ...kpi(act(gbpS.cur), act(gbpS.pri)), hasData: gbp.g.live.size > 0 },
    leadsByDay: daysIn(win.currentStart, win.currentEnd).map((date) => ({
      date,
      count: (formsDaily.get(date)?.n ?? 0) + (lsaDaily.get(date)?.n ?? 0),
    })),
  };
}

/** One row per client: spend, leads, sessions, organic clicks (current window). */
export async function readClientRows(
  q: Queryable,
  clients: StoreClient[],
  win: WindowRange
): Promise<Omit<ClientRow, "projectId" | "projectName">[]> {
  const fb = scopeOf(clients, ["FACEBOOK_ADS"]);
  const ads = googleAdsScope(clients);
  const forms = scopeOf(clients, ["GHL"]);
  const ga = scopeOf(clients, ["GOOGLE_GA"]);
  const gsc = scopeOf(clients, ["GOOGLE_GSC"]);
  const lsa = lsaScope(clients);
  const [fbT, adsT, formsT, lsaT, gaT, gscT] = await Promise.all([
    windowTotals(q, "fb_day", MICROS, fb, win),
    googleAdsTotals(q, clients, MICROS, win).then((r) => r.totals),
    windowTotals(q, "forms_day", { submissions: "submissions" }, forms, win),
    windowTotals(q, "lsa_day", { leads: "leads", cost_micros: "cost_micros" }, lsa, win),
    windowTotals(q, "ga_day", { sessions: "sessions" }, ga, win),
    windowTotals(q, "gsc_day", { clicks: "clicks" }, gsc, win),
  ]);
  const fbSpend = byClient(fbT, fb, ["cost_micros"]);
  const adsSpend = byClient(adsT, ads, ["cost_micros"]);
  const formsC = byClient(formsT, forms, ["submissions"]);
  const lsaC = byClient(lsaT, lsa, ["leads", "cost_micros"]);
  const gaC = byClient(gaT, ga, ["sessions"]);
  const gscC = byClient(gscT, gsc, ["clicks"]);
  return clients.map((c) => {
    const spend = (side: "cur" | "pri") =>
      ((fbSpend.get(c.id)?.[side].cost_micros ?? 0) + (adsSpend.get(c.id)?.[side].cost_micros ?? 0) + (lsaC.get(c.id)?.[side].cost_micros ?? 0)) / 1e6;
    const leads = (side: "cur" | "pri") => (formsC.get(c.id)?.[side].submissions ?? 0) + (lsaC.get(c.id)?.[side].leads ?? 0);
    return {
      clientId: c.id,
      businessName: c.businessName,
      clientName: null,
      spend: spend("cur"),
      leads: leads("cur"),
      sessions: gaC.get(c.id)?.cur.sessions ?? 0,
      gscClicks: gscC.get(c.id)?.cur.clicks ?? 0,
      prior: {
        spend: spend("pri"),
        leads: leads("pri"),
        sessions: gaC.get(c.id)?.pri.sessions ?? 0,
        gscClicks: gscC.get(c.id)?.pri.clicks ?? 0,
      },
    };
  });
}

export type AdChannel = "google-ads" | "facebook-ads" | "lsa";
export type ChannelTotals = { channel: AdChannel; spend: number; spendPrior: number; results: number; resultsPrior: number };

/**
 * One entry per channel that has a source in view. Results: Google Ads
 * conversions; Facebook leads, or conversions when leads are 0 in both windows;
 * LSA leads. Spend across the entries equals readKpis' spend (LSA once).
 */
export async function readChannelTotals(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<ChannelTotals[]> {
  const ads = googleAdsScope(clients);
  const fb = scopeOf(clients, ["FACEBOOK_ADS"]);
  const lsa = lsaScope(clients);
  const [adsT, fbT, lsaT] = await Promise.all([
    googleAdsTotals(q, clients, { cost_micros: "cost_micros", conversions: "conversions" }, win).then((r) => r.totals),
    windowTotals(q, "fb_day", { cost_micros: "cost_micros", leads: "leads", conversions: "conversions" }, fb, win),
    windowTotals(q, "lsa_day", { cost_micros: "cost_micros", leads: "leads" }, lsa, win),
  ]);
  const out: ChannelTotals[] = [];
  if (!empty(ads)) {
    const t = sumOf(adsT, ["cost_micros", "conversions"]);
    out.push({ channel: "google-ads", spend: t.cur.cost_micros / 1e6, spendPrior: t.pri.cost_micros / 1e6, results: t.cur.conversions, resultsPrior: t.pri.conversions });
  }
  if (!empty(fb)) {
    const t = sumOf(fbT, ["cost_micros", "leads", "conversions"]);
    const useConv = t.cur.leads === 0 && t.pri.leads === 0;
    out.push({
      channel: "facebook-ads",
      spend: t.cur.cost_micros / 1e6,
      spendPrior: t.pri.cost_micros / 1e6,
      results: useConv ? t.cur.conversions : t.cur.leads,
      resultsPrior: useConv ? t.pri.conversions : t.pri.leads,
    });
  }
  if (!empty(lsa)) {
    const t = sumOf(lsaT, ["cost_micros", "leads"]);
    out.push({ channel: "lsa", spend: t.cur.cost_micros / 1e6, spendPrior: t.pri.cost_micros / 1e6, results: t.cur.leads, resultsPrior: t.pri.leads });
  }
  return out;
}

export type CampaignRow = {
  key: string; // `${channel}:${sourceId}:${campaignExternalId}`
  clientId: string;
  businessName: string;
  channel: "google-ads" | "facebook-ads";
  name: string | null;
  spend: number;
  results: number;
  spendPrior: number | null;
  resultsPrior: number | null; // null when there are no prior-window rows
};

/**
 * Top `limit` campaigns by spend in the current window, Google Ads (every
 * account, without the LSA account's Local Services campaigns) and Facebook merged and sorted by spend desc. Results:
 * Google conversions; Facebook leads, or conversions when the campaign's
 * current and prior leads are both 0.
 */
export async function readCampaigns(q: Queryable, clients: StoreClient[], win: WindowRange, limit = 200): Promise<CampaignRow[]> {
  const ads = googleAdsScope(clients);
  const fb = scopeOf(clients, ["FACEBOOK_ADS"]);
  const KEY = "source_id::text || ':' || campaign_external_id";
  const texts = { name: "max(campaign_name)", source: "max(source_id)", external: "max(campaign_external_id)" };
  const spend = "cost_micros / 1000000.0";
  // The LSA account's Local Services campaigns are lsa_day's money: left out, its other campaigns kept.
  const lsaIds = lsaScope(clients).sourceIds;
  const notLocal = lsaIds.length
    ? { where: `NOT (${LOCAL_SERVICES} AND source_id = ANY($E1::int[]))`, params: [lsaIds] }
    : {};
  const [adsR, fbR] = await Promise.all([
    dimTotals(q, "ads_campaign_day", KEY, { spend, conversions: "conversions" }, ads, win, { order: "spend", limit, texts, ...notLocal }),
    dimTotals(q, "fb_campaign_day", KEY, { spend, leads: "leads", conversions: "conversions" }, fb, win, { order: "spend", limit, texts }),
  ]);
  const out: CampaignRow[] = [];
  const add = (channel: CampaignRow["channel"], scope: Scope, r: DimRow, results: (n: Nums, useConv: boolean) => number) => {
    const hit = scope.bySource.get(num(r.extra.source));
    if (!hit) return;
    const sourceId = num(r.extra.source);
    const useConv = r.cur.leads === 0 && r.pri.leads === 0;
    out.push({
      key: `${channel}:${sourceId}:${str(r.extra.external, "")}`,
      clientId: hit.client.id,
      businessName: hit.client.businessName,
      channel,
      name: r.extra.name == null ? null : String(r.extra.name),
      spend: r.cur.spend,
      results: results(r.cur, useConv),
      spendPrior: r.hasPrior ? r.pri.spend : null,
      resultsPrior: r.hasPrior ? results(r.pri, useConv) : null,
    });
  };
  for (const r of adsR) add("google-ads", ads, r, (n) => n.conversions);
  for (const r of fbR) add("facebook-ads", fb, r, (n, useConv) => (useConv ? n.conversions : n.leads));
  return out.sort((a, b) => b.spend - a.spend).slice(0, Math.max(1, Math.floor(limit)));
}

// ── Health score inputs ──────────────────────────────────────────────────────

/** Per-client totals for the Health Score, with the sources each client has. */
export async function readHealthInputs(
  q: Queryable,
  clients: StoreClient[],
  win: WindowRange
): Promise<Omit<ClientHealthInput, "projectId" | "projectName">[]> {
  const gsc = scopeOf(clients, ["GOOGLE_GSC"]);
  const ga = scopeOf(clients, ["GOOGLE_GA"]);
  const ads = scopeOf(clients, ["GOOGLE_ADS"]);
  const lsa = lsaScope(clients);
  const GSC = { clicks: "clicks", impressions: "impressions", position_x_impr: "position_x_impr" };
  const ADS = { conversions: "conversions", phone_calls: "phone_calls", interactions: "interactions", clicks: "clicks" };
  const [gscT, gaT, lsaT, adsT, gbp] = await Promise.all([
    windowTotals(q, "gsc_day", GSC, gsc, win),
    windowTotals(q, "ga_day", { users: "total_users_distinct" }, ga, win),
    windowTotals(q, "lsa_day", { leads: "leads" }, lsa, win),
    windowTotals(q, "ads_day", ADS, ads, win),
    (async () => {
      const g = await gbpState(q, clients, win);
      return { g, totals: g.live.size ? await gbpTotals(q, g) : new Map<number, CurPri>() };
    })(),
  ]);
  const gscC = byClient(gscT, gsc, Object.keys(GSC));
  const gaC = byClient(gaT, ga, ["users"]);
  const adsC = byClient(adsT, ads, Object.keys(ADS));
  const gbpC = byClient(gbp.totals, gbp.g.scope, GBP_KEYS);
  const lsaC = byClient(lsaT, lsa, ["leads"]);

  return clients.map((c) => {
    const g = gscC.get(c.id) ?? zeroCurPri(Object.keys(GSC));
    const a = adsC.get(c.id) ?? zeroCurPri(Object.keys(ADS));
    const b = gbpC.get(c.id) ?? zeroCurPri(GBP_KEYS);
    const bc = toGbpTotals(b.cur);
    const bp = toGbpTotals(b.pri);
    const totals: ClientHealthTotals = {
      gscPositionCurrent: g.cur.impressions > 0 ? g.cur.position_x_impr / g.cur.impressions : null,
      gscPositionPrior: g.pri.impressions > 0 ? g.pri.position_x_impr / g.pri.impressions : null,
      gscImpressionsCurrent: g.cur.impressions,
      gscImpressionsPrior: g.pri.impressions,
      gscClicksCurrent: g.cur.clicks,
      gscClicksPrior: g.pri.clicks,
      gaUsersCurrent: gaC.get(c.id)?.cur.users ?? 0,
      gaUsersPrior: gaC.get(c.id)?.pri.users ?? 0,
      lsaLeadsCurrent: lsaC.get(c.id)?.cur.leads ?? 0,
      lsaLeadsPrior: lsaC.get(c.id)?.pri.leads ?? 0,
      adsConversionsCurrent: a.cur.conversions,
      adsConversionsPrior: a.pri.conversions,
      adsPhoneCallsCurrent: a.cur.phone_calls,
      adsPhoneCallsPrior: a.pri.phone_calls,
      adsConvRateCurrent: ratio(a.cur.conversions, a.cur.interactions),
      adsConvRatePrior: ratio(a.pri.conversions, a.pri.interactions),
      adsInteractionsCurrent: a.cur.interactions,
      adsInteractionsPrior: a.pri.interactions,
      adsClicksCurrent: a.cur.clicks,
      adsClicksPrior: a.pri.clicks,
      gbpViewsCurrent: bc.views,
      gbpViewsPrior: bp.views,
      gbpCallsDirectionsCurrent: bc.calls + bc.directions,
      gbpCallsDirectionsPrior: bp.calls + bp.directions,
    };
    return { clientId: c.id, businessName: c.businessName, totals, present: sourcePresence(c) };
  });
}

// ── Detailed sections ────────────────────────────────────────────────────────

function emptyFb(): FbAdsSection {
  return {
    summary: { impressions: 0, clicks: 0, spend: 0, cpc: 0, cpm: 0, ctr: 0, reach: 0, frequency: 0, cost_per_lead: 0, leads: 0, actions: 0 },
    perAccount: [],
    daily: [],
    dailyPriorSpend: [],
  };
}

function fbSummary(n: Nums): FbAdsSummary {
  const { impressions = 0, clicks = 0, spend = 0, reach = 0, leads = 0, conversions = 0 } = n;
  return {
    impressions,
    clicks,
    spend,
    cpc: ratio(spend, clicks),
    cpm: ratio(spend, impressions) * 1000,
    ctr: ratio(clicks, impressions),
    reach,
    frequency: ratio(impressions, reach),
    cost_per_lead: ratio(spend, leads),
    leads,
    actions: conversions,
  };
}

const FB_COLS = {
  spend: "cost_micros / 1000000.0",
  impressions: "impressions",
  clicks: "clicks",
  leads: "leads",
  conversions: "conversions",
  // Reach is a distinct count per day: the window's largest day per account (a
  // lower bound, summed across accounts; the UI marks reach and frequency "approx.").
  reach: "max:reach_distinct",
};

async function fbSection(q: Queryable, scope: Scope, win: WindowRange): Promise<FbAdsSection> {
  if (empty(scope)) return emptyFb();
  const cols = Object.keys(FB_COLS);
  const [per, daily, dailyPrior] = await Promise.all([
    windowTotals(q, "fb_day", FB_COLS, scope, win),
    dailySums(q, "fb_day", { spend: FB_COLS.spend, impressions: "impressions", clicks: "clicks", leads: "leads" }, scope, win.currentStart, win.currentEnd),
    dailySums(q, "fb_day", { spend: FB_COLS.spend }, scope, win.priorStart, win.priorEnd),
  ]);
  const total = sumOf(per, cols);
  const perAccount = [...per.entries()]
    .map(([id, v]) => {
      const s = scope.bySource.get(id)!.source;
      const c = fbSummary(v.cur);
      const p = fbSummary(v.pri);
      const had = p.spend + p.impressions + p.clicks > 0;
      return {
        account_id: s.externalId,
        account_name: s.label,
        business_manager: null,
        ...c,
        impressionsPrior: nullable(had, p.impressions),
        clicksPrior: nullable(had, p.clicks),
        spendPrior: nullable(had, p.spend),
        cpcPrior: nullable(had, p.cpc),
        cpmPrior: nullable(had, p.cpm),
        ctrPrior: nullable(had, p.ctr),
        reachPrior: nullable(had, p.reach),
        frequencyPrior: nullable(had, p.frequency),
        costPerLeadPrior: nullable(had, p.cost_per_lead),
        leadsPrior: nullable(had, p.leads),
        actionsPrior: nullable(had, p.actions),
      };
    })
    .sort((a, b) => b.spend - a.spend);
  return {
    summary: fbSummary(total.cur),
    priorSummary: fbSummary(total.pri),
    perAccount,
    daily: daysIn(win.currentStart, win.currentEnd).map((date) => {
      const d = daily.get(date);
      return { date, spend: d?.spend ?? 0, impressions: d?.impressions ?? 0, clicks: d?.clicks ?? 0, leads: d?.leads ?? 0 };
    }),
    dailyPriorSpend: daysIn(win.priorStart, win.priorEnd).map((d) => ({ value: dailyPrior.get(d)?.spend ?? 0 })),
  };
}

function emptyGoogleAds(): GoogleAdsSection {
  return {
    summary: { impressions: 0, clicks: 0, interactions: 0, ctr: 0, avg_cpc: 0, cost: 0, conversions: 0, conv_rate: 0, phone_calls: 0, search_impression_share: null },
    perCampaign: [],
    daily: [],
    dailyPriorCost: [],
  };
}

const ADS_COLS = {
  cost: "cost_micros / 1000000.0",
  impressions: "impressions",
  clicks: "clicks",
  interactions: "interactions",
  conversions: "conversions",
  phone_calls: "phone_calls",
};

function adsSummary(n: Nums): GoogleAdsSummary {
  const { cost = 0, impressions = 0, clicks = 0, interactions = 0, conversions = 0, phone_calls = 0 } = n;
  return {
    impressions,
    clicks,
    interactions,
    ctr: ratio(clicks, impressions),
    avg_cpc: ratio(cost, clicks),
    cost,
    conversions,
    conv_rate: ratio(conversions, interactions),
    phone_calls,
    // Not fetched into the store: not available, never 0.
    search_impression_share: null,
  };
}

async function googleAdsSection(q: Queryable, scope: Scope, win: WindowRange): Promise<GoogleAdsSection> {
  if (empty(scope)) return emptyGoogleAds();
  const [per, campaigns, daily, dailyPrior] = await Promise.all([
    windowTotals(q, "ads_day", ADS_COLS, scope, win),
    dimTotals(q, "ads_campaign_day", "source_id::text || ':' || campaign_external_id", ADS_COLS, scope, win, {
      order: "cost",
      limit: 50,
      texts: { name: "max(campaign_name)", source: "max(source_id)", external: "max(campaign_external_id)" },
    }),
    dailySums(q, "ads_day", { cost: ADS_COLS.cost, impressions: "impressions", clicks: "clicks", conversions: "conversions" }, scope, win.currentStart, win.currentEnd),
    dailySums(q, "ads_day", { cost: ADS_COLS.cost }, scope, win.priorStart, win.priorEnd),
  ]);
  const total = sumOf(per, Object.keys(ADS_COLS));
  return {
    summary: adsSummary(total.cur),
    priorSummary: adsSummary(total.pri),
    perCampaign: campaigns.map((r) => {
      const s = scope.bySource.get(num(r.extra.source))?.source;
      const c = adsSummary(r.cur);
      const p = adsSummary(r.pri);
      const had = r.hasPrior;
      return {
        customer_id: s?.externalId ?? "",
        account_name: s?.label ?? null,
        campaign_id: r.extra.external == null ? null : String(r.extra.external),
        campaign_name: r.extra.name == null ? null : String(r.extra.name),
        ...c,
        impressionsPrior: nullable(had, p.impressions),
        clicksPrior: nullable(had, p.clicks),
        interactionsPrior: nullable(had, p.interactions),
        ctrPrior: nullable(had, p.ctr),
        avgCpcPrior: nullable(had, p.avg_cpc),
        costPrior: nullable(had, p.cost),
        conversionsPrior: nullable(had, p.conversions),
        convRatePrior: nullable(had, p.conv_rate),
        phoneCallsPrior: nullable(had, p.phone_calls),
        searchImpressionSharePrior: null,
      };
    }),
    daily: daysIn(win.currentStart, win.currentEnd).map((date) => {
      const d = daily.get(date);
      return { date, cost: d?.cost ?? 0, impressions: d?.impressions ?? 0, clicks: d?.clicks ?? 0, conversions: d?.conversions ?? 0 };
    }),
    dailyPriorCost: daysIn(win.priorStart, win.priorEnd).map((d) => ({ value: dailyPrior.get(d)?.cost ?? 0 })),
  };
}

function emptyLsa(): LsaSection {
  return {
    summary: { total: 0, charged: 0, notCharged: 0, chargedRate: 0 },
    byType: [],
    byStatus: [],
    byCreditState: null,
    byService: [],
    daily: [],
    dailyPrior: [],
    recentMessages: [],
    customerIds: [],
  };
}

const lsaSummary = (n: Nums) => ({
  total: n.leads ?? 0,
  charged: n.charged ?? 0,
  notCharged: (n.leads ?? 0) - (n.charged ?? 0),
  chargedRate: ratio(n.charged ?? 0, n.leads ?? 0),
});

async function lsaSection(q: Queryable, scope: Scope, win: WindowRange, customerIds: string[]): Promise<LsaSection> {
  if (empty(scope)) return { ...emptyLsa(), customerIds };
  const [per, byType, byStatus, byService, daily, dailyPrior, msgs] = await Promise.all([
    windowTotals(q, "lsa_day", { leads: "leads", charged: "charged_leads" }, scope, win),
    countBy(q, "lsa_lead", "lead_type", scope, win),
    countBy(q, "lsa_lead", "lead_status", scope, win),
    countBy(q, "lsa_lead", "service", scope, win),
    dailySums(q, "lsa_day", { n: "leads" }, scope, win.currentStart, win.currentEnd),
    dailySums(q, "lsa_day", { n: "leads" }, scope, win.priorStart, win.priorEnd),
    rows(
      q,
      `SELECT source_id, sent_at::text AS sent_at, direction, body
         FROM analytics_api.lsa_lead_message
        WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date AND body IS NOT NULL AND body <> ''
        ORDER BY sent_at DESC LIMIT 20`,
      [scope.clientKeys, scope.sourceIds, win.currentStart, win.currentEnd]
    ),
  ]);
  const total = sumOf(per, ["leads", "charged"]);
  return {
    summary: lsaSummary(total.cur),
    priorSummary: lsaSummary(total.pri),
    byType: byType.map((r) => ({ lead_type: r.key, count: r.count })),
    byStatus: byStatus.map((r) => ({ lead_status: r.key, count: r.count })),
    byCreditState: null,
    byService: byService.map((r) => ({ service_id: r.key, count: r.count })),
    daily: daysIn(win.currentStart, win.currentEnd).map((date) => ({ date, count: daily.get(date)?.n ?? 0 })),
    dailyPrior: daysIn(win.priorStart, win.priorEnd).map((d) => ({ value: dailyPrior.get(d)?.n ?? 0 })),
    recentMessages: msgs.map((m) => ({
      date: String(m.sent_at),
      customer_id: scope.bySource.get(num(m.source_id))?.source.externalId ?? "",
      channel: m.direction == null ? null : String(m.direction),
      message_text: String(m.body),
    })),
    customerIds,
  };
}

function emptyForms(): GhlFormsSection {
  return { summary: { total: 0 }, byFormType: [], bySource: [], byMedium: null, bySourceMedium: [], byPageVisitType: null, daily: [], dailyPrior: [], recent: [] };
}

async function formsSection(q: Queryable, scope: Scope, win: WindowRange): Promise<GhlFormsSection> {
  if (empty(scope)) return emptyForms();
  const [per, byForm, bySource, daily, dailyPrior, recent] = await Promise.all([
    windowTotals(q, "forms_day", { n: "submissions" }, scope, win),
    countBy(q, "ghl_form", "form_name", scope, win),
    countBy(q, "ghl_form", "lead_source", scope, win),
    dailySums(q, "forms_day", { n: "submissions" }, scope, win.currentStart, win.currentEnd),
    dailySums(q, "forms_day", { n: "submissions" }, scope, win.priorStart, win.priorEnd),
    rows(
      q,
      `SELECT to_char(submitted_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, contact_name, form_name, lead_source
         FROM analytics_api.ghl_form
        WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date
        ORDER BY submitted_at DESC LIMIT 25`,
      [scope.clientKeys, scope.sourceIds, win.currentStart, win.currentEnd]
    ),
  ]);
  const total = sumOf(per, ["n"]);
  return {
    summary: { total: total.cur.n },
    priorSummary: { total: total.pri.n },
    byFormType: byForm.map((r) => ({ form_type: r.key, count: r.count })),
    bySource: bySource.map((r) => ({ source: r.key, count: r.count })),
    // The store keeps the lead source, not medium or page-visit type: not available.
    byMedium: null,
    bySourceMedium: bySource.map((r) => ({ label: r.key, count: r.count })),
    byPageVisitType: null,
    daily: daysIn(win.currentStart, win.currentEnd).map((date) => ({ date, count: daily.get(date)?.n ?? 0 })),
    dailyPrior: daysIn(win.priorStart, win.priorEnd).map((d) => ({ value: dailyPrior.get(d)?.n ?? 0 })),
    recent: recent.map((r) => ({
      created_date: String(r.at),
      full_name: r.contact_name == null ? null : String(r.contact_name),
      form_type: r.form_name == null ? null : String(r.form_name),
      source: r.lead_source == null ? null : String(r.lead_source),
      medium: null,
      page_url: null,
      page_visit_type: null,
    })),
  };
}

const QUALIFIED_CALL_SECONDS = 60;

function emptyCalls(): GhlCallsSection {
  return {
    available: highLevelAvailable(),
    summary: { total: 0, totalDurationSeconds: 0, avgDurationSeconds: 0 },
    byDirection: [],
    byStatus: [],
    daily: [],
    dailyPrior: [],
    recent: [],
    quality: { qualifiedCount: 0, qualifiedRate: 0, connectedRate: 0, newCallers: 0, returningCallers: 0, durationBuckets: [] },
  };
}

/** HighLevel calls (callScope: CallRail is not counted here). */
async function callsSection(q: Queryable, all: Scope, win: WindowRange): Promise<GhlCallsSection> {
  if (empty(all)) return emptyCalls();
  const callViews: { view: string; scope: Scope; name: string; phone: string; status: string }[] = [
    { view: "ghl_call", scope: all, name: "contact_name", phone: "contact_phone", status: "call_status" },
  ];

  const perView = await Promise.all(
    callViews.map(async (v) => {
      const p = [v.scope.clientKeys, v.scope.sourceIds, win.currentStart, win.currentEnd];
      const [dir, status, recent, quality, callers] = await Promise.all([
        countBy(q, v.view, "direction", v.scope, win),
        countBy(q, v.view, v.status, v.scope, win),
        rows(
          q,
          `SELECT started_at::text AS at, ${v.name} AS name, ${v.phone} AS phone, direction, ${v.status} AS status, duration_seconds
             FROM analytics_api.${v.view}
            WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date
            ORDER BY started_at DESC LIMIT 25`,
          p
        ),
        rows(
          q,
          `SELECT count(*) FILTER (WHERE duration_seconds >= ${QUALIFIED_CALL_SECONDS})::int AS qualified,
                  count(*) FILTER (WHERE duration_seconds < 30)::int AS b1,
                  count(*) FILTER (WHERE duration_seconds >= 30 AND duration_seconds < 120)::int AS b2,
                  count(*) FILTER (WHERE duration_seconds >= 120 AND duration_seconds < 300)::int AS b3,
                  count(*) FILTER (WHERE duration_seconds >= 300)::int AS b4
             FROM analytics_api.${v.view}
            WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date`,
          p
        ),
        rows(
          q,
          `WITH cur AS (
             SELECT DISTINCT ${v.phone} AS phone FROM analytics_api.${v.view}
              WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date AND ${v.phone} IS NOT NULL AND ${v.phone} <> ''
           ), seen AS (
             SELECT DISTINCT ${v.phone} AS phone FROM analytics_api.${v.view}
              WHERE ${SCOPE_WHERE} AND day < $3::date AND ${v.phone} IS NOT NULL AND ${v.phone} <> ''
           )
           SELECT count(*) FILTER (WHERE seen.phone IS NULL)::int AS new_callers,
                  count(*) FILTER (WHERE seen.phone IS NOT NULL)::int AS returning_callers
             FROM cur LEFT JOIN seen USING (phone)`,
          p
        ),
      ]);
      return { dir, status, recent, quality: quality[0] ?? {}, callers: callers[0] ?? {} };
    })
  );

  const [per, daily, dailyPrior] = await Promise.all([
    windowTotals(q, "calls_day", { calls: "calls", answered: "answered_calls", duration: "duration_seconds" }, all, win),
    dailySums(q, "calls_day", { n: "calls" }, all, win.currentStart, win.currentEnd),
    dailySums(q, "calls_day", { n: "calls" }, all, win.priorStart, win.priorEnd),
  ]);
  const t = sumOf(per, ["calls", "answered", "duration"]);
  const merge = (lists: { key: string; count: number }[][]) => {
    const m = new Map<string, number>();
    for (const l of lists) for (const r of l) m.set(r.key, (m.get(r.key) ?? 0) + r.count);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const sumQ = (k: string) => perView.reduce((s, v) => s + num((v.quality as AnyRow)[k]), 0);
  const qualified = sumQ("qualified");
  const summary = (n: Nums) => ({ total: n.calls, totalDurationSeconds: n.duration, avgDurationSeconds: ratio(n.duration, n.calls) });
  return {
    available: true,
    summary: summary(t.cur),
    priorSummary: summary(t.pri),
    byDirection: merge(perView.map((v) => v.dir)).map(([direction, count]) => ({ direction, count })),
    byStatus: merge(perView.map((v) => v.status)).map(([call_status, count]) => ({ call_status, count })),
    daily: daysIn(win.currentStart, win.currentEnd).map((date) => ({ date, count: daily.get(date)?.n ?? 0 })),
    dailyPrior: daysIn(win.priorStart, win.priorEnd).map((d) => ({ value: dailyPrior.get(d)?.n ?? 0 })),
    recent: perView
      .flatMap((v) => v.recent)
      .sort((a, b) => (String(a.at) < String(b.at) ? 1 : -1))
      .slice(0, 25)
      .map((r) => ({
        event_time: String(r.at),
        contact_name: r.name == null ? null : String(r.name),
        contact_phone: r.phone == null ? null : String(r.phone),
        number_name: null,
        direction: r.direction == null ? null : String(r.direction),
        call_status: r.status == null ? null : String(r.status),
        duration: null,
        duration_seconds: num(r.duration_seconds),
        from_number: null,
        to_number: null,
      })),
    quality: {
      qualifiedCount: qualified,
      qualifiedRate: ratio(qualified, t.cur.calls),
      connectedRate: ratio(t.cur.answered, t.cur.calls),
      newCallers: perView.reduce((s, v) => s + num((v.callers as AnyRow).new_callers), 0),
      returningCallers: perView.reduce((s, v) => s + num((v.callers as AnyRow).returning_callers), 0),
      durationBuckets: [
        { label: "< 30s", count: sumQ("b1") },
        { label: "30s–2m", count: sumQ("b2") },
        { label: "2–5m", count: sumQ("b3") },
        { label: "5m+", count: sumQ("b4") },
      ],
    },
  };
}

function emptyGsc(): GscSection {
  return {
    summary: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 },
    daily: [],
    dailyPriorClicks: [],
    topQueries: [],
    topPages: [],
    strikingKeywords: null,
    brandedSplit: null,
    keywordMovement: null,
    ctrOutliers: null,
    cannibalization: null,
    rankCompare: null,
    byDevice: [],
    byCountry: [],
  };
}

const GSC_COLS = { clicks: "clicks", impressions: "impressions", position_x_impr: "position_x_impr" };

function gscSummary(n: Nums): GscSummary {
  return {
    clicks: n.clicks ?? 0,
    impressions: n.impressions ?? 0,
    ctr: ratio(n.clicks ?? 0, n.impressions ?? 0),
    avgPosition: ratio(n.position_x_impr ?? 0, n.impressions ?? 0),
  };
}

/** The client's per (query, page) totals for both windows (capped). */
async function queryPageTotals(q: Queryable, scope: Scope, win: WindowRange): Promise<QueryPageTotals[]> {
  const r = await rows(
    q,
    `SELECT * FROM (
       SELECT query_text, page_url, ${curPriCols(GSC_COLS)}
         FROM analytics_api.gsc_query_page_day
        WHERE ${SCOPE_WHERE} AND ${WIN_RANGE}
        GROUP BY query_text, page_url
     ) t
      ORDER BY GREATEST(c_impressions, p_impressions) DESC
      LIMIT 20000`,
    winParams(scope, win)
  );
  return r.map((x) => {
    const { cur, pri } = splitCurPri(x, GSC_COLS);
    return {
      query: str(x.query_text, ""),
      page: str(x.page_url, ""),
      clicks: cur.clicks,
      impressions: cur.impressions,
      posx: cur.position_x_impr,
      clicksPrior: pri.clicks,
      impressionsPrior: pri.impressions,
      posxPrior: pri.position_x_impr,
    };
  });
}

async function gscSection(q: Queryable, scope: Scope, win: WindowRange, single: StoreClient | null): Promise<GscSection> {
  if (empty(scope)) return emptyGsc();
  const [per, daily, dailyPrior, topQ, topP, qp] = await Promise.all([
    windowTotals(q, "gsc_day", GSC_COLS, scope, win),
    dailySums(q, "gsc_day", GSC_COLS, scope, win.currentStart, win.currentEnd),
    dailySums(q, "gsc_day", { clicks: "clicks" }, scope, win.priorStart, win.priorEnd),
    dimTotals(q, "gsc_query_page_day", "query_text", GSC_COLS, scope, win, { order: "clicks", limit: 20 }),
    dimTotals(q, "gsc_query_page_day", "page_url", GSC_COLS, scope, win, { order: "clicks", limit: 20 }),
    single ? queryPageTotals(q, scope, win) : Promise.resolve(null),
  ]);
  const total = sumOf(per, Object.keys(GSC_COLS));
  const row = (r: DimRow) => {
    const c = gscSummary(r.cur);
    const p = gscSummary(r.pri);
    return {
      clicks: c.clicks,
      impressions: c.impressions,
      ctr: c.ctr,
      position: c.avgPosition,
      clicksPrior: nullable(r.hasPrior, p.clicks),
      impressionsPrior: nullable(r.hasPrior, p.impressions),
      ctrPrior: nullable(r.hasPrior, p.ctr),
      positionPrior: nullable(r.hasPrior, p.avgPosition),
    };
  };
  const reports = qp && single ? buildGscReports(qp, deriveBrandTerms(single.businessName, single.website)) : null;
  return {
    summary: gscSummary(total.cur),
    priorSummary: gscSummary(total.pri),
    daily: [...daily.entries()].map(([date, n]) => {
      const s = gscSummary(n);
      return { date, clicks: s.clicks, impressions: s.impressions, ctr: s.ctr, position: s.avgPosition };
    }),
    // Prior points line up with the current days (same offset), so both series have one length.
    dailyPriorClicks: [...daily.keys()].map((d) => ({ value: dailyPrior.get(shiftDay(d, -win.days))?.clicks ?? 0 })),
    topQueries: topQ.map((r) => ({ query: r.key, ...row(r) })),
    topPages: topP.map((r) => ({ page: r.key, ...row(r) })),
    strikingKeywords: reports?.strikingKeywords ?? null,
    brandedSplit: reports?.brandedSplit ?? null,
    keywordMovement: reports?.keywordMovement ?? null,
    ctrOutliers: reports?.ctrOutliers ?? null,
    cannibalization: reports?.cannibalization ?? null,
    // The store keeps Search Console by query and page, not device or country.
    rankCompare: null,
    byDevice: [],
    byCountry: [],
  };
}

function emptyGa(): GaSection {
  return {
    summary: { activeUsers: 0, newUsers: 0, totalUsers: 0, eventCount: 0 },
    keyMetricsDaily: [],
    dailyPriorActiveUsers: [],
    sessionsByChannel: [],
    sourceMedium: [],
    usersByCountry: [],
    topPages: [],
    topEvents: [],
  };
}

// GA4 users are distinct per day; like the inherited dashboard, windows sum the days.
const GA_COLS = { active: "active_users_distinct", new_users: "new_users_distinct", total: "total_users_distinct", sessions: "sessions" };

async function gaSection(q: Queryable, scope: Scope, win: WindowRange): Promise<GaSection & { sessionsTotal: number }> {
  if (empty(scope)) return { ...emptyGa(), sessionsTotal: 0 };
  const [per, events, daily, dailyEvents, dailyPrior, channels, sm, countries, pages, topEvents] = await Promise.all([
    windowTotals(q, "ga_day", GA_COLS, scope, win),
    windowTotals(q, "ga_event_day", { n: "event_count" }, scope, win),
    dailySums(q, "ga_day", GA_COLS, scope, win.currentStart, win.currentEnd),
    dailySums(q, "ga_event_day", { n: "event_count" }, scope, win.currentStart, win.currentEnd),
    dailySums(q, "ga_day", { active: "active_users_distinct" }, scope, win.priorStart, win.priorEnd),
    dimTotals(q, "ga_channel_day", "channel_name", { sessions: "sessions" }, scope, win, { order: "sessions", limit: 20 }),
    dimTotals(
      q,
      "ga_source_medium_day",
      "source_medium",
      { sessions: "sessions", users: "total_users_distinct", engaged: "engaged_sessions", events: "key_events" },
      scope,
      win,
      { order: "sessions", limit: 25 }
    ),
    dimTotals(q, "ga_country_day", "country_name", { users: "total_users_distinct" }, scope, win, { order: "users", limit: 15 }),
    dimTotals(q, "ga_page_title_day", "page_title", { views: "screen_page_views" }, scope, win, { order: "views", limit: 20 }),
    dimTotals(q, "ga_event_day", "event_name", { n: "event_count" }, scope, win, { order: "n", limit: 20 }),
  ]);
  const t = sumOf(per, Object.keys(GA_COLS));
  const e = sumOf(events, ["n"]);
  const summary = (n: Nums, ev: number) => ({ activeUsers: n.active, newUsers: n.new_users, totalUsers: n.total, eventCount: ev });
  return {
    sessionsTotal: t.cur.sessions,
    summary: summary(t.cur, e.cur.n),
    priorSummary: summary(t.pri, e.pri.n),
    keyMetricsDaily: [...daily.entries()].map(([date, n]) => ({
      date,
      active_users: n.active,
      new_users: n.new_users,
      total_users: n.total,
      event_count: dailyEvents.get(date)?.n ?? 0,
    })),
    dailyPriorActiveUsers: [...daily.keys()].map((d) => ({ value: dailyPrior.get(shiftDay(d, -win.days))?.active ?? 0 })),
    sessionsByChannel: channels.map((r) => ({ channel: r.key, sessions: r.cur.sessions })),
    sourceMedium: sm.map((r) => ({
      source_medium: r.key,
      sessions: r.cur.sessions,
      total_users: r.cur.users,
      engaged_sessions: r.cur.engaged,
      event_count: r.cur.events,
      sessionsPrior: nullable(r.hasPrior, r.pri.sessions),
      totalUsersPrior: nullable(r.hasPrior, r.pri.users),
      engagedSessionsPrior: nullable(r.hasPrior, r.pri.engaged),
      eventCountPrior: nullable(r.hasPrior, r.pri.events),
    })),
    usersByCountry: countries.map((r) => ({ country: r.key, active_users: r.cur.users, activeUsersPrior: nullable(r.hasPrior, r.pri.users) })),
    topPages: pages.map((r) => ({ page_title: r.key, views: r.cur.views, viewsPrior: nullable(r.hasPrior, r.pri.views) })),
    topEvents: topEvents.map((r) => ({ event_name: r.key, count: r.cur.n, countPrior: nullable(r.hasPrior, r.pri.n) })),
  };
}

/** Source/medium patterns that identify traffic from AI assistants. */
export const LLM_SOURCE_PATTERNS = [
  "%gpt%", "%chatgpt%", "%openai%", "%neeva%", "%writesonic%", "%nimble%", "%outrider%", "%perplexity%",
  "%google.bard%", "%bard%", "%edgeservices%", "%gemini.google%", "%gemini%", "%claude%", "%anthropic%", "%copilot%",
];

function emptyLlm(): LlmTrafficSection {
  return { summary: { sessions: 0, totalUsers: 0, engagementRate: 0, eventCount: 0 }, daily: [], byPage: [], bySource: [] };
}

/** The one filter for AI-assistant traffic in ga_source_medium_day (llmSection and readAiTraffic). */
const LLM_WHERE = { where: "source_medium ILIKE ANY ($E1::text[])", params: [LLM_SOURCE_PATTERNS] };

export type AiTraffic = {
  current: number;
  prior: number;
  bySource: { source: string; sessions: number }[];
  byClient: { clientId: string; businessName: string; sessions: number }[];
  clientsWithoutGa: number;
};

/** GA4 visits from AI assistants across the clients in view. */
export async function readAiTraffic(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<AiTraffic> {
  const scope = scopeOf(clients, ["GOOGLE_GA"]);
  const clientsWithoutGa = clients.filter((c) => !c.sources.some((s) => s.kind === "GOOGLE_GA")).length;
  if (empty(scope)) return { current: 0, prior: 0, bySource: [], byClient: [], clientsWithoutGa };
  const cols = { sessions: "sessions" };
  const [per, sources] = await Promise.all([
    windowTotals(q, "ga_source_medium_day", cols, scope, win, LLM_WHERE),
    dimTotals(q, "ga_source_medium_day", "trim(split_part(source_medium, '/', 1))", cols, scope, win, {
      order: "sessions",
      limit: 5,
      where: LLM_WHERE.where,
      params: LLM_WHERE.params,
    }),
  ]);
  const total = sumOf(per, ["sessions"]);
  const names = new Map(clients.map((c) => [c.id, c.businessName]));
  const perClient = [...byClient(per, scope, ["sessions"])]
    .map(([clientId, v]) => ({ clientId, businessName: names.get(clientId) ?? "", sessions: v.cur.sessions }))
    .filter((c) => c.sessions > 0)
    .sort((a, b) => b.sessions - a.sessions || a.businessName.localeCompare(b.businessName))
    .slice(0, 5);
  return {
    current: total.cur.sessions,
    prior: total.pri.sessions,
    bySource: sources.map((r) => ({ source: r.key, sessions: r.cur.sessions })),
    byClient: perClient,
    clientsWithoutGa,
  };
}

async function llmSection(q: Queryable, scope: Scope, win: WindowRange): Promise<LlmTrafficSection> {
  if (empty(scope)) return emptyLlm();
  const where = LLM_WHERE;
  const cols = { sessions: "sessions", users: "total_users_distinct", events: "key_events", engaged: "engaged_sessions" };
  const [per, daily, dailyPrior, bySource] = await Promise.all([
    windowTotals(q, "ga_source_medium_day", cols, scope, win, where),
    dailySums(q, "ga_source_medium_day", { sessions: "sessions", users: "total_users_distinct", events: "key_events" }, scope, win.currentStart, win.currentEnd, where),
    dailySums(q, "ga_source_medium_day", { sessions: "sessions" }, scope, win.priorStart, win.priorEnd, where),
    dimTotals(q, "ga_source_medium_day", "trim(split_part(source_medium, '/', 1))", cols, scope, win, {
      order: "sessions",
      limit: 15,
      where: where.where,
      params: where.params,
    }),
  ]);
  const t = sumOf(per, Object.keys(cols));
  const summary = (n: Nums): LlmTrafficSummary => ({
    sessions: n.sessions,
    totalUsers: n.users,
    eventCount: n.events,
    engagementRate: ratio(n.engaged, n.sessions),
  });
  return {
    summary: summary(t.cur),
    priorSummary: summary(t.pri),
    daily: [...daily.entries()].map(([date, n]) => ({ date, sessions: n.sessions, users: n.users, event_count: n.events })),
    dailyPriorSessions: [...daily.keys()].map((d) => ({ value: dailyPrior.get(shiftDay(d, -win.days))?.sessions ?? 0 })),
    // GA4 is stored by source/medium and by page title separately, not crossed.
    byPage: [],
    bySource: bySource.map((r) => ({
      source: r.key,
      sessions: r.cur.sessions,
      totalUsers: r.cur.users,
      eventCount: r.cur.events,
      sessionsPrior: nullable(r.hasPrior, r.pri.sessions),
      totalUsersPrior: nullable(r.hasPrior, r.pri.users),
      eventCountPrior: nullable(r.hasPrior, r.pri.events),
    })),
  };
}

export function emptyGbpSection(): GbpSection {
  return {
    connected: false,
    hasData: false,
    dataThrough: null,
    summary: { current: emptyGbpTotals(), prior: emptyGbpTotals() },
    daily: [],
    byClient: [],
    keywords: null,
    stale: [],
  };
}

/** Profile views and actions per day over the live locations, in the lag-aligned window. */
function gbpDaily(q: Queryable, g: GbpState): Promise<Map<string, Nums>> {
  return dailySums(
    q,
    "gbp_metric_day",
    {
      views: `${GBP_COLS.dm} + ${GBP_COLS.ds} + ${GBP_COLS.mm} + ${GBP_COLS.ms}`,
      actions: `${GBP_COLS.calls} + ${GBP_COLS.web} + ${GBP_COLS.dirs}`,
    },
    liveScope(g),
    g.win.currentStart,
    g.win.currentEnd
  );
}

async function gbpSection(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<GbpSection> {
  const g = await gbpState(q, clients, win);
  if (empty(g.scope)) return emptyGbpSection();
  const [totals, daily] = await Promise.all([
    g.live.size ? gbpTotals(q, g) : Promise.resolve(new Map<number, CurPri>()),
    gbpDaily(q, g),
  ]);
  const all = sumOf(totals, GBP_KEYS);
  const perClient = byClient(totals, g.scope, GBP_KEYS);
  const stale: GbpSection["stale"] = [...g.stale].map((id) => {
    const o = g.scope.bySource.get(id)!;
    return { locationId: o.source.externalId, businessName: o.client.businessName, lastDate: g.latest.get(id)! };
  });
  return {
    connected: true,
    hasData: g.live.size > 0,
    dataThrough: g.dataThrough,
    summary: { current: toGbpTotals(all.cur), prior: toGbpTotals(all.pri) },
    daily: [...daily.entries()].map(([date, n]) => ({ date, views: n.views, actions: n.actions })),
    byClient: clients
      .filter((c) => hasKind(c, "GOOGLE_GBP"))
      .map((c) => {
        const t = perClient.get(c.id);
        const hasData = c.sources.some((s) => s.kind === "GOOGLE_GBP" && g.live.has(s.sourceId));
        return {
          clientId: c.id,
          businessName: c.businessName,
          hasData,
          current: toGbpTotals(t?.cur ?? {}),
          prior: toGbpTotals(t?.pri ?? {}),
        };
      }),
    // GBP search keywords aren't fetched into the store.
    keywords: clients.length === 1 ? [] : null,
    stale,
  };
}

function emptyBing(configured: boolean): BingSection {
  return { configured, summary: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 }, daily: [], perSite: [] };
}

// Bing is a live API (not in the store yet): at most 4 calls at a time, and
// each client + site cached for 6 hours, so the all-clients view can't fan out
// one request per client on every load.
const BING_CONCURRENCY = 4;
const BING_TTL_MS = 6 * 60 * 60 * 1000;
type BingRows = Awaited<ReturnType<typeof import("@/lib/bing/api").fetchBingRankAndTraffic>>;
const bingCache = new Map<string, { at: number; rows: Promise<BingRows> }>();

/** Drop the Bing cache (tests). */
export function clearBingCache(): void {
  bingCache.clear();
}

function cachedBing(key: string, load: () => Promise<BingRows>): Promise<BingRows> {
  const hit = bingCache.get(key);
  if (hit && Date.now() - hit.at < BING_TTL_MS) return hit.rows;
  const rows = load().catch((err) => {
    bingCache.delete(key);
    throw err;
  });
  bingCache.set(key, { at: Date.now(), rows });
  return rows;
}

/** Map with at most `limit` calls in flight; results keep input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Bing Webmaster (live API, per client website; not part of the store). */
async function bingSection(clients: StoreClient[], win: WindowRange): Promise<BingSection> {
  const bing = await import("@/lib/bing/api");
  if (!bing.isBingConfigured()) return emptyBing(false);
  const targets = clients
    .map((c) => ({ c, site: bing.normalizeBingSiteUrl(c.website) }))
    .filter((t): t is { c: StoreClient; site: string } => !!t.site);
  if (targets.length === 0) return emptyBing(true);
  const fetched = await mapLimit(targets, BING_CONCURRENCY, async (t) => ({
    label: t.c.businessName,
    rows: await cachedBing(`${t.c.id}|${t.site}`, () => bing.fetchBingRankAndTraffic(t.site)),
  }));
  type Stat = (typeof fetched)[number]["rows"][number];
  const inRange = (r: Stat[], s: string, e: string) => r.filter((x) => x.date >= s && x.date < e);
  const summarize = (r: Stat[]) => {
    let clicks = 0, impressions = 0, wp = 0;
    for (const x of r) {
      clicks += x.clicks;
      impressions += x.impressions;
      wp += x.avgImpressionPosition * x.impressions;
    }
    return { clicks, impressions, ctr: ratio(clicks, impressions), avgPosition: ratio(wp, impressions) };
  };
  const dailyMap = new Map<string, { clicks: number; impressions: number; wp: number }>();
  const allCur: Stat[] = [];
  const allPri: Stat[] = [];
  const perSite: BingSection["perSite"] = [];
  for (const f of fetched) {
    const cur = inRange(f.rows, win.currentStart, win.currentEnd);
    const pri = inRange(f.rows, win.priorStart, win.priorEnd);
    allCur.push(...cur);
    allPri.push(...pri);
    for (const r of cur) {
      const d = dailyMap.get(r.date) ?? { clicks: 0, impressions: 0, wp: 0 };
      d.clicks += r.clicks;
      d.impressions += r.impressions;
      d.wp += r.avgImpressionPosition * r.impressions;
      dailyMap.set(r.date, d);
    }
    const s = summarize(cur);
    const p = summarize(pri);
    if (s.clicks > 0 || s.impressions > 0) {
      const had = pri.length > 0;
      perSite.push({
        site: f.label,
        clicks: s.clicks,
        impressions: s.impressions,
        avgPosition: s.avgPosition,
        clicksPrior: nullable(had, p.clicks),
        impressionsPrior: nullable(had, p.impressions),
        avgPositionPrior: nullable(had, p.avgPosition),
      });
    }
  }
  perSite.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  return {
    configured: true,
    summary: summarize(allCur),
    priorSummary: summarize(allPri),
    daily: [...dailyMap.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([date, v]) => ({ date, clicks: v.clicks, impressions: v.impressions, avgPosition: ratio(v.wp, v.impressions) })),
    perSite,
  };
}

/** Ads accounts of the client that are its LSA customers (single-client view only). */
function lsaCustomerIdsOf(c: StoreClient): string[] {
  return c.sources.filter((s) => isLsaSource(c, s)).map((s) => s.externalId);
}

export function emptyDetailedAnalytics(scopeLabel: string): DetailedAnalytics {
  return {
    configured: false,
    scopeLabel,
    totals: { totalSpend: 0, totalLeads: 0, totalCalls: 0, totalSessions: 0, totalImpressions: 0, totalClicks: 0, totalConversions: 0, totalUsers: 0 },
    fbAds: emptyFb(),
    googleAds: emptyGoogleAds(),
    lsa: emptyLsa(),
    ghlForms: emptyForms(),
    ghlCalls: emptyCalls(),
    ghlOpportunities: null,
    gsc: emptyGsc(),
    bing: emptyBing(false),
    ga: emptyGa(),
    llm: emptyLlm(),
    gbp: emptyGbpSection(),
  };
}

/** Revenue while the live HighLevel read is off: "not available", never 0. */
function notAvailableOpportunities(paidSpend: number): NonNullable<DetailedAnalytics["ghlOpportunities"]> {
  return {
    connected: false,
    notAvailable: true,
    wonRevenue: 0,
    openValue: 0,
    lostValue: 0,
    counts: { won: 0, open: 0, lost: 0, abandoned: 0, total: 0 },
    winRate: 0,
    avgDeal: 0,
    roas: null,
    paidSpend,
    recentWon: [],
  };
}

/** Every per-platform block for the clients in view. */
export async function readDetailed(
  q: Queryable,
  clients: StoreClient[],
  win: WindowRange,
  scopeLabel: string,
  /** `live: false` (agency portal) never calls the live APIs: no Bing, no HighLevel revenue. */
  opts: { live?: boolean } = {}
): Promise<DetailedAnalytics> {
  const live = opts.live !== false;
  const single = clients.length === 1 ? clients[0] : null;
  const ads = scopeOf(clients, ["GOOGLE_ADS"]);
  const ga = scopeOf(clients, ["GOOGLE_GA"]);
  const [fbAds, googleAds, lsa, ghlForms, ghlCalls, gsc, gaFull, llm, bing, gbp] = await Promise.all([
    fbSection(q, scopeOf(clients, ["FACEBOOK_ADS"]), win),
    googleAdsSection(q, ads, win),
    lsaSection(q, lsaScope(clients), win, single ? lsaCustomerIdsOf(single) : []),
    formsSection(q, scopeOf(clients, ["GHL"]), win),
    callsSection(q, callScope(clients), win),
    gscSection(q, scopeOf(clients, ["GOOGLE_GSC"]), win, single),
    gaSection(q, ga, win),
    llmSection(q, ga, win),
    live ? bingSection(clients, win) : Promise.resolve(emptyBing(false)),
    gbpSection(q, clients, win),
  ]);
  const { sessionsTotal, ...gaS } = gaFull;

  const totals: CombinedTotals = {
    totalSpend: fbAds.summary.spend + googleAds.summary.cost,
    totalLeads: ghlForms.summary.total + lsa.summary.total,
    totalCalls: ghlCalls.summary.total,
    // All sessions (ga_day), not just the top channels.
    totalSessions: sessionsTotal,
    totalImpressions: fbAds.summary.impressions + googleAds.summary.impressions + gsc.summary.impressions,
    totalClicks: fbAds.summary.clicks + googleAds.summary.clicks + gsc.summary.clicks,
    totalConversions: googleAds.summary.conversions + ghlForms.summary.total + lsa.summary.total,
    totalUsers: gaS.summary.totalUsers,
  };

  // Revenue / ROI: single client with a HighLevel location (live CRM read).
  const ghlLocation = live ? (single?.sources.find((s) => s.kind === "GHL")?.externalId ?? null) : null;
  let ghlOpportunities: DetailedAnalytics["ghlOpportunities"] = null;
  if (ghlLocation && !highLevelAvailable()) {
    ghlOpportunities = notAvailableOpportunities(totals.totalSpend);
  } else if (ghlLocation) {
    const { buildOpportunitiesSection } = await import("@/lib/crm/opportunities");
    ghlOpportunities = await buildOpportunitiesSection(ghlLocation, win, totals.totalSpend);
  }

  return { configured: true, scopeLabel, totals, fbAds, googleAds, lsa, ghlForms, ghlCalls, ghlOpportunities, gsc, bing, ga: gaS, llm, gbp };
}

/** The per-source blocks the agency portal shows for one client. */
export type ClientSourceSections = {
  gsc: GscSection | null;
  ga: GaSection | null;
  googleAds: GoogleAdsSection | null;
  lsa: LsaSection | null;
  gbp: GbpSection | null;
};

/**
 * Search Console, GA4, Google Ads, LSA and GBP for one client (agency
 * portal). A kind the client hasn't connected is null and never queried; no
 * live APIs (Bing, HighLevel) are called.
 */
export async function readClientSources(q: Queryable, client: StoreClient, win: WindowRange): Promise<ClientSourceSections> {
  const links = platformLinks(client);
  const [gsc, ga, googleAds, lsa, gbp] = await Promise.all([
    links.gsc ? gscSection(q, scopeOf([client], ["GOOGLE_GSC"]), win, client) : Promise.resolve(null),
    links.ga ? gaSection(q, scopeOf([client], ["GOOGLE_GA"]), win) : Promise.resolve(null),
    links.googleAds ? googleAdsSection(q, scopeOf([client], ["GOOGLE_ADS"]), win) : Promise.resolve(null),
    links.lsa ? lsaSection(q, lsaScope([client]), win, lsaCustomerIdsOf(client)) : Promise.resolve(null),
    links.gbp ? gbpSection(q, [client], win) : Promise.resolve(null),
  ]);
  return { gsc, ga, googleAds, lsa, gbp };
}

/** Search Console, GA4 and GBP for one client (client report dashboard): `readClientSources` without Ads and LSA. */
export async function readDashboardSources(
  q: Queryable,
  client: StoreClient,
  win: WindowRange
): Promise<{ gsc: GscSection | null; ga: GaSection | null; gbp: GbpSection | null }> {
  const links = platformLinks(client);
  const [gsc, ga, gbp] = await Promise.all([
    links.gsc ? gscSection(q, scopeOf([client], ["GOOGLE_GSC"]), win, client) : Promise.resolve(null),
    links.ga ? gaSection(q, scopeOf([client], ["GOOGLE_GA"]), win) : Promise.resolve(null),
    links.gbp ? gbpSection(q, [client], win) : Promise.resolve(null),
  ]);
  return { gsc, ga, gbp };
}

/** Search Console + GBP blocks for one client (project Analytics tab). */
export async function readSearchAndProfile(
  q: Queryable,
  client: StoreClient,
  win: WindowRange
): Promise<{ gsc: GscSection | null; gbp: GbpSection | null }> {
  const links = platformLinks(client);
  const [gsc, gbp] = await Promise.all([
    links.gsc ? gscSection(q, scopeOf([client], ["GOOGLE_GSC"]), win, client) : Promise.resolve(null),
    links.gbp ? gbpSection(q, [client], win) : Promise.resolve(null),
  ]);
  return { gsc, gbp };
}

/**
 * One client's Search Console clicks and impressions per day in [start, end), oldest first: one
 * GROUP BY on `gsc_day`. For long histories (Before vs after) where `readSearchAndProfile` would
 * also aggregate every query and page (`gsc_query_page_day`) over the window and its prior.
 */
export async function readGscDailyClicks(
  q: Queryable,
  client: StoreClient,
  start: string,
  end: string
): Promise<{ date: string; clicks: number; impressions: number }[]> {
  const scope = scopeOf([client], ["GOOGLE_GSC"]);
  const daily = await dailySums(q, "gsc_day", { clicks: "clicks", impressions: "impressions" }, scope, start, end);
  return [...daily.entries()].map(([date, n]) => ({ date, clicks: n.clicks ?? 0, impressions: n.impressions ?? 0 }));
}

/**
 * One client's Search Console clicks and Business Profile actions per day over a long window
 * (the report's month history, Before vs after): the daily series only, never the query, page
 * and keyword totals `readSearchAndProfile` also computes. Null for a kind the client hasn't
 * connected; GBP leaves out stale locations and follows its reporting lag, as `gbpSection` does.
 */
export async function readSearchHistory(
  q: Queryable,
  client: StoreClient,
  win: WindowRange
): Promise<{
  gsc: { daily: { date: string; clicks: number; impressions: number }[] } | null;
  gbp: { daily: { date: string; views: number; actions: number }[] } | null;
}> {
  const links = platformLinks(client);
  const [gsc, gbp] = await Promise.all([
    links.gsc ? readGscDailyClicks(q, client, win.currentStart, win.currentEnd).then((daily) => ({ daily })) : Promise.resolve(null),
    links.gbp
      ? gbpState(q, [client], win).then(async (g) => {
          const daily = empty(g.scope) ? new Map<string, Nums>() : await gbpDaily(q, g);
          return { daily: [...daily.entries()].map(([date, n]) => ({ date, views: n.views ?? 0, actions: n.actions ?? 0 })) };
        })
      : Promise.resolve(null),
  ]);
  return { gsc, gbp };
}

// ── Project tab: rolling trends, recent leads, cost per lead ─────────────────

export type TrendMetric =
  | "leads"
  | "calls"
  | "profileActions"
  | "profileViews"
  | "gscClicks"
  | "gscImpressions"
  | "position"
  | "sessions"
  | "spend";

/** Oldest → newest. `null` = no loaded day in that bucket. */
export type TrendSeries = (number | null)[];

export type ClientTrends = {
  buckets: { start: string; end: string }[];
  gbpBuckets: { start: string; end: string }[] | null;
  series: Record<TrendMetric, TrendSeries>;
  gscDataThrough: string | null;
  gbpDataThrough: string | null;
  /** GBP locations that stopped updating (newest day > 7 days ago), with that day. */
  gbpStale: { locationId: string; lastDate: string }[];
};

/** `count` buckets of `len` days ending (exclusive) at `end`, oldest → newest. */
export function buildBuckets(end: string, len: number, count: number): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const e = shiftDay(end, -i * len);
    out.push({ start: shiftDay(e, -len), end: e });
  }
  return out;
}

/**
 * Bucket per-day sums into `count` rolling buckets ending at `end`.
 * `zeroFill`: a bucket with no day rows is 0 (event counts) instead of null.
 */
export function bucketSeries(
  daily: Map<string, Nums>,
  key: string | ((n: Nums) => number | null),
  end: string,
  len: number,
  count: number,
  zeroFill: boolean
): TrendSeries {
  const out: TrendSeries = Array.from({ length: count }, () => (zeroFill ? 0 : null));
  const vals: (number | null)[][] = Array.from({ length: count }, () => []);
  for (const [day, n] of daily) {
    const diff = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
    if (diff < 1) continue;
    const idx = Math.floor((diff - 1) / len);
    if (idx >= count) continue;
    vals[count - 1 - idx].push(typeof key === "string" ? n[key] ?? 0 : key(n));
  }
  for (let i = 0; i < count; i++) {
    const v = vals[i].filter((x): x is number => x != null);
    if (v.length) out[i] = v.reduce((a, b) => a + b, 0);
  }
  return out;
}

function addSeries(a: TrendSeries, b: TrendSeries): TrendSeries {
  return a.map((x, i) => (x == null && b[i] == null ? null : (x ?? 0) + (b[i] ?? 0)));
}

/** Rolling-bucket trends for one client (newest bucket = the current window). */
export async function readTrends(q: Queryable, client: StoreClient, win: WindowRange, count = 12): Promise<ClientTrends> {
  const len = win.days;
  const end = win.currentEnd;
  const start = shiftDay(end, -len * count);
  const s = (kinds: SourceKind[]) => scopeOf([client], kinds);
  const ads = s(["GOOGLE_ADS"]);
  const gsc = s(["GOOGLE_GSC"]);
  const g = await gbpState(q, [client], win);
  const gbpEnd = g.live.size ? g.win.currentEnd : null;

  const [forms, lsa, calls, fb, gads, ga, gscD, gscLatest, gbpD] = await Promise.all([
    dailySums(q, "forms_day", { n: "submissions" }, s(["GHL"]), start, end),
    dailySums(q, "lsa_day", { n: "leads" }, lsaScope([client]), start, end),
    dailySums(q, "calls_day", { n: "calls" }, callScope([client]), start, end),
    dailySums(q, "fb_day", { n: "cost_micros / 1000000.0" }, s(["FACEBOOK_ADS"]), start, end),
    dailySums(q, "ads_day", { n: "cost_micros / 1000000.0" }, ads, start, end),
    dailySums(q, "ga_day", { n: "sessions" }, s(["GOOGLE_GA"]), start, end),
    dailySums(q, "gsc_day", GSC_COLS, gsc, start, end),
    empty(gsc)
      ? Promise.resolve([] as AnyRow[])
      : rows(q, `SELECT max(day)::text AS latest FROM analytics_api.gsc_day WHERE ${SCOPE_WHERE}`, [gsc.clientKeys, gsc.sourceIds]),
    gbpEnd
      ? dailySums(
          q,
          "gbp_metric_day",
          {
            views: `${GBP_COLS.dm} + ${GBP_COLS.ds} + ${GBP_COLS.mm} + ${GBP_COLS.ms}`,
            actions: `${GBP_COLS.calls} + ${GBP_COLS.web} + ${GBP_COLS.dirs}`,
          },
          liveScope(g),
          shiftDay(gbpEnd, -len * count),
          gbpEnd
        )
      : Promise.resolve(null),
  ]);

  // Sums over the bucket; position is Σ position × impressions / Σ impressions.
  const gscBuckets = (k: "clicks" | "impressions") => bucketSeries(gscD, k, end, len, count, false);
  const posx = bucketSeries(gscD, "position_x_impr", end, len, count, false);
  const impr = gscBuckets("impressions");
  const empty12: TrendSeries = Array.from({ length: count }, () => null);
  return {
    buckets: buildBuckets(end, len, count),
    gbpBuckets: gbpEnd && gbpD ? buildBuckets(gbpEnd, len, count) : null,
    series: {
      leads: addSeries(bucketSeries(forms, "n", end, len, count, true), bucketSeries(lsa, "n", end, len, count, true)),
      calls: bucketSeries(calls, "n", end, len, count, true),
      profileActions: gbpD && gbpEnd ? bucketSeries(gbpD, "actions", gbpEnd, len, count, false) : empty12,
      profileViews: gbpD && gbpEnd ? bucketSeries(gbpD, "views", gbpEnd, len, count, false) : empty12,
      gscClicks: gscBuckets("clicks"),
      gscImpressions: impr,
      position: posx.map((p, i) => (p == null || !impr[i] ? null : p / (impr[i] as number))),
      sessions: bucketSeries(ga, "n", end, len, count, false),
      spend: addSeries(bucketSeries(fb, "n", end, len, count, true), bucketSeries(gads, "n", end, len, count, true)),
    },
    gscDataThrough: gscLatest[0]?.latest ? String(gscLatest[0].latest) : null,
    gbpDataThrough: g.dataThrough,
    gbpStale: [...g.stale].map((id) => ({ locationId: g.scope.bySource.get(id)!.source.externalId, lastDate: g.latest.get(id)! })),
  };
}

export type RecentLead = {
  /** ISO date or date-time. */
  at: string;
  source: "form" | "lsa" | "call";
  name: string | null;
  /** Short detail: LSA "Phone call, Booked", call duration. */
  detail: string | null;
};

export type ChannelCost = {
  channel: "facebook" | "googleAds";
  spend: number;
  leads: number;
  priorSpend: number;
  priorLeads: number;
};

const LSA_TYPE: Record<string, string> = { PHONE_CALL: "Phone call", MESSAGE: "Message", BOOKING: "Booking" };
const LSA_STATUS: Record<string, string> = {
  NEW: "New",
  ACTIVE: "Active",
  BOOKED: "Booked",
  DECLINED: "Declined",
  EXPIRED: "Expired",
  DISABLED: "Disabled",
  CONSUMER_DECLINED: "Declined",
  WIPED_OUT: "Removed",
};

export function lsaDetail(type: string | null, status: string | null): string | null {
  const parts = [type ? LSA_TYPE[type] ?? type : null, status ? LSA_STATUS[status] ?? status : null].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function fmtDuration(secs: number): string | null {
  if (!secs) return null;
  const mm = Math.floor(secs / 60);
  const ss = Math.round(secs % 60);
  return mm > 0 ? `${mm} min ${ss} s` : `${ss} s`;
}

/** Newest `limit` leads in the current window: forms, LSA leads, inbound calls. */
export async function readRecentLeads(q: Queryable, client: StoreClient, win: WindowRange, limit = 10): Promise<RecentLead[]> {
  const p = (s: Scope) => [s.clientKeys, s.sourceIds, win.currentStart, win.currentEnd];
  const ghl = scopeOf([client], ["GHL"]);
  const ads = lsaScope([client]);
  const lim = Math.max(1, Math.floor(limit));
  const sel = (s: Scope, sql: string) => (empty(s) ? Promise.resolve([] as AnyRow[]) : rows(q, sql, p(s)));
  const W = `${SCOPE_WHERE} AND day >= $3::date AND day < $4::date`;
  const [forms, lsa, ghlCalls] = await Promise.all([
    sel(ghl, `SELECT to_char(submitted_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, contact_name AS name, form_name FROM analytics_api.ghl_form WHERE ${W} ORDER BY submitted_at DESC LIMIT ${lim}`),
    sel(ads, `SELECT to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, lead_type, lead_status FROM analytics_api.lsa_lead WHERE ${W} ORDER BY created_at DESC LIMIT ${lim}`),
    sel(ghl, `SELECT to_char(started_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, contact_name AS name, duration_seconds FROM analytics_api.ghl_call WHERE ${W} AND direction = 'inbound' ORDER BY started_at DESC LIMIT ${lim}`),
  ]);
  const name = (v: unknown) => (v ? String(v).trim() || null : null);
  const all: RecentLead[] = [
    ...forms.map((r) => ({ at: String(r.at), source: "form" as const, name: name(r.name), detail: r.form_name ? String(r.form_name) : null })),
    ...lsa.map((r) => ({
      at: String(r.at),
      source: "lsa" as const,
      name: null,
      detail: lsaDetail(r.lead_type ? String(r.lead_type) : null, r.lead_status ? String(r.lead_status) : null),
    })),
    ...ghlCalls.map((r) => ({ at: String(r.at), source: "call" as const, name: name(r.name), detail: fmtDuration(num(r.duration_seconds)) })),
  ];
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return all.slice(0, lim);
}

/** Spend and leads for Facebook Ads (its leads) and Google Ads (conversions), current vs prior. */
export async function readChannelCosts(q: Queryable, client: StoreClient, win: WindowRange): Promise<ChannelCost[]> {
  const fb = scopeOf([client], ["FACEBOOK_ADS"]);
  const ads = scopeOf([client], ["GOOGLE_ADS"]);
  const [fbT, adsT] = await Promise.all([
    windowTotals(q, "fb_day", { spend: "cost_micros / 1000000.0", leads: "leads" }, fb, win),
    windowTotals(q, "ads_day", { spend: "cost_micros / 1000000.0", leads: "conversions" }, ads, win),
  ]);
  const out: ChannelCost[] = [];
  for (const [channel, m] of [["facebook", fbT], ["googleAds", adsT]] as const) {
    const t = sumOf(m, ["spend", "leads"]);
    if (t.cur.spend + t.pri.spend > 0) {
      out.push({ channel, spend: t.cur.spend, leads: t.cur.leads, priorSpend: t.pri.spend, priorLeads: t.pri.leads });
    }
  }
  return out;
}

/** The client's top Search Console queries by impressions over the last `days` days (rank tracker). */
export async function readTopQueries(q: Queryable, client: StoreClient, days = 30, limit = 15, now = new Date()): Promise<string[]> {
  const scope = scopeOf([client], ["GOOGLE_GSC"]);
  if (empty(scope)) return [];
  const end = shiftDay(now.toISOString().slice(0, 10), 1);
  const r = await rows(
    q,
    `SELECT query_text, SUM(impressions)::float8 AS imp
       FROM analytics_api.gsc_query_page_day
      WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date AND query_text <> ''
      GROUP BY query_text ORDER BY imp DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
    [scope.clientKeys, scope.sourceIds, shiftDay(end, -days), end]
  );
  return r.map((x) => String(x.query_text));
}

/** One tracked query's impressions and impressions-weighted position sum in one 7-day week (`week` counts from the window start). */
export type WeeklyQueryRow = { week: number; query: string; impressions: number; posx: number };

/**
 * The window's top 100 queries by impressions (`tracked`) and their per-week Search Console totals, in
 * 7-day weeks counted from the window start (a trailing part-week is returned too; the caller drops it).
 * Stored data only, for the client report's ranking bars.
 */
export async function readWeeklyQueryPositions(
  q: Queryable,
  client: StoreClient,
  win: WindowRange,
): Promise<{ tracked: string[]; rows: WeeklyQueryRow[] }> {
  const scope = scopeOf([client], ["GOOGLE_GSC"]);
  if (empty(scope)) return { tracked: [], rows: [] };
  const r = await rows(
    q,
    `WITH top AS (
       SELECT query_text, SUM(impressions) AS total
         FROM analytics_api.gsc_query_page_day
        WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date AND query_text <> ''
        GROUP BY query_text
       HAVING SUM(impressions) > 0
        ORDER BY total DESC, query_text
        LIMIT 100
     )
     SELECT floor((g.day - $3::date) / 7)::int AS week, g.query_text, t.total::float8 AS total,
            SUM(g.impressions)::float8 AS impressions, SUM(g.position_x_impr)::float8 AS posx
       FROM analytics_api.gsc_query_page_day g
       JOIN top t ON t.query_text = g.query_text
      WHERE g.client_key = ANY($1::int[]) AND g.source_id = ANY($2::int[]) AND g.day >= $3::date AND g.day < $4::date
      GROUP BY 1, g.query_text, t.total
      ORDER BY t.total DESC, g.query_text, 1`,
    [scope.clientKeys, scope.sourceIds, win.currentStart, win.currentEnd]
  );
  const tracked: string[] = [];
  for (const x of r) {
    const name = String(x.query_text);
    if (!tracked.includes(name)) tracked.push(name);
  }
  return {
    tracked,
    rows: r.map((x) => ({ week: num(x.week), query: String(x.query_text), impressions: num(x.impressions), posx: num(x.posx) })),
  };
}

/** A Local Services message lead whose newest message is the customer's (nobody has answered). */
export type LsaAwaitingRow = { leadId: string; name: string | null; message: string; at: string };

/**
 * The client's Local Services message leads from `since` on whose last conversation event is the
 * customer's: waiting for a reply. Newest first, at most 50. Read from the stored conversation
 * (fetched with the leads), so it works on the tenant login too.
 */
export async function readLsaAwaitingReply(q: Queryable, client: StoreClient, since: string): Promise<LsaAwaitingRow[]> {
  const scope = lsaScope([client]);
  if (empty(scope)) return [];
  const r = await rows(
    q,
    `WITH last AS (
       SELECT DISTINCT ON (m.source_id, m.lead_id) m.source_id, m.lead_id, m.day, m.sent_at, m.direction, m.body
         FROM analytics_api.lsa_lead_message m
        WHERE m.client_key = ANY($1::int[]) AND m.source_id = ANY($2::int[]) AND m.day >= $3::date
        ORDER BY m.source_id, m.lead_id, m.sent_at DESC
     )
     SELECT l.lead_id, l.sent_at, l.body, d.consumer_name
       FROM last l
       JOIN analytics_api.lsa_lead d
         ON d.client_key = ANY($1::int[]) AND d.source_id = l.source_id AND d.day = l.day AND d.lead_id = l.lead_id
      WHERE l.direction = 'CONSUMER' AND d.lead_type = 'MESSAGE' AND l.body IS NOT NULL AND l.body <> ''
      ORDER BY l.sent_at DESC
      LIMIT 50`,
    [scope.clientKeys, scope.sourceIds, since]
  );
  return r.map((x) => ({
    leadId: String(x.lead_id),
    name: x.consumer_name == null || x.consumer_name === "" ? null : String(x.consumer_name),
    message: String(x.body),
    at: new Date(x.sent_at as string).toISOString(),
  }));
}

/**
 * Newest Local Services leads in the window with the customer's name, for the client report's
 * "Latest" list (the caller shortens the name). Only the name and time: never phone or email.
 */
export async function readLsaLeadNames(q: Queryable, client: StoreClient, win: WindowRange, limit = 8): Promise<{ name: string | null; at: string }[]> {
  const scope = lsaScope([client]);
  if (empty(scope)) return [];
  const lim = Math.max(1, Math.floor(limit));
  const r = await rows(
    q,
    `SELECT consumer_name, created_at FROM analytics_api.lsa_lead
      WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date
      ORDER BY created_at DESC
      LIMIT $5`,
    [scope.clientKeys, scope.sourceIds, win.currentStart, win.currentEnd, lim]
  );
  return r.map((x) => ({
    name: x.consumer_name == null || String(x.consumer_name).trim() === "" ? null : String(x.consumer_name),
    at: new Date(x.created_at as string).toISOString(),
  }));
}

export type QuestionTotals = {
  gscClicks: { current: number; prior: number } | null;
  sessions: { current: number; prior: number } | null;
  /** Business Profile calls; null when no location has live data (aligned to GBP's lag as the report's tiles). */
  gbpCalls: { current: number; prior: number } | null;
};

/** The three totals the client report's questions need, without the full KPI or dashboard reads. */
export async function readQuestionTotals(q: Queryable, client: StoreClient, win: WindowRange): Promise<QuestionTotals> {
  const gsc = scopeOf([client], ["GOOGLE_GSC"]);
  const ga = scopeOf([client], ["GOOGLE_GA"]);
  const [gscT, gaT, gbp] = await Promise.all([
    empty(gsc) ? Promise.resolve(null) : windowTotals(q, "gsc_day", { clicks: "clicks" }, gsc, win),
    empty(ga) ? Promise.resolve(null) : windowTotals(q, "ga_day", { sessions: "sessions" }, ga, win),
    (async () => {
      const g = await gbpState(q, [client], win);
      return g.live.size ? sumOf(await gbpTotals(q, g), GBP_KEYS) : null;
    })(),
  ]);
  const pair = (t: Map<number, CurPri> | null, key: string) => {
    if (!t) return null;
    const s = sumOf(t, [key]);
    return { current: s.cur[key], prior: s.pri[key] };
  };
  return {
    gscClicks: pair(gscT, "clicks"),
    sessions: pair(gaT, "sessions"),
    gbpCalls: gbp ? { current: gbp.cur.calls ?? 0, prior: gbp.pri.calls ?? 0 } : null,
  };
}
