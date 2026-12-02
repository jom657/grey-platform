// Railway preDeployCommand: `npx tsx prisma/deploy-migrate.ts`
// Takes a Postgres advisory lock, runs `prisma migrate deploy`, then the
// analytics migration runner, and releases the lock. Any failure exits
// non-zero, which fails the deploy so the old version keeps serving.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { Client } from "pg";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { buildPoolConfig } from "../src/lib/platform/db-pool";
import { runAnalyticsMigrations } from "../analytics-db/migrate";
import { DEPLOY_LOCK_KEY as LOCK_KEY } from "./deploy-lock";

async function main() {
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

    console.log("[deploy-migrate] prisma migrate deploy");
    const prismaBin = path.join(process.cwd(), "node_modules", "prisma", "build", "index.js");
    const res = spawnSync(process.execPath, [prismaBin, "migrate", "deploy"], {
      stdio: "inherit",
      env,
    });
    if (res.status !== 0) {
      throw new Error(`prisma migrate deploy failed (exit ${res.status ?? res.signal})`);
    }

    // Same connection, still holding the lock. Needs the analytics roles
    // (analytics-db/bootstrap-roles.sql, run once per environment by a superuser).
    console.log("[deploy-migrate] analytics migrations");
    await runAnalyticsMigrations(client);
    console.log("[deploy-migrate] done");
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error("[deploy-migrate] FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
