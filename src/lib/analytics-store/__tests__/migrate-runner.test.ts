import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  checksum,
  dropIdentityViews,
  listIdentityViewFiles,
  listMigrationFiles,
  runAnalyticsMigrations,
  type MigrationClient,
} from "../../../../analytics-db/migrate";

type Applied = { version: string; name: string; checksum: string };

/** A fake pg client that answers the runner's queries and records them. */
function fakeClient(opts: {
  db?: string;
  versionNum?: number;
  applied?: Applied[];
  failOn?: string;
}) {
  const calls: string[] = [];
  const client: MigrationClient = {
    query: jest.fn(async (sql: string) => {
      calls.push(sql.trim());
      if (/current_database\(\)/.test(sql)) {
        return { rows: [{ db: opts.db ?? "platform_ci", version_num: opts.versionNum ?? 170000 }] };
      }
      if (/FROM analytics_meta\.migrations/.test(sql)) {
        return { rows: opts.applied ?? [] };
      }
      if (opts.failOn && sql.includes(opts.failOn)) throw new Error("boom");
      return { rows: [] };
    }),
  };
  return { client, calls };
}

function migrationsDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "amig-"));
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return dir;
}

const quiet = { log: () => {} };

describe("analytics migration runner: refusals", () => {
  it("refuses a database not named platform_*", async () => {
    const { client, calls } = fakeClient({ db: "magnet" });
    await expect(runAnalyticsMigrations(client, { dir: migrationsDir({}), ...quiet })).rejects.toThrow(
      /platform_\*/,
    );
    // Nothing but the identity check ran: no schema, no table, no migration.
    expect(calls).toHaveLength(1);
  });

  it("refuses PostgreSQL older than 15 (server_version_num < 150000)", async () => {
    const { client, calls } = fakeClient({ versionNum: 140011 });
    await expect(runAnalyticsMigrations(client, { dir: migrationsDir({}), ...quiet })).rejects.toThrow(
      /PostgreSQL 15/,
    );
    expect(calls).toHaveLength(1);
  });

  it("accepts PostgreSQL 15.0 exactly", async () => {
    const { client } = fakeClient({ versionNum: 150000 });
    await expect(runAnalyticsMigrations(client, { dir: migrationsDir({}), ...quiet })).resolves.toEqual({
      applied: [],
      skipped: [],
    });
  });
});

describe("analytics migration runner: applying", () => {
  const A = "CREATE SCHEMA IF NOT EXISTS a_test;\n";
  const B = "CREATE TABLE b_test (id int);\n";

  it("creates its own ledger table analytics_meta.migrations", async () => {
    const { client, calls } = fakeClient({});
    await runAnalyticsMigrations(client, { dir: migrationsDir({}), ...quiet });
    expect(calls.some((s) => /CREATE TABLE IF NOT EXISTS analytics_meta\.migrations/.test(s))).toBe(true);
  });

  it("applies only new files, each in its own transaction, and records them", async () => {
    const dir = migrationsDir({ "0001_a.sql": A, "0002_b.sql": B, "README.txt": "ignored" });
    const { client, calls } = fakeClient({
      applied: [{ version: "0001", name: "a", checksum: checksum(A) }],
    });
    const res = await runAnalyticsMigrations(client, { dir, ...quiet });
    expect(res).toEqual({ applied: ["0002_b"], skipped: ["0001_a"] });

    const begin = calls.indexOf("BEGIN");
    const body = calls.indexOf(B.trim());
    const insert = calls.findIndex((s) => /INSERT INTO analytics_meta\.migrations/.test(s));
    const commit = calls.indexOf("COMMIT");
    expect(begin).toBeGreaterThan(-1);
    expect(begin).toBeLessThan(body);
    expect(body).toBeLessThan(insert);
    expect(insert).toBeLessThan(commit);
    expect(calls).not.toContain(A.trim());
  });

  it("rolls back and stops when a file fails", async () => {
    const dir = migrationsDir({ "0001_a.sql": A, "0002_b.sql": B });
    const { client, calls } = fakeClient({ failOn: "a_test" });
    await expect(runAnalyticsMigrations(client, { dir, ...quiet })).rejects.toThrow(/0001_a.*boom/);
    expect(calls).toContain("ROLLBACK");
    expect(calls).not.toContain("COMMIT");
    expect(calls).not.toContain(B.trim());
  });

  it("refuses when an applied file's checksum changed, before applying anything", async () => {
    const dir = migrationsDir({ "0001_a.sql": A + "-- edited\n", "0002_b.sql": B });
    const { client, calls } = fakeClient({
      applied: [{ version: "0001", name: "a", checksum: checksum(A) }],
    });
    await expect(runAnalyticsMigrations(client, { dir, ...quiet })).rejects.toThrow(/checksum/i);
    expect(calls).not.toContain("BEGIN");
  });

  it("refuses when an applied migration's file is missing", async () => {
    const dir = migrationsDir({ "0002_b.sql": B });
    const { client } = fakeClient({
      applied: [{ version: "0001", name: "a", checksum: checksum(A) }],
    });
    await expect(runAnalyticsMigrations(client, { dir, ...quiet })).rejects.toThrow(/0001.*missing/i);
  });

  it("checksums ignore line endings and a BOM (Windows checkouts)", () => {
    expect(checksum("a\r\nb\r\n")).toBe(checksum("a\nb\n"));
    expect(checksum("﻿a\n")).toBe(checksum("a\n"));
    expect(checksum("a\n")).not.toBe(checksum("b\n"));
  });

  it("refuses two files with the same version number", () => {
    const dir = migrationsDir({ "0001_a.sql": A, "0001_b.sql": B });
    expect(() => listMigrationFiles(dir)).toThrow(/duplicate/i);
  });

  it("ships 0001_schemas.sql in the default directory", () => {
    const files = listMigrationFiles();
    expect(files[0]).toMatchObject({ version: "0001", name: "schemas" });
  });

  it("ships the C2 migrations in order", () => {
    expect(listMigrationFiles().map((f) => f.id)).toEqual([
      "0001_schemas",
      "0002_meta",
      "0003_dim",
      "0004_fact",
      "0005_agg",
      "0006_rls",
      "0007_partitions",
      "0008_api_views",
      "0009_fetch_run_skipped",
    ]);
  });
});

