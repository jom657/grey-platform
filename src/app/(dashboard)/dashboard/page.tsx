import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  FolderKanban,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Calendar,
  ArrowRight,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { DashboardStats, type DashboardStatsData } from "@/components/dashboard/dashboard-stats";

export default async function DashboardPage() {
  const session = await auth();

  if (!session?.user) {
    return null;
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const isAdmin = currentUser?.role === "ADMIN";
  const isAdminOrManager = currentUser?.role === "ADMIN" || currentUser?.role === "MANAGER";

  // Always filter by assignment — dashboard is personal for every user
  const userTaskOr = [
    { assignees: { some: { id: session.user.id } } },
    { subtasks: { some: { assigneeId: session.user.id } } },
  ];

  const projectOr = isAdmin
    ? undefined
    : [
        { ownerId: session.user.id },
        { members: { some: { id: session.user.id } } },
      ];

  // Stats section: admin/manager see all; member/client see only their projects
  const statsProjectFilter = isAdminOrManager
    ? {}
    : {
        OR: [
          { ownerId: session.user.id },
          { members: { some: { id: session.user.id } } },
        ],
      };

  const now = new Date();

  const [
    totalTaskCount,
    urgentHighCount,
    overdueCount,
    urgentHighTasks,
    overdueTasks,
    projectCount,
    // ── Stats section ──
    statsTotalTasks,
    statsCompletedTasks,
    statsOverdueTasks,
    statsOpenTasksWithAssignees,
    statsProjectStatuses,
  ] = await Promise.all([
    // Total task count (exclude completed projects)
    prisma.task.count({
      where: {
        OR: userTaskOr,
        project: { status: { not: "COMPLETED" } },
      },
    }),

    // Urgent + High priority count (exclude Done/Completed columns & completed projects)
    prisma.task.count({
      where: {
        OR: userTaskOr,
        priority: { in: ["URGENT", "HIGH"] },
        column: { name: { notIn: ["Done", "Completed"] } },
        project: { status: { not: "COMPLETED" } },
      },
    }),

    // Overdue count (exclude Done/Completed columns & completed projects)
    prisma.task.count({
      where: {
        OR: userTaskOr,
        dueDate: { lt: now },
        column: { name: { notIn: ["Done", "Completed"] } },
        project: { status: { not: "COMPLETED" } },
      },
    }),

    // Urgent/High priority task list (up to 8)
    prisma.task.findMany({
      where: {
        OR: userTaskOr,
        priority: { in: ["URGENT", "HIGH"] },
        column: { name: { notIn: ["Done", "Completed"] } },
        project: { status: { not: "COMPLETED" } },
      },
      include: {
        project: { select: { id: true, name: true } },
        subproject: { select: { id: true, name: true } },
        column: { select: { name: true } },
      },
      orderBy: [{ priority: "desc" }, { dueDate: "asc" }],
      take: 8,
    }),

    // Overdue task list (up to 8)
    prisma.task.findMany({
      where: {
        OR: userTaskOr,
        dueDate: { lt: now },
        column: { name: { notIn: ["Done", "Completed"] } },
        project: { status: { not: "COMPLETED" } },
      },
      include: {
        project: { select: { id: true, name: true } },
        subproject: { select: { id: true, name: true } },
        column: { select: { name: true } },
      },
      orderBy: { dueDate: "asc" },
      take: 8,
    }),

    // Active project count (exclude completed)
    prisma.project.count({
      where: {
        OR: projectOr,
        status: { not: "COMPLETED" },
      },
    }),

    // ── Stats: all tasks across visible projects ──
    prisma.task.count({
      where: { project: statsProjectFilter },
    }),

    // ── Stats: tasks in Done/Completed columns (completed) ──
    prisma.task.count({
      where: {
        project: statsProjectFilter,
        column: { name: { in: ["Done", "Completed"] } },
      },
    }),

    // ── Stats: overdue across visible projects ──
    prisma.task.count({
      where: {
        project: { ...statsProjectFilter, status: { not: "COMPLETED" } },
        column: { name: { notIn: ["Done", "Completed"] } },
        dueDate: { lt: now },
      },
    }),

    // ── Stats: open tasks with assignees (for chart) ──
    prisma.task.findMany({
      where: {
        project: { ...statsProjectFilter, status: { not: "COMPLETED" } },
        column: { name: { notIn: ["Done", "Completed"] } },
      },
      select: {
        assignees: {
          select: { id: true, name: true, isActive: true },
        },
      },
    }),

    // ── Stats: project count grouped by status ──
    prisma.project.groupBy({
      by: ["status"],
      where: statsProjectFilter,
      _count: { id: true },
    }),
  ]);

  // ── Compute stats ──────────────────────────────────────────────────────────
  const statsOpenTasks = statsTotalTasks - statsCompletedTasks;

  const assigneeMap = new Map<string, { name: string | null; count: number; isDeactivated: boolean }>();
  for (const task of statsOpenTasksWithAssignees) {
    for (const a of task.assignees) {
      const entry = assigneeMap.get(a.id);
      if (entry) {
        entry.count++;
      } else {
        assigneeMap.set(a.id, {
          name: a.name,
          count: 1,
          isDeactivated: !a.isActive,
        });
      }
    }
  }

  const tasksByAssignee = Array.from(assigneeMap.entries())
    .map(([id, v]) => ({
      id,
      name: v.name ?? "Unknown",
      count: v.count,
      isDeactivated: v.isDeactivated,
    }))
    .sort((a, b) => b.count - a.count);

  const projectsByStatus = statsProjectStatuses.map((g) => ({
    status: g.status,
    count: g._count.id,
  }));

  const dashboardStats: DashboardStatsData = {
    totalTasks: statsTotalTasks,
    openTasks: statsOpenTasks,
    overdueTasks: statsOverdueTasks,
    completedTasks: statsCompletedTasks,
    tasksByAssignee,
    projectsByStatus,
  };

  const statsLabel = isAdminOrManager ? "All Projects Overview" : "My Projects Overview";

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold">
          Welcome back, {session.user.name?.split(" ")[0]}!
        </h1>
        <p className="text-muted-foreground">
          Here&apos;s an overview of your work.
        </p>
      </div>

      {/* Stat Cards */}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <Link href="/projects" className="block">
          <Card className="border-t-4 border-t-primary shadow-md transition-all hover:shadow-lg hover:-translate-y-1 cursor-pointer">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Active Projects
              </CardTitle>
              <div className="rounded-full bg-primary/10 p-2">
                <FolderKanban className="h-5 w-5 text-primary" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-brand-gradient">
                {projectCount}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Active projects
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/my-tasks?completion=pending" className="block">
          <Card className="border-t-4 border-t-accent shadow-md transition-all hover:shadow-lg hover:-translate-y-1 cursor-pointer">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Tasks</CardTitle>
              <div className="rounded-full bg-accent/10 p-2">
                <CheckCircle2 className="h-5 w-5 text-accent" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-brand-gradient">
                {totalTaskCount}
              </div>
              <p className="text-xs text-muted-foreground mt-1">All your tasks</p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/my-tasks?priority=URGENT,HIGH" className="block">
          <Card className="border-t-4 border-t-orange-500 shadow-md transition-all hover:shadow-lg hover:-translate-y-1 cursor-pointer">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Urgent / High
              </CardTitle>
              <div className="rounded-full bg-orange-500/10 p-2">
                <AlertTriangle className="h-5 w-5 text-orange-500" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-orange-500">
                {urgentHighCount}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Needs attention
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/my-tasks?dueDate=overdue" className="block">
          <Card className="border-t-4 border-t-red-500 shadow-md transition-all hover:shadow-lg hover:-translate-y-1 cursor-pointer">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Overdue</CardTitle>
              <div className="rounded-full bg-red-500/10 p-2">
                <Clock className="h-5 w-5 text-red-500" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-red-500">
                {overdueCount}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Past due date</p>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Urgent/High Priority + Overdue Tasks */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Urgent & High Priority Tasks */}
        <Card className="border-l-4 border-l-orange-500 shadow-md overflow-hidden">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="rounded-lg bg-orange-500/10 p-1.5">
                  <AlertTriangle className="h-4 w-4 text-orange-500" />
                </div>
                <div>
                  <CardTitle className="text-base">Urgent & High Priority</CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {urgentHighTasks.length} task{urgentHighTasks.length !== 1 ? "s" : ""} need attention
                  </p>
                </div>
              </div>
              <Link
                href="/my-tasks"
                className="text-xs text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
              >
                View all
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {urgentHighTasks.length === 0 ? (
              <div className="text-center py-8 px-6">
                <CheckCircle2 className="h-10 w-10 text-green-500/30 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">
                  No urgent tasks — you&apos;re all caught up!
                </p>
              </div>
            ) : (
              <div className="max-h-[400px] overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-transparent hover:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/25">
              <div className="space-y-1.5 px-6 pb-6">
                {urgentHighTasks.map((task) => {
                  const isOverdue =
                    task.dueDate && new Date(task.dueDate) < now;
                  return (
                    <Link
                      key={task.id}
                      href={task.subproject ? `/projects/${task.projectId}/${task.subproject.id}` : `/projects/${task.projectId}`}
                      className="flex items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 hover:bg-muted/60 hover:border-border/50 transition-all group"
                    >
                      <div
                        className={`h-2.5 w-2.5 rounded-full shrink-0 ring-4 ${
                          task.priority === "URGENT"
                            ? "bg-red-500 ring-red-500/10"
                            : "bg-orange-500 ring-orange-500/10"
                        }`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium truncate">
                            {task.title}
                          </p>
                          <Badge
                            variant="secondary"
                            className={`shrink-0 text-[10px] px-1.5 py-0 h-4 ${
                              task.priority === "URGENT"
                                ? "bg-red-500/10 text-red-500 border-red-500/20"
                                : "bg-orange-500/10 text-orange-500 border-orange-500/20"
                            }`}
                          >
                            {task.priority.toLowerCase()}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <FolderKanban className="h-3 w-3 text-muted-foreground/60 shrink-0" />
                          <p className="text-xs text-muted-foreground truncate">
                            {task.project.name}
                          </p>
                          {task.subproject && (
                            <>
                              <span className="text-muted-foreground/40">›</span>
                              <p className="text-xs text-muted-foreground truncate">
                                {task.subproject.name}
                              </p>
                            </>
                          )}
                        </div>
                      </div>
                      {task.dueDate && (
                        <span
                          className={`text-[11px] shrink-0 flex items-center gap-1 rounded-md px-1.5 py-0.5 ${
                            isOverdue
                              ? "bg-red-500/10 text-red-500"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          <Calendar className="h-3 w-3" />
                          {new Date(task.dueDate).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                          })}
                        </span>
                      )}
                      <ArrowRight className="h-4 w-4 text-muted-foreground/0 group-hover:text-muted-foreground transition-colors shrink-0" />
                    </Link>
                  );
                })}
              </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Overdue Tasks */}
        <Card className="border-l-4 border-l-red-500 shadow-md overflow-hidden">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="rounded-lg bg-red-500/10 p-1.5">
                  <Clock className="h-4 w-4 text-red-500" />
                </div>
                <div>
                  <CardTitle className="text-base">Overdue Tasks</CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {overdueTasks.length} task{overdueTasks.length !== 1 ? "s" : ""} past due date
                  </p>
                </div>
              </div>
              <Link
                href="/my-tasks"
                className="text-xs text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
              >
                View all
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {overdueTasks.length === 0 ? (
              <div className="text-center py-8 px-6">
                <CheckCircle2 className="h-10 w-10 text-green-500/30 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">
                  No overdue tasks — great job!
                </p>
              </div>
            ) : (
              <div className="max-h-[400px] overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-transparent hover:[&::-webkit-scrollbar-thumb]:bg-muted-foreground/25">
              <div className="space-y-1.5 px-6 pb-6">
                {overdueTasks.map((task) => (
                  <Link
                    key={task.id}
                    href={task.subproject ? `/projects/${task.projectId}/${task.subproject.id}` : `/projects/${task.projectId}`}
                    className="flex items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 hover:bg-muted/60 hover:border-border/50 transition-all group"
                  >
                    <div className="rounded-full bg-red-500/10 p-1 shrink-0">
                      <AlertTriangle className="h-3.5 w-3.5 text-red-500" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">
                        {task.title}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <FolderKanban className="h-3 w-3 text-muted-foreground/60 shrink-0" />
                        <p className="text-xs text-muted-foreground truncate">
                          {task.project.name}
                        </p>
                        {task.subproject && (
                          <>
                            <span className="text-muted-foreground/40">›</span>
                            <p className="text-xs text-muted-foreground truncate">
                              {task.subproject.name}
                            </p>
                          </>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] text-red-500 shrink-0 whitespace-nowrap bg-red-500/10 rounded-md px-1.5 py-0.5">
                      {formatDistanceToNow(new Date(task.dueDate!), {
                        addSuffix: false,
                      })}{" "}
                      overdue
                    </span>
                    <ArrowRight className="h-4 w-4 text-muted-foreground/0 group-hover:text-muted-foreground transition-colors shrink-0" />
                  </Link>
                ))}
              </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Project-wide stats ── */}
      <div>
        <h2 className="text-xl font-semibold mb-4">{statsLabel}</h2>
        <DashboardStats stats={dashboardStats} />
      </div>
    </div>
  );
}
