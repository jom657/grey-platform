// Pure parts of the analytics smoke fetch (scripts/analytics-smoke-fetch.ts;
// final review I-2). Before ANALYTICS_FETCH=on in prod, one real fetch per
// source kind checks the API answers have the shape the fetchers assume, so a
// wrong shape can't be loaded as months of false zeros by the backfill. The
// smoke fetch loads nothing; it prints counts and totals to compare by eye
// against the source's own UI.
import { ClientLoginError } from "@/lib/platform/client-login";
import { redactSecrets } from "@/lib/platform/redact-secrets";
import { FINALITY_LAG_DAYS, sourceToday, type FetcherName } from "./jobs";
import { SourceAccessError, SourceLoginError, UnexpectedShapeError, addDays, assertDay, tableLoads, type FetchDayResult, type SourceKind } from "./fetch/types";

export interface SmokeCheck {
  label: "GSC" | "GA4" | "ADS" | "LSA" | "GBP";
  kind: SourceKind;
  fetcher: FetcherName;
}

/** One check per fetcher the go-live depends on (HighLevel waits for live; CallRail is paused). */
export const SMOKE_CHECKS: readonly SmokeCheck[] = [
  { label: "GSC", kind: "GOOGLE_GSC", fetcher: "gsc" },
  { label: "GA4", kind: "GOOGLE_GA", fetcher: "ga4" },
  { label: "ADS", kind: "GOOGLE_ADS", fetcher: "ads" },
  { label: "LSA", kind: "GOOGLE_ADS", fetcher: "lsa" },
  { label: "GBP", kind: "GOOGLE_GBP", fetcher: "gbp" },
];

export interface SmokeArgs {
  clientId: string | null;
  day: string | null;
  help: boolean;
}

export function parseSmokeArgs(argv: string[]): SmokeArgs {
  const out: SmokeArgs = { clientId: null, day: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      out.help = true;
      continue;
    }
    const m = arg.match(/^--(client|day)(?:=(.*))?$/);
    if (!m) throw new Error(`unknown argument ${arg} (use --client <ClientAccount id>, --day YYYY-MM-DD)`);
    const value = m[2] ?? argv[++i];
    if (!value || value.startsWith("--")) throw new Error(`--${m[1]} needs a value`);
    if (m[1] === "client") out.clientId = value;
    else {
      try {
        assertDay(value);
      } catch {
        throw new Error(`--day must be YYYY-MM-DD (got ${value})`);
      }
      out.day = value;
    }
  }
  return out;
}

/**
 * Days back from the source's today. The fetchers' finality lag, except GBP:
 * its daily metrics arrive several days late, and a not-yet-reported day is a
 * zero, which would look like a failed check.
 */
const SMOKE_LAG_DAYS: Partial<Record<FetcherName, number>> = { gbp: 5 };

export function smokeDay(now: Date, source: { kind: SourceKind; timeZone: string | null }, fetcher: FetcherName, explicit?: string | null): string {
  if (explicit) return explicit;
  return addDays(sourceToday(now, source), -(SMOKE_LAG_DAYS[fetcher] ?? FINALITY_LAG_DAYS[fetcher]));
}

export interface TableSummary {
  table: string;
  rows: number;
  totalsRows: number;
  /** Numeric totals summed over the window's totals rows (int64 strings stay exact strings). */
  totals: Record<string, number | string>;
}

const INT64_RE = /^-?\d+$/;

export function summarizeResult(result: FetchDayResult): TableSummary[] {
  return tableLoads(result).map((t) => {
    const totals: Record<string, number | string> = {};
    for (const row of t.totals as Record<string, unknown>[]) {
      for (const [key, value] of Object.entries(row)) {
        if (key === "day") continue;
        if (typeof value === "number" && Number.isFinite(value)) {
          const prev = totals[key];
          totals[key] = (typeof prev === "number" ? prev : Number(prev ?? 0)) + value;
        } else if (typeof value === "string" && INT64_RE.test(value)) {
          const prev = totals[key];
          totals[key] = (BigInt(typeof prev === "string" ? prev : String(prev ?? 0)) + BigInt(value)).toString();
        } else if (typeof value === "string" && /^-?\d*\.\d+$/.test(value)) {
          const prev = totals[key];
          totals[key] = (typeof prev === "number" ? prev : Number(prev ?? 0)) + Number(value);
        }
      }
    }
    for (const [k, v] of Object.entries(totals)) if (typeof v === "number") totals[k] = Math.round(v * 10_000) / 10_000;
    return { table: t.table, rows: t.rows.length, totalsRows: t.totals.length, totals };
  });
}

export { redactSecrets };

export type SmokeErrorStatus = "shape_fail" | "login" | "error";

export function classifySmokeError(err: unknown): { status: SmokeErrorStatus; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const message = redactSecrets(raw);
  if (err instanceof UnexpectedShapeError) return { status: "shape_fail", message };
  if (err instanceof ClientLoginError || err instanceof SourceLoginError || err instanceof SourceAccessError) return { status: "login", message };
  return { status: "error", message };
}

export type SmokeOutcome =
  | { label: string; status: "no_source"; note?: string }
  | { label: string; status: "ok"; client: string; sourceId: number; externalId: string; day: string; tables: TableSummary[] }
  | { label: string; status: SmokeErrorStatus; client: string; sourceId: number; externalId: string; day: string; message: string };

/**
 * 1 on any shape failure; 2 when a check couldn't fetch (login, HTTP, quota) or
 * nothing was checked at all (no connected source); else 0.
 */
export function smokeExitCode(outcomes: SmokeOutcome[]): number {
  if (outcomes.some((o) => o.status === "shape_fail")) return 1;
  if (outcomes.some((o) => o.status === "login" || o.status === "error")) return 2;
  if (!outcomes.some((o) => o.status === "ok")) return 2;
  return 0;
}

function allZero(tables: TableSummary[]): boolean {
  return tables.every((t) => t.rows === 0 && Object.values(t.totals).every((v) => Number(v) === 0));
}

export function formatSmokeReport(outcomes: SmokeOutcome[]): string {
  const lines: string[] = [];
  for (const o of outcomes) {
    if (o.status === "no_source") {
      lines.push(`${o.label}: no source to check${o.note ? ` (${o.note})` : ""}`);
      continue;
    }
    const head = `${o.label}: ${o.client}, source ${o.sourceId} (${o.externalId}), day ${o.day}`;
    if (o.status === "ok") {
      lines.push(`${head}, shape check: pass`);
      for (const t of o.tables) {
        const totals = Object.entries(t.totals).map(([k, v]) => `${k}=${v}`).join(" ");
        lines.push(`  ${t.table}: ${t.rows} rows, ${t.totalsRows} totals rows; totals ${totals || "(none)"}`);
      }
      if (allZero(o.tables)) lines.push("  WARNING: all zero. Check this day in the source's own UI before turning ANALYTICS_FETCH on.");
    } else if (o.status === "shape_fail") {
      lines.push(`${head}, shape check: FAIL`);
      lines.push(`  ${o.message}`);
    } else {
      lines.push(`${head}, shape check: not run (${o.status === "login" ? "login refused" : "fetch error"})`);
      lines.push(`  ${o.message}`);
    }
  }
  return lines.join("\n");
}
