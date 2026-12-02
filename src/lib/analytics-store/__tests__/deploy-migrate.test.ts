// prisma/deploy-migrate.ts orchestration (analytics store design §3): drop the
// analytics_meta identity views, run `prisma migrate deploy`, then the analytics
// migrations, which recreate the views. Mocked client; the real path against a
// database is in schema.integration.test.ts.
import { deployMigrate } from "../../../../prisma/deploy-migrate";
import type { MigrationClient } from "../../../../analytics-db/migrate";

function fakeClient() {
  const calls: string[] = [];
  const client: MigrationClient = {
    query: jest.fn(async (sql: string) => {
      calls.push(sql.trim());
      if (/current_database\(\)/.test(sql)) return { rows: [{ db: "platform_ci", version_num: 160015 }] };
      if (/FROM analytics_meta\.migrations/.test(sql)) return { rows: [] };
      return { rows: [] };
    }),
  };
  return { client, calls };
}

const DROP = "DROP VIEW IF EXISTS analytics_meta.client, analytics_meta.source";
const quiet = () => {};

describe("deployMigrate", () => {
  it("drops the identity views, then runs prisma migrate deploy, then the analytics migrations", async () => {
    const { client, calls } = fakeClient();
    const order: string[] = [];
    const prismaDeploy = jest.fn(async () => {
      order.push(`prisma after ${calls.length} queries`);
      expect(calls).toEqual([DROP]); // views gone before Prisma alters anything
    });
    await deployMigrate(client, prismaDeploy, { log: quiet });
    expect(prismaDeploy).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["prisma after 1 queries"]);
    // The analytics runner ran after Prisma: identity check, then its ledger.
    expect(calls[1]).toMatch(/current_database\(\)/);
    expect(calls.some((s) => /CREATE TABLE IF NOT EXISTS analytics_meta\.migrations/.test(s))).toBe(true);
  });

  it("when prisma migrate deploy fails, recreates the views and rethrows without running analytics migrations", async () => {
    const { client, calls } = fakeClient();
    const prismaDeploy = jest.fn(async () => {
      throw new Error("prisma migrate deploy failed (exit 1)");
    });
    await expect(deployMigrate(client, prismaDeploy, { log: quiet })).rejects.toThrow(/prisma migrate deploy failed/);
    expect(calls[0]).toBe(DROP);
    expect(calls.slice(1, 3)).toEqual(["BEGIN", DROP]);
    expect(calls.at(-1)).toBe("COMMIT");
    expect(calls.some((s) => /analytics_meta\.migrations/.test(s))).toBe(false);
  });

  it("still rethrows the Prisma error when recreating the views also fails", async () => {
    const calls: string[] = [];
    const client: MigrationClient = {
      query: jest.fn(async (sql: string) => {
        calls.push(sql.trim());
        if (/^CREATE VIEW|^-- analytics_meta/.test(sql.trim())) throw new Error("schema gone");
        return { rows: [] };
      }),
    };
    await expect(
      deployMigrate(client, async () => Promise.reject(new Error("prisma boom")), { log: quiet }),
    ).rejects.toThrow(/prisma boom/);
    expect(calls).toContain("ROLLBACK");
  });
});
