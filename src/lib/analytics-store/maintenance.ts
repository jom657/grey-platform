// Analytics store maintenance (design §4.1, §7, §8; Task C5).
//
// Two kinds of connection:
// - The writer (withWriter): ensure_partitions() (SECURITY DEFINER, EXECUTE
//   granted to the writer), personal-field nulling (UPDATE on the parents) and
//   the dictionary prune (DELETE on analytics_dim). Batched, each batch its own
//   short transaction with a lock_timeout (the A7 retention pattern).
// - The maintenance login (ANALYTICS_MAINT_URL): DETACH PARTITION … CONCURRENTLY,
//   DROP TABLE, VACUUM and parent ANALYZE need the table's owner, and leaves are
//   owned by the migration role (ensure_partitions is SECURITY DEFINER, C2). So
//   ANALYTICS_MAINT_URL is a login of the migration role (or a member of it).
//   DETACH CONCURRENTLY and VACUUM can't run in a transaction block: they are
//   sent as single autocommit statements on a dedicated connection, never after
//   BEGIN. Unset → those steps are skipped with a warning and the job reports a
//   failure (no heartbeat), so the dead-man check notices.
import { Client } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import { buildPoolConfig } from "@/lib/platform/db-pool";
import { addMonths } from "./jobs";

export const DETAIL_RETENTION_MONTHS = 16;
export const PERSONAL_RETENTION_MONTHS = 25;

/**
 * Detail tables kept 16 months (design §1). GBP performance is kept for good,
 * and LSA / CallRail / HighLevel record tables keep their metrics for good
 * (only their personal fields go, at 25 months): never dropped here.
 */
export const RETENTION_DROP_TABLES: readonly string[] = [
  "gsc_query_page_day",
  "ga_channel_day",
  "ga_source_medium_day",
  "ga_country_day",
  "ga_page_title_day",
  "ga_event_day",
  "ads_campaign_day",
  "fb_campaign_day",
];

/** Personal columns per table (migration 0004) and the primary key used to batch. */
export const PERSONAL_FIELDS: Record<string, { key: string[]; columns: string[] }> = {
  lsa_lead: { key: ["client_key", "source_id", "day", "lead_id"], columns: ["consumer_name", "consumer_phone", "consumer_email"] },
  lsa_lead_message: { key: ["client_key", "source_id", "day", "lead_id", "message_id"], columns: ["body", "attachment_urls"] },
  callrail_call: {
    key: ["client_key", "source_id", "day", "call_id"],
    columns: ["caller_name", "caller_phone", "recording_url", "transcript"],
  },
  ghl_call: { key: ["client_key", "source_id", "day", "call_id"], columns: ["contact_name", "contact_phone"] },
  ghl_form: {
    key: ["client_key", "source_id", "day", "submission_id"],
    columns: ["contact_name", "contact_email", "contact_phone", "fields"],
  },
};

/** Dictionaries and the detail table that references each (design §4.4). */
export const DICTIONARIES: { dim: string; id: string; fact: string }[] = [
  { dim: "gsc_query", id: "query_id", fact: "gsc_query_page_day" },
  { dim: "gsc_page", id: "page_id", fact: "gsc_query_page_day" },
  { dim: "ga_channel", id: "channel_id", fact: "ga_channel_day" },
  { dim: "ga_source_medium", id: "source_medium_id", fact: "ga_source_medium_day" },
  { dim: "ga_country", id: "country_id", fact: "ga_country_day" },
  { dim: "ga_page_title", id: "page_title_id", fact: "ga_page_title_day" },
  { dim: "ga_event", id: "event_id", fact: "ga_event_day" },
  { dim: "ads_campaign", id: "campaign_id", fact: "ads_campaign_day" },
  { dim: "fb_campaign", id: "campaign_id", fact: "fb_campaign_day" },
];

const IDENT = /^[a-z_][a-z0-9_]*$/;
function ident(s: string): string {
  if (!IDENT.test(s)) throw new Error(`unsafe identifier ${s}`);
  return s;
}
const qi = (s: string) => `"${ident(s)}"`;

