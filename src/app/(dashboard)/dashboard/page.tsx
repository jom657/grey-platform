import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import Link from "next/link";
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
import {
  differenceInDays,
  differenceInMonths,
  subWeeks,
  subMonths,
  subDays,
  startOfWeek,
  startOfMonth,
  startOfDay,
} from "date-fns";
import {
  CompanyPulse,
  type CompanyPulseData,
  type ProjectAttentionRow,
} from "@/components/dashboard/company-pulse";

function formatOverdue(date: Date): string {
  const now = new Date();
  const days = differenceInDays(now, date);
  if (days < 1) return "< 1 day";
  if (days === 1) return "1 day";
  if (days < 7) return `${days} days`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return weeks === 1 ? "1 week" : `${weeks} weeks`;
  }
  const months = differenceInMonths(now, date);
  return months === 1 ? "1 month" : `${months} months`;
}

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
  // 12 months covers the longest granularity (monthly view); we re-bucket on the server
  const oneYearAgo = subMonths(now, 12);

  const [
    totalTaskCount,
    urgentHighCount,
    overdueCount,
    urgentHighTasks,
    overdueTasks,
    projectCount,
    // ── Company Pulse (admin/manager only) ──
    pulseOverdueTotal,
    pulseProjectStatuses,
    pulseOpenTasksWithAssignees,
    pulseProjectsWithTasks,
    pulseCompletions,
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

    // ── Pulse: total overdue across all visible projects ──
    isAdminOrManager
      ? prisma.task.count({
          where: {
            project: { ...statsProjectFilter, status: { not: "COMPLETED" } },
            column: { name: { notIn: ["Done", "Completed"] } },
            dueDate: { lt: now },
          },
        })
      : Promise.resolve(0),

    // ── Pulse: project counts grouped by status (pipeline funnel) ──
    isAdminOrManager
      ? prisma.project.groupBy({
          by: ["status"],
          where: statsProjectFilter,
          _count: { id: true },
        })
      : Promise.resolve(
          [] as { status: string; _count: { id: number } }[]
        ),

    // ── Pulse: open tasks → workload distribution by assignee ──
    isAdminOrManager
      ? prisma.task.findMany({
          where: {
            project: { ...statsProjectFilter, status: { not: "COMPLETED" } },
            column: { name: { notIn: ["Done", "Completed"] } },
          },
          select: {
            assignees: {
              select: { id: true, name: true, image: true, isActive: true },
            },
          },
        })
      : Promise.resolve(
          [] as {
            assignees: {
              id: string;
              name: string | null;
              image: string | null;
              isActive: boolean;
            }[];
          }[]
        ),

    // ── Pulse: active projects + their tasks (for top-5 attention lists) ──
    isAdminOrManager
      ? prisma.project.findMany({
          where: { ...statsProjectFilter, status: { not: "COMPLETED" } },
          select: {
            id: true,
            name: true,
            owner: { select: { name: true, image: true } },
            tasks: {
              select: {
                priority: true,
                dueDate: true,
                column: { select: { name: true } },
              },
            },
          },
        })
      : Promise.resolve(
          [] as {
            id: string;
            name: string;
            owner: { name: string | null; image: string | null };
            tasks: {
              priority: string;
              dueDate: Date | null;
              column: { name: string };
            }[];
          }[]
        ),

    // ── Pulse: completed tasks in last 12 months (throughput, all granularities) ──
    isAdminOrManager
      ? prisma.task.findMany({
          where: {
            project: statsProjectFilter,
            column: { name: { in: ["Done", "Completed"] } },
            updatedAt: { gte: oneYearAgo },
          },
          select: { updatedAt: true },
        })
      : Promise.resolve([] as { updatedAt: Date }[]),
  ]);

  // ── Compute Company Pulse data ─────────────────────────────────────────────
  let companyPulse: CompanyPulseData | null = null;

  if (isAdminOrManager) {
    // Workload — open tasks by assignee, sorted desc, includes inactive flag
    const assigneeMap = new Map<
      string,
      {
        name: string | null;
        image: string | null;
        count: number;
        isDeactivated: boolean;
      }
    >();
    for (const task of pulseOpenTasksWithAssignees) {
      for (const a of task.assignees) {
        const entry = assigneeMap.get(a.id);
        if (entry) {
          entry.count++;
        } else {
          assigneeMap.set(a.id, {
            name: a.name,
            image: a.image,
            count: 1,
            isDeactivated: !a.isActive,
          });
        }
      }
    }
    const workload = Array.from(assigneeMap.entries())
      .map(([id, v]) => ({
        id,
        name: v.name ?? "Unknown",
        image: v.image,
        count: v.count,
        isDeactivated: v.isDeactivated,
      }))
      .sort((a, b) => b.count - a.count);

    // Pipeline — project counts by status
    const pipeline = pulseProjectStatuses.map((g) => ({
      status: g.status,
      count: g._count.id,
    }));

    // Per-project attention metrics — compute once, project two top-5 lists
    const projectMetrics = pulseProjectsWithTasks.map((p) => {
      const totalTasks = p.tasks.length;
      const overdueCount = p.tasks.filter(
        (t) =>
          t.dueDate &&
          t.dueDate < now &&
          !["Done", "Completed"].includes(t.column.name)
      ).length;
      const urgentCount = p.tasks.filter(
        (t) =>
          (t.priority === "URGENT" || t.priority === "HIGH") &&
          !["Done", "Completed"].includes(t.column.name)
      ).length;
      return {
        id: p.id,
        name: p.name,
        ownerName: p.owner.name,
        ownerImage: p.owner.image,
        totalTasks,
        overdueCount,
        urgentCount,
      };
    });

    const topOverdue: ProjectAttentionRow[] = projectMetrics
      .filter((p) => p.overdueCount > 0)
      .sort((a, b) => b.overdueCount - a.overdueCount)
      .slice(0, 5)
      .map((p) => ({
        id: p.id,
        name: p.name,
        ownerName: p.ownerName,
        ownerImage: p.ownerImage,
        count: p.overdueCount,
        totalTasks: p.totalTasks,
      }));

    const topUrgent: ProjectAttentionRow[] = projectMetrics
      .filter((p) => p.urgentCount > 0)
      .sort((a, b) => b.urgentCount - a.urgentCount)
      .slice(0, 5)
      .map((p) => ({
        id: p.id,
        name: p.name,
        ownerName: p.ownerName,
        ownerImage: p.ownerImage,
        count: p.urgentCount,
        totalTasks: p.totalTasks,
      }));

    // Throughput — bucket completions at three granularities for client toggle
    const dailyMap = new Map<string, number>();
    const weeklyMap = new Map<string, number>();
    const monthlyMap = new Map<string, number>();
    for (const t of pulseCompletions) {
      const dKey = startOfDay(t.updatedAt).toISOString();
      const wKey = startOfWeek(t.updatedAt, { weekStartsOn: 1 }).toISOString();
      const mKey = startOfMonth(t.updatedAt).toISOString();
      dailyMap.set(dKey, (dailyMap.get(dKey) ?? 0) + 1);
      weeklyMap.set(wKey, (weeklyMap.get(wKey) ?? 0) + 1);
      monthlyMap.set(mKey, (monthlyMap.get(mKey) ?? 0) + 1);
    }

    const daily: { date: string; count: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const date = startOfDay(subDays(now, i)).toISOString();
      daily.push({ date, count: dailyMap.get(date) ?? 0 });
    }
    const weekly: { date: string; count: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const date = startOfWeek(subWeeks(now, i), {
        weekStartsOn: 1,
      }).toISOString();
      weekly.push({ date, count: weeklyMap.get(date) ?? 0 });
    }
    const monthly: { date: string; count: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const date = startOfMonth(subMonths(now, i)).toISOString();
      monthly.push({ date, count: monthlyMap.get(date) ?? 0 });
    }

    companyPulse = {
      totalOverdue: pulseOverdueTotal,
      topOverdue,
      topUrgent,
      workload,
      pipeline,
      throughput: { daily, weekly, monthly },
    };
  }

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
      iconClass: "bg-primary/12 text-primary ring-primary/20",
      accentLine: "via-primary/50",
      glow: "bg-primary/[0.08] dark:bg-primary/[0.12]",
    },
    {
      label: "Total Tasks",
      value: totalTaskCount,
      sub: "Assigned to you",
      href: "/my-tasks?completion=pending",
      icon: CheckCircle2,
      iconClass: "bg-accent/12 text-accent ring-accent/20",
      accentLine: "via-accent/50",
      glow: "bg-accent/[0.08] dark:bg-accent/[0.12]",
    },
    {
      label: "Urgent / High",
      value: urgentHighCount,
      sub: "Needs attention",
      href: "/my-tasks?priority=URGENT,HIGH",
      icon: AlertTriangle,
      iconClass: "bg-amber-500/12 text-amber-500 ring-amber-500/25",
      accentLine: "via-amber-500/50",
      glow: "bg-amber-500/[0.08] dark:bg-amber-500/[0.12]",
    },
    {
      label: "Overdue",
      value: overdueCount,
      sub: "Past due date",
      href: "/my-tasks?dueDate=overdue",
      icon: Clock,
      iconClass: "bg-rose-500/12 text-rose-500 ring-rose-500/25",
      accentLine: "via-rose-500/50",
      glow: "bg-rose-500/[0.08] dark:bg-rose-500/[0.12]",
    },
  ];

  // Shared chrome class lists (PulseCard surface) — kept inline since this is a
  // server component and the values are static. See docs/ui-patterns.md.
  const PULSE_SURFACE = [
    "relative isolate overflow-hidden rounded-2xl",
    "ring-1 ring-border/70 dark:ring-foreground/[0.08]",
    "bg-gradient-to-b from-primary/[0.04] via-card to-card",
    "dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015]",
    "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
    "dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]",
  ].join(" ");

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="space-y-1.5">
          <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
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

      {/* Stat cards — premium PulseCard chrome with semantic accents */}
      <div className="grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map(
          ({ label, value, sub, href, icon: Icon, iconClass, accentLine, glow }) => (
            <Link key={label} href={href} className="group block">
              <div
                className={`${PULSE_SURFACE} h-full transition-all duration-300 group-hover:-translate-y-0.5 group-hover:ring-primary/30 dark:group-hover:ring-primary/30 cursor-pointer`}
              >
                {/* Top accent line — semantic */}
                <span
                  aria-hidden
                  className={`pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent ${accentLine} to-transparent`}
                />
                {/* Corner glow — semantic, intensifies on hover */}
                <span
                  aria-hidden
                  className={`pointer-events-none absolute -top-16 -right-16 h-40 w-40 rounded-full blur-3xl transition-opacity duration-500 opacity-80 dark:opacity-0 group-hover:opacity-100 dark:group-hover:opacity-0 ${glow}`}
                />

                <div className="relative px-5 py-5">
                  <div className="flex items-start justify-between mb-5">
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-inset ${iconClass}`}
                    >
                      <Icon className="h-[19px] w-[19px]" strokeWidth={2} />
                    </div>
                    <ArrowUpRight className="h-4 w-4 text-muted-foreground transition-all group-hover:text-foreground group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </div>
                  <p className="text-[40px] leading-none font-bold tabular-nums tracking-tight text-foreground">
                    {value}
                  </p>
                  <div className="mt-3 space-y-0.5">
                    <p className="text-[13px] font-semibold tracking-tight text-foreground/90">
                      {label}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{sub}</p>
                  </div>
                </div>
              </div>
            </Link>
          )
        )}
      </div>

      {/* Urgent/High Priority + Overdue Tasks — premium PulseCard chrome */}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        {/* Urgent & High Priority Tasks */}
        <div className={PULSE_SURFACE}>
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/50 to-transparent"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-amber-500/[0.08] dark:bg-transparent blur-3xl"
          />
          <div className="relative px-5 pt-5 pb-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/12 text-amber-500 shrink-0 ring-1 ring-inset ring-amber-500/25">
                  <AlertTriangle className="h-[17px] w-[17px]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold tracking-tight">Urgent &amp; High Priority</h3>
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
          </div>
          <div className="relative">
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
                            {task.priority.charAt(0) + task.priority.slice(1).toLowerCase()}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <FolderKanban className="h-3 w-3 text-muted-foreground shrink-0" />
                          <p className="text-[11px] text-muted-foreground truncate">
                            {task.project.name}
                          </p>
                          {task.subproject && (
                            <>
                              <span className="text-muted-foreground">/</span>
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
                      <ArrowRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                    </Link>
                  );
                })}
              </div>
              </div>
            )}
          </div>
        </div>

        {/* Overdue Tasks */}
        <div className={PULSE_SURFACE}>
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-rose-500/50 to-transparent"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-rose-500/[0.08] dark:bg-transparent blur-3xl"
          />
          <div className="relative px-5 pt-5 pb-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/12 text-rose-500 shrink-0 ring-1 ring-inset ring-rose-500/25">
                  <Clock className="h-[17px] w-[17px]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold tracking-tight">Overdue Tasks</h3>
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
          </div>
          <div className="relative">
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
                        <FolderKanban className="h-3 w-3 text-muted-foreground shrink-0" />
                        <p className="text-[11px] text-muted-foreground truncate">
                          {task.project.name}
                        </p>
                        {task.subproject && (
                          <>
                            <span className="text-muted-foreground">/</span>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {task.subproject.name}
                            </p>
                          </>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] font-medium text-rose-500 shrink-0 whitespace-nowrap bg-rose-500/10 rounded-md px-1.5 py-0.5">
                      {formatOverdue(new Date(task.dueDate!))}{" "}
                      overdue
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                  </Link>
                ))}
              </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Company Pulse (admin/manager only) ── */}
      {companyPulse && <CompanyPulse data={companyPulse} />}
    </div>
  );
}