describe("analytics identity views (analytics_meta.client / source)", () => {
  const A = "CREATE SCHEMA IF NOT EXISTS a_test;\n";

  it("ships client.sql and source.sql: security_barrier, explicit columns, writer and reader only", () => {
    const files = listIdentityViewFiles();
    expect(files.map((f) => f.view)).toEqual(["analytics_meta.client", "analytics_meta.source"]);
    for (const f of files) {
      expect(f.sql).toMatch(new RegExp(`CREATE VIEW ${f.view.replace(".", "\\.")} WITH \\(security_barrier = true\\)`));
      expect(f.sql).not.toMatch(/SELECT\s+\*|\.\*/);
      const grants = [...f.sql.matchAll(/^GRANT .*$/gm)].map((m) => m[0]);
      expect(grants).toEqual([`GRANT SELECT ON ${f.view} TO analytics_writer, analytics_reader;`]);
      // 0001's default privileges would otherwise hand analytics_backup SELECT on the view.
      expect(f.sql).toMatch(
        new RegExp(`REVOKE ALL ON ${f.view.replace(".", "\\.")} FROM PUBLIC, analytics_backup, analytics_tenant;`),
      );
    }
  });

  it("the runner drops and recreates them in one transaction after the migrations", async () => {
    const dir = migrationsDir({ "0001_a.sql": A });
    const { client, calls } = fakeClient({ applied: [{ version: "0001", name: "a", checksum: checksum(A) }] });
    await runAnalyticsMigrations(client, { dir, ...quiet });
    const drop = calls.indexOf("DROP VIEW IF EXISTS analytics_meta.client, analytics_meta.source");
    expect(drop).toBeGreaterThan(0);
    expect(calls[drop - 1]).toBe("BEGIN");
    expect(calls[drop + 1]).toMatch(/^-- analytics_meta\.client/);
    expect(calls[drop + 2]).toMatch(/^-- analytics_meta\.source/);
    expect(calls[drop + 3]).toBe("COMMIT");
  });

  it("the runner leaves them alone until 0001 is applied", async () => {
    const { client, calls } = fakeClient({});
    await runAnalyticsMigrations(client, { dir: migrationsDir({}), ...quiet });
    expect(calls.some((s) => /VIEW/.test(s))).toBe(false);
  });

  it("dropIdentityViews issues one DROP VIEW IF EXISTS", async () => {
    const { client, calls } = fakeClient({});
    await dropIdentityViews(client);
    expect(calls).toEqual(["DROP VIEW IF EXISTS analytics_meta.client, analytics_meta.source"]);
  });
});
