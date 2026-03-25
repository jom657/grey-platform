import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

const DONE_NAMES = ["done", "complete", "completed", "finished"];
function isDoneColumn(name: string): boolean {
  const lower = name.toLowerCase();
  return DONE_NAMES.some((d) => lower.includes(d));
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/progress
// Returns task + subtask progress across all subprojects.
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true },
  });
  if (!project) {
    return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  }

  const subprojects = await prisma.subproject.findMany({
    where: { projectId },
    orderBy: { position: "asc" },
    select: {
      id: true,
      name: true,
      columns: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          name: true,
          tasks: {
            select: {
              id: true,
              subtasks: { select: { completed: true } },
            },
          },
        },
      },
    },
  });

  let totalTasks = 0;
  let totalCompleted = 0;
  let totalSubtasks = 0;
  let totalCompletedSubtasks = 0;

  const subprojectStats = subprojects.map((sp) => {
    const columns = sp.columns.map((col) => {
      const taskCount = col.tasks.length;
      const done = isDoneColumn(col.name);
      return { name: col.name, taskCount, isDone: done, tasks: col.tasks };
    });

    const spTotalTasks = columns.reduce((s, c) => s + c.taskCount, 0);
    const spCompletedTasks = columns.filter((c) => c.isDone).reduce((s, c) => s + c.taskCount, 0);

    const allSubtasks = columns.flatMap((c) => c.tasks.flatMap((t) => t.subtasks));
    const spTotalSubtasks = allSubtasks.length;
    const spCompletedSubtasks = allSubtasks.filter((s) => s.completed).length;

    totalTasks += spTotalTasks;
    totalCompleted += spCompletedTasks;
    totalSubtasks += spTotalSubtasks;
    totalCompletedSubtasks += spCompletedSubtasks;

    return {
      id: sp.id,
      name: sp.name,
      totalTasks: spTotalTasks,
      completedTasks: spCompletedTasks,
      progressPercent: spTotalTasks > 0 ? Math.round((spCompletedTasks / spTotalTasks) * 100) : 0,
      columns: columns.map((c) => ({ name: c.name, taskCount: c.taskCount })),
      subtasks: {
        total: spTotalSubtasks,
        completed: spCompletedSubtasks,
        percent: spTotalSubtasks > 0 ? Math.round((spCompletedSubtasks / spTotalSubtasks) * 100) : 0,
      },
    };
  });

  return NextResponse.json({
    success: true,
    data: {
      projectId: project.id,
      name: project.name,
      totals: {
        tasks: totalTasks,
        completedTasks: totalCompleted,
        percent: totalTasks > 0 ? Math.round((totalCompleted / totalTasks) * 100) : 0,
        subtasks: totalSubtasks,
        completedSubtasks: totalCompletedSubtasks,
      },
      subprojects: subprojectStats,
    },
  });
}
