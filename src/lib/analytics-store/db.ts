// Access to the analytics store (analytics_* schemas in this environment's
// platform database). Analytics store design §7.
//
// Three login roles, three lazy pools:
//   withWriter      ANALYTICS_WRITER_URL  (fetch worker: dim/fact/agg, meta status)
//   withReader      ANALYTICS_READER_URL  (platform team reads)
//   withTenantRead  ANALYTICS_TENANT_URL  (anything an agency user can trigger; RLS)
// The tenant pool is deliberately not exported: tenant context is set only by
// withTenantRead, transaction-local, so it can't leak to the next borrower.
import { Pool, type PoolClient } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import { buildPoolConfig } from "@/lib/platform/db-pool";

/** The query surface handed to callers (no release/transaction control of the pool). */
export type Queryable = Pick<PoolClient, "query">;

type Kind = "writer" | "reader" | "tenant";

const ENV_VAR: Record<Kind, string> = {
  writer: "ANALYTICS_WRITER_URL",
  reader: "ANALYTICS_READER_URL",
  tenant: "ANALYTICS_TENANT_URL",
};

// Connection budget (operations design §5.3): analytics writer 4 + readers 2.
const POOL_MAX: Record<Kind, number> = { writer: 4, reader: 2, tenant: 2 };

// Shared per process (not per bundle), for the same reason as the Prisma client in src/lib/prisma.ts.
const globalForPools = globalThis as unknown as { analyticsStorePools?: Map<Kind, Pool> };
const pools: Map<Kind, Pool> = (globalForPools.analyticsStorePools ??= new Map<Kind, Pool>());

function getPool(kind: Kind): Pool {
  const existing = pools.get(kind);
  if (existing) return existing;

  const envVar = ENV_VAR[kind];
  const url = process.env[envVar];
  if (!url) throw new Error(`${envVar} is not set (analytics store ${kind} login)`);
  try {
    assertPlatformDatabase(url);
  } catch {
    throw new Error(`Refusing to connect: ${envVar} must point at a platform_* database`);
  }

  // Same pool settings and TLS policy as the main database (PGSSLROOTCERT → verify-full).
  const pool = new Pool(
    buildPoolConfig({ DATABASE_URL: url, PGSSLROOTCERT: process.env.PGSSLROOTCERT, DB_POOL_MAX: String(POOL_MAX[kind]) }),
  );
  pool.on("error", (err) => console.error(`[analytics-store] idle ${kind} connection error:`, err.message));
  pools.set(kind, pool);
  return pool;
}

async function withClient<T>(kind: Kind, fn: (q: Queryable) => Promise<T>): Promise<T> {
  const client = await getPool(kind).connect();
  try {
    const out = await fn(client);
    client.release();
    return out;
  } catch (err) {
    // fn may have left a transaction open or aborted: drop the connection.
    client.release(true);
    throw err;
  }
}

/** Run fn on a writer connection. fn manages its own transaction (BEGIN … COMMIT). */
export function withWriter<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
  return withClient("writer", fn);
}

/** Run fn on a platform-team reader connection (no tenant filter). */
export function withReader<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
  return withClient("reader", fn);
}

/**
 * Run fn as the tenant role for one agency: BEGIN; set_config('app.agency_key',
 * $1, true); fn; COMMIT (ROLLBACK on error). RLS limits every analytics read to
 * that agency's clients. The setting is transaction-local, and an unset value on
 * a reused connection reads as '' (''::int raises), so a missing context fails closed.
 */
export async function withTenantRead<T>(agencyKey: number, fn: (q: Queryable) => Promise<T>): Promise<T> {
  if (typeof agencyKey !== "number" || !Number.isSafeInteger(agencyKey) || agencyKey <= 0) {
    throw new Error(`withTenantRead: invalid agency key ${String(agencyKey)}`);
  }
  const client = await getPool("tenant").connect();
  let destroy = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.agency_key', $1, true)", [String(agencyKey)]);
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      destroy = true;
    }
    throw err;
  } finally {
    client.release(destroy || undefined);
  }
}

/** Close all analytics pools (tests, graceful shutdown). */
export async function closeAnalyticsPools(): Promise<void> {
  const all = [...pools.values()];
  pools.clear();
  await Promise.all(all.map((p) => p.end().catch(() => {})));
}
