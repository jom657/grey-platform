import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { assertPlatformDatabase } from "./platform/db-guard";
import { buildPoolConfig } from "./platform/db-pool";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export { assertPlatformDatabase };

function createPrismaClient() {
  if (process.env.NODE_ENV !== "test") assertPlatformDatabase(process.env.DATABASE_URL);
  // Pool size/timeouts from DB_POOL_MAX; TLS verified against PGSSLROOTCERT when set.
  const pool = new Pool(buildPoolConfig());
  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export { prisma };
export default prisma;
