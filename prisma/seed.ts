import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { hash } from "bcryptjs";
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

assertPlatformDatabase(process.env.DATABASE_URL);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log("Seeding database...");

  // Create demo users
  const hashedPassword = await hash("password123", 12);

  // Admin user
  const adminUser = await prisma.user.upsert({
    where: { email: "admin@example.com" },
    update: {},
    create: {
      email: "admin@example.com",
      name: "Admin User",
      password: hashedPassword,
      role: "ADMIN",
    },
  });
  console.log("Created user:", adminUser.email, "(Admin)");

  // Manager user
  const managerUser = await prisma.user.upsert({
    where: { email: "manager@example.com" },
    update: {},
    create: {
      email: "manager@example.com",
      name: "Manager User",
      password: hashedPassword,
      role: "MANAGER",
    },
  });
  console.log("Created user:", managerUser.email, "(Manager)");

  // Client user
  const clientUser = await prisma.user.upsert({
    where: { email: "client@example.com" },
    update: {},
    create: {
      email: "client@example.com",
      name: "Client User",
      password: hashedPassword,
      role: "CLIENT",
    },
  });
  console.log("Created user:", clientUser.email, "(Client)");

  // Employee 1
  const employee1 = await prisma.user.upsert({
    where: { email: "employee1@example.com" },
    update: {},
    create: {
      email: "employee1@example.com",
      name: "John Employee",
      password: hashedPassword,
      role: "MEMBER",
    },
  });
  console.log("Created user:", employee1.email, "(Employee)");

  // Employee 2
  const employee2 = await prisma.user.upsert({
    where: { email: "employee2@example.com" },
    update: {},
    create: {
      email: "employee2@example.com",
      name: "Jane Employee",
      password: hashedPassword,
      role: "MEMBER",
    },
  });
  console.log("Created user:", employee2.email, "(Employee)");

  // Keep legacy demo users for backward compatibility
  await prisma.user.upsert({
    where: { email: "demo@example.com" },
    update: {},
    create: {
      email: "demo@example.com",
      name: "Demo User",
      password: hashedPassword,
      role: "ADMIN",
    },
  });

  await prisma.user.upsert({
    where: { email: "test@example.com" },
    update: {},
    create: {
      email: "test@example.com",
      name: "Test User",
      password: hashedPassword,
      role: "MEMBER",
    },
  });

  // -------------------------------------------------------------------------
  // Project 1: Website Redesign
  // -------------------------------------------------------------------------
  const project1 = await prisma.project.create({
    data: {
      name: "Website Redesign",
      agencyId: "agency_magnet", // the house agency: demo projects have no client
      description: "Complete overhaul of the company website with modern design and improved UX",
      ownerId: managerUser.id,
      members: {
        connect: [
          { id: adminUser.id },
          { id: employee1.id },
          { id: employee2.id },
          { id: clientUser.id },
        ],
      },
    },
  });
  console.log("Created project:", project1.name);

  const sp1 = await prisma.subproject.create({
    data: { name: "General", position: 0, projectId: project1.id },
  });

  await prisma.column.createMany({
    data: [
      { name: "Backlog",     position: 0, color: "#6b7280", projectId: project1.id, subprojectId: sp1.id },
      { name: "To Do",       position: 1, color: "#6366f1", projectId: project1.id, subprojectId: sp1.id },
      { name: "In Progress", position: 2, color: "#f59e0b", projectId: project1.id, subprojectId: sp1.id },
      { name: "Review",      position: 3, color: "#8b5cf6", projectId: project1.id, subprojectId: sp1.id },
      { name: "Done",        position: 4, color: "#22c55e", isDone: true, projectId: project1.id, subprojectId: sp1.id },
    ],
  });

  const cols1 = await prisma.column.findMany({
    where: { subprojectId: sp1.id },
    orderBy: { position: "asc" },
  });

  const backlog    = cols1.find(c => c.name === "Backlog")!;
  const todo       = cols1.find(c => c.name === "To Do")!;
  const inProgress = cols1.find(c => c.name === "In Progress")!;
  const review     = cols1.find(c => c.name === "Review")!;
  const done       = cols1.find(c => c.name === "Done")!;

  // Backlog tasks
  await prisma.task.create({
    data: {
      title: "Research competitor websites",
      description: "Analyze top 5 competitor websites for design inspiration and best practices",
      position: 0,
      priority: "LOW",
      columnId: backlog.id,
      projectId: project1.id,
      subprojectId: sp1.id,
      creatorId: managerUser.id,
    },
  });

  await prisma.task.create({
    data: {
      title: "Create content strategy",
      description: "Develop a comprehensive content strategy for the new website",
      position: 1,
      priority: "MEDIUM",
      columnId: backlog.id,
      projectId: project1.id,
      subprojectId: sp1.id,
      creatorId: managerUser.id,
    },
  });

  // To Do tasks
  await prisma.task.create({
    data: {
      title: "Design homepage mockup",
      description: "Create high-fidelity mockup for the new homepage design",
      position: 0,
      priority: "HIGH",
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      columnId: todo.id,
      projectId: project1.id,
      subprojectId: sp1.id,
      creatorId: managerUser.id,
      assignees: { connect: [{ id: employee1.id }, { id: employee2.id }] },
      subtasks: {
        create: [
          { title: "Create wireframe", completed: true, position: 0 },
          { title: "Design hero section", completed: false, position: 1 },
          { title: "Design features section", completed: false, position: 2 },
          { title: "Design footer", completed: false, position: 3 },
        ],
      },
    },
  });

  await prisma.task.create({
    data: {
      title: "Set up development environment",
      description: "Configure Next.js project with TypeScript, Tailwind CSS, and all necessary dependencies",
      position: 1,
      priority: "MEDIUM",
      columnId: todo.id,
      projectId: project1.id,
      subprojectId: sp1.id,
      creatorId: managerUser.id,
      assignees: { connect: [{ id: employee2.id }] },
    },
  });

  // In Progress tasks
  const task1 = await prisma.task.create({
    data: {
      title: "Implement responsive navigation",
      description: "Build a mobile-friendly navigation component with hamburger menu",
      position: 0,
      priority: "HIGH",
      dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      columnId: inProgress.id,
      projectId: project1.id,
      subprojectId: sp1.id,
      creatorId: managerUser.id,
      assignees: { connect: [{ id: employee1.id }] },
      subtasks: {
        create: [
          { title: "Desktop navigation", completed: true, position: 0 },
          { title: "Mobile hamburger menu", completed: true, position: 1 },
          { title: "Dropdown menus", completed: false, position: 2 },
        ],
      },
    },
  });

  // Add comments to task1
  await prisma.comment.create({
    data: {
      content: "Started working on this. The desktop version is almost done!",
      taskId: task1.id,
      authorId: employee1.id,
    },
  });

  await prisma.comment.create({
    data: {
      content: "Mobile menu is now working. Need to add animations.",
      taskId: task1.id,
      authorId: employee1.id,
    },
  });

  await prisma.comment.create({
    data: {
      content: "Looking good! Please make sure it works on all screen sizes.",
      taskId: task1.id,
      authorId: managerUser.id,
    },
  });

  // Review tasks
  await prisma.task.create({
    data: {
      title: "Design system documentation",
      description: "Document all design tokens, components, and usage guidelines",
      position: 0,
      priority: "MEDIUM",
      columnId: review.id,
      projectId: project1.id,
      subprojectId: sp1.id,
      creatorId: managerUser.id,
      assignees: { connect: [{ id: employee2.id }] },
    },
  });

  // Done tasks
  await prisma.task.create({
    data: {
      title: "Project kickoff meeting",
      description: "Initial meeting to discuss project scope and timeline",
      position: 0,
      priority: "HIGH",
      columnId: done.id,
      projectId: project1.id,
      subprojectId: sp1.id,
      creatorId: managerUser.id,
    },
  });

  await prisma.task.create({
    data: {
      title: "Gather requirements",
      description: "Collect all stakeholder requirements and create specification document",
      position: 1,
      priority: "HIGH",
      columnId: done.id,
      projectId: project1.id,
      subprojectId: sp1.id,
      creatorId: managerUser.id,
      subtasks: {
        create: [
          { title: "Interview stakeholders", completed: true, position: 0 },
          { title: "Create requirements doc", completed: true, position: 1 },
          { title: "Get approval", completed: true, position: 2 },
        ],
      },
    },
  });

  // -------------------------------------------------------------------------
  // Project 2: Mobile App Development
  // -------------------------------------------------------------------------
  const project2 = await prisma.project.create({
    data: {
      name: "Mobile App Development",
      agencyId: "agency_magnet", // the house agency: demo projects have no client
      description: "Native mobile app for iOS and Android platforms",
      ownerId: adminUser.id,
      members: {
        connect: [
          { id: managerUser.id },
          { id: employee1.id },
          { id: employee2.id },
        ],
      },
    },
  });
  console.log("Created project:", project2.name);

  const sp2 = await prisma.subproject.create({
    data: { name: "General", position: 0, projectId: project2.id },
  });

  await prisma.column.createMany({
    data: [
      { name: "To Do",       position: 0, color: "#6366f1", projectId: project2.id, subprojectId: sp2.id },
      { name: "In Progress", position: 1, color: "#f59e0b", projectId: project2.id, subprojectId: sp2.id },
      { name: "Done",        position: 2, color: "#22c55e", isDone: true, projectId: project2.id, subprojectId: sp2.id },
    ],
  });

  const cols2 = await prisma.column.findMany({
    where: { subprojectId: sp2.id },
    orderBy: { position: "asc" },
  });

  const todo2       = cols2.find(c => c.name === "To Do")!;
  const inProgress2 = cols2.find(c => c.name === "In Progress")!;
  const done2       = cols2.find(c => c.name === "Done")!;

  await prisma.task.create({
    data: {
      title: "Design app icon",
      position: 0,
      priority: "MEDIUM",
      columnId: todo2.id,
      projectId: project2.id,
      subprojectId: sp2.id,
      creatorId: adminUser.id,
      assignees: { connect: [{ id: employee1.id }] },
    },
  });

  await prisma.task.create({
    data: {
      title: "Implement push notifications",
      position: 1,
      priority: "HIGH",
      dueDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      columnId: todo2.id,
      projectId: project2.id,
      subprojectId: sp2.id,
      creatorId: adminUser.id,
      assignees: { connect: [{ id: employee2.id }] },
    },
  });

  await prisma.task.create({
    data: {
      title: "Build authentication flow",
      description: "Implement login, register, and password reset screens",
      position: 0,
      priority: "URGENT",
      dueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      columnId: inProgress2.id,
      projectId: project2.id,
      subprojectId: sp2.id,
      creatorId: adminUser.id,
      assignees: { connect: [{ id: employee1.id }] },
      subtasks: {
        create: [
          { title: "Login screen", completed: true, position: 0 },
          { title: "Register screen", completed: true, position: 1 },
          { title: "Forgot password", completed: false, position: 2 },
          { title: "Email verification", completed: false, position: 3 },
        ],
      },
    },
  });

  await prisma.task.create({
    data: {
      title: "Set up React Native project",
      position: 0,
      priority: "HIGH",
      columnId: done2.id,
      projectId: project2.id,
      subprojectId: sp2.id,
      creatorId: adminUser.id,
    },
  });

  // -------------------------------------------------------------------------
  // Project 3: Marketing Campaign
  // -------------------------------------------------------------------------
  const project3 = await prisma.project.create({
    data: {
      name: "Q1 Marketing Campaign",
      agencyId: "agency_magnet", // the house agency: demo projects have no client
      description: "Marketing initiatives for Q1 2024",
      ownerId: clientUser.id,
      members: {
        connect: [
          { id: managerUser.id },
          { id: employee1.id },
        ],
      },
    },
  });
  console.log("Created project:", project3.name);

  const sp3 = await prisma.subproject.create({
    data: { name: "General", position: 0, projectId: project3.id },
  });

  await prisma.column.createMany({
    data: [
      { name: "Ideas",       position: 0, color: "#ec4899", projectId: project3.id, subprojectId: sp3.id },
      { name: "Planning",    position: 1, color: "#6366f1", projectId: project3.id, subprojectId: sp3.id },
      { name: "In Progress", position: 2, color: "#f59e0b", projectId: project3.id, subprojectId: sp3.id },
      { name: "Completed",   position: 3, color: "#22c55e", isDone: true, projectId: project3.id, subprojectId: sp3.id },
    ],
  });

  const cols3 = await prisma.column.findMany({
    where: { subprojectId: sp3.id },
    orderBy: { position: "asc" },
  });

  const ideas    = cols3.find(c => c.name === "Ideas")!;
  const planning = cols3.find(c => c.name === "Planning")!;

  await prisma.task.create({
    data: {
      title: "Social media contest",
      description: "Run a user-generated content contest on Instagram",
      position: 0,
      priority: "LOW",
      columnId: ideas.id,
      projectId: project3.id,
      subprojectId: sp3.id,
      creatorId: clientUser.id,
    },
  });

  await prisma.task.create({
    data: {
      title: "Email newsletter redesign",
      position: 1,
      priority: "MEDIUM",
      columnId: ideas.id,
      projectId: project3.id,
      subprojectId: sp3.id,
      creatorId: clientUser.id,
    },
  });

  await prisma.task.create({
    data: {
      title: "Product launch campaign",
      description: "Comprehensive marketing campaign for new product launch",
      position: 0,
      priority: "URGENT",
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      columnId: planning.id,
      projectId: project3.id,
      subprojectId: sp3.id,
      creatorId: clientUser.id,
      assignees: { connect: [{ id: employee1.id }] },
      subtasks: {
        create: [
          { title: "Define target audience", completed: true, position: 0 },
          { title: "Create messaging framework", completed: false, position: 1 },
          { title: "Design assets", completed: false, position: 2 },
          { title: "Set up ad campaigns", completed: false, position: 3 },
          { title: "Prepare press release", completed: false, position: 4 },
        ],
      },
    },
  });

  console.log("Seeding completed!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
