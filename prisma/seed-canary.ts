// Canary data for tenant-isolation checks (spec §9): two fake white-label
// agencies, each with an OWNER agency user who signs in by emailed code (in
// local dev the code is printed in the dev server log). Idempotent by agency
// name. Task 5 adds clients, projects, tasks and credentials with markers.
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

assertPlatformDatabase(process.env.DATABASE_URL);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const CANARIES = [
  { name: "Canary A", brandName: "Canary A Marketing", owner: "canary-a-owner@example.test" },
  { name: "Canary B", brandName: "Canary B Digital", owner: "canary-b-owner@example.test" },
];

async function main() {
  for (const c of CANARIES) {
    const agency = await prisma.agency.upsert({
      where: { name: c.name },
      update: {},
      create: { name: c.name, brandName: c.brandName, kind: "WHITE_LABEL", features: ["tool:lsa", "tool:gbp"] },
    });
    await prisma.user.upsert({
      where: { email: c.owner },
      update: { role: "AGENCY", agencyId: agency.id, agencyRole: "OWNER", isActive: true },
      create: { email: c.owner, name: `${c.name} Owner`, role: "AGENCY", agencyId: agency.id, agencyRole: "OWNER" },
    });
    console.log(`${c.name}: agency ${agency.id}, owner ${c.owner}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
