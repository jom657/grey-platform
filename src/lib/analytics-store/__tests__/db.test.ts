// Unit tests for the analytics-store access helpers, with pg mocked.
const queries: { pool: string; sql: string; params?: unknown[] }[] = [];
const released: { pool: string; destroyed: boolean }[] = [];
const poolConfigs: Record<string, unknown>[] = [];
let failSql: string | null = null;

jest.mock("pg", () => {
  class Pool {
    name: string;
    constructor(cfg: { connectionString: string }) {
      poolConfigs.push(cfg as unknown as Record<string, unknown>);
      this.name = new URL(cfg.connectionString).username;
    }
    on() {}
    async connect() {
      const pool = this.name;
      return {
        query: async (sql: string, params?: unknown[]) => {
          queries.push({ pool, sql, params });
          if (failSql && sql.includes(failSql)) throw new Error("query failed");
          return { rows: [{ ok: 1 }], rowCount: 1 };
        },
        release: (err?: unknown) => released.push({ pool, destroyed: Boolean(err) }),
      };
    }
    async end() {}
  }
  return { __esModule: true, Pool, default: { Pool } };
});

const URLS = {
  ANALYTICS_WRITER_URL: "postgresql://w:pw@db.internal:5432/platform_ci",
  ANALYTICS_READER_URL: "postgresql://r:pw@db.internal:5432/platform_ci",
  ANALYTICS_TENANT_URL: "postgresql://t:pw@db.internal:5432/platform_ci",
};

const saved = { ...process.env };

async function load() {
  jest.resetModules();
  // Pools are shared per process on globalThis; each test starts with none.
  delete (globalThis as { analyticsStorePools?: unknown }).analyticsStorePools;
  return import("@/lib/analytics-store/db");
}

beforeEach(() => {
  queries.length = 0;
  released.length = 0;
  poolConfigs.length = 0;
  failSql = null;
  for (const k of Object.keys(URLS)) delete process.env[k];
  delete process.env.PGSSLROOTCERT;
});
afterAll(() => {
  process.env = saved;
});

describe("analytics-store db", () => {
  it("imports without the env vars set (pools are lazy)", async () => {
    await expect(load()).resolves.toBeDefined();
    expect(poolConfigs).toHaveLength(0);
  });

  it("does not export the tenant pool or any pool", async () => {
    const mod = await load();
    expect(Object.keys(mod).sort()).toEqual(
      ["closeAnalyticsPools", "withReader", "withTenantRead", "withWriter"].sort(),
    );
  });

  it("fails on use when the URL is unset, naming the variable", async () => {
    const { withWriter } = await load();
    await expect(withWriter(async () => 1)).rejects.toThrow(/ANALYTICS_WRITER_URL/);
  });

  it.each([
    ["ANALYTICS_WRITER_URL", "withWriter"],
    ["ANALYTICS_READER_URL", "withReader"],
  ] as const)("refuses a non-platform database in %s", async (envName, fn) => {
    Object.assign(process.env, URLS, { [envName]: "postgresql://w:pw@db.internal:5432/magnet" });
    const mod = await load();
    await expect(mod[fn](async () => 1)).rejects.toThrow(/platform_\*/);
    expect(poolConfigs).toHaveLength(0);
  });

  it("refuses a non-platform database for the tenant pool", async () => {
    Object.assign(process.env, URLS, { ANALYTICS_TENANT_URL: "postgresql://t:pw@db.internal:5432/magnet" });
    const { withTenantRead } = await load();
    await expect(withTenantRead(1, async () => 1)).rejects.toThrow(/platform_\*/);
  });

  it("withWriter and withReader use their own pools and release the client", async () => {
    Object.assign(process.env, URLS);
    const { withWriter, withReader } = await load();
    await withWriter((q) => q.query("SELECT 1"));
    await withReader((q) => q.query("SELECT 2"));
    expect(queries).toEqual([
      { pool: "w", sql: "SELECT 1", params: undefined },
      { pool: "r", sql: "SELECT 2", params: undefined },
    ]);
    expect(released).toEqual([
      { pool: "w", destroyed: false },
      { pool: "r", destroyed: false },
    ]);
  });

  it("uses the shared pool/TLS helper (PGSSLROOTCERT → verify-full)", async () => {
    const { mkdtempSync, writeFileSync } = await import("fs");
    const { join } = await import("path");
    const { tmpdir } = await import("os");
    const dir = mkdtempSync(join(tmpdir(), "aca-"));
    writeFileSync(join(dir, "ca.crt"), "CA-PEM");
    Object.assign(process.env, URLS, { PGSSLROOTCERT: join(dir, "ca.crt") });
    const { withReader } = await load();
    await withReader(async () => 1);
    expect(poolConfigs[0]).toMatchObject({ ssl: { ca: "CA-PEM", rejectUnauthorized: true } });
  });

  it("destroys the connection when fn throws (it may be mid-transaction)", async () => {
    Object.assign(process.env, URLS);
    const { withWriter } = await load();
    await expect(withWriter(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(released).toEqual([{ pool: "w", destroyed: true }]);
  });

  it("withTenantRead: BEGIN, set_config(app.agency_key, $1, true), fn, COMMIT", async () => {
    Object.assign(process.env, URLS);
    const { withTenantRead } = await load();
    const out = await withTenantRead(42, async (q) => {
      await q.query("SELECT * FROM analytics_api.x");
      return "done";
    });
    expect(out).toBe("done");
    expect(queries).toEqual([
      { pool: "t", sql: "BEGIN", params: undefined },
      { pool: "t", sql: "SELECT set_config('app.agency_key', $1, true)", params: ["42"] },
      { pool: "t", sql: "SELECT * FROM analytics_api.x", params: undefined },
      { pool: "t", sql: "COMMIT", params: undefined },
    ]);
    expect(released).toEqual([{ pool: "t", destroyed: false }]);
  });

  it("withTenantRead rolls back when fn throws", async () => {
    Object.assign(process.env, URLS);
    const { withTenantRead } = await load();
    await expect(withTenantRead(7, async () => { throw new Error("nope"); })).rejects.toThrow("nope");
    expect(queries.map((q) => q.sql)).toEqual([
      "BEGIN",
      "SELECT set_config('app.agency_key', $1, true)",
      "ROLLBACK",
    ]);
    expect(released).toEqual([{ pool: "t", destroyed: false }]);
  });

  it("withTenantRead destroys the connection when ROLLBACK itself fails", async () => {
    Object.assign(process.env, URLS);
    failSql = "ROLLBACK";
    const { withTenantRead } = await load();
    await expect(withTenantRead(7, async () => { throw new Error("nope"); })).rejects.toThrow("nope");
    expect(released).toEqual([{ pool: "t", destroyed: true }]);
  });

  it.each([0, -1, 1.5, Number.NaN, "3" as unknown as number])(
    "withTenantRead refuses agency key %p before connecting",
    async (key) => {
      Object.assign(process.env, URLS);
      const { withTenantRead } = await load();
      await expect(withTenantRead(key, async () => 1)).rejects.toThrow(/agency key/i);
      expect(queries).toHaveLength(0);
    },
  );
});
