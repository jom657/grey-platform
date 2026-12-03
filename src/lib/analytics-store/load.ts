// Analytics load engine (analytics store design §4.3–4.5, §5, §6).
//
// loadWindow() replaces one source's data for one date window, in one writer
// transaction:
//   1. SET LOCAL lock_timeout; pg_advisory_xact_lock(<loader>, source_id), so two
//      loads of one source serialise while two sources of one client run in parallel.
//   2. Resolve the source's client_key from analytics_meta.source.
//   3. CREATE TEMP TABLE … ON COMMIT DROP, filled with multi-row VALUES in chunks
//      (typed parameters only; SQL text is built from the static specs in
//      load-tables.ts, never from values).
//   4. Dictionaries: insert only texts the dictionary doesn't have (anti-join
//      against unnest(...)), so existing texts consume no identity values.
//      ON CONFLICT DO NOTHING is only the guard for a concurrent load of another
//      source of the same client. last_seen moves forward under ordered row locks.
//   5. Replace-window: DELETE the (client_key, source_id, from..to) rows, INSERT
//      from staging joined to the dictionaries. Rows that left the top N vanish.
//   6. analytics_agg.<x>_day for the window from the SUPPLIED totals (the
//      source's own totals request), never the sum of capped detail (§5).
//   7. analytics_agg.source_month for the affected months: additive metrics only,
//      summed from the agg days; *_distinct metrics are never summed.
//   8. fetch_run, source_day_status for every day of the window (loaded, with
//      explicit zeros when empty), source_watermark.
import { createHash } from "crypto";
import { withWriter, type Queryable } from "./db";
import {
  dimInputs,
  tableSpec,
  type CampaignDim,
  type ColumnSpec,
  type FactTable,
  type MetricDim,
  type Scalar,
  type TableSpec,
  type TextDim,
} from "./load-tables";

export { FACT_TABLE_NAMES, type FactTable } from "./load-tables";

/** A detail row: `day`, the dimension inputs (texts / campaign ids / metric name) and the table's columns. */
export type FactRow = { day: string } & Record<string, unknown>;
/** One day's totals for the table's analytics_agg.<x>_day (columns of that table). */
export type TotalsRow = { day: string } & Record<string, unknown>;

export interface DayFlags {
  dataFinal?: boolean;
  sampled?: boolean;
  thresholded?: boolean;
  otherRow?: boolean;
}

export interface LoadWindowInput {
  sourceId: number;
  table: FactTable;
  /** Inclusive, YYYY-MM-DD, the source's reporting days. */
  from: string;
  to: string;
  rows: FactRow[];
  /** Exactly one row per day of the window (explicit zeros for an empty day); [] for lsa_lead_message. */
  totals: TotalsRow[];
  /** fetch_run.run_kind (default 'manual'). */
  runKind?: "nightly" | "weekly" | "backfill" | "manual";
  /** BullMQ job id, recorded on fetch_run. */
  jobId?: string;
  /** Quality flags per day for source_day_status (GA4 sampled/thresholded also come from totals). */
  dayFlags?: Record<string, DayFlags>;
}

export interface LoadWindowResult {
  rows: number;
  runId: number;
}

export const IDENT = /^[a-z_][a-z0-9_]*$/;
/** Bind parameters per statement (Postgres allows 65535). */
export const MAX_PARAMS = 30_000;
const MAX_ROWS_PER_STATEMENT = 1000;
const MAX_WINDOW_DAYS = 400;
const LOCK_TIMEOUT = "60s";
const STAGE = "analytics_load_stage";

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested without a database)
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(s: string): number {
  if (typeof s !== "string" || !DATE_RE.test(s)) throw new Error(`loadWindow: invalid date ${String(s)}`);
  const t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) throw new Error(`loadWindow: invalid date ${s}`);
  return t;
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export interface WindowPlan {
  days: string[];
  months: string[];
  /** First day of the first month touched. */
  monthStart: string;
  /** First day after the last month touched (exclusive bound). */
  monthEnd: string;
}

