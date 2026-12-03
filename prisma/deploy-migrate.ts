// Railway preDeployCommand: `npx tsx prisma/deploy-migrate.ts`
// Takes a Postgres advisory lock, drops the analytics identity views, runs
// `prisma migrate deploy`, then the analytics migration runner (which recreates
// the views), and releases the lock. Any failure exits non-zero, which fails
// the deploy so the old version keeps serving.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { Client } from "pg";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { buildPoolConfig } from "../src/lib/platform/db-pool";
import {
  dropIdentityViews,
  recreateIdentityViews,
  runAnalyticsMigrations,
  type MigrationClient,
} from "../analytics-db/migrate";
import { DEPLOY_LOCK_KEY as LOCK_KEY } from "./deploy-lock";

/**
 * The migration sequence, on a connection that already holds the deploy lock.
 *
 * analytics_meta.client / analytics_meta.source are views over app tables, and
 * Postgres refuses to alter or drop a column a view depends on, so they are
 * dropped before Prisma runs (analytics store design §3). The analytics runner
 * recreates them from analytics-db/views/*.sql after the analytics migrations.
 * If Prisma or the analytics migrations fail, the views are put back (one
 * transaction, best effort) before the error propagates, so the version still
 * serving keeps working.
 */
export async function deployMigrate(
  client: MigrationClient,
  prismaDeploy: () => Promise<void>,
  opts: { log?: (msg: string) => void } = {},
): Promise<void> {
  const log = opts.log ?? ((msg: string) => console.log(`[deploy-migrate] ${msg}`));

  log("dropping analytics identity views");
  await dropIdentityViews(client);

  log("prisma migrate deploy");
  try {
    await prismaDeploy();
  } catch (err) {
    log("prisma migrate deploy failed; restoring analytics identity views");
    await recreateIdentityViews(client).catch((viewErr) =>
      console.error("[deploy-migrate] could not restore identity views:", viewErr instanceof Error ? viewErr.message : viewErr),
    );
    throw err;
  }

  // Needs the analytics roles (analytics-db/bootstrap-roles.sql, run once per
  // environment by a superuser).
  log("analytics migrations");
  try {
    await runAnalyticsMigrations(client);
  } catch (err) {
    // A failed analytics migration (or checksum check, or view recreate) must
    // not leave the identity views dropped while the old version keeps serving:
    // every load and fetch_run write reads them (Phase C review I-2).
    log("analytics migrations failed; restoring analytics identity views");
    await recreateIdentityViews(client).catch((viewErr) =>
      console.error("[deploy-migrate] could not restore identity views:", viewErr instanceof Error ? viewErr.message : viewErr),
    );
    throw err;
  }
  log("done");
}

async function main() {
  await import("dotenv/config");
  // Migrations run as platform_<env>_migrate when MIGRATE_DATABASE_URL is set
  // (docs/runbooks/db-roles-and-network.md); unset = DATABASE_URL as before.
  const url = process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL;
  assertPlatformDatabase(url);
  const env = { ...process.env, DATABASE_URL: url };

  // Same TLS policy as the app (PGSSLROOTCERT → verify-full).
  const client = new Client(buildPoolConfig(env));
  await client.connect();
  let locked = false;
  try {
    console.log("[deploy-migrate] waiting for advisory lock");
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    locked = true;

    await deployMigrate(client, async () => {
      const prismaBin = path.join(process.cwd(), "node_modules", "prisma", "build", "index.js");
      const res = spawnSync(process.execPath, [prismaBin, "migrate", "deploy"], { stdio: "inherit", env });
      if (res.status !== 0) {
        throw new Error(`prisma migrate deploy failed (exit ${res.status ?? res.signal})`);
      }
    });
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  main().catch((err) => {
    console.error("[deploy-migrate] FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
