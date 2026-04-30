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
  ArrowUpRight,
  Sparkles,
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

  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  const statCards = [
    {
      label: "Active Projects",
      value: projectCount,
      sub: "In progress now",
      href: "/projects",
      icon: FolderKanban,
      iconClass: "text-primary bg-primary/12",
      glow: "bg-primary/25",
    },
    {
      label: "Total Tasks",
      value: totalTaskCount,
      sub: "Assigned to you",
      href: "/my-tasks?completion=pending",
      icon: CheckCircle2,
      iconClass: "text-accent bg-accent/12",
      glow: "bg-accent/25",
    },
    {
      label: "Urgent / High",
      value: urgentHighCount,
      sub: "Needs attention",
      href: "/my-tasks?priority=URGENT,HIGH",
      icon: AlertTriangle,
      iconClass: "text-amber-500 bg-amber-500/12",
      glow: "bg-amber-500/25",
    },
    {
      label: "Overdue",
      value: overdueCount,
      sub: "Past due date",
      href: "/my-tasks?dueDate=overdue",
      icon: Clock,
      iconClass: "text-rose-500 bg-rose-500/12",
      glow: "bg-rose-500/25",
    },
  ];

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/90">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>{today}</span>
          </p>
          <h1 className="text-[28px] sm:text-[32px] lg:text-[34px] font-bold tracking-tight leading-tight">
            Welcome back, <span className="text-brand-gradient">{session.user.name?.split(" ")[0]}</span>
          </h1>
          <p className="text-sm text-muted-foreground max-w-prose">
            Here&apos;s a snapshot of your projects, priorities, and what needs attention today.
          </p>
        </div>
      </div>

      {/* Rich stat cards — responsive grid, luminous corner accents */}
      <div className="grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map(({ label, value, sub, href, icon: Icon, iconClass, glow }) => (
          <Link key={label} href={href} className="group block">
            <Card className="relative overflow-hidden h-full !py-0 transition-all duration-300 group-hover:-translate-y-0.5 group-hover:border-primary/30 group-hover:shadow-md cursor-pointer">
              {/* Luminous corner accent */}
              <div className={`pointer-events-none absolute -top-14 -right-14 h-36 w-36 rounded-full blur-3xl opacity-60 transition-opacity duration-500 group-hover:opacity-90 ${glow}`} />

              <div className="relative px-5 py-5">
                <div className="flex items-start justify-between mb-5">
                  <div className={`flex h-11 w-11 items-center justify-center rounded-xl shadow-sm ring-1 ring-inset ring-border/40 ${iconClass}`}>
                    <Icon className="h-[19px] w-[19px]" strokeWidth={2} />
                  </div>
                  <ArrowUpRight className="h-4 w-4 text-muted-foreground/40 transition-all group-hover:text-foreground group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </div>
                <p className="text-[40px] leading-none font-bold tabular-nums tracking-tight text-foreground">
                  {value}
                </p>
                <div className="mt-3 space-y-0.5">
                  <p className="text-[13px] font-semibold tracking-tight text-foreground/90">
                    {label}
                  </p>
                  <p className="text-[11px] text-muted-foreground/80">{sub}</p>
                </div>
              </div>
            </Card>
          </Link>
        ))}
      </div>

      {/* Urgent/High Priority + Overdue Tasks */}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        {/* Urgent & High Priority Tasks */}
        <Card className="relative overflow-hidden !py-0">
          <div className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-amber-500/15 blur-3xl" />
          <CardHeader className="relative px-5 pt-5 pb-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/12 text-amber-500 shrink-0 ring-1 ring-inset ring-amber-500/20">
                  <AlertTriangle className="h-[17px] w-[17px]" />
                </div>
                <div className="min-w-0">
                  <CardTitle className="text-[15px] font-semibold tracking-tight">Urgent &amp; High Priority</CardTitle>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {urgentHighTasks.length} task{urgentHighTasks.length !== 1 ? "s" : ""} need attention
                  </p>
                </div>
              </div>
              <Link
                href="/my-tasks"
                className="rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors flex items-center gap-1 shrink-0"
              >
                View all
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </CardHeader>
          <CardContent className="relative p-0">
            {urgentHighTasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center py-12 px-6">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 mb-3 ring-1 ring-inset ring-emerald-500/20">
                  <CheckCircle2 className="h-6 w-6 text-emerald-500" strokeWidth={2} />
                </div>
                <p className="text-sm font-semibold text-foreground/90">All caught up</p>
                <p className="text-[12px] text-muted-foreground mt-1">No urgent tasks right now.</p>
              </div>
            ) : (
              <div className="max-h-[420px] overflow-y-auto scroll-modern">
              <div className="space-y-0.5 px-3 pb-4">
                {urgentHighTasks.map((task) => {
                  const isOverdue =
                    task.dueDate && new Date(task.dueDate) < now;
                  return (
                    <Link
                      key={task.id}
                      href={task.subproject ? `/projects/${task.projectId}/${task.subproject.id}` : `/projects/${task.projectId}`}
                      className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-muted/60 transition-colors group"
                    >
                      <div
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          task.priority === "URGENT"
                            ? "bg-rose-500"
                            : "bg-amber-500"
                        }`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-[13px] font-medium truncate">
                            {task.title}
                          </p>
                          <Badge
                            variant="secondary"
                            className={`shrink-0 text-[10px] font-medium px-1.5 py-0 h-[18px] border-0 ${
                              task.priority === "URGENT"
                                ? "bg-rose-500/10 text-rose-500"
                                : "bg-amber-500/10 text-amber-500"
                            }`}
                          >
                            {task.priority.toLowerCase()}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <FolderKanban className="h-3 w-3 text-muted-foreground/60 shrink-0" />
                          <p className="text-[11px] text-muted-foreground truncate">
                            {task.project.name}
                          </p>
                          {task.subproject && (
                            <>
                              <span className="text-muted-foreground/40">/</span>
                              <p className="text-[11px] text-muted-foreground truncate">
                                {task.subproject.name}
                              </p>
                            </>
                          )}
                        </div>
                      </div>
                      {task.dueDate && (
                        <span
                          className={`text-[11px] font-medium shrink-0 flex items-center gap-1 rounded-md px-1.5 py-0.5 ${
                            isOverdue
                              ? "bg-rose-500/10 text-rose-500"
                              : "bg-muted/70 text-muted-foreground"
                          }`}
                        >
                          <Calendar className="h-3 w-3" />
                          {new Date(task.dueDate).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                          })}
                        </span>
                      )}
                      <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/0 group-hover:text-muted-foreground transition-colors shrink-0" />
                    </Link>
                  );
                })}
              </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Overdue Tasks */}
        <Card className="relative overflow-hidden !py-0">
          <div className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-rose-500/15 blur-3xl" />
          <CardHeader className="relative px-5 pt-5 pb-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/12 text-rose-500 shrink-0 ring-1 ring-inset ring-rose-500/20">
                  <Clock className="h-[17px] w-[17px]" />
                </div>
                <div className="min-w-0">
                  <CardTitle className="text-[15px] font-semibold tracking-tight">Overdue Tasks</CardTitle>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {overdueTasks.length} task{overdueTasks.length !== 1 ? "s" : ""} past due date
                  </p>
                </div>
              </div>
              <Link
                href="/my-tasks"
                className="rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors flex items-center gap-1 shrink-0"
              >
                View all
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </CardHeader>
          <CardContent className="relative p-0">
            {overdueTasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center py-12 px-6">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 mb-3 ring-1 ring-inset ring-emerald-500/20">
                  <CheckCircle2 className="h-6 w-6 text-emerald-500" strokeWidth={2} />
                </div>
                <p className="text-sm font-semibold text-foreground/90">Nothing overdue</p>
                <p className="text-[12px] text-muted-foreground mt-1">Great job staying on top of things.</p>
              </div>
            ) : (
              <div className="max-h-[420px] overflow-y-auto scroll-modern">
              <div className="space-y-0.5 px-3 pb-4">
                {overdueTasks.map((task) => (
                  <Link
                    key={task.id}
                    href={task.subproject ? `/projects/${task.projectId}/${task.subproject.id}` : `/projects/${task.projectId}`}
                    className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-muted/60 transition-colors group"
                  >
                    <div className="h-2 w-2 rounded-full shrink-0 bg-rose-500" />
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-medium truncate">
                        {task.title}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <FolderKanban className="h-3 w-3 text-muted-foreground/60 shrink-0" />
                        <p className="text-[11px] text-muted-foreground truncate">
                          {task.project.name}
                        </p>
                        {task.subproject && (
                          <>
                            <span className="text-muted-foreground/40">/</span>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {task.subproject.name}
                            </p>
                          </>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] font-medium text-rose-500 shrink-0 whitespace-nowrap bg-rose-500/10 rounded-md px-1.5 py-0.5">
                      {formatDistanceToNow(new Date(task.dueDate!), {
                        addSuffix: false,
                      })}{" "}
                      overdue
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/0 group-hover:text-muted-foreground transition-colors shrink-0" />
                  </Link>
                ))}
              </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Project-wide stats ── */}
      <div className="pt-2">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
            <FolderKanban className="h-[15px] w-[15px]" />
          </div>
          <h2 className="text-[15px] font-semibold tracking-tight">{statsLabel}</h2>
          <div className="flex-1 h-px bg-border/60" />
        </div>
        <DashboardStats stats={dashboardStats} />
      </div>
    </div>
  );
}
