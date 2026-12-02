// Analytics roles, grants and Prisma isolation against a real platform_* database.
// Run with `npm run test:analytics-roles`.
//
// Needs:
//   ANALYTICS_TEST_DATABASE_URL  the migration role (owner of the analytics schemas)
//   ANALYTICS_WRITER_URL, ANALYTICS_READER_URL, ANALYTICS_TENANT_URL  the login roles
// and, for the role suites, analytics-db/bootstrap-roles.sql run by a superuser and
// analytics-db/migrations applied (analytics-db/README.md). Until then the role suites
// SKIP with a message; in CI (CI=true) a missing bootstrap fails instead of skipping.
//
// Fixture objects are named with a random tag and dropped afterwards.
import { execFileSync, spawnSync } from "child_process";
import { randomBytes } from "crypto";
import path from "path";
import { Client } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

jest.setTimeout(180_000); // the platform database may be remote

const ADMIN_URL = process.env.ANALYTICS_TEST_DATABASE_URL;
const LOGIN_VARS = ["ANALYTICS_WRITER_URL", "ANALYTICS_READER_URL", "ANALYTICS_TENANT_URL"] as const;
const GROUPS = ["analytics_writer", "analytics_reader", "analytics_tenant", "analytics_backup"];

if (ADMIN_URL) assertPlatformDatabase(ADMIN_URL);
for (const v of LOGIN_VARS) if (process.env[v]) assertPlatformDatabase(process.env[v]);

/** Synchronous probe (jest decides skip/run while collecting): are the roles there and 0001 applied? */
function probe(): { groups: number; applied: boolean } | null {
  if (!ADMIN_URL) return null;
  const script = `
    const { Client } = require("pg");
    (async () => {
      const c = new Client({ connectionString: process.env.ANALYTICS_TEST_DATABASE_URL });
      await c.connect();
      const g = await c.query("SELECT count(*)::int AS n FROM pg_roles WHERE rolname = ANY($1)", [${JSON.stringify(GROUPS)}]);
      const t = await c.query("SELECT to_regclass('analytics_meta.migrations') IS NOT NULL AS t");
      let applied = false;
      if (t.rows[0].t) {
        const a = await c.query("SELECT 1 FROM analytics_meta.migrations WHERE version = '0001'");
        applied = a.rowCount === 1;
      }
      await c.end();
      process.stdout.write(JSON.stringify({ groups: g.rows[0].n, applied }));
    })().catch((e) => { process.stderr.write(String(e && e.message)); process.exit(1); });
  `;
  const out = execFileSync(process.execPath, ["-e", script], { encoding: "utf8", env: process.env, cwd: process.cwd() });
  return JSON.parse(out);
}

const state = probe();
const missingLogins = LOGIN_VARS.filter((v) => !process.env[v]);
let skipReason = "";
if (!state) skipReason = "ANALYTICS_TEST_DATABASE_URL is not set";
else if (state.groups < GROUPS.length)
  skipReason =
    "the analytics group roles don't exist yet: a superuser must run analytics-db/bootstrap-roles.sql (analytics-db/README.md)";
else if (!state.applied) skipReason = "analytics migration 0001 is not applied: run `npx tsx analytics-db/migrate.ts`";
else if (missingLogins.length) skipReason = `login URLs not set: ${missingLogins.join(", ")}`;

if (skipReason && process.env.CI === "true" && ADMIN_URL) {
  throw new Error(`analytics role tests must run in CI, but ${skipReason}`);
}
if (skipReason) {
  console.warn(`[analytics roles] SKIPPED role suites: ${skipReason}`);
}
const runRoles = skipReason ? describe.skip : describe;
const runPrisma = ADMIN_URL ? describe : describe.skip;

async function adminClient(): Promise<Client> {
  const c = new Client({ connectionString: ADMIN_URL });
  await c.connect();
  return c;
}

