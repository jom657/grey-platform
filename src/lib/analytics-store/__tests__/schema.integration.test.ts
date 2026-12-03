// Analytics store schema (Task C2) against a real platform_* database:
// identity views, partitions, RLS through analytics_api, the ClientDataSourceId
// immutability trigger, deploy-migrate around a Prisma migration, and pg_dump as
// the backup role. Run with `npm run test:analytics-schema`.
//
// Needs:
//   ANALYTICS_TEST_DATABASE_URL  the migration role (owner of the analytics schemas)
//   ANALYTICS_WRITER_URL, ANALYTICS_READER_URL, ANALYTICS_TENANT_URL  login roles
//   ANALYTICS_BACKUP_URL + pg_dump (or PG_DUMP_BIN)  for the backup test
// The trigger suite needs only the first (and the Prisma migrations applied).
// The analytics suites need analytics-db/bootstrap-roles.sql run by a superuser
// and analytics-db/migrations applied; until then they SKIP with a message.
// In CI (CI=true) anything missing fails instead of skipping.
//
// Fixtures are prefixed C2_ and removed afterwards; the deploy-migrate test runs
// in a transaction that is rolled back.
import { execFileSync, spawnSync } from "child_process";
import { randomBytes } from "crypto";
import { Client } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";
import type { MigrationClient } from "../../../../analytics-db/migrate";

jest.setTimeout(240_000); // the platform database may be remote

const ADMIN_URL = process.env.ANALYTICS_TEST_DATABASE_URL;
const LOGIN_VARS = ["ANALYTICS_WRITER_URL", "ANALYTICS_READER_URL", "ANALYTICS_TENANT_URL"] as const;
const BACKUP_URL = process.env.ANALYTICS_BACKUP_URL;
const PG_DUMP = process.env.PG_DUMP_BIN || "pg_dump";
const GROUPS = ["analytics_writer", "analytics_reader", "analytics_tenant", "analytics_backup"];
const LAST_MIGRATION = "0008";
const IN_CI = process.env.CI === "true";

if (ADMIN_URL) assertPlatformDatabase(ADMIN_URL);
for (const v of LOGIN_VARS) if (process.env[v]) assertPlatformDatabase(process.env[v]);
if (BACKUP_URL) assertPlatformDatabase(BACKUP_URL);

/** Synchronous probe (jest decides skip/run while collecting). */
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
        const a = await c.query("SELECT 1 FROM analytics_meta.migrations WHERE version = '${LAST_MIGRATION}'");
        applied = a.rowCount === 1;
      }
      await c.end();
      process.stdout.write(JSON.stringify({ groups: g.rows[0].n, applied }));
    })().catch((e) => { process.stderr.write(String(e && e.message)); process.exit(1); });
  `;
  const out = execFileSync(process.execPath, ["-e", script], { encoding: "utf8", env: process.env, cwd: process.cwd() });
  return JSON.parse(out);
}

function hasPgDump(): boolean {
  const r = spawnSync(PG_DUMP, ["--version"], { encoding: "utf8" });
  return !r.error && r.status === 0;
}

const state = probe();
const missingLogins = LOGIN_VARS.filter((v) => !process.env[v]);
let skipReason = "";
if (!state) skipReason = "ANALYTICS_TEST_DATABASE_URL is not set";
else if (state.groups < GROUPS.length)
  skipReason =
    "the analytics group roles don't exist yet: a superuser must run analytics-db/bootstrap-roles.sql (analytics-db/README.md)";
else if (!state.applied)
  skipReason = `analytics migrations through ${LAST_MIGRATION} are not applied: run \`npx tsx analytics-db/migrate.ts\``;
else if (missingLogins.length) skipReason = `login URLs not set: ${missingLogins.join(", ")}`;

let dumpSkip = "";
if (!BACKUP_URL) dumpSkip = "ANALYTICS_BACKUP_URL is not set";
else if (!hasPgDump()) dumpSkip = `${PG_DUMP} is not installed`;

if (IN_CI && ADMIN_URL && skipReason) throw new Error(`analytics schema tests must run in CI, but ${skipReason}`);
if (IN_CI && ADMIN_URL && dumpSkip) throw new Error(`the pg_dump test must run in CI, but ${dumpSkip}`);
if (!ADMIN_URL) console.warn("[analytics schema] SKIPPED all suites: ANALYTICS_TEST_DATABASE_URL is not set");
else if (skipReason) console.warn(`[analytics schema] SKIPPED analytics suites: ${skipReason}`);
if (ADMIN_URL && !skipReason && dumpSkip) console.warn(`[analytics schema] SKIPPED pg_dump test: ${dumpSkip}`);

