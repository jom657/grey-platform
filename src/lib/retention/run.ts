// Nightly retention (scalability design §3.5). Applies RETENTION_RULES in batches of
// 5000: each batch is its own short transaction that sets a lock_timeout first, so a
// busy row makes the batch fail fast instead of queueing behind (and blocking) users.
//
// `opts.idPrefix` is test-only: it restricts every rule to rows whose id starts with
// the prefix, so a test against a database that holds real rows can never touch them.
// Production callers (the scheduler) pass no options.
import prisma from "@/lib/prisma";
import { RETENTION_RULES, type RetentionRule } from "./rules";

export type RetentionOptions = {
  /** Test-only: only rows whose id starts with this are considered. */
  idPrefix?: string;
  /** Test-only: pause between batches in ms (default 100). */
  pauseMs?: number;
  /** Test-only: smaller batches (never larger than the rule's own). */
  batchSize?: number;
};

const LOCK_TIMEOUT = "2s";
const DAY_MS = 86_400_000;
const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

/** The statement for one batch of a rule. $1 = cutoff, $2 = limit, $3 = id prefix (scoped runs only). */
export function buildBatchSql(rule: RetentionRule, scoped: boolean): string {
  const t = q(rule.table);
  const time = q(rule.olderThan.column);
  const where = [`${time} < $1::timestamp`];
  if (rule.extraWhere) where.push(`(${rule.extraWhere})`);
  if (rule.action === "null") {
    const cols = Object.entries(rule.columns ?? {});
    if (cols.length === 0) throw new Error(`retention rule ${rule.name}: null action needs columns`);
    // Skip rows already reset, or a batch would pick the same rows forever.
    where.push(`(${cols.map(([c, v]) => `${q(c)} IS DISTINCT FROM ${v}`).join(" OR ")})`);
  }
  if (scoped) where.push(`starts_with("id", $3)`);
  const pick = `SELECT "id" FROM ${t} WHERE ${where.join(" AND ")} ORDER BY ${time} LIMIT $2 FOR UPDATE SKIP LOCKED`;
  if (rule.action === "delete") return `DELETE FROM ${t} WHERE "id" IN (${pick})`;
  const set = Object.entries(rule.columns!).map(([c, v]) => `${q(c)} = ${v}`).join(", ");
  return `UPDATE ${t} SET ${set} WHERE "id" IN (${pick})`;
}

async function runBatch(sql: string, params: unknown[]): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
    return tx.$executeRawUnsafe(sql, ...params);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Returns rows deleted or reset per rule name. Throws after all rules ran if any failed. */
export async function runRetention(now: Date, opts: RetentionOptions = {}): Promise<Record<string, number>> {
  // An empty prefix would match every row (starts_with(id, '')): refuse rather than run "scoped" on everything.
  if (opts.idPrefix === "") throw new Error("retention: idPrefix must not be empty");
  const scoped = opts.idPrefix !== undefined;
  const pauseMs = opts.pauseMs ?? 100;
  const result: Record<string, number> = {};
  const failures: string[] = [];

  for (const rule of RETENTION_RULES) {
    const limit = Math.min(rule.batch, opts.batchSize ?? rule.batch);
    const cutoff = new Date(now.getTime() - rule.olderThan.days * DAY_MS).toISOString();
    const sql = buildBatchSql(rule, scoped);
    const params: unknown[] = scoped ? [cutoff, limit, opts.idPrefix] : [cutoff, limit];
    let total = 0;
    try {
      for (;;) {
        const n = await runBatch(sql, params);
        total += n;
        if (n < limit) break;
        if (pauseMs > 0) await sleep(pauseMs);
      }
    } catch (err) {
      failures.push(`${rule.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    result[rule.name] = total;
  }

  if (failures.length > 0) {
    throw new Error(`retention: ${failures.length} rule(s) failed (${JSON.stringify(result)}): ${failures.join("; ")}`);
  }
  return result;
}
