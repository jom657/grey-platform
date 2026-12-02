// Test helper: a PrismaClient on the given platform_* database that counts every
// SQL statement it sends (Prisma "query" events), so a test can assert a code path
// stays within its query budget regardless of how much data it touches.
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

export function createCountingPrisma(url: string | undefined) {
  assertPlatformDatabase(url);
  const pool = new Pool({ connectionString: url, max: 4 });
  const prisma = new PrismaClient({
    adapter: new PrismaPg(pool),
    log: [{ emit: "event", level: "query" }],
  });
  let count = 0;
  const statements: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- event typing depends on the log config
  (prisma as any).$on("query", (e: { query: string }) => {
    count += 1;
    statements.push(e.query);
  });
  return {
    prisma,
    reset() {
      count = 0;
      statements.length = 0;
    },
    count: () => count,
    statements: () => [...statements],
    async close() {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
