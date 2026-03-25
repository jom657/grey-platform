import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string; subprojectId: string }>;
}

const DONE_NAMES = ["done", "complete", "completed", "finished"];
function isDoneColumn(name: string): boolean {
  const lower = name.toLowerCase();
  return DONE_NAMES.some((d) => lower.includes(d));
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/subprojects/[subprojectId]/progress
// Returns task + subtask progress for a single subproject.
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId, subprojectId } = await params;

  const subproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    select: {
      id: true,
      name: true,
      projectId: true,
      columns: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          name: true,
          tasks: {
            select: {
              id: true,
              title: true,
              priority: true,
              dueDate: true,
              subtasks: { select: { completed: true } },
            },
          },
        },
      },
    },
  });

  if (!subproject || subproject.projectId !== projectId) {
    return NextResponse.json({ success: false, error: "Subproject not found" }, { status: 404 });
  }

  const columns = subproject.columns.map((col) => {
    const done = isDoneColumn(col.name);
    return { name: col.name, taskCount: col.tasks.length, isDone: done, tasks: col.tasks };
  });

  const totalTasks = columns.reduce((s, c) => s + c.taskCount, 0);
  const completedTasks = columns.filter((c) => c.isDone).reduce((s, c) => s + c.taskCount, 0);
  const completedTaskList = columns
    .filter((c) => c.isDone)
    .flatMap((c) =>
      c.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        priority: t.priority,
        dueDate: t.dueDate,
        column: c.name,
      }))
    );

  const allSubtasks = columns.flatMap((c) => c.tasks.flatMap((t) => t.subtasks));
  const totalSubtasks = allSubtasks.length;
  const completedSubtasks = allSubtasks.filter((s) => s.completed).length;

  return NextResponse.json({
    success: true,
    data: {
      id: subproject.id,
      name: subproject.name,
      totalTasks,
      completedTasks,
      progressPercent: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
      columns: columns.map((c) => ({ name: c.name, taskCount: c.taskCount })),
      subtasks: {
        total: totalSubtasks,
        completed: completedSubtasks,
        percent: totalSubtasks > 0 ? Math.round((completedSubtasks / totalSubtasks) * 100) : 0,
      },
      completedTaskList,
    },
  });
}
