import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { assertPlatformDatabase } from "./platform/db-guard";
import { buildPoolConfig } from "./platform/db-pool";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export { assertPlatformDatabase };

/**
 * The guard runs whenever the app could connect. The one exception is `next build`
 * with no DATABASE_URL (Docker builds get no runtime variables): the client is
 * created when modules load but never connects, and the running app is still
 * guarded at start.
 */
export function shouldGuardDatabase(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === "test") return false;
  if (env.NEXT_PHASE === "phase-production-build" && !env.DATABASE_URL) return false;
  return true;
}

function createPrismaClient() {
  if (shouldGuardDatabase()) assertPlatformDatabase(process.env.DATABASE_URL);
  // Pool size/timeouts from DB_POOL_MAX; TLS verified against PGSSLROOTCERT when set.
  const pool = new Pool(buildPoolConfig());
  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export { prisma };
export default prisma;
