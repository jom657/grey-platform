// MagnetOS tasks for the blog pipeline (kw-weakness-finder Step 9, blog-pipeline
// Step 6 and Part 2 Step 6) on the client's SEO board.
import prisma from "@/lib/prisma";
import { createSubproject } from "@/lib/subprojects/create";

export type ColumnKind = "first" | "review" | "done";
const DONE = /^(done|completed|complete|closed)$/i;

export function pickColumn<T extends { name: string; position: number }>(columns: T[], kind: ColumnKind): T | null {
  const sorted = [...columns].sort((a, b) => a.position - b.position);
  if (kind === "done") return sorted.find((c) => DONE.test(c.name.trim())) ?? null;
  if (kind === "review") return sorted.find((c) => /review/i.test(c.name)) ?? sorted[0] ?? null;
  return sorted[0] ?? null;
}

/** The project's SEO board (first subproject whose name contains "SEO"), else a "Blog & Content" board. */
export async function ensureContentBoard(projectId: string) {
  const sub = await prisma.subproject.findFirst({
    where: { projectId, name: { contains: "seo", mode: "insensitive" } },
    orderBy: { position: "asc" },
    select: { id: true },
  });
  const subprojectId = sub?.id ?? (await createSubproject({ projectId, name: "Blog & Content" })).subprojectId;
  const columns = await prisma.column.findMany({
    where: { subprojectId },
    select: { id: true, name: true, position: true },
    orderBy: { position: "asc" },
  });
  return { subprojectId, columns };
}

export async function createBoardTask(input: {
  projectId: string;
  title: string;
  description: string;
  column: ColumnKind;
  dueDate?: Date | null;
  subtasks?: string[];
}): Promise<string> {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: input.projectId }, select: { ownerId: true } });
  const { subprojectId, columns } = await ensureContentBoard(input.projectId);
  const column = pickColumn(columns, input.column) ?? pickColumn(columns, "first");
  if (!column) throw new Error("The SEO board has no columns");
  const last = await prisma.task.findFirst({
    where: { columnId: column.id },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  const task = await prisma.task.create({
    data: {
      title: input.title,
      description: input.description,
      projectId: input.projectId,
      subprojectId,
      columnId: column.id,
      creatorId: project.ownerId,
      position: (last?.position ?? -1) + 1,
      dueDate: input.dueDate ?? null,
    },
    select: { id: true },
  });
  if (input.subtasks?.length)
    await prisma.subtask.createMany({ data: input.subtasks.map((title, position) => ({ taskId: task.id, title, position })) });
  return task.id;
}