const runTrigger = ADMIN_URL ? describe : describe.skip;
const runSchema = skipReason ? describe.skip : describe;
const itDump = dumpSkip ? it.skip : it;

async function adminClient(): Promise<Client> {
  const c = new Client({ connectionString: ADMIN_URL });
  await c.connect();
  return c;
}

const code = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code ?? "other");
const RESTRICT = "23001";

/** Agencies, clients, one GSC data source and one id per client. */
async function createIdentityFixtures(admin: Client, tag: string) {
  const id = (s: string) => `${tag}_${s}`;
  const agencies = { A: id("agencyA"), B: id("agencyB") };
  const clients = { A1: id("clientA1"), A2: id("clientA2"), B1: id("clientB1") };
  for (const a of Object.values(agencies)) {
    await admin.query(`INSERT INTO "Agency" (id, name, "brandName", "updatedAt") VALUES ($1, $1, $1, now())`, [a]);
  }
  const owner: Record<string, string> = { A1: agencies.A, A2: agencies.A, B1: agencies.B };
  for (const [k, c] of Object.entries(clients)) {
    await admin.query(
      `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now())`,
      [c, owner[k]],
    );
    await admin.query(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, 'GOOGLE_GSC', now())`,
      [id(`ds${k}`), c],
    );
    await admin.query(
      `INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", "updatedAt")
       VALUES ($1, $2, 'GOOGLE_GSC', $3, now())`,
      [id(`src${k}`), id(`ds${k}`), `sc-domain:${tag.toLowerCase()}-${k.toLowerCase()}.example`],
    );
  }
  return { id, agencies, clients };
}

/** Client deletion cascades through ClientDataSource to ClientDataSourceId (the trigger allows it). */
async function dropIdentityFixtures(admin: Client, tag: string) {
  await admin.query(`DELETE FROM "ClientAccount" WHERE id LIKE $1`, [`${tag}\\_%`]);
  await admin.query(`DELETE FROM "Agency" WHERE id LIKE $1`, [`${tag}\\_%`]);
}

// ---------------------------------------------------------------------------
// Main database: ClientDataSourceId is an immutable identity (design §3).
// ---------------------------------------------------------------------------
runTrigger("ClientDataSourceId is never deleted or moved to another client", () => {
  const tag = `C2_${randomBytes(3).toString("hex")}`;
  let admin: Client;
  let fx: Awaited<ReturnType<typeof createIdentityFixtures>>;

  beforeAll(async () => {
    admin = await adminClient();
    fx = await createIdentityFixtures(admin, tag);
  });

  afterAll(async () => {
    if (admin) await dropIdentityFixtures(admin, tag).catch((e) => console.error("[analytics schema] cleanup", e));
    await admin?.end().catch(() => {});
  });

  it("rejects a direct DELETE of a ClientDataSourceId", async () => {
    expect(await code(admin.query(`DELETE FROM "ClientDataSourceId" WHERE id = $1`, [fx.id("srcA1")]))).toBe(RESTRICT);
    const n = await admin.query(`SELECT 1 FROM "ClientDataSourceId" WHERE id = $1`, [fx.id("srcA1")]);
    expect(n.rowCount).toBe(1);
  });

  it("rejects moving a ClientDataSourceId to another client's data source", async () => {
    expect(
      await code(admin.query(`UPDATE "ClientDataSourceId" SET "dataSourceId" = $2 WHERE id = $1`, [fx.id("srcA1"), fx.id("dsB1")])),
    ).toBe(RESTRICT);
  });

  it("rejects moving a ClientDataSource (and so its ids) to another client", async () => {
    expect(
      await code(admin.query(`UPDATE "ClientDataSource" SET "clientAccountId" = $2 WHERE id = $1`, [fx.id("dsA1"), fx.clients.B1])),
    ).toBe(RESTRICT);
  });

  it("rejects deleting a ClientDataSource that has ids while its client exists", async () => {
    expect(await code(admin.query(`DELETE FROM "ClientDataSource" WHERE id = $1`, [fx.id("dsA1")]))).toBe(RESTRICT);
  });

  it("rejects TRUNCATE", async () => {
    await admin.query("BEGIN");
    try {
      await admin.query("SET LOCAL lock_timeout = '5s'");
      expect(await code(admin.query(`TRUNCATE "ClientDataSourceId"`))).toBe(RESTRICT);
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("allows deactivating and editing a source in place", async () => {
    await admin.query(
      `UPDATE "ClientDataSourceId" SET active = false, label = 'old', "timeZone" = 'America/New_York' WHERE id = $1`,
      [fx.id("srcA2")],
    );
    await admin.query(`UPDATE "ClientDataSourceId" SET active = true WHERE id = $1`, [fx.id("srcA2")]);
  });

  it("allows deleting a client: its data sources and ids go with it", async () => {
    const extra = `${tag}_clientGone`;
    await admin.query(
      `INSERT INTO "ClientAccount" (id, "businessName", "agencyId", "updatedAt") VALUES ($1, $1, $2, now())`,
      [extra, fx.agencies.A],
    );
    await admin.query(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, 'GOOGLE_GA', now())`,
      [`${extra}_ds`, extra],
    );
    await admin.query(
      `INSERT INTO "ClientDataSourceId" (id, "dataSourceId", service, "externalId", "updatedAt") VALUES ($1, $2, 'GOOGLE_GA', $3, now())`,
      [`${extra}_src`, `${extra}_ds`, `${tag}-ga-gone`],
    );
    await admin.query(`DELETE FROM "ClientAccount" WHERE id = $1`, [extra]);
    const left = await admin.query(`SELECT 1 FROM "ClientDataSourceId" WHERE id = $1`, [`${extra}_src`]);
    expect(left.rowCount).toBe(0);
  });

  it("allows deleting a data source with no ids", async () => {
    await admin.query(
      `INSERT INTO "ClientDataSource" (id, "clientAccountId", service, "updatedAt") VALUES ($1, $2, 'GOOGLE_ADS', now())`,
      [fx.id("dsEmpty"), fx.clients.A1],
    );
    await admin.query(`DELETE FROM "ClientDataSource" WHERE id = $1`, [fx.id("dsEmpty")]);
  });
});

