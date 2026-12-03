// Analytics migration runner (analytics store design §2; operations design §4).
//
// Forward-only plain SQL files in analytics-db/migrations/ named NNNN_name.sql,
// applied in order, each in its own transaction, recorded with a checksum in
// analytics_meta.migrations. Applied files must not change.
//
// Normally runs from prisma/deploy-migrate.ts after `prisma migrate deploy`,
// inside the deploy advisory lock. Standalone (same lock):
//   npx tsx analytics-db/migrate.ts      (MIGRATE_DATABASE_URL, else DATABASE_URL)
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type MigrationClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

export type MigrationFile = { version: string; name: string; id: string; sql: string; checksum: string };

const DEFAULT_DIR = path.join(__dirname, "migrations");
export const IDENTITY_VIEWS_DIR = path.join(__dirname, "views");
const FILE_RE = /^(\d{4})_([a-z0-9_]+)\.sql$/;
const VIEW_FILE_RE = /^([a-z][a-z0-9_]*)\.sql$/;

// Identity views over app tables (analytics_meta.client, analytics_meta.source;
// design §3). Postgres refuses to alter a column a view depends on, so
// prisma/deploy-migrate.ts drops them before `prisma migrate deploy` and the
// runner recreates them from analytics-db/views/*.sql after the analytics
// migrations. Each file creates the view named after it in analytics_meta.
// Analytics migrations must not depend on these views.
export function listIdentityViewFiles(dir: string = IDENTITY_VIEWS_DIR): { view: string; sql: string }[] {
  return readdirSync(dir)
    .sort()
    .flatMap((entry) => {
      const m = VIEW_FILE_RE.exec(entry);
      return m ? [{ view: `analytics_meta.${m[1]}`, sql: readFileSync(path.join(dir, entry), "utf8") }] : [];
    });
}

/** Drops the identity views if they exist (autocommit; the schema may not exist yet). */
export async function dropIdentityViews(client: MigrationClient, dir: string = IDENTITY_VIEWS_DIR): Promise<void> {
  const views = listIdentityViewFiles(dir).map((f) => f.view);
  if (views.length) await client.query(`DROP VIEW IF EXISTS ${views.join(", ")}`);
}

/** Drops and recreates the identity views in one transaction, so readers never see them missing. */
export async function recreateIdentityViews(client: MigrationClient, dir: string = IDENTITY_VIEWS_DIR): Promise<void> {
  const files = listIdentityViewFiles(dir);
  if (!files.length) return;
  await client.query("BEGIN");
  try {
    await client.query(`DROP VIEW IF EXISTS ${files.map((f) => f.view).join(", ")}`);
    for (const f of files) await client.query(f.sql);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw new Error(`analytics identity views failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
const MIN_SERVER_VERSION = 150000; // security_invoker views (design §7)

/** sha256 of the file with line endings normalised and any BOM removed, so a Windows checkout matches. */
export function checksum(sql: string): string {
  return createHash("sha256").update(sql.replace(/^﻿/, "").replace(/\r\n/g, "\n")).digest("hex");
}

export function listMigrationFiles(dir: string = DEFAULT_DIR): MigrationFile[] {
  const files: MigrationFile[] = [];
  const seen = new Set<string>();
  for (const entry of readdirSync(dir).sort()) {
    const m = FILE_RE.exec(entry);
    if (!m) continue;
    const [, version, name] = m;
    if (seen.has(version)) throw new Error(`analytics migrations: duplicate version ${version} (${entry})`);
    seen.add(version);
    const sql = readFileSync(path.join(dir, entry), "utf8");
    files.push({ version, name, id: `${version}_${name}`, sql, checksum: checksum(sql) });
  }
  return files;
}

export async function runAnalyticsMigrations(
  client: MigrationClient,
  opts: { dir?: string; viewsDir?: string; log?: (msg: string) => void } = {},
): Promise<{ applied: string[]; skipped: string[] }> {
  const log = opts.log ?? ((msg: string) => console.log(`[analytics-migrate] ${msg}`));

  const { rows } = await client.query(
    "SELECT current_database() AS db, current_setting('server_version_num')::int AS version_num",
  );
  const db = String(rows[0]?.db ?? "");
  const versionNum = Number(rows[0]?.version_num ?? 0);
  if (!db.startsWith("platform_")) {
    throw new Error(`analytics migrations refuse database "${db}": only platform_* databases`);
  }
  if (!(versionNum >= MIN_SERVER_VERSION)) {
    throw new Error(`analytics migrations need PostgreSQL 15 or later (server_version_num ${versionNum})`);
  }

  const files = listMigrationFiles(opts.dir);

  await client.query("CREATE SCHEMA IF NOT EXISTS analytics_meta");
  await client.query(`CREATE TABLE IF NOT EXISTS analytics_meta.migrations (
    version    text PRIMARY KEY,
    name       text NOT NULL,
    checksum   text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const applied = (
    await client.query("SELECT version, name, checksum FROM analytics_meta.migrations ORDER BY version")
  ).rows as { version: string; name: string; checksum: string }[];

  // Verify everything already applied before touching anything new.
  const byVersion = new Map(files.map((f) => [f.version, f]));
  for (const row of applied) {
    const file = byVersion.get(row.version);
    if (!file) throw new Error(`analytics migration ${row.version}_${row.name} is applied but its file is missing`);
    if (file.checksum !== row.checksum) {
      throw new Error(`analytics migration ${file.id} changed after it was applied (checksum mismatch); add a new file instead`);
    }
  }

  const done = new Set(applied.map((r) => r.version));
  const result = { applied: [] as string[], skipped: [] as string[] };
  for (const file of files) {
    if (done.has(file.version)) {
      result.skipped.push(file.id);
      continue;
    }
    log(`applying ${file.id}`);
    await client.query("BEGIN");
    try {
      await client.query(file.sql);
      await client.query("INSERT INTO analytics_meta.migrations (version, name, checksum) VALUES ($1, $2, $3)", [
        file.version,
        file.name,
        file.checksum,
      ]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw new Error(`analytics migration ${file.id} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    result.applied.push(file.id);
  }
  // Identity views need 0001 (schema, roles). Recreated on every run, so they
  // come back after deploy-migrate drops them and pick up any view file change.
  if (done.has("0001") || result.applied.some((id) => id.startsWith("0001_"))) {
    await recreateIdentityViews(client, opts.viewsDir);
    log("identity views recreated");
  }
  log(`${result.applied.length} applied, ${result.skipped.length} already applied`);
  return result;
}

async function main() {
  await import("dotenv/config");
  const { Client } = await import("pg");
  const { assertPlatformDatabase } = await import("../src/lib/platform/db-guard");
  const { buildPoolConfig } = await import("../src/lib/platform/db-pool");
  const { DEPLOY_LOCK_KEY } = await import("../prisma/deploy-lock");

  const url = process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL;
  assertPlatformDatabase(url);
  const client = new Client(buildPoolConfig({ ...process.env, DATABASE_URL: url }));
  await client.connect();
  let locked = false;
  try {
    await client.query("SELECT pg_advisory_lock($1)", [DEPLOY_LOCK_KEY]);
    locked = true;
    await runAnalyticsMigrations(client);
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock($1)", [DEPLOY_LOCK_KEY]).catch(() => {});
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  main().catch((err) => {
    console.error("[analytics-migrate] FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
