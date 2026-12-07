// Canary data for tenant-isolation checks (spec §9): two fake white-label
// agencies, each with an OWNER agency user who signs in by emailed code (in
// local dev the code is printed in the dev server log). Idempotent by agency
// name. Each agency gets clients, a project, tasks, a comment and a credential
// row whose text carries CANARY_A_<random> / CANARY_B_<random>.
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import "dotenv/config";
import { randomBytes } from "crypto";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { DEFAULT_COLUMNS } from "../src/lib/agency-tasks/board";

assertPlatformDatabase(process.env.DATABASE_URL);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const CANARIES = [
  { name: "Canary A", brandName: "Canary A Marketing", owner: "canary-a-owner@example.test", marker: "CANARY_A_" },
  { name: "Canary B", brandName: "Canary B Digital", owner: "canary-b-owner@example.test", marker: "CANARY_B_" },
];

/** Two clients, one project with a board, three tasks, a comment and a credential row, all marked. */
async function seedClients(agencyId: string, marker: string, ownerId: string) {
  if (await prisma.clientAccount.count({ where: { agencyId } })) return "already seeded";
  const clients = [];
  for (const n of [1, 2]) {
    clients.push(
      await prisma.clientAccount.create({
        data: { agencyId, businessName: `${marker} Client ${n}`, contactEmail: `client${n}@${marker.toLowerCase()}.example.test` },
      })
    );
  }
  const project = await prisma.project.create({
    data: { name: `${marker} Project`, ownerId, clientAccountId: clients[0].id, agencyId },
  });
  const sub = await prisma.subproject.create({ data: { name: `${marker} Board`, projectId: project.id } });
  // The same three columns a real new board gets; the tasks start in To Do.
  const [column] = await Promise.all(
    DEFAULT_COLUMNS.map((c, position) =>
      prisma.column.create({ data: { name: c.name, color: c.color, isDone: c.isDone, position, projectId: project.id, subprojectId: sub.id } })
    )
  );
  const tasks = [];
  for (const n of [1, 2, 3]) {
    tasks.push(
      await prisma.task.create({
        data: { title: `${marker} task ${n}`, position: n, columnId: column.id, projectId: project.id, subprojectId: sub.id, creatorId: ownerId },
      })
    );
  }
  await prisma.comment.create({ data: { content: `${marker} comment`, taskId: tasks[0].id, authorId: ownerId } });
  const overview = await prisma.projectOverview.create({ data: { projectId: project.id } });
  await prisma.overviewCredential.create({
    data: { overviewId: overview.id, section: "access", label: `${marker} GBP login`, username: `${marker.toLowerCase()}@example.test`, password: `${marker}-secret` },
  });
  return `2 clients, project ${project.id}`;
}

async function main() {
  const owner = await prisma.user.findFirst({ where: { role: "ADMIN", isActive: true }, select: { id: true } });
  if (!owner) throw new Error("Seed a team ADMIN first (npm run db:seed)");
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
    const marker = `${c.marker}${randomBytes(3).toString("hex").toUpperCase()}`;
    const clients = await seedClients(agency.id, marker, owner.id);
    console.log(`${c.name}: agency ${agency.id}, owner ${c.owner}, ${clients}`);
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