/** Every day and month an inclusive window touches (UTC calendar arithmetic). */
export function planWindow(from: string, to: string): WindowPlan {
  const a = parseDay(from);
  const b = parseDay(to);
  if (a > b) throw new Error(`loadWindow: from ${from} is after to ${to}`);
  const n = Math.round((b - a) / 86_400_000) + 1;
  if (n > MAX_WINDOW_DAYS) throw new Error(`loadWindow: a window is at most ${MAX_WINDOW_DAYS} days (got ${n})`);
  const days: string[] = [];
  for (let i = 0; i < n; i++) days.push(iso(a + i * 86_400_000));
  const months = [...new Set(days.map((d) => `${d.slice(0, 7)}-01`))];
  const last = new Date(`${months[months.length - 1]}T00:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1);
  return { days, months, monthStart: months[0], monthEnd: iso(last.getTime()) };
}

/** Distinct counts (users, reach) are stored at the grain fetched and never summed (§4.3). */
export function assertSummable(name: string): void {
  if (name.endsWith("_distinct")) {
    throw new Error(`${name} is a distinct count: *_distinct metrics are never summed across days or dimensions`);
  }
}

/** [start, end) slices so each statement stays under MAX_PARAMS and MAX_ROWS_PER_STATEMENT. */
export function chunkRows(rowCount: number, colCount: number): [number, number][] {
  if (colCount > MAX_PARAMS) throw new Error(`loadWindow: too many columns (${colCount})`);
  const per = Math.max(1, Math.min(MAX_ROWS_PER_STATEMENT, Math.floor(MAX_PARAMS / colCount)));
  const out: [number, number][] = [];
  for (let s = 0; s < rowCount; s += per) out.push([s, Math.min(rowCount, s + per)]);
  return out;
}

/** First 16 bytes of sha256(UTF-8 text): analytics_dim.*.text_hash (§4.4). */
export function textHash(text: string): Buffer {
  return createHash("sha256").update(text, "utf8").digest().subarray(0, 16);
}

export interface DictCandidate {
  hash: Buffer;
  text: string;
  lastSeen: string;
}

/** Each distinct text once with its latest day, sorted by hash (stable lock order for concurrent loads). */
export function dictionaryCandidates(rows: Record<string, unknown>[], input: string): DictCandidate[] {
  const byHash = new Map<string, DictCandidate>();
  for (const r of rows) {
    const text = r[input] as string;
    const hash = textHash(text);
    const k = hash.toString("hex");
    const prev = byHash.get(k);
    const day = r.day as string;
    if (!prev) byHash.set(k, { hash, text, lastSeen: day });
    else if (day > prev.lastSeen) prev.lastSeen = day;
  }
  return [...byHash.values()].sort((x, y) => Buffer.compare(x.hash, y.hash));
}

interface CampaignCandidate {
  externalId: string;
  name: string;
  extra: string | null;
  lastSeen: string;
}

/** Each campaign once, with the name and extra from its latest day; sorted by external id. */
function campaignCandidates(rows: Record<string, unknown>[], dim: CampaignDim): CampaignCandidate[] {
  const by = new Map<string, CampaignCandidate>();
  for (const r of rows) {
    const id = r.campaign_external_id as string;
    const day = r.day as string;
    const prev = by.get(id);
    if (!prev || day >= prev.lastSeen) {
      by.set(id, {
        externalId: id,
        name: r.campaign_name as string,
        extra: (r[dim.extraColumn] as string | null | undefined) ?? null,
        lastSeen: day,
      });
    }
  }
  return [...by.values()].sort((a, b) => (a.externalId < b.externalId ? -1 : a.externalId > b.externalId ? 1 : 0));
}

const hashColumn = (dim: TextDim) => `${dim.input}_h`;

/** Staging table columns, in order. Text dims are staged as their hash; the texts go to the dictionary. */
export function stageColumns(spec: TableSpec): ColumnSpec[] {
  const cols: ColumnSpec[] = [{ name: "day", type: "date" }];
  for (const d of spec.dims) {
    if (d.kind === "text") cols.push({ name: hashColumn(d), type: "bytea" });
    else if (d.kind === "campaign") cols.push({ name: "campaign_external_id", type: "text" });
    else cols.push({ name: "metric", type: "text" });
  }
  return [...cols, ...spec.keys, ...spec.columns];
}

function checkValue(col: ColumnSpec, v: unknown, where: string): Scalar {
  const bad = (what: string) => new Error(`loadWindow: ${where}: ${col.name} must be ${what}`);
  switch (col.type) {
    case "smallint":
    case "int":
    case "bigint":
      if (typeof v === "number" && Number.isSafeInteger(v)) return v;
      if (col.type === "bigint" && typeof v === "string" && /^-?\d{1,19}$/.test(v)) return v;
      throw bad("an integer");
    case "double precision":
      if (typeof v === "number" && Number.isFinite(v)) return v;
      throw bad("a finite number");
    case "numeric":
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v)) return v;
      throw bad("a finite number");
    case "boolean":
      if (typeof v === "boolean") return v;
      throw bad("a boolean");
    case "text":
      if (typeof v === "string") return v;
      throw bad("a string");
    case "date":
      parseDay(v as string);
      return v as string;
    case "timestamptz":
      if ((typeof v === "string" && !Number.isNaN(Date.parse(v))) || v instanceof Date) return v as string;
      throw bad("a timestamp");
    case "text[]":
      if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v;
      throw bad("an array of strings");
    case "jsonb":
      if (v !== null && typeof v === "object") return JSON.stringify(v);
      throw bad("an object");
    case "bytea":
      throw bad("staged by the loader, not given in a row");
  }
}

function columnValue(col: ColumnSpec, row: Record<string, unknown>, where: string): Scalar {
  const v = row[col.name];
  if (v === undefined || v === null) {
    if (col.default !== undefined) return col.default;
    if (col.nullable) return null;
    throw new Error(`loadWindow: ${where}: missing ${col.name}`);
  }
  return checkValue(col, v, where);
}

function nonEmpty(row: Record<string, unknown>, name: string, where: string, required: boolean): string | null {
  const v = row[name];
  if (v === undefined || v === null) {
    if (!required) return null;
  } else if (typeof v === "string" && v.length > 0) {
    return v;
  }
  throw new Error(`loadWindow: ${where}: ${name} must be a non-empty string`);
}

/**
 * Validate detail rows and turn them into staging tuples (stageColumns order).
 * Refuses rows outside the window, unknown or missing columns, bad values and
 * two rows with the same grain (they would collide on the primary key).
 */
export function prepareRows(spec: TableSpec, days: string[], rows: Record<string, unknown>[]): unknown[][] {
  const inWindow = new Set(days);
  const known = new Set<string>(["day", ...spec.keys.map((k) => k.name), ...spec.columns.map((k) => k.name)]);
  for (const d of spec.dims) for (const i of dimInputs(d)) known.add(i.name);
  const seen = new Set<string>();
  const out: unknown[][] = [];
  rows.forEach((row, idx) => {
    const where = `${spec.table} row ${idx}`;
    if (row === null || typeof row !== "object") throw new Error(`loadWindow: ${where} is not an object`);
    for (const k of Object.keys(row)) if (!known.has(k)) throw new Error(`loadWindow: ${where}: unknown column ${k}`);
    const day = row.day as string;
    parseDay(day);
    if (!inWindow.has(day)) throw new Error(`loadWindow: ${where}: day ${day} is outside the window`);
    const tuple: unknown[] = [day];
    const grain: unknown[] = [day];
    for (const d of spec.dims) {
      for (const i of dimInputs(d)) nonEmpty(row, i.name, where, i.required);
      if (d.kind === "text") {
        const h = textHash(row[d.input] as string);
        tuple.push(h);
        grain.push(h.toString("hex"));
      } else if (d.kind === "campaign") {
        tuple.push(row.campaign_external_id);
        grain.push(row.campaign_external_id);
      } else {
        tuple.push(row.metric);
        grain.push(row.metric);
      }
    }
    for (const k of spec.keys) {
      const v = columnValue(k, row, where);
      tuple.push(v);
      grain.push(v);
    }
    for (const c of spec.columns) tuple.push(columnValue(c, row, where));
    const g = JSON.stringify(grain);
    if (seen.has(g)) throw new Error(`loadWindow: ${where}: duplicate row for ${g}`);
    seen.add(g);
    out.push(tuple);
  });
  return out;
}

/** Validate totals: one row per day of the window, agg columns only. Tuples are [day, ...agg columns]. */
export function prepareTotals(spec: TableSpec, days: string[], totals: Record<string, unknown>[]): unknown[][] {
  if (!spec.agg) {
    if (totals.length) throw new Error(`loadWindow: ${spec.table} has no daily totals table; pass totals: []`);
    return [];
  }
  const agg = spec.agg;
  const known = new Set(["day", ...agg.columns.map((c) => c.name)]);
  const inWindow = new Set(days);
  const byDay = new Map<string, unknown[]>();
  totals.forEach((t, idx) => {
    const where = `${agg.table} totals ${idx}`;
    for (const k of Object.keys(t)) if (!known.has(k)) throw new Error(`loadWindow: ${where}: unknown column ${k}`);
    const day = t.day as string;
    parseDay(day);
    if (!inWindow.has(day)) throw new Error(`loadWindow: ${where}: day ${day} is outside the window`);
    if (byDay.has(day)) throw new Error(`loadWindow: duplicate totals for ${day}`);
    byDay.set(day, [day, ...agg.columns.map((c) => columnValue(c, t, where))]);
  });
  for (const d of days) if (!byDay.has(d)) throw new Error(`loadWindow: totals missing for ${d} (send explicit zeros)`);
  return days.map((d) => byDay.get(d)!);
}

function placeholders(cols: { type: string }[], rowCount: number, offset = 0): string {
  const rows: string[] = [];
  let p = offset;
  for (let r = 0; r < rowCount; r++) rows.push(`(${cols.map((c) => `$${++p}::${c.type}`).join(", ")})`);
  return rows.join(",\n");
}

function assertIdents(names: string[]): void {
  for (const n of names) for (const part of n.split(".")) if (!IDENT.test(part)) throw new Error(`loadWindow: bad identifier ${n}`);
}

export function buildStageInsertSql(spec: TableSpec, rowCount: number): string {
  const cols = stageColumns(spec);
  assertIdents(cols.map((c) => c.name));
  return `INSERT INTO ${STAGE} (${cols.map((c) => c.name).join(", ")}) VALUES\n${placeholders(cols, rowCount)}`;
}

/** Metric names a table owns in analytics_agg.source_month (agg-sourced months). */
export function monthMetricNames(spec: TableSpec): string[] {
  return spec.month?.from === "agg" ? Object.keys(spec.month.metrics) : [];
}

/**
 * INSERT … SELECT of the affected months into analytics_agg.source_month from the
 * agg days. Params: $1 client_key, $2 source_id, $3 month start, $4 month end,
 * then one metric id per metric (metricIds in monthMetricNames order).
 */
export function buildMonthRollupSql(spec: TableSpec, metricIds: number[]): string {
  if (spec.month?.from !== "agg" || !spec.agg) throw new Error(`loadWindow: ${spec.table} has no agg month rollup`);
  const entries = Object.entries(spec.month.metrics);
  if (entries.length !== metricIds.length) throw new Error("loadWindow: metric id count mismatch");
  const aggCols = new Set(spec.agg.columns.map((c) => c.name));
  for (const [metric, col] of entries) {
    assertSummable(metric);
    assertSummable(col);
    if (!aggCols.has(col)) throw new Error(`loadWindow: ${col} is not a column of ${spec.agg.table}`);
  }
  assertIdents([spec.agg.table, ...entries.map(([, col]) => col)]);
  const sums = entries.map(([, col], i) => `sum(a.${col})::numeric AS m${i}`).join(", ");
  const values = entries.map((_, i) => `($${5 + i}::smallint, s.m${i})`).join(", ");
  return `INSERT INTO analytics_agg.source_month (client_key, source_id, month, metric_id, value)
SELECT $1, $2, s.month, v.metric_id, v.value
  FROM (SELECT date_trunc('month', a.day)::date AS month, ${sums}
          FROM ${spec.agg.table} a
         WHERE a.client_key = $1 AND a.source_id = $2 AND a.day >= $3::date AND a.day < $4::date
         GROUP BY 1) s
 CROSS JOIN LATERAL (VALUES ${values}) AS v(metric_id, value)`;
}

// ---------------------------------------------------------------------------
// The load transaction
// ---------------------------------------------------------------------------

function validateInput(input: LoadWindowInput) {
  if (!Number.isSafeInteger(input.sourceId) || input.sourceId <= 0) {
    throw new Error(`loadWindow: invalid source id ${String(input.sourceId)}`);
  }
  const spec = tableSpec(input.table);
  if (!Array.isArray(input.rows) || !Array.isArray(input.totals)) throw new Error("loadWindow: rows and totals must be arrays");
  const plan = planWindow(input.from, input.to);
  const staged = prepareRows(spec, plan.days, input.rows);
  const totals = prepareTotals(spec, plan.days, input.totals);
  return { spec, plan, staged, totals };
}

async function insertChunked(q: Queryable, sqlFor: (n: number) => string, tuples: unknown[][], width: number, prefix: unknown[] = []) {
  for (const [s, e] of chunkRows(tuples.length, width + prefix.length)) {
    const slice = tuples.slice(s, e);
    await q.query(sqlFor(slice.length), [...prefix, ...slice.flat()]);
  }
}

async function loadTextDim(q: Queryable, clientKey: number, dim: TextDim, rows: Record<string, unknown>[]) {
  const cands = dictionaryCandidates(rows, dim.input);
  if (!cands.length) return;
  assertIdents([dim.dict, dim.idColumn, dim.input]);
  const hashes = cands.map((c) => c.hash);
  const texts = cands.map((c) => c.text);
  const seen = cands.map((c) => c.lastSeen);
  // Anti-join first: texts already in the dictionary never reach the INSERT, so
  // they consume no identity value. Sorted by hash for a stable lock order.
  await q.query(
    `INSERT INTO ${dim.dict} (client_key, ${dim.input}, text_hash, last_seen)
     SELECT $1, n.t, n.h, n.seen
       FROM unnest($2::bytea[], $3::text[], $4::date[]) WITH ORDINALITY AS n(h, t, seen, ord)
      WHERE NOT EXISTS (SELECT 1 FROM ${dim.dict} d WHERE d.client_key = $1 AND d.text_hash = n.h)
      ORDER BY n.ord
     ON CONFLICT (client_key, text_hash) DO NOTHING`,
    [clientKey, hashes, texts, seen],
  );
  // Move last_seen forward for existing texts, locking rows in id order.
  await q.query(
    `WITH n AS (SELECT * FROM unnest($2::bytea[], $3::date[]) AS n(h, seen)),
          l AS (SELECT d.${dim.idColumn} AS id, n.seen
                  FROM ${dim.dict} d JOIN n ON d.client_key = $1 AND d.text_hash = n.h
                 WHERE d.last_seen < n.seen
                 ORDER BY d.${dim.idColumn}
                   FOR NO KEY UPDATE OF d)
     UPDATE ${dim.dict} d SET last_seen = l.seen FROM l
      WHERE d.client_key = $1 AND d.${dim.idColumn} = l.id AND d.last_seen < l.seen`,
    [clientKey, hashes, seen],
  );
}

async function loadCampaignDim(q: Queryable, clientKey: number, sourceId: number, dim: CampaignDim, rows: Record<string, unknown>[]) {
  const cands = campaignCandidates(rows, dim);
  if (!cands.length) return;
  assertIdents([dim.dict, dim.extraColumn]);
  const params = [
    clientKey,
    sourceId,
    cands.map((c) => c.externalId),
    cands.map((c) => c.name),
    cands.map((c) => c.extra),
    cands.map((c) => c.lastSeen),
  ];
  await q.query(
    `INSERT INTO ${dim.dict} (client_key, source_id, external_id, campaign_name, ${dim.extraColumn}, last_seen)
     SELECT $1, $2, n.e, n.nm, n.x, n.seen
       FROM unnest($3::text[], $4::text[], $5::text[], $6::date[]) WITH ORDINALITY AS n(e, nm, x, seen, ord)
      WHERE NOT EXISTS (SELECT 1 FROM ${dim.dict} d WHERE d.client_key = $1 AND d.source_id = $2 AND d.external_id = n.e)
      ORDER BY n.ord
     ON CONFLICT (client_key, source_id, external_id) DO NOTHING`,
    params,
  );
  // The latest name wins: only when this window reaches at least the stored last_seen.
  await q.query(
    `UPDATE ${dim.dict} d
        SET campaign_name = n.nm, ${dim.extraColumn} = coalesce(n.x, d.${dim.extraColumn}), last_seen = n.seen
       FROM unnest($3::text[], $4::text[], $5::text[], $6::date[]) AS n(e, nm, x, seen)
      WHERE d.client_key = $1 AND d.source_id = $2 AND d.external_id = n.e AND d.last_seen <= n.seen
        AND (d.last_seen < n.seen OR d.campaign_name IS DISTINCT FROM n.nm
             OR (n.x IS NOT NULL AND d.${dim.extraColumn} IS DISTINCT FROM n.x))`,
    params,
  );
}

async function checkMetricNames(q: Queryable, dim: MetricDim) {
  const r = await q.query(
    `SELECT DISTINCT s.metric FROM ${STAGE} s
      WHERE NOT EXISTS (SELECT 1 FROM analytics_meta.metric m WHERE m.kind = $1 AND m.name = s.metric)`,
    [dim.metricKind],
  );
  if (r.rows.length) {
    throw new Error(`loadWindow: unknown ${dim.metricKind} metric(s): ${r.rows.map((x) => x.metric).join(", ")}`);
  }
}

function factInsertSql(spec: TableSpec): string {
  const target = ["client_key", "source_id", "day"];
  const select = ["$1", "$2", "s.day"];
  const joins: string[] = [];
  spec.dims.forEach((d, i) => {
    const a = `d${i}`;
    target.push(d.idColumn);
    select.push(`${a}.${d.idColumn}`);
    if (d.kind === "text") {
      joins.push(`JOIN ${d.dict} ${a} ON ${a}.client_key = $1 AND ${a}.text_hash = s.${hashColumn(d)}`);
    } else if (d.kind === "campaign") {
      joins.push(`JOIN ${d.dict} ${a} ON ${a}.client_key = $1 AND ${a}.source_id = $2 AND ${a}.external_id = s.campaign_external_id`);
    } else {
      joins.push(`JOIN analytics_meta.metric ${a} ON ${a}.kind = $3 AND ${a}.name = s.metric`);
    }
  });
  for (const c of [...spec.keys, ...spec.columns]) {
    target.push(c.name);
    select.push(`s.${c.name}`);
  }
  assertIdents([spec.table, ...target]);
  return `INSERT INTO analytics_fact.${spec.table} (${target.join(", ")})
SELECT ${select.join(", ")}
  FROM ${STAGE} s
  ${joins.join("\n  ")}`;
}

async function rollupMonths(q: Queryable, spec: TableSpec, clientKey: number, sourceId: number, plan: WindowPlan) {
  const m = spec.month;
  if (!m) return;
  if (m.from === "agg") {
    const names = monthMetricNames(spec);
    const reg = await q.query(
      `SELECT metric_id, name, additive FROM analytics_meta.metric WHERE kind = $1 AND name = ANY($2::text[])`,
      [m.metricKind, names],
    );
    const byName = new Map(reg.rows.map((r) => [r.name as string, r]));
    const ids = names.map((n) => {
      const r = byName.get(n);
      if (!r) throw new Error(`loadWindow: metric ${m.metricKind}.${n} is not in analytics_meta.metric`);
      if (!r.additive) throw new Error(`loadWindow: ${m.metricKind}.${n} is not additive: never summed into source_month`);
      return Number(r.metric_id);
    });
    await q.query(
      `DELETE FROM analytics_agg.source_month
        WHERE client_key = $1 AND source_id = $2 AND month = ANY($3::date[]) AND metric_id = ANY($4::smallint[])`,
      [clientKey, sourceId, plan.months, ids],
    );
    await q.query(buildMonthRollupSql(spec, ids), [clientKey, sourceId, plan.monthStart, plan.monthEnd, ...ids]);
    return;
  }
  // fact_metric (GBP): every metric is fetched in full, so the month is the sum of
  // the detail days; additive metrics only.
  await q.query(
    `DELETE FROM analytics_agg.source_month sm
      USING analytics_meta.metric m
      WHERE sm.client_key = $1 AND sm.source_id = $2 AND sm.month = ANY($3::date[])
        AND m.metric_id = sm.metric_id AND m.kind = $4 AND m.additive`,
    [clientKey, sourceId, plan.months, m.metricKind],
  );
  assertIdents([spec.table]);
  await q.query(
    `INSERT INTO analytics_agg.source_month (client_key, source_id, month, metric_id, value)
     SELECT $1, $2, date_trunc('month', f.day)::date, f.metric_id, sum(f.value)::numeric
       FROM analytics_fact.${spec.table} f
       JOIN analytics_meta.metric m ON m.metric_id = f.metric_id AND m.kind = $5 AND m.additive
      WHERE f.client_key = $1 AND f.source_id = $2 AND f.day >= $3::date AND f.day < $4::date
      GROUP BY 3, 4`,
    [clientKey, sourceId, plan.monthStart, plan.monthEnd, m.metricKind],
  );
}

function dayFlagArrays(spec: TableSpec, plan: WindowPlan, totals: unknown[][], flags: Record<string, DayFlags> = {}) {
  const aggCols = spec.agg?.columns.map((c) => c.name) ?? [];
  const si = aggCols.indexOf("sampled");
  const ti = aggCols.indexOf("thresholded");
  const fromTotals = new Map(totals.map((t) => [t[0] as string, t]));
  const out = { dataFinal: [] as boolean[], sampled: [] as boolean[], thresholded: [] as boolean[], otherRow: [] as boolean[] };
  for (const d of plan.days) {
    const f = flags[d] ?? {};
    const t = fromTotals.get(d);
    out.dataFinal.push(f.dataFinal ?? true);
    out.sampled.push(f.sampled ?? (si >= 0 && t ? Boolean(t[si + 1]) : false));
    out.thresholded.push(f.thresholded ?? (ti >= 0 && t ? Boolean(t[ti + 1]) : false));
    out.otherRow.push(f.otherRow ?? false);
  }
  return out;
}

/**
 * The load transaction on a given connection (BEGIN … COMMIT; ROLLBACK and
 * rethrow on any error). loadWindow() runs it on a writer connection.
 */
export async function loadWindowOn(q: Queryable, input: LoadWindowInput): Promise<LoadWindowResult> {
  return (await loadWindowsOn(q, [input]))[0];
}

/**
 * Several tables of one fetched window (GA4's five tables, LSA leads +
 * messages, HighLevel forms + calls) in ONE transaction, so a day is never
 * left partly loaded (Phase C review I-6). All inputs are validated before
 * BEGIN; any failure rolls every table back.
 */
export async function loadWindowsOn(q: Queryable, inputs: LoadWindowInput[]): Promise<LoadWindowResult[]> {
  if (!inputs.length) throw new Error("loadWindows: nothing to load");
  const validated = inputs.map((input) => ({ input, v: validateInput(input) }));
  await q.query("BEGIN");
  try {
    await q.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
    const out: LoadWindowResult[] = [];
    for (const { input, v } of validated) out.push(await loadTableInTx(q, input, v));
    await q.query("COMMIT");
    return out;
  } catch (err) {
    await q.query("ROLLBACK").catch(() => {});
    throw err;
  }
}

/** One table's load inside the caller's transaction. */
async function loadTableInTx(q: Queryable, input: LoadWindowInput, v: ReturnType<typeof validateInput>): Promise<LoadWindowResult> {
  const { spec, plan, staged, totals } = v;
  const { sourceId } = input;
  {
    // Two-int advisory key space: (loader namespace, source_id). Loads of one
    // source serialise; other sources, of the same client too, run in parallel.
    // Re-taking it for the next table of the same transaction is a no-op.
    await q.query("SELECT pg_advisory_xact_lock(hashtext('analytics_store.load_window'), $1)", [sourceId]);

    const src = await q.query(`SELECT client_key, kind, active FROM analytics_meta.source WHERE source_id = $1`, [sourceId]);
    if (!src.rows.length) throw new Error(`loadWindow: source ${sourceId} not found`);
    const { client_key: clientKey, kind, active } = src.rows[0] as { client_key: number; kind: string; active: boolean };
    if (!active) throw new Error(`loadWindow: source ${sourceId} is inactive`);
    if (spec.kinds && !spec.kinds.includes(kind)) {
      throw new Error(`loadWindow: source ${sourceId} is ${kind}, ${spec.table} needs ${spec.kinds.join(" or ")}`);
    }

    // Staging.
    const cols = stageColumns(spec);
    assertIdents(cols.map((c) => c.name));
    // A previous table of the same transaction left its stage behind.
    await q.query(`DROP TABLE IF EXISTS pg_temp.${STAGE}`);
    await q.query(
      `CREATE TEMP TABLE ${STAGE} (${cols.map((c) => `${c.name} ${c.type}`).join(", ")}) ON COMMIT DROP`,
    );
    await insertChunked(q, (n) => buildStageInsertSql(spec, n), staged, cols.length);

    // Dictionaries (new texts only).
    for (const d of spec.dims) {
      if (d.kind === "text") await loadTextDim(q, clientKey, d, input.rows);
      else if (d.kind === "campaign") await loadCampaignDim(q, clientKey, sourceId, d, input.rows);
      else await checkMetricNames(q, d);
    }

    // Replace-window.
    await q.query(
      `DELETE FROM analytics_fact.${spec.table} WHERE client_key = $1 AND source_id = $2 AND day BETWEEN $3::date AND $4::date`,
      [clientKey, sourceId, input.from, input.to],
    );
    const metricDim = spec.dims.find((d): d is MetricDim => d.kind === "metric");
    const ins = await q.query(factInsertSql(spec), metricDim ? [clientKey, sourceId, metricDim.metricKind] : [clientKey, sourceId]);
    if ((ins.rowCount ?? 0) !== staged.length) {
      throw new Error(`loadWindow: inserted ${ins.rowCount} of ${staged.length} rows into ${spec.table} (dictionary join lost rows)`);
    }

    // Daily totals from the supplied totals, never from detail sums.
    if (spec.agg) {
      const agg = spec.agg;
      await q.query(
        `DELETE FROM ${agg.table} WHERE client_key = $1 AND source_id = $2 AND day BETWEEN $3::date AND $4::date`,
        [clientKey, sourceId, input.from, input.to],
      );
      const aggCols: { name: string; type: string }[] = [{ name: "day", type: "date" }, ...agg.columns];
      assertIdents([agg.table, ...aggCols.map((c) => c.name)]);
      await insertChunked(
        q,
        (n) =>
          `INSERT INTO ${agg.table} (client_key, source_id, ${aggCols.map((c) => c.name).join(", ")}) VALUES\n` +
          placeholders([{ type: "int" }, { type: "int" }, ...aggCols], n)
            .split("\n")
            .join("\n"),
        totals.map((t) => [clientKey, sourceId, ...t]),
        aggCols.length + 2,
      );
      await rollupMonths(q, spec, clientKey, sourceId, plan);
    }

    // Status.
    const run = await q.query(
      `INSERT INTO analytics_meta.fetch_run
         (client_key, source_id, job_id, run_kind, window_start, window_end, status, rows_loaded, finished_at)
       VALUES ($1, $2, $3, $4, $5::date, $6::date, 'succeeded', $7, now())
       RETURNING run_id`,
      [clientKey, sourceId, input.jobId ?? null, input.runKind ?? "manual", input.from, input.to, staged.length],
    );
    const runId = Number(run.rows[0].run_id);
    const f = dayFlagArrays(spec, plan, totals, input.dayFlags);
    await q.query(
      `INSERT INTO analytics_meta.source_day_status
         (client_key, source_id, day, loaded_at, run_id, data_final, sampled, thresholded, other_row)
       SELECT $1, $2, x.day, now(), $3, x.data_final, x.sampled, x.thresholded, x.other_row
         FROM unnest($4::date[], $5::boolean[], $6::boolean[], $7::boolean[], $8::boolean[])
              AS x(day, data_final, sampled, thresholded, other_row)
       ON CONFLICT (client_key, source_id, day) DO UPDATE
         SET loaded_at = EXCLUDED.loaded_at, run_id = EXCLUDED.run_id, data_final = EXCLUDED.data_final,
             sampled = EXCLUDED.sampled, thresholded = EXCLUDED.thresholded, other_row = EXCLUDED.other_row`,
      [clientKey, sourceId, runId, plan.days, f.dataFinal, f.sampled, f.thresholded, f.otherRow],
    );
    await q.query(
      `INSERT INTO analytics_meta.source_watermark AS w
         (client_key, source_id, loaded_through, backfilled_from, last_success_at, last_attempt_at, last_error, updated_at)
       VALUES ($1, $2, $4::date, $3::date, now(), now(), NULL, now())
       ON CONFLICT (client_key, source_id) DO UPDATE
         SET loaded_through = GREATEST(w.loaded_through, EXCLUDED.loaded_through),
             backfilled_from = LEAST(w.backfilled_from, EXCLUDED.backfilled_from),
             last_success_at = now(), last_attempt_at = now(), last_error = NULL, updated_at = now()`,
      [clientKey, sourceId, input.from, input.to],
    );

    return { rows: staged.length, runId };
  }
}

/** Replace one source's window (analytics store design §6). One writer transaction. */
export function loadWindow(input: LoadWindowInput): Promise<LoadWindowResult> {
  validateInput(input); // fail fast before borrowing a connection
  return withWriter((q) => loadWindowOn(q, input));
}

/** Replace several tables of one fetched window in one writer transaction. */
export function loadWindows(inputs: LoadWindowInput[]): Promise<LoadWindowResult[]> {
  inputs.forEach((i) => validateInput(i)); // fail fast before borrowing a connection
  return withWriter((q) => loadWindowsOn(q, inputs));
}