/** Today (UTC) minus `months`. */
export function retentionCutoff(now: Date, months: number): string {
  return addMonths(now.toISOString().slice(0, 10), -months);
}

export interface LeafInfo {
  parent: string;
  leaf: string;
  from: string;
  to: string;
  detachPending: boolean;
}

export function parseLeafBound(expr: string): { from: string; to: string } | null {
  const m = expr.match(/FROM \('(\d{4}-\d{2}-\d{2})'\) TO \('(\d{4}-\d{2}-\d{2})'\)/);
  return m ? { from: m[1], to: m[2] } : null;
}

/** Detail leaves whose whole range is older than 16 months (exclusive upper bound ≤ cutoff). */
export function expiredLeaves(leaves: LeafInfo[], now: Date): LeafInfo[] {
  const cutoff = retentionCutoff(now, DETAIL_RETENTION_MONTHS);
  return leaves.filter((l) => RETENTION_DROP_TABLES.includes(l.parent) && l.to <= cutoff);
}

/** The month whose leaves are frozen at month close: two months back (out of the 30-day nightly re-pull). */
export function monthToFreeze(now: Date): { from: string; to: string } {
  const first = `${now.toISOString().slice(0, 7)}-01`;
  return { from: addMonths(first, -2), to: addMonths(first, -1) };
}

/** One batch of personal-field nulling. $1 cutoff day, $2 limit, $3 client keys (scoped runs only). */
export function personalNullSql(table: string, scoped: boolean): string {
  const spec = PERSONAL_FIELDS[table];
  if (!spec) throw new Error(`no personal fields for ${table}`);
  const t = `analytics_fact.${ident(table)}`;
  const key = spec.key.map(ident).join(", ");
  const set = [...spec.columns.map((c) => `${qi(c)} = NULL`), "personal_nulled_at = now()"].join(", ");
  const where = ["day < $1::date", "personal_nulled_at IS NULL"];
  if (scoped) where.push("client_key = ANY($3::int[])");
  return (
    `UPDATE ${t} SET ${set} WHERE (${key}) IN ` +
    `(SELECT ${key} FROM ${t} WHERE ${where.join(" AND ")} ORDER BY day LIMIT $2 FOR UPDATE SKIP LOCKED)`
  );
}

/** Prune one dictionary. $1 cutoff day, $2 client keys (scoped runs only). */
export function dictPruneSql(d: { dim: string; id: string; fact: string }, scoped: boolean): string {
  const where = [
    "d.last_seen < $1::date",
    `NOT EXISTS (SELECT 1 FROM analytics_fact.${ident(d.fact)} f WHERE f.client_key = d.client_key AND f.${ident(d.id)} = d.${ident(d.id)})`,
  ];
  if (scoped) where.push("d.client_key = ANY($2::int[])");
  return `DELETE FROM analytics_dim.${ident(d.dim)} d WHERE ${where.join(" AND ")}`;
}

// ── Maintenance connection ──────────────────────────────────────────────────

