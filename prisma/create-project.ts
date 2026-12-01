import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { hash } from "bcryptjs";
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

assertPlatformDatabase(process.env.DATABASE_URL);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  try {
    const hashedPassword = await hash("password123", 12);

    const user = await prisma.user.create({
      data: {
        email: "alvin.04.tabula@gmail.com",
        name: "Alvin",
        password: hashedPassword,
        role: "ADMIN",
      },
    });

    console.log("Created user:", user.email);

    const project = await prisma.project.create({
      data: {
        name: "My First Project",
        description: "A placeholder project to get started",
        ownerId: user.id,
        members: { connect: { id: user.id } },
        columns: {
          create: [
            { name: "To Do", position: 0, color: "#6366f1" },
            { name: "In Progress", position: 1, color: "#f59e0b" },
            { name: "Done", position: 2, color: "#22c55e", isDone: true },
          ],
        },
      },
    });

    console.log("Created project:", project.name);
    console.log("\nLogin credentials:");
    console.log("  Email: alvin.04.tabula@gmail.com");
    console.log("  Password: password123");
  } catch (e: any) {
    console.error("Error:", e.message);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main();