// ---------------------------------------------------------------------------
// Analytics schemas: partitions, RLS through analytics_api, grants.
// ---------------------------------------------------------------------------

type Col = { column_name: string; data_type: string; is_nullable: string; column_default: string | null; is_identity: string };

function sampleValue(c: Col, tag: string, day: string): unknown {
  switch (c.data_type) {
    case "integer":
    case "bigint":
    case "smallint":
      return 1;
    case "numeric":
    case "double precision":
      return 0;
    case "date":
      return day;
    case "timestamp with time zone":
      return new Date();
    case "boolean":
      return false;
    case "bytea":
      return randomBytes(16);
    case "ARRAY":
      return [];
    case "jsonb":
      return {};
    default:
      return `${tag}_${c.column_name}`;
  }
}

// Fact columns that reference a dictionary whose id column has a different name.
const DIM_FOR: Record<string, string> = {
  "analytics_fact.ads_campaign_day.campaign_id": "analytics_dim.ads_campaign",
  "analytics_fact.fb_campaign_day.campaign_id": "analytics_dim.fb_campaign",
};

runSchema("analytics store schema", () => {
  const tag = `C2_${randomBytes(3).toString("hex")}`;
  let admin: Client;
  let db: typeof import("@/lib/analytics-store/db");
  let fx: Awaited<ReturnType<typeof createIdentityFixtures>>;
  const keys = { agency: {} as Record<"A" | "B", number>, client: {} as Record<string, number>, source: {} as Record<string, number> };
  let day = "";
  let fixtureText = "";
  const apiViews: string[] = [];

  const columns = async (table: string): Promise<Col[]> => {
    const [schema, name] = table.split(".");
    return (
      await admin.query(
        `SELECT column_name, data_type, is_nullable, column_default, is_identity
           FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
        [schema, name],
      )
    ).rows;
  };

  async function insertRow(table: string, overrides: Record<string, unknown>): Promise<Record<string, unknown>> {
    const names: string[] = [];
    const values: unknown[] = [];
    for (const c of await columns(table)) {
      if (c.is_identity === "YES") continue;
      if (c.column_name in overrides) {
        names.push(c.column_name);
        values.push(overrides[c.column_name]);
      } else if (c.is_nullable === "NO" && c.column_default == null) {
        names.push(c.column_name);
        values.push(sampleValue(c, tag, day));
      }
    }
    const ph = values.map((_, i) => `$${i + 1}`).join(", ");
    return db.withWriter(async (q) => (await q.query(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${ph}) RETURNING *`, values)).rows[0]);
  }

  const parents = async (schemas: string[]) =>
    (
      await admin.query(
        `SELECT n.nspname || '.' || c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = ANY($1) AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY 1`,
        [schemas],
      )
    ).rows.map((r) => r.t as string);

  beforeAll(async () => {
    admin = await adminClient();
    db = await import("@/lib/analytics-store/db");
    fx = await createIdentityFixtures(admin, tag);
    const k = await admin.query(
      `SELECT a.id AS agency, a."analyticsKey" AS ak, c.id AS client, c."analyticsKey" AS ck, i."analyticsKey" AS sk
         FROM "ClientDataSourceId" i JOIN "ClientDataSource" d ON d.id = i."dataSourceId"
         JOIN "ClientAccount" c ON c.id = d."clientAccountId" JOIN "Agency" a ON a.id = c."agencyId"
        WHERE c.id LIKE $1`,
      [`${tag}\\_%`],
    );
    for (const r of k.rows) {
      const ck = (Object.entries(fx.clients).find(([, v]) => v === r.client) as [string, string])[0];
      keys.client[ck] = r.ck;
      keys.source[ck] = r.sk;
      keys.agency[r.agency === fx.agencies.A ? "A" : "B"] = r.ak;
    }
    day = (await admin.query(`SELECT date_trunc('month', now() AT TIME ZONE 'UTC')::date::text AS d`)).rows[0].d;
    await db.withWriter((q) => q.query("SELECT analytics_meta.ensure_partitions()"));
    const metricId = (await admin.query(`SELECT metric_id FROM analytics_meta.metric WHERE kind = 'GOOGLE_GBP' ORDER BY 1 LIMIT 1`)).rows[0]
      .metric_id;

    // One coherent row per client in every dim, fact and agg table.
    const dims = await parents(["analytics_dim"]);
    const dimIds: Record<string, Record<string, unknown>> = {}; // `${client}:${dim}` -> identity column values
    const idColumn: Record<string, string> = {};
    for (const t of dims) idColumn[t] = (await columns(t)).find((c) => c.is_identity === "YES")!.column_name;
    for (const ck of Object.keys(fx.clients)) {
      for (const t of dims) {
        const row = await insertRow(t, { client_key: keys.client[ck], source_id: keys.source[ck] });
        dimIds[`${ck}:${t}`] = row;
      }
    }
    fixtureText = `${tag}_query_text`;
    for (const ck of Object.keys(fx.clients)) {
      for (const t of await parents(["analytics_fact", "analytics_agg"])) {
        const overrides: Record<string, unknown> = {
          client_key: keys.client[ck],
          source_id: keys.source[ck],
          day,
          month: day,
          metric_id: metricId,
        };
        for (const c of await columns(t)) {
          const dim = DIM_FOR[`${t}.${c.column_name}`] ?? dims.find((d) => idColumn[d] === c.column_name);
          if (dim && c.column_name.endsWith("_id") && c.column_name !== "metric_id") {
            overrides[c.column_name] = dimIds[`${ck}:${dim}`][idColumn[dim]];
          }
        }
        await insertRow(t, overrides);
      }
    }
    apiViews.push(
      ...(
        await admin.query(
          `SELECT 'analytics_api.' || table_name AS v FROM information_schema.columns
            WHERE table_schema = 'analytics_api' AND column_name = 'client_key' ORDER BY 1`,
        )
      ).rows.map((r) => r.v as string),
    );
  });

  afterAll(async () => {
    const all = Object.values(keys.client);
    if (db && all.length) {
      await db
        .withWriter(async (q) => {
          for (const t of await parents(["analytics_dim", "analytics_fact", "analytics_agg"])) {
            await q.query(`DELETE FROM ${t} WHERE client_key = ANY($1)`, [all]);
          }
        })
        .catch((e) => console.error("[analytics schema] cleanup failed", e));
    }
    if (admin) await dropIdentityFixtures(admin, tag).catch((e) => console.error("[analytics schema] cleanup", e));
    await admin?.end().catch(() => {});
    await db?.closeAnalyticsPools();
  });

  // -- partitions --------------------------------------------------------------

  it("ensure_partitions() creates the current month plus 3 ahead, idempotently, with the leaf settings", async () => {
    const first = await db.withWriter(async (q) => (await q.query("SELECT analytics_meta.ensure_partitions() AS n")).rows[0].n);
    const second = await db.withWriter(async (q) => (await q.query("SELECT analytics_meta.ensure_partitions() AS n")).rows[0].n);
    expect(first).toBe(0); // beforeAll already ran it
    expect(second).toBe(0);

    const months = (
      await admin.query(
        `SELECT to_char(date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => g), 'YYYYMM') AS m
           FROM generate_series(0, 3) g`,
      )
    ).rows.map((r) => r.m as string);
    const facts = await parents(["analytics_fact"]);
    expect(facts.length).toBeGreaterThanOrEqual(14);
    const leaves = await admin.query(
      `SELECT c.relname, c.reloptions
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'analytics_fact' AND c.relispartition AND c.relkind = 'r'`,
    );
    const byName = new Map(leaves.rows.map((r) => [r.relname as string, (r.reloptions ?? []) as string[]]));
    for (const parent of facts) {
      for (const m of months) {
        const opts = byName.get(`${parent.split(".")[1]}_p${m}`);
        expect([parent, m, opts !== undefined]).toEqual([parent, m, true]);
        expect(opts).toEqual(expect.arrayContaining(["fillfactor=100", "autovacuum_vacuum_insert_scale_factor=0.02"]));
      }
    }
  });

  it("there is no DEFAULT partition, and an insert outside the existing months fails", async () => {
    const defaults = await admin.query(
      `SELECT c.relname FROM pg_partitioned_table pt JOIN pg_class c ON c.oid = pt.partrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname LIKE 'analytics\\_%' AND pt.partdefid <> 0`,
    );
    expect(defaults.rows).toEqual([]);
    await expect(
      db.withWriter((q) =>
        q.query(`INSERT INTO analytics_fact.gbp_metric_day (client_key, source_id, day, metric_id) VALUES ($1, $2, '2099-01-01', 1)`, [
          keys.client.A1,
          keys.source.A1,
        ]),
      ),
    ).rejects.toThrow(/no partition of relation/);
  });

  it("ensure_partitions() refuses p_from more than 24 months back and is executable by the writer only", async () => {
    await expect(
      db.withWriter((q) => q.query("SELECT analytics_meta.ensure_partitions((now() - interval '30 months')::date)")),
    ).rejects.toThrow(/24 months/);
    const p = await admin.query(
      `SELECT has_function_privilege('analytics_writer', 'analytics_meta.ensure_partitions(date)', 'EXECUTE') AS w,
              has_function_privilege('analytics_reader', 'analytics_meta.ensure_partitions(date)', 'EXECUTE') AS r,
              has_function_privilege('analytics_tenant', 'analytics_meta.ensure_partitions(date)', 'EXECUTE') AS t,
              has_function_privilege('public', 'analytics_meta.ensure_partitions(date)', 'EXECUTE') AS pub`,
    );
    expect(p.rows[0]).toEqual({ w: true, r: false, t: false, pub: false });
  });

  it("partitions are readable by the backup role only; everyone else goes through the parent", async () => {
    const res = await admin.query(
      `SELECT c.oid::regclass::text AS leaf,
              has_table_privilege('analytics_backup', c.oid, 'SELECT') AS backup,
              has_table_privilege('analytics_writer', c.oid, 'INSERT') AS writer,
              has_table_privilege('analytics_reader', c.oid, 'SELECT') AS reader,
              has_table_privilege('analytics_tenant', c.oid, 'SELECT') AS tenant
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'analytics_fact' AND c.relispartition AND c.relkind = 'r' AND c.relname NOT LIKE 'c1\\_%'`,
    );
    expect(res.rows.length).toBeGreaterThan(0);
    for (const r of res.rows) expect(r).toEqual({ leaf: r.leaf, backup: true, writer: false, reader: false, tenant: false });
  });

  // -- tenancy -----------------------------------------------------------------

  it("agency A's tenant context can't read agency B's client through any analytics_api view", async () => {
    expect(apiViews.length).toBeGreaterThanOrEqual(24);
    for (const v of apiViews) {
      const counts = await db.withTenantRead(keys.agency.A, async (q) =>
        (
          await q.query(
            `SELECT count(*) FILTER (WHERE client_key = $1)::int AS own, count(*) FILTER (WHERE client_key = $2)::int AS other,
                    count(*) FILTER (WHERE client_key <> ALL ($3))::int AS foreign_rows
               FROM ${v}`,
            [keys.client.A1, keys.client.B1, [keys.client.A1, keys.client.A2]],
          )
        ).rows[0],
      );
      expect([v, counts.own > 0, counts.other, counts.foreign_rows]).toEqual([v, true, 0, 0]);
    }
  });

  it("the team reader sees every agency through every analytics_api view", async () => {
    for (const v of apiViews) {
      const n = await db.withReader(async (q) =>
        (await q.query(`SELECT count(DISTINCT client_key)::int AS n FROM ${v} WHERE client_key = ANY($1)`, [Object.values(keys.client)])).rows[0].n,
      );
      expect([v, n]).toEqual([v, 3]);
    }
  });

  it("the tenant role can't select the identity views, the meta tables or the app tables", async () => {
    const targets = [
      "analytics_meta.client",
      "analytics_meta.source",
      "analytics_meta.metric",
      "analytics_meta.fetch_run",
      "analytics_meta.source_watermark",
      "analytics_meta.source_day_status",
      "analytics_meta.migrations",
      'public."ClientAccount"',
      'public."Agency"',
      'public."ClientDataSource"',
      'public."ClientDataSourceId"',
    ];
    for (const t of targets) {
      await expect(db.withTenantRead(keys.agency.A, (q) => q.query(`SELECT 1 FROM ${t} LIMIT 1`))).rejects.toThrow(/permission denied/);
    }
    // Nothing at all in analytics_meta is selectable by the tenant.
    const sel = await admin.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'analytics_meta' AND c.relkind IN ('r','p','v','m','S')
          AND has_table_privilege('analytics_tenant', c.oid, 'SELECT')`,
    );
    expect(sel.rows).toEqual([]);
  });

  it("the identity views are security_barrier and granted to the writer and reader only", async () => {
    const res = await admin.query(
      `SELECT c.relname, c.reloptions,
              has_table_privilege('analytics_writer', c.oid, 'SELECT') AS w,
              has_table_privilege('analytics_reader', c.oid, 'SELECT') AS r,
              has_table_privilege('analytics_tenant', c.oid, 'SELECT') AS t,
              has_table_privilege('analytics_backup', c.oid, 'SELECT') AS b,
              has_table_privilege('public', c.oid, 'SELECT') AS p
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'analytics_meta' AND c.relkind = 'v' ORDER BY 1`,
    );
    expect(res.rows.map((r) => r.relname)).toEqual(["client", "source"]);
    for (const r of res.rows) {
      expect(r.reloptions).toContain("security_barrier=true");
      expect([r.w, r.r, r.t, r.b, r.p]).toEqual([true, true, false, false, false]);
    }
    const src = await db.withReader(async (q) =>
      (await q.query(`SELECT client_key, kind, active FROM analytics_meta.source WHERE source_id = $1`, [keys.source.B1])).rows,
    );
    expect(src).toEqual([{ client_key: keys.client.B1, kind: "GOOGLE_GSC", active: true }]);
  });

  it("a tenant connection without context fails closed", async () => {
    const raw = new Client({ connectionString: process.env.ANALYTICS_TENANT_URL });
    await raw.connect();
    try {
      await expect(raw.query(`SELECT count(*) FROM analytics_api.gsc_day`)).rejects.toThrow(/app\.agency_key|invalid input syntax/);
      await raw.query(`SELECT set_config('app.agency_key', '', false)`);
      await expect(raw.query(`SELECT count(*) FROM analytics_api.gsc_day`)).rejects.toThrow(/invalid input syntax/);
    } finally {
      await raw.end();
    }
  });

  it("moving a client to another agency changes visibility immediately", async () => {
    const seen = async (agency: number) =>
      db.withTenantRead(agency, async (q) =>
        (await q.query(`SELECT DISTINCT client_key FROM analytics_api.gsc_day WHERE client_key = $1`, [keys.client.A2])).rowCount,
      );
    expect([await seen(keys.agency.A), await seen(keys.agency.B)]).toEqual([1, 0]);
    await admin.query(`UPDATE "ClientAccount" SET "agencyId" = $2 WHERE id = $1`, [fx.clients.A2, fx.agencies.B]);
    try {
      expect([await seen(keys.agency.A), await seen(keys.agency.B)]).toEqual([0, 1]);
    } finally {
      await admin.query(`UPDATE "ClientAccount" SET "agencyId" = $2 WHERE id = $1`, [fx.clients.A2, fx.agencies.A]);
    }
  });

  it("client_month leaves out inactive sources and never sums a distinct count across sources", async () => {
    const rows = async () =>
      db.withTenantRead(keys.agency.A, async (q) =>
        (await q.query(`SELECT client_key FROM analytics_api.client_month WHERE client_key = $1`, [keys.client.A1])).rowCount,
      );
    expect(await rows()).toBe(1);
    await admin.query(`UPDATE "ClientDataSourceId" SET active = false WHERE id = $1`, [fx.id("srcA1")]);
    try {
      expect(await rows()).toBe(0);
    } finally {
      await admin.query(`UPDATE "ClientDataSourceId" SET active = true WHERE id = $1`, [fx.id("srcA1")]);
    }
    const def = (await admin.query(`SELECT pg_get_viewdef('analytics_api.client_month'::regclass) AS d`)).rows[0].d as string;
    expect(def).toMatch(/CASE\s+WHEN \(?m\.additive OR \(?count\(\*\) = 1\)?\)? THEN sum\(s\.value\)/);
  });

  // -- structure ---------------------------------------------------------------

  it("every dim/fact/agg table has forced RLS and the three policies, tenant via (SELECT tenant_client_keys())", async () => {
    const tables = await parents(["analytics_dim", "analytics_fact", "analytics_agg"]);
    expect(tables.length).toBeGreaterThanOrEqual(32);
    for (const t of tables) {
      const r = await admin.query(
        `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
                (SELECT json_object_agg(p.polname, json_build_object('cmd', p.polcmd,
                        'roles', (SELECT array_agg(rolname ORDER BY rolname) FROM pg_roles WHERE oid = ANY (p.polroles)),
                        'qual', pg_get_expr(p.polqual, p.polrelid)))
                   FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
           FROM pg_class c WHERE c.oid = $1::regclass`,
        [t],
      );
      const { rls, forced, policies } = r.rows[0];
      expect([t, rls, forced]).toEqual([t, true, true]);
      expect([t, Object.keys(policies).sort()]).toEqual([t, ["team_read", "tenant_read", "writer_all"]]);
      expect(policies.tenant_read.roles).toEqual(["analytics_tenant"]);
      expect(policies.tenant_read.cmd).toBe("r");
      // Scalar subquery (evaluated once per query) cast to int[] so ANY takes the array form.
      expect(policies.tenant_read.qual).toMatch(
        /client_key = ANY \(\(\s*SELECT analytics_meta\.tenant_client_keys\(\) AS tenant_client_keys\)::integer\[\]\)/,
      );
      expect(policies.team_read.roles).toEqual(["analytics_backup", "analytics_reader"]);
      expect(policies.writer_all.roles).toEqual(["analytics_writer"]);
    }
  });

  it("every fact and agg table is read by an analytics_api view; client views are security_invoker", async () => {
    const used = new Set(
      (
        await admin.query(
          `SELECT DISTINCT table_schema || '.' || table_name AS t FROM information_schema.view_table_usage WHERE view_schema = 'analytics_api'`,
        )
      ).rows.map((r) => r.t as string),
    );
    for (const t of await parents(["analytics_fact", "analytics_agg"])) expect([t, used.has(t)]).toEqual([t, true]);

    const views = await admin.query(
      `SELECT c.relname, c.reloptions,
              has_table_privilege('analytics_writer', c.oid, 'SELECT') AS w,
              has_table_privilege('analytics_reader', c.oid, 'SELECT') AS r,
              has_table_privilege('analytics_tenant', c.oid, 'SELECT') AS t
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'analytics_api' AND c.relkind = 'v'`,
    );
    for (const v of views.rows) {
      const expected = v.relname === "metric" ? "security_barrier=true" : "security_invoker=true";
      expect([v.relname, (v.reloptions ?? []).includes(expected)]).toEqual([v.relname, true]);
      expect([v.relname, v.w, v.r, v.t]).toEqual([v.relname, false, true, true]);
    }
    // The only owner-rights view carries no client data.
    expect(apiViews).not.toContain("analytics_api.metric");
  });

  it("SECURITY DEFINER functions pin search_path; tenant_client_keys is executable by the tenant only", async () => {
    const defs = await admin.query(
      `SELECT p.oid::regprocedure::text AS fn, p.proconfig
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname LIKE 'analytics\\_%' AND p.prosecdef`,
    );
    expect(defs.rows.map((r) => r.fn).sort()).toEqual([
      "analytics_meta.ensure_partitions(date)",
      "analytics_meta.inactive_source_keys()",
      "analytics_meta.tenant_client_keys()",
    ]);
    for (const r of defs.rows) {
      const sp = (r.proconfig ?? []).find((s: string) => s.startsWith("search_path="));
      expect([r.fn, sp]).toEqual([r.fn, expect.stringMatching(/^search_path=pg_catalog, (public, )?pg_temp$/)]);
    }
    const ex = await admin.query(
      `SELECT r AS role, has_function_privilege(r, 'analytics_meta.tenant_client_keys()', 'EXECUTE') AS tck,
              has_function_privilege(r, 'analytics_meta.secure_table(regclass)', 'EXECUTE') AS st
         FROM unnest(ARRAY['public', 'analytics_writer', 'analytics_reader', 'analytics_tenant', 'analytics_backup']) r`,
    );
    for (const row of ex.rows) expect(row).toEqual({ role: row.role, tck: row.role === "analytics_tenant", st: false });
    const keysA = await db.withTenantRead(keys.agency.A, async (q) =>
      (await q.query(`SELECT analytics_meta.tenant_client_keys() AS k`)).rows[0].k as number[],
    );
    expect(keysA).toEqual(expect.arrayContaining([keys.client.A1, keys.client.A2]));
    expect(keysA).not.toContain(keys.client.B1);
  });

  // -- backup ------------------------------------------------------------------

  itDump("pg_dump of the analytics schemas as the backup role succeeds and includes RLS-protected rows", () => {
    const r = spawnSync(PG_DUMP, ["--dbname", BACKUP_URL as string, "--schema", "analytics_*", "--no-owner", "--no-privileges"], {
      encoding: "utf8",
      maxBuffer: 512 * 1024 * 1024,
    });
    expect(r.error).toBeUndefined();
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(r.stdout).toContain("CREATE TABLE analytics_fact.gsc_query_page_day");
    expect(r.stdout).toContain(fixtureText);
  });
});

// ---------------------------------------------------------------------------
// deploy-migrate around a Prisma migration that alters a column the identity
// views use. Runs in one transaction that is rolled back: the orchestrator's
// BEGIN/COMMIT/ROLLBACK become savepoints.
// ---------------------------------------------------------------------------
runSchema("deploy-migrate with a Prisma migration that alters a view column", () => {
  let raw: Client;

  beforeAll(async () => {
    raw = await adminClient();
  });
  afterAll(async () => {
    await raw?.end().catch(() => {});
  });

  it("drops the identity views, lets the migration alter the column, and recreates the views", async () => {
    const { deployMigrate } = await import("../../../../prisma/deploy-migrate");
    const alter = `ALTER TABLE "ClientDataSourceId" ALTER COLUMN "timeZone" TYPE varchar(64)`;
    const shim: MigrationClient = {
      query: async (sql, params) => {
        const s = sql.trim();
        if (s === "BEGIN") return raw.query("SAVEPOINT dm");
        if (s === "COMMIT") return raw.query("RELEASE SAVEPOINT dm");
        if (s === "ROLLBACK") return raw.query("ROLLBACK TO SAVEPOINT dm");
        return raw.query(sql, params);
      },
    };
    await raw.query("BEGIN");
    try {
      await raw.query("SET LOCAL lock_timeout = '5s'");
      // Without the drop, Postgres refuses the migration: the test is meaningful.
      await raw.query("SAVEPOINT pre");
      await expect(raw.query(alter)).rejects.toThrow(/used by a view/);
      await raw.query("ROLLBACK TO SAVEPOINT pre");

      await deployMigrate(shim, async () => {
        await raw.query(alter);
      }, { log: () => {} });

      const col = await raw.query(
        `SELECT table_name, data_type FROM information_schema.columns
          WHERE (table_schema, table_name, column_name) IN (('public', 'ClientDataSourceId', 'timeZone'), ('analytics_meta', 'source', 'time_zone'))
          ORDER BY 1`,
      );
      expect(col.rows).toEqual([
        { table_name: "ClientDataSourceId", data_type: "character varying" },
        { table_name: "source", data_type: "character varying" },
      ]);
      expect((await raw.query(`SELECT to_regclass('analytics_meta.client') IS NOT NULL AS c`)).rows[0].c).toBe(true);
      const grants = await raw.query(
        `SELECT has_table_privilege('analytics_reader', 'analytics_meta.source', 'SELECT') AS r,
                has_table_privilege('analytics_tenant', 'analytics_meta.source', 'SELECT') AS t`,
      );
      expect(grants.rows[0]).toEqual({ r: true, t: false });
    } finally {
      await raw.query("ROLLBACK");
    }
  });
});
