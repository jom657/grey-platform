import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { buildPoolConfig } from "@/lib/platform/db-pool";

const URL = "postgresql://u:p@db.example.internal:5432/platform_staging";

describe("buildPoolConfig", () => {
  it("uses the scalability defaults and no TLS override when PGSSLROOTCERT is unset", () => {
    const cfg = buildPoolConfig({ DATABASE_URL: URL });
    expect(cfg).toEqual({
      connectionString: URL,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      keepAlive: true,
    });
    expect(cfg).not.toHaveProperty("ssl");
  });

  it("reads max from DB_POOL_MAX", () => {
    expect(buildPoolConfig({ DATABASE_URL: URL, DB_POOL_MAX: "5" }).max).toBe(5);
  });

  it("ignores an invalid DB_POOL_MAX", () => {
    expect(buildPoolConfig({ DATABASE_URL: URL, DB_POOL_MAX: "zero" }).max).toBe(10);
    expect(buildPoolConfig({ DATABASE_URL: URL, DB_POOL_MAX: "0" }).max).toBe(10);
  });

  it("verifies the server certificate against PGSSLROOTCERT", () => {
    const dir = mkdtempSync(join(tmpdir(), "pgca-"));
    const caPath = join(dir, "root.crt");
    writeFileSync(caPath, "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n");
    const cfg = buildPoolConfig({ DATABASE_URL: URL, PGSSLROOTCERT: caPath });
    expect(cfg.ssl).toEqual({
      ca: "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n",
      rejectUnauthorized: true,
    });
  });

  it("keeps the CA when DATABASE_URL also carries sslmode (pg would otherwise replace ssl with {})", () => {
    const dir = mkdtempSync(join(tmpdir(), "pgca-"));
    const caPath = join(dir, "root.crt");
    writeFileSync(caPath, "CA-PEM");
    const cfg = buildPoolConfig({
      DATABASE_URL: `${URL}?sslmode=verify-full&application_name=platform-web`,
      PGSSLROOTCERT: caPath,
    });
    expect(cfg.connectionString).toBe(`${URL}?application_name=platform-web`);
    // What node-postgres actually uses after merging the connection string.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ConnectionParameters = require("pg/lib/connection-parameters");
    const params = new ConnectionParameters(cfg);
    expect(params.ssl).toEqual({ ca: "CA-PEM", rejectUnauthorized: true });
    expect(params.host).toBe("db.example.internal");
    expect(params.database).toBe("platform_staging");
    expect(params.application_name).toBe("platform-web");
  });

  it("keeps a query pair with a malformed % escape instead of throwing", () => {
    const dir = mkdtempSync(join(tmpdir(), "pgca-"));
    const caPath = join(dir, "root.crt");
    writeFileSync(caPath, "CA-PEM");
    const cfg = buildPoolConfig({
      DATABASE_URL: `${URL}?bad%ZZkey=1&sslmode=require`,
      PGSSLROOTCERT: caPath,
    });
    expect(cfg.connectionString).toBe(`${URL}?bad%ZZkey=1`);
  });

  it("leaves DATABASE_URL untouched when PGSSLROOTCERT is unset", () => {
    const withMode = `${URL}?sslmode=require`;
    expect(buildPoolConfig({ DATABASE_URL: withMode }).connectionString).toBe(withMode);
  });

  it("fails loudly when PGSSLROOTCERT points at a missing file", () => {
    expect(() =>
      buildPoolConfig({ DATABASE_URL: URL, PGSSLROOTCERT: join(tmpdir(), "does-not-exist-ca.crt") }),
    ).toThrow(/PGSSLROOTCERT/);
  });
});
