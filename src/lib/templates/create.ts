import prisma from "@/lib/prisma";
import { Priority } from "@prisma/client";

export const DEFAULT_TEMPLATE_COLUMNS: CreateTemplateColumn[] = [
  { name: "To Do", color: "#6366f1" },
  { name: "In Progress", color: "#f59e0b" },
  { name: "Done", color: "#22c55e", isDone: true },
];

export interface CreateTemplateColumn {
  name: string;
  color: string;
  /** Finished column: tasks moved here get completedAt. */
  isDone?: boolean;
}

export interface CreateTemplateSubtaskLink {
  url: string;
  title: string | null;
}

export interface CreateTemplateSubtask {
  title: string;
  description: string | null;
  assigneeId: string | null;
  links: CreateTemplateSubtaskLink[];
}

export interface CreateTemplateTask {
  title: string;
  description: string | null;
  columnName: string;
  priority: Priority;
  dueDays: number | null;
  assigneeIds: string[];
  departmentIds: string[];
  defaultEmailTemplateId: string | null;
  subtasks: CreateTemplateSubtask[];
}

export interface CreateTemplateInput {
  name: string;
  description: string | null;
  createdById: string;
  columns: CreateTemplateColumn[];
  tasks: CreateTemplateTask[];
}

export interface CreateTemplateResult {
  templateId: string;
  name: string;
  columnCount: number;
  taskCount: number;
}

export class TemplateValidationError extends Error {
  constructor(message: string, public statusCode: 400 | 404) {
    super(message);
    this.name = "TemplateValidationError";
  }
}

/**
 * Create a project template with nested columns + tasks + subtasks + links in a
 * single transaction. Used by the external REST route and the MCP tool — the
 * core write path is shared so they can't drift apart.
 *
 * Throws TemplateValidationError(400) when task columnNames don't match any
 * column in the template, and TemplateValidationError(404) when createdById
 * doesn't resolve to an active user. Any other failure propagates as a normal
 * exception (callers map to 500).
 */
export async function createTemplateFromPayload(
  input: CreateTemplateInput
): Promise<CreateTemplateResult> {
  // Reject tasks pointing at a column not in this template
  const columnNameSet = new Set(
    input.columns.map((c) => c.name.toLowerCase())
  );
  const orphans = input.tasks.filter(
    (t) => !columnNameSet.has(t.columnName.toLowerCase())
  );
  if (orphans.length > 0) {
    throw new TemplateValidationError(
      `tasks reference unknown columnName(s): ${[
        ...new Set(orphans.map((t) => t.columnName)),
      ].join(", ")}`,
      400
    );
  }

  const creator = await prisma.user.findUnique({
    where: { id: input.createdById },
    select: { id: true, isActive: true },
  });
  if (!creator || !creator.isActive) {
    throw new TemplateValidationError(
      "createdById user not found or inactive",
      404
    );
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.projectTemplate.create({
      data: {
        name: input.name,
        description: input.description,
        createdById: input.createdById,
        columns: {
          create: input.columns.map((c, i) => ({
            name: c.name,
            color: c.color,
            isDone: c.isDone ?? false,
            position: i,
          })),
        },
      },
      include: { columns: true },
    });

    const columnIdByName = new Map<string, string>();
    for (const col of created.columns) {
      columnIdByName.set(col.name.toLowerCase(), col.id);
    }

    const perColumnIndex = new Map<string, number>();

    for (const t of input.tasks) {
      const columnId = columnIdByName.get(t.columnName.toLowerCase());
      if (!columnId) continue;

      const nextPos = perColumnIndex.get(columnId) ?? 0;
      perColumnIndex.set(columnId, nextPos + 1);

      await tx.templateTask.create({
        data: {
          title: t.title,
          description: t.description,
          position: nextPos,
          priority: t.priority,
          dueDays: t.dueDays,
          templateId: created.id,
          columnId,
          defaultEmailTemplateId: t.defaultEmailTemplateId,
          ...(t.assigneeIds.length > 0 && {
            assignees: { connect: t.assigneeIds.map((id) => ({ id })) },
          }),
          ...(t.departmentIds.length > 0 && {
            departments: { connect: t.departmentIds.map((id) => ({ id })) },
          }),
          ...(t.subtasks.length > 0 && {
            subtasks: {
              create: t.subtasks.map((s, si) => ({
                title: s.title,
                description: s.description,
                position: si,
                assigneeId: s.assigneeId,
                ...(s.links.length > 0 && {
                  links: {
                    create: s.links.map((l, li) => ({
                      url: l.url,
                      title: l.title,
                      position: li,
                    })),
                  },
                }),
              })),
            },
          }),
        },
      });
    }

    return {
      templateId: created.id,
      name: created.name,
      columnCount: input.columns.length,
      taskCount: input.tasks.length,
    };
  });
}
