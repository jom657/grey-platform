import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";
import { Priority } from "@prisma/client";

const DEFAULT_TEMPLATE_COLUMNS = [
  { name: "To Do", color: "#6366f1" },
  { name: "In Progress", color: "#f59e0b" },
  { name: "Done", color: "#22c55e" },
];

const VALID_PRIORITIES: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

interface ColumnInput {
  name: string;
  color: string;
}

interface SubtaskLinkInput {
  url: string;
  title: string | null;
}

interface SubtaskInput {
  title: string;
  description: string | null;
  assigneeId: string | null;
  links: SubtaskLinkInput[];
}

interface TaskInput {
  title: string;
  description: string | null;
  columnName: string;
  priority: Priority;
  dueDays: number | null;
  assigneeIds: string[];
  departmentIds: string[];
  defaultEmailTemplateId: string | null;
  subtasks: SubtaskInput[];
}

function parseColumns(raw: unknown): ColumnInput[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) return null;
  const out: ColumnInput[] = [];
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    const obj = c as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) continue;
    const color =
      typeof obj.color === "string" && obj.color.trim() ? obj.color.trim() : "#6366f1";
    out.push({ name, color });
  }
  return out;
}

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string" && v.length > 0);
}

function parseSubtasks(raw: unknown): SubtaskInput[] {
  if (!Array.isArray(raw)) return [];
  const out: SubtaskInput[] = [];
  for (const s of raw) {
    if (!s || typeof s !== "object") continue;
    const obj = s as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    if (!title) continue;
    const description =
      typeof obj.description === "string" ? obj.description.trim() || null : null;
    const assigneeId = typeof obj.assigneeId === "string" ? obj.assigneeId : null;
    const links: SubtaskLinkInput[] = [];
    if (Array.isArray(obj.links)) {
      for (const l of obj.links) {
        if (!l || typeof l !== "object") continue;
        const lo = l as Record<string, unknown>;
        const url = typeof lo.url === "string" ? lo.url.trim() : "";
        if (!url) continue;
        const linkTitle =
          typeof lo.title === "string" ? lo.title.trim() || null : null;
        links.push({ url, title: linkTitle });
      }
    }
    out.push({ title, description, assigneeId, links });
  }
  return out;
}

function parseTasks(raw: unknown): TaskInput[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  const out: TaskInput[] = [];
  for (const t of raw) {
    if (!t || typeof t !== "object") continue;
    const obj = t as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    const columnName = typeof obj.columnName === "string" ? obj.columnName.trim() : "";
    if (!title || !columnName) continue;
    const description =
      typeof obj.description === "string" ? obj.description.trim() || null : null;
    const priorityRaw = typeof obj.priority === "string" ? obj.priority.toUpperCase() : "MEDIUM";
    const priority = (VALID_PRIORITIES as string[]).includes(priorityRaw)
      ? (priorityRaw as Priority)
      : "MEDIUM";
    const dueDays =
      typeof obj.dueDays === "number" && Number.isFinite(obj.dueDays) && obj.dueDays >= 0
        ? Math.floor(obj.dueDays)
        : null;
    const defaultEmailTemplateId =
      typeof obj.defaultEmailTemplateId === "string" ? obj.defaultEmailTemplateId : null;
    out.push({
      title,
      description,
      columnName,
      priority,
      dueDays,
      assigneeIds: parseStringArray(obj.assigneeIds),
      departmentIds: parseStringArray(obj.departmentIds),
      defaultEmailTemplateId,
      subtasks: parseSubtasks(obj.subtasks),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// POST /api/ext/templates — Create a project template (fully nested)
// Body: {
//   name: string,                            // required
//   description?: string,
//   createdById: string,                     // required, must be an existing user
//   columns?: [{ name, color? }],            // defaults to To Do / In Progress / Done
//   tasks?: [{
//     title, columnName, description?, priority?, dueDays?,
//     assigneeIds?, departmentIds?, defaultEmailTemplateId?,
//     subtasks?: [{ title, description?, assigneeId?, links?: [{ url, title? }] }]
//   }]
// }
// Tasks reference columns by name (case-insensitive). Tasks whose columnName
// does not match any column in the template are skipped.
// ---------------------------------------------------------------------------
export async function POST(request: Request) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() || null : null;
  const createdById = typeof body.createdById === "string" ? body.createdById : "";

  if (!name) {
    return NextResponse.json(
      { success: false, error: "name is required" },
      { status: 400 }
    );
  }
  if (!createdById) {
    return NextResponse.json(
      { success: false, error: "createdById is required" },
      { status: 400 }
    );
  }

  const parsedColumns = parseColumns(body.columns);
  if (parsedColumns === null) {
    return NextResponse.json(
      { success: false, error: "columns must be an array" },
      { status: 400 }
    );
  }
  const columnsToCreate =
    parsedColumns.length > 0 ? parsedColumns : DEFAULT_TEMPLATE_COLUMNS;

  const parsedTasks = parseTasks(body.tasks);
  if (parsedTasks === null) {
    return NextResponse.json(
      { success: false, error: "tasks must be an array" },
      { status: 400 }
    );
  }

  // Reject tasks pointing at a column not in this template
  const columnNameSet = new Set(columnsToCreate.map((c) => c.name.toLowerCase()));
  const orphanedTasks = parsedTasks.filter(
    (t) => !columnNameSet.has(t.columnName.toLowerCase())
  );
  if (orphanedTasks.length > 0) {
    return NextResponse.json(
      {
        success: false,
        error: `tasks reference unknown columnName(s): ${[
          ...new Set(orphanedTasks.map((t) => t.columnName)),
        ].join(", ")}`,
      },
      { status: 400 }
    );
  }

  try {
    const creator = await prisma.user.findUnique({
      where: { id: createdById },
      select: { id: true, isActive: true },
    });
    if (!creator || !creator.isActive) {
      return NextResponse.json(
        { success: false, error: "createdById user not found or inactive" },
        { status: 404 }
      );
    }

    const template = await prisma.$transaction(async (tx) => {
      const created = await tx.projectTemplate.create({
        data: {
          name,
          description,
          createdById,
          columns: {
            create: columnsToCreate.map((c, i) => ({
              name: c.name,
              color: c.color,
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

      // Track per-column task position
      const perColumnIndex = new Map<string, number>();

      for (const t of parsedTasks) {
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

      return created;
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          templateId: template.id,
          name: template.name,
          columnCount: columnsToCreate.length,
          taskCount: parsedTasks.length,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[API] POST /api/ext/templates error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to create template" },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// GET /api/ext/templates?q=...&limit=20 — Search templates by name
// ---------------------------------------------------------------------------
export async function GET(request: Request) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const limitParam = parseInt(searchParams.get("limit") ?? "20", 10);
  const limit = Math.max(1, Math.min(isNaN(limitParam) ? 20 : limitParam, 100));

  try {
    const templates = await prisma.projectTemplate.findMany({
      where: q
        ? { name: { contains: q, mode: "insensitive" } }
        : undefined,
      select: {
        id: true,
        name: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        createdBy: { select: { id: true, name: true, email: true } },
        _count: { select: { columns: true, tasks: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: limit,
    });

    const data = templates.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      createdBy: t.createdBy,
      columnCount: t._count.columns,
      taskCount: t._count.tasks,
    }));

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error("[API] GET /api/ext/templates error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to list templates" },
      { status: 500 }
    );
  }
}