export interface MaintClient {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

/** ANALYTICS_MAINT_URL (migration-role login), null when unset. Refuses anything but platform_*. */
export function maintenanceUrl(): string | null {
  const url = process.env.ANALYTICS_MAINT_URL?.trim();
  if (!url) return null;
  try {
    assertPlatformDatabase(url);
  } catch {
    throw new Error("Refusing to connect: ANALYTICS_MAINT_URL must point at a platform_* database");
  }
  return url;
}

export class MaintenanceSkipped extends Error {
  constructor(what: string) {
    super(`${what} skipped: ANALYTICS_MAINT_URL is not set (DETACH, DROP, VACUUM and ANALYZE need the analytics tables' owner, the migration role)`);
    this.name = "MaintenanceSkipped";
  }
}

/** A dedicated autocommit connection as the table owner. Throws MaintenanceSkipped when unconfigured. */
export async function withMaintenance<T>(what: string, fn: (c: MaintClient) => Promise<T>, url = maintenanceUrl()): Promise<T> {
  if (!url) {
    console.warn(`[analytics-maintenance] ${new MaintenanceSkipped(what).message}`);
    throw new MaintenanceSkipped(what);
  }
  const client = new Client(buildPoolConfig({ DATABASE_URL: url, PGSSLROOTCERT: process.env.PGSSLROOTCERT }));
  await client.connect();
  try {
    return await fn(client as unknown as MaintClient);
  } finally {
    await client.end().catch(() => {});
  }
}

async function listLeaves(c: MaintClient): Promise<LeafInfo[]> {
  const { rows } = await c.query(
    `SELECT p.relname AS parent, l.relname AS leaf, pg_get_expr(l.relpartbound, l.oid) AS bound, i.inhdetachpending AS detach_pending
       FROM pg_inherits i
       JOIN pg_class l ON l.oid = i.inhrelid
       JOIN pg_class p ON p.oid = i.inhparent
       JOIN pg_namespace n ON n.oid = p.relnamespace
      WHERE n.nspname = 'analytics_fact'
      ORDER BY p.relname, l.relname`,
  );
  const out: LeafInfo[] = [];
  for (const r of rows) {
    const b = parseLeafBound(String(r.bound ?? ""));
    if (!b) continue;
    out.push({ parent: String(r.parent), leaf: String(r.leaf), from: b.from, to: b.to, detachPending: Boolean(r.detach_pending) });
  }
  return out;
}

async function assertOwnsAnalytics(c: MaintClient): Promise<void> {
  const { rows } = await c.query(
    `SELECT coalesce(bool_and(pg_has_role(current_user, c.relowner, 'USAGE')), false) AS ok
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'analytics_fact' AND c.relkind IN ('p', 'r')`,
  );
  if (!rows[0]?.ok) throw new Error("the ANALYTICS_MAINT_URL role doesn't own the analytics_fact tables (use the migration role)");
}

/**
 * Detach (concurrently) and drop every expired detail leaf. A leaf left
 * "detach pending" by an interrupted run is finalized first. Test-only:
 * `leaves` restricts the run to those leaf names.
 */
export async function dropExpiredPartitions(c: MaintClient, now: Date, opts: { leaves?: string[] } = {}): Promise<string[]> {
  if (opts.leaves && opts.leaves.length === 0) throw new Error("retention: leaves must not be empty when given");
  await assertOwnsAnalytics(c);
  await c.query("SET lock_timeout = '10s'");
  let expired = expiredLeaves(await listLeaves(c), now);
  if (opts.leaves) expired = expired.filter((l) => opts.leaves!.includes(l.leaf));
  const dropped: string[] = [];
  for (const l of expired) {
    const parent = `analytics_fact.${qi(l.parent)}`;
    const leaf = `analytics_fact.${qi(l.leaf)}`;
    await c.query(`ALTER TABLE ${parent} DETACH PARTITION ${leaf} ${l.detachPending ? "FINALIZE" : "CONCURRENTLY"}`);
    await c.query(`DROP TABLE ${leaf}`);
    dropped.push(l.leaf);
  }
  return dropped;
}

/** Month close: VACUUM (FREEZE, ANALYZE) every leaf of the closed month. */
export async function vacuumClosedMonth(c: MaintClient, now: Date): Promise<string[]> {
  await assertOwnsAnalytics(c);
  const month = monthToFreeze(now);
  const leaves = (await listLeaves(c)).filter((l) => l.from === month.from && l.to === month.to && !l.detachPending);
  for (const l of leaves) await c.query(`VACUUM (FREEZE, ANALYZE) analytics_fact.${qi(l.leaf)}`);
  return leaves.map((l) => l.leaf);
}

/** Weekly ANALYZE of the partitioned parents (autovacuum never analyzes them). */
export async function analyzeParents(c: MaintClient): Promise<string[]> {
  await assertOwnsAnalytics(c);
  const { rows } = await c.query(
    `SELECT c.relname AS parent FROM pg_partitioned_table pt
       JOIN pg_class c ON c.oid = pt.partrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'analytics_fact' AND NOT c.relispartition ORDER BY c.relname`,
  );
  const parents = rows.map((r) => String(r.parent));
  for (const p of parents) await c.query(`ANALYZE analytics_fact.${qi(p)}`);
  return parents;
}

// ── Jobs ────────────────────────────────────────────────────────────────────

export interface RetentionOptions {
  /** Test-only: only these leaves may be detached and dropped. */
  leaves?: string[];
  /** Test-only: only these clients' rows are nulled or pruned. */
  clientKeys?: number[];
  /** Test-only: the maintenance URL (default ANALYTICS_MAINT_URL). */
  maintUrl?: string | null;
  /** Rows per batch (default 5000). */
  batchSize?: number;
}

const BATCH = 5000;
const LOCK_TIMEOUT = "2s";

async function batchedWrite(sql: string, params: unknown[], limitIndex: number | null, limit: number): Promise<number> {
  const { withWriter } = await import("./db");
  let total = 0;
  for (;;) {
    const n = await withWriter(async (q) => {
      await q.query("BEGIN");
      try {
        await q.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
        const r = await q.query(sql, params);
        await q.query("COMMIT");
        return r.rowCount ?? 0;
      } catch (err) {
        await q.query("ROLLBACK").catch(() => {});
        throw err;
      }
    });
    total += n;
    if (limitIndex === null || n < limit) return total;
  }
}

/** Null personal fields older than 25 months (rows, counts and categories stay). */
export async function nullPersonalFields(now: Date, opts: RetentionOptions = {}): Promise<Record<string, number>> {
  if (opts.clientKeys && opts.clientKeys.length === 0) throw new Error("retention: clientKeys must not be empty when given");
  const cutoff = retentionCutoff(now, PERSONAL_RETENTION_MONTHS);
  const limit = opts.batchSize ?? BATCH;
  const out: Record<string, number> = {};
  for (const table of Object.keys(PERSONAL_FIELDS)) {
    const scoped = Boolean(opts.clientKeys);
    const params: unknown[] = scoped ? [cutoff, limit, opts.clientKeys] : [cutoff, limit];
    out[table] = await batchedWrite(personalNullSql(table, scoped), params, 1, limit);
  }
  return out;
}

/** Remove dictionary entries last seen before the detail cutoff that no detail row references. */
export async function pruneDictionaries(now: Date, opts: RetentionOptions = {}): Promise<Record<string, number>> {
  if (opts.clientKeys && opts.clientKeys.length === 0) throw new Error("retention: clientKeys must not be empty when given");
  const cutoff = retentionCutoff(now, DETAIL_RETENTION_MONTHS);
  const out: Record<string, number> = {};
  for (const d of DICTIONARIES) {
    const scoped = Boolean(opts.clientKeys);
    out[d.dim] = await batchedWrite(dictPruneSql(d, scoped), scoped ? [cutoff, opts.clientKeys] : [cutoff], null, 0);
  }
  return out;
}

export interface RetentionResult {
  dropped: string[];
  nulled: Record<string, number>;
  pruned: Record<string, number>;
}

/**
 * Monthly retention: drop expired detail partitions (maintenance login), then
 * null personal fields and prune dictionaries (writer). Every step runs; if any
 * failed or was skipped, it throws at the end (no heartbeat).
 */
export async function runAnalyticsRetention(now: Date, opts: RetentionOptions = {}): Promise<RetentionResult> {
  const failures: string[] = [];
  const result: RetentionResult = { dropped: [], nulled: {}, pruned: {} };
  try {
    const url = opts.maintUrl === undefined ? maintenanceUrl() : opts.maintUrl;
    result.dropped = await withMaintenance("partition drop", (c) => dropExpiredPartitions(c, now, { leaves: opts.leaves }), url);
  } catch (err) {
    failures.push(`partitions: ${(err as Error).message}`);
  }
  try {
    result.nulled = await nullPersonalFields(now, opts);
  } catch (err) {
    failures.push(`personal fields: ${(err as Error).message}`);
  }
  try {
    result.pruned = await pruneDictionaries(now, opts);
  } catch (err) {
    failures.push(`dictionaries: ${(err as Error).message}`);
  }
  console.log("[analytics-retention]", JSON.stringify(result));
  if (failures.length) throw new Error(`analytics retention: ${failures.join("; ")}`);
  return result;
}

export function runMonthClose(now: Date): Promise<string[]> {
  return withMaintenance("month-close VACUUM", (c) => vacuumClosedMonth(c, now));
}

export function runParentAnalyze(): Promise<string[]> {
  return withMaintenance("parent ANALYZE", (c) => analyzeParents(c));
}

/**
 * Daily: create missing partitions (current month + 3 ahead), then check every
 * fact parent has next month's leaf. Missing → throws (no heartbeat: the
 * dead-man check alerts).
 */
export async function runPartitionMonitor(now = new Date()): Promise<number> {
  const { withWriter } = await import("./db");
  const next = addMonths(`${now.toISOString().slice(0, 7)}-01`, 1);
  return withWriter(async (q) => {
    const created = Number((await q.query<{ n: number }>("SELECT analytics_meta.ensure_partitions() AS n")).rows[0]?.n ?? 0);
    const { rows } = await q.query<{ parent: string }>(
      `SELECT c.relname AS parent FROM pg_partitioned_table pt
         JOIN pg_class c ON c.oid = pt.partrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'analytics_fact' AND NOT c.relispartition
          AND NOT EXISTS (
            SELECT 1 FROM pg_inherits i JOIN pg_class l ON l.oid = i.inhrelid
             WHERE i.inhparent = c.oid AND pg_get_expr(l.relpartbound, l.oid) LIKE 'FOR VALUES FROM (''' || $1 || ''')%')
        ORDER BY 1`,
      [next],
    );
    if (rows.length) throw new Error(`next month's partition (${next}) is missing for: ${rows.map((r) => r.parent).join(", ")}`);
    return created;
  });
}

// ── Disk / I/O check (backfill gate) ────────────────────────────────────────

/** Default red threshold: the operations design's analytics move trigger (detail > 50 GB). */
export const DEFAULT_MAX_DB_GB = 50;
const DISK_CACHE_MS = 5 * 60_000;
let diskCache: { at: number; value: { red: boolean; detail: string } } | null = null;

/**
 * Minimal disk check: this platform database's size (pg_database_size) against
 * ANALYTICS_BACKFILL_MAX_DB_GB. There's no cheap I/O signal a non-superuser can
 * read on the shared server, so I/O isn't measured here (VPS alerts cover it,
 * operations design §7). Cached 5 minutes. A failed check counts as red.
 */
export async function diskCheck(now = Date.now()): Promise<{ red: boolean; detail: string }> {
  if (diskCache && now - diskCache.at < DISK_CACHE_MS) return diskCache.value;
  const maxGb = Number(process.env.ANALYTICS_BACKFILL_MAX_DB_GB) > 0 ? Number(process.env.ANALYTICS_BACKFILL_MAX_DB_GB) : DEFAULT_MAX_DB_GB;
  let value: { red: boolean; detail: string };
  try {
    const { withWriter } = await import("./db");
    const bytes = await withWriter(
      async (q) => Number((await q.query<{ b: string }>("SELECT pg_database_size(current_database())::text AS b")).rows[0].b),
    );
    const gb = bytes / 1024 ** 3;
    value = { red: gb >= maxGb, detail: `database ${gb.toFixed(1)} GB of ${maxGb} GB` };
  } catch (err) {
    value = { red: true, detail: `disk check failed: ${(err as Error).message}` };
  }
  diskCache = { at: now, value };
  return value;
}

export function __resetDiskCacheForTests(): void {
  diskCache = null;
}