runRoles("analytics roles and grants", () => {
  const tag = `c1_${randomBytes(3).toString("hex")}`;
  const parent = `analytics_fact.${tag}_day`;
  const partition = `analytics_fact.${tag}_day_2030_01`;
  const view = `analytics_api.${tag}_v`;
  const metaTable = `analytics_meta.${tag}_status`;
  let admin: Client;
  // Loaded after env is in place (the module reads the URLs lazily anyway).
  let db: typeof import("@/lib/analytics-store/db");

  beforeAll(async () => {
    admin = await adminClient();
    db = await import("@/lib/analytics-store/db");
    // Mirrors what later analytics migrations do: grants on the parent only,
    // RLS for the tenant, a security_invoker view in analytics_api.
    await admin.query(`
      CREATE TABLE ${parent} (client_key int NOT NULL, day date NOT NULL, v int NOT NULL DEFAULT 0)
        PARTITION BY RANGE (day);
      CREATE TABLE ${partition} PARTITION OF ${parent} FOR VALUES FROM ('2030-01-01') TO ('2030-02-01');
      ALTER TABLE ${parent} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY tenant_read ON ${parent} FOR SELECT TO analytics_tenant
        USING (client_key = current_setting('app.agency_key')::int);
      CREATE POLICY team_read ON ${parent} FOR SELECT TO analytics_reader, analytics_backup USING (true);
      CREATE POLICY writer_all ON ${parent} FOR ALL TO analytics_writer USING (true) WITH CHECK (true);
      GRANT SELECT ON ${parent} TO analytics_tenant, analytics_reader;
      GRANT SELECT, INSERT, DELETE ON ${parent} TO analytics_writer;
      INSERT INTO ${parent} VALUES (1, '2030-01-05', 10), (2, '2030-01-05', 20);
      CREATE VIEW ${view} WITH (security_invoker = true) AS SELECT client_key, day, v FROM ${parent};
      GRANT SELECT ON ${view} TO analytics_tenant, analytics_reader;
      CREATE TABLE ${metaTable} (x int);
    `);
  });

  afterAll(async () => {
    await admin
      ?.query(`DROP VIEW IF EXISTS ${view}; DROP TABLE IF EXISTS ${parent}; DROP TABLE IF EXISTS ${metaTable};`)
      .catch((e) => console.error("[analytics roles] cleanup failed", e));
    await admin?.end().catch(() => {});
    await db?.closeAnalyticsPools();
  });

  it("group roles are NOLOGIN; login members hold no dangerous attributes", async () => {
    const groups = await admin.query(
      "SELECT rolname, rolcanlogin FROM pg_roles WHERE rolname = ANY($1) ORDER BY rolname",
      [GROUPS],
    );
    expect(groups.rows).toHaveLength(4);
    expect(groups.rows.every((r) => r.rolcanlogin === false)).toBe(true);

    const members = await admin.query(
      `SELECT g.rolname AS grp, r.rolname, r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolbypassrls
         FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles r ON r.oid = m.member
        WHERE g.rolname = ANY($1) AND r.rolcanlogin`,
      [GROUPS],
    );
    for (const m of members.rows) {
      expect([m.rolname, m.rolsuper, m.rolcreaterole, m.rolcreatedb]).toEqual([m.rolname, false, false, false]);
      // BYPASSRLS isn't inherited, so only the backup login carries it, directly.
      expect([m.rolname, m.rolbypassrls]).toEqual([m.rolname, m.grp === "analytics_backup"]);
    }
    expect(members.rows.some((m) => m.grp === "analytics_backup" && m.rolbypassrls)).toBe(true);
  });

  it("the writer can't read analytics_api", async () => {
    await expect(db.withWriter((q) => q.query(`SELECT * FROM ${view}`))).rejects.toThrow(/permission denied/);
  });

  it("the writer writes through the parent (positive control)", async () => {
    await db.withWriter(async (q) => {
      await q.query(`INSERT INTO ${parent} VALUES (3, '2030-01-06', 30)`);
      await q.query(`DELETE FROM ${parent} WHERE client_key = 3`);
    });
  });

  it("the tenant role can't select a partition directly", async () => {
    await expect(db.withTenantRead(1, (q) => q.query(`SELECT * FROM ${partition}`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("the tenant sees only its own rows through a security_invoker view (RLS as the caller)", async () => {
    const rows = await db.withTenantRead(1, async (q) => (await q.query(`SELECT client_key, v FROM ${view}`)).rows);
    expect(rows).toEqual([{ client_key: 1, v: 10 }]);
  });

  it("the team reader sees every row", async () => {
    const rows = await db.withReader(async (q) => (await q.query(`SELECT client_key FROM ${view} ORDER BY 1`)).rows);
    expect(rows.map((r) => r.client_key)).toEqual([1, 2]);
  });

  it("the tenant has USAGE on analytics_meta but no SELECT on anything in it", async () => {
    const priv = await admin.query(
      `SELECT has_schema_privilege('analytics_tenant', 'analytics_meta', 'USAGE') AS usage,
              has_table_privilege('analytics_tenant', 'analytics_meta.migrations', 'SELECT') AS ledger,
              has_table_privilege('analytics_tenant', $1, 'SELECT') AS fixture`,
      [metaTable],
    );
    expect(priv.rows[0]).toEqual({ usage: true, ledger: false, fixture: false });
    await expect(db.withTenantRead(1, (q) => q.query(`SELECT * FROM ${metaTable}`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("a tenant connection without context fails closed", async () => {
    const raw = new Client({ connectionString: process.env.ANALYTICS_TENANT_URL });
    await raw.connect();
    try {
      await expect(raw.query(`SELECT * FROM ${view}`)).rejects.toThrow(/app\.agency_key|invalid input syntax/);
    } finally {
      await raw.end();
    }
  });

  it("new partitions get no grants except read for the backup role", async () => {
    const res = await admin.query(
      `SELECT has_table_privilege('analytics_tenant', $1, 'SELECT') AS tenant,
              has_table_privilege('analytics_reader', $1, 'SELECT') AS reader,
              has_table_privilege('analytics_writer', $1, 'INSERT') AS writer,
              has_table_privilege('analytics_backup', $1, 'SELECT') AS backup,
              has_table_privilege('analytics_backup', $1, 'INSERT') AS backup_write`,
      [partition],
    );
    expect(res.rows[0]).toEqual({ tenant: false, reader: false, writer: false, backup: true, backup_write: false });
  });

  it("nothing in the analytics schemas is granted to PUBLIC", async () => {
    const res = await admin.query(
      `SELECT nspname FROM pg_namespace
        WHERE nspname LIKE 'analytics\\_%' AND has_schema_privilege('public', oid, 'USAGE')`,
    );
    expect(res.rows).toEqual([]);
  });
});

runPrisma("Prisma ignores the analytics schemas", () => {
  const schema = `analytics_c1probe_${randomBytes(3).toString("hex")}`;
  let admin: Client;

  beforeAll(async () => {
    admin = await adminClient();
    await admin.query(`
      CREATE SCHEMA ${schema};
      CREATE TABLE ${schema}.probe_day (client_key int NOT NULL, day date NOT NULL) PARTITION BY RANGE (day);
      CREATE TABLE ${schema}.probe_day_2030_01 PARTITION OF ${schema}.probe_day
        FOR VALUES FROM ('2030-01-01') TO ('2030-02-01');
      CREATE VIEW ${schema}.probe_v AS SELECT * FROM ${schema}.probe_day;
    `);
  });

  afterAll(async () => {
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await admin?.end().catch(() => {});
  });

  it("prisma migrate diff (database → schema.prisma) reports no analytics_* objects", () => {
    const prismaBin = path.join(process.cwd(), "node_modules", "prisma", "build", "index.js");
    const res = spawnSync(
      process.execPath,
      [prismaBin, "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--script"],
      { encoding: "utf8", env: { ...process.env, DATABASE_URL: ADMIN_URL }, cwd: process.cwd() },
    );
    expect(res.stderr).not.toMatch(/Error/);
    expect(res.status).toBe(0);
    expect(res.stdout).not.toMatch(/analytics_/);
  });
});
