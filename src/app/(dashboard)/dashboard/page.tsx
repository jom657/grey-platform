import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import Link from "next/link";
import {
  FolderKanban,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Calendar,
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Sparkles,
  DollarSign,
  Users,
  PhoneCall,
  MousePointerClick,
  TrendingUp,
  Eye,
  Activity,
  ArrowDown,
  ArrowUp,
  Lightbulb,
  Minus,
  MessageSquare,
} from "lucide-react";
import { getHomeAnalyticsKpis } from "@/actions/analytics";
import { cn } from "@/lib/utils";
import { LeadsSparkline } from "@/components/analytics/LeadsSparkline";
import type { NarrativeBullet } from "@/lib/magnet/analysis-types";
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

function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

function formatMoney(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(2)}k`;
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)}`;
}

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

// ── CLIENT activity feed formatters ─────────────────────────────────────────

function clientActivityVerb(type: string, metadata: string | null): string {
  let meta: Record<string, unknown> | null = null;
  try {
    meta = metadata ? (JSON.parse(metadata) as Record<string, unknown>) : null;
  } catch {
    meta = null;
  }
  const taskTitle = typeof meta?.taskTitle === "string" ? meta.taskTitle : null;
  const toColumn = typeof meta?.toColumn === "string" ? meta.toColumn : null;
  const subtaskTitle =
    typeof meta?.subtaskTitle === "string" ? meta.subtaskTitle : null;
  const filename = typeof meta?.filename === "string" ? meta.filename : null;
  const boardName = typeof meta?.boardName === "string" ? meta.boardName : null;

  switch (type) {
    case "TASK_CREATED":
      return taskTitle ? `created "${taskTitle}" in` : "created a task in";
    case "TASK_MOVED":
      return toColumn && taskTitle
        ? `moved "${taskTitle}" to ${toColumn} in`
        : taskTitle
          ? `moved "${taskTitle}" in`
          : "moved a task in";
    case "SUBTASK_COMPLETED":
      return subtaskTitle && taskTitle
        ? `completed "${subtaskTitle}" on "${taskTitle}" in`
        : `completed a subtask in`;
    case "COMMENT_ADDED":
      return taskTitle ? `commented on "${taskTitle}" in` : "commented in";
    case "ATTACHMENT_UPLOADED":
      return filename && taskTitle
        ? `attached "${filename}" to "${taskTitle}" in`
        : "attached a file in";
    case "BOARD_CREATED":
      return boardName ? `created board "${boardName}" in` : "created a board in";
    default:
      return "updated";
  }
}

function ClientActivityIcon({ type }: { type: string }) {
  const config: Record<string, { icon: React.ComponentType<{ className?: string }>; cls: string }> = {
    TASK_CREATED: {
      icon: Sparkles,
      cls: "bg-primary/12 text-primary ring-primary/25",
    },
    TASK_MOVED: {
      icon: ArrowRight,
      cls: "bg-accent/12 text-accent ring-accent/25",
    },
    SUBTASK_COMPLETED: {
      icon: CheckCircle2,
      cls: "bg-emerald-500/12 text-emerald-500 ring-emerald-500/25",
    },
    COMMENT_ADDED: {
      icon: MessageSquare,
      cls: "bg-sky-500/12 text-sky-500 ring-sky-500/25",
    },
    ATTACHMENT_UPLOADED: {
      icon: FolderKanban,
      cls: "bg-amber-500/12 text-amber-500 ring-amber-500/25",
    },
    BOARD_CREATED: {
      icon: FolderKanban,
      cls: "bg-primary/12 text-primary ring-primary/25",
    },
  };
  const { icon: Icon, cls } = config[type] ?? {
    icon: Sparkles,
    cls: "bg-muted text-muted-foreground ring-border/60",
  };
  return (
    <div
      className={`flex h-6 w-6 items-center justify-center rounded-md ring-1 ring-inset shrink-0 mt-0.5 ${cls}`}
    >
      <Icon className="h-3 w-3" />
    </div>
  );
}

function formatDistanceToNowShort(date: Date): string {
  const now = new Date();
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 4) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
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
  const isClient = currentUser?.role === "CLIENT";

  // Always filter by assignment — dashboard is personal for every user,
  // including CLIENT users who can now be task assignees on their linked projects.
  const userTaskOr = [
    { assignees: { some: { id: session.user.id } } },
    { subtasks: { some: { assigneeId: session.user.id } } },
  ];

  // Active project count: CLIENT scopes by clientUsers link;
  // member/owner branch unchanged.
  const projectOr = isAdmin
    ? undefined
    : isClient
      ? [{ clientUsers: { some: { id: session.user.id } } }]
      : [
          { ownerId: session.user.id },
          { members: { some: { id: session.user.id } } },
        ];

  // Stats section: admin/manager see all; member sees their projects; client sees linked projects
  const statsProjectFilter = isAdminOrManager
    ? {}
    : isClient
      ? { clientUsers: { some: { id: session.user.id } } }
      : {
          OR: [
            { ownerId: session.user.id },
            { members: { some: { id: session.user.id } } },
          ],
        };

  // Personal task scope — same shape for every non-admin role: tasks where
  // you're an assignee (direct or via subtasks) in non-completed projects.
  const taskWhere = {
    OR: userTaskOr,
    project: { status: { not: "COMPLETED" as const } },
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
    // ── Marketing KPIs (all users — auth-gated only) ──
    homeAnalytics,
  ] = await Promise.all([
    // Total task count (exclude completed projects)
    prisma.task.count({
      where: taskWhere,
    }),

    // Urgent + High priority count (exclude Done/Completed columns & completed projects)
    prisma.task.count({
      where: {
        ...taskWhere,
        priority: { in: ["URGENT", "HIGH"] },
        column: { name: { notIn: ["Done", "Completed"] } },
      },
    }),

    // Overdue count (exclude Done/Completed columns & completed projects)
    prisma.task.count({
      where: {
        ...taskWhere,
        dueDate: { lt: now },
        column: { name: { notIn: ["Done", "Completed"] } },
      },
    }),

    // Urgent/High priority task list (up to 8)
    prisma.task.findMany({
      where: {
        ...taskWhere,
        priority: { in: ["URGENT", "HIGH"] },
        column: { name: { notIn: ["Done", "Completed"] } },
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
        ...taskWhere,
        dueDate: { lt: now },
        column: { name: { notIn: ["Done", "Completed"] } },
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

    // ── Marketing KPIs — auth-only, available to every signed-in user
    getHomeAnalyticsKpis(),
  ]);

  // ── CLIENT-only: observer-focused dashboard data ──────────────────────────
  // Reframes the home from "what's on my plate" → "how is the agency doing
  // for me". Replaces the personal-task tiles + Urgent/Overdue panels with
  // team-workload, project-health, and "for-you" views.
  const sevenDaysAgo = subDays(now, 7);
  const sevenDaysAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  type ClientProjectStatus = {
    id: string;
    name: string;
    status: string;
    updatedAt: Date;
    totalTasks: number;
    doneTasks: number;
    progress: number;
  };
  type SimpleTaskWithProject = {
    id: string;
    title: string;
    dueDate: Date | null;
    priority: string;
    projectId: string;
    subprojectId: string | null;
    project: { id: string; name: string };
    subproject: { id: string; name: string } | null;
    column: { name: string };
    assignees: { id: string; name: string | null; image: string | null }[];
  };

  const [
    clientCompletedThisWeek,
    clientInProgressCount,
    clientProjectStatuses,
    clientUpcomingTasks,
    clientAwaitingTasks,
  ]: [
    number,
    number,
    ClientProjectStatus[],
    SimpleTaskWithProject[],
    SimpleTaskWithProject[],
  ] = isClient
    ? await Promise.all([
        // Completed this week — headline stat
        prisma.task.count({
          where: {
            project: { clientUsers: { some: { id: session.user.id } } },
            column: { name: { in: ["Done", "Completed"] } },
            updatedAt: { gte: sevenDaysAgo },
          },
        }),
        // Tasks in progress — team workload (any assignee)
        prisma.task.count({
          where: {
            project: {
              clientUsers: { some: { id: session.user.id } },
              status: { not: "COMPLETED" },
            },
            column: { name: { notIn: ["Done", "Completed"] } },
          },
        }),
        // Per-project status (active only) — for the Project Status section
        prisma.project
          .findMany({
            where: {
              clientUsers: { some: { id: session.user.id } },
              status: { not: "COMPLETED" },
            },
            select: {
              id: true,
              name: true,
              status: true,
              updatedAt: true,
              columns: {
                select: { name: true, _count: { select: { tasks: true } } },
              },
            },
            orderBy: { updatedAt: "desc" },
          })
          .then((projects) =>
            projects.map((p) => {
              const totalTasks = p.columns.reduce(
                (s, c) => s + c._count.tasks,
                0
              );
              const doneTasks = p.columns
                .filter((c) => ["Done", "Completed"].includes(c.name))
                .reduce((s, c) => s + c._count.tasks, 0);
              const progress =
                totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
              return {
                id: p.id,
                name: p.name,
                status: p.status,
                updatedAt: p.updatedAt,
                totalTasks,
                doneTasks,
                progress,
              };
            })
          ),
        // Coming up (next 7 days deadlines, any assignee in client's projects)
        prisma.task.findMany({
          where: {
            project: {
              clientUsers: { some: { id: session.user.id } },
              status: { not: "COMPLETED" },
            },
            dueDate: { gte: now, lt: sevenDaysAhead },
            column: { name: { notIn: ["Done", "Completed"] } },
          },
          select: {
            id: true,
            title: true,
            dueDate: true,
            priority: true,
            projectId: true,
            subprojectId: true,
            project: { select: { id: true, name: true } },
            subproject: { select: { id: true, name: true } },
            column: { select: { name: true } },
            assignees: { select: { id: true, name: true, image: true } },
          },
          orderBy: { dueDate: "asc" },
          take: 8,
        }),
        // Awaiting your input — assigned to CLIENT + overdue OR urgent/high
        prisma.task.findMany({
          where: {
            assignees: { some: { id: session.user.id } },
            project: { clientUsers: { some: { id: session.user.id } } },
            column: { name: { notIn: ["Done", "Completed"] } },
            OR: [
              { dueDate: { lt: now } },
              { priority: { in: ["URGENT", "HIGH"] } },
            ],
          },
          select: {
            id: true,
            title: true,
            dueDate: true,
            priority: true,
            projectId: true,
            subprojectId: true,
            project: { select: { id: true, name: true } },
            subproject: { select: { id: true, name: true } },
            column: { select: { name: true } },
            assignees: { select: { id: true, name: true, image: true } },
          },
          orderBy: [{ dueDate: "asc" }, { priority: "desc" }],
          take: 8,
        }),
      ])
    : [0, 0, [], [], []];

  // CLIENT recent activity feed across all their linked projects.
  // Filters down to the high-signal action types so the panel reads like
  // "what the team did" instead of micro-edit chatter.
  type ClientActivity = {
    id: string;
    type: string;
    metadata: string | null;
    createdAt: Date;
    taskId: string | null;
    user: { id: string; name: string | null; image: string | null };
    project: { id: string; name: string };
  };
  const CLIENT_ACTIVITY_TYPES = [
    "TASK_CREATED",
    "TASK_MOVED",
    "SUBTASK_COMPLETED",
    "COMMENT_ADDED",
    "ATTACHMENT_UPLOADED",
    "BOARD_CREATED",
  ];
  const clientActivity: ClientActivity[] = isClient
    ? await prisma.activityLog.findMany({
        where: {
          project: { clientUsers: { some: { id: session.user.id } } },
          type: { in: CLIENT_ACTIVITY_TYPES },
        },
        orderBy: { createdAt: "desc" },
        take: 12,
        select: {
          id: true,
          type: true,
          metadata: true,
          createdAt: true,
          taskId: true,
          user: { select: { id: true, name: true, image: true } },
          project: { select: { id: true, name: true } },
        },
      })
    : [];

  // Overall progress: avg progress weighted by task count
  const clientOverallProgress = isClient
    ? (() => {
        const totals = clientProjectStatuses.reduce(
          (acc, p) => ({
            total: acc.total + p.totalTasks,
            done: acc.done + p.doneTasks,
          }),
          { total: 0, done: 0 }
        );
        return totals.total > 0
          ? Math.round((totals.done / totals.total) * 100)
          : 0;
      })()
    : 0;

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

  type DeltaTone = "good" | "bad" | "neutral";
  type StatCard = {
    label: string;
    value: string;
    sub: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    iconClass: string;
    accentLine: string;
    glow: string;
    deltaPct?: number | null;
    deltaTone?: DeltaTone;
  };

  const pmStatCards: StatCard[] = [
    {
      label: "Active Projects",
      value: String(projectCount),
      sub: "In progress now",
      href: "/projects",
      icon: FolderKanban,
      iconClass: "bg-primary/12 text-primary ring-primary/20",
      accentLine: "via-primary/50",
      glow: "bg-primary/[0.08] dark:bg-primary/[0.12]",
    },
    {
      label: "Total Tasks",
      value: String(totalTaskCount),
      sub: "Assigned to you",
      href: "/my-tasks?completion=pending",
      icon: CheckCircle2,
      iconClass: "bg-accent/12 text-accent ring-accent/20",
      accentLine: "via-accent/50",
      glow: "bg-accent/[0.08] dark:bg-accent/[0.12]",
    },
    {
      label: "Urgent / High",
      value: String(urgentHighCount),
      sub: "Needs attention",
      href: "/my-tasks?priority=URGENT,HIGH",
      icon: AlertTriangle,
      iconClass: "bg-amber-500/12 text-amber-500 ring-amber-500/25",
      accentLine: "via-amber-500/50",
      glow: "bg-amber-500/[0.08] dark:bg-amber-500/[0.12]",
    },
    {
      label: "Overdue",
      value: String(overdueCount),
      sub: "Past due date",
      href: "/my-tasks?dueDate=overdue",
      icon: Clock,
      iconClass: "bg-rose-500/12 text-rose-500 ring-rose-500/25",
      accentLine: "via-rose-500/50",
      glow: "bg-rose-500/[0.08] dark:bg-rose-500/[0.12]",
    },
  ];

  // CLIENT-specific tiles: framed for observers, not assignees.
  // First-project link target so all CTAs lead somewhere useful.
  const firstClientProjectHref =
    clientProjectStatuses[0]?.id
      ? `/projects/${clientProjectStatuses[0].id}`
      : "/dashboard";
  const clientStatCards: StatCard[] = [
    {
      label: "Active Projects",
      value: String(projectCount),
      sub: "Your portfolio",
      href: firstClientProjectHref,
      icon: FolderKanban,
      iconClass: "bg-primary/12 text-primary ring-primary/20",
      accentLine: "via-primary/50",
      glow: "bg-primary/[0.08] dark:bg-primary/[0.12]",
    },
    {
      label: "Tasks in Progress",
      value: String(clientInProgressCount),
      sub: "Team is working on these",
      href: firstClientProjectHref,
      icon: Activity,
      iconClass: "bg-accent/12 text-accent ring-accent/20",
      accentLine: "via-accent/50",
      glow: "bg-accent/[0.08] dark:bg-accent/[0.12]",
    },
    {
      label: "Completed this week",
      value: String(clientCompletedThisWeek),
      sub: "Shipped in last 7 days",
      href: firstClientProjectHref,
      icon: CheckCircle2,
      iconClass: "bg-emerald-500/12 text-emerald-500 ring-emerald-500/25",
      accentLine: "via-emerald-500/50",
      glow: "bg-emerald-500/[0.08] dark:bg-emerald-500/[0.12]",
    },
    {
      label: "Overall progress",
      value: `${clientOverallProgress}%`,
      sub: "Across your projects",
      href: firstClientProjectHref,
      icon: TrendingUp,
      iconClass: "bg-sky-500/12 text-sky-500 ring-sky-500/25",
      accentLine: "via-sky-500/50",
      glow: "bg-sky-500/[0.08] dark:bg-sky-500/[0.12]",
    },
  ];

  const k = homeAnalytics.kpis;
  const mktStatCards: StatCard[] = [
    {
      label: "Paid Spend",
      value: formatMoney(k.spend.current),
      sub: `FB ${formatMoney(k.spend.fb)} · Google ${formatMoney(k.spend.google)}`,
      href: "/analytics",
      icon: DollarSign,
      iconClass: "bg-amber-500/12 text-amber-500 ring-amber-500/25",
      accentLine: "via-amber-500/50",
      glow: "bg-amber-500/[0.08] dark:bg-amber-500/[0.12]",
      deltaPct: k.spend.deltaPct,
      deltaTone: "neutral",
    },
    {
      label: "Leads",
      value: formatNumber(k.leads.current),
      sub: `Forms ${formatNumber(k.leads.ghlForms)} · LSA ${formatNumber(k.leads.lsa)}`,
      href: "/analytics",
      icon: Users,
      iconClass: "bg-emerald-500/12 text-emerald-500 ring-emerald-500/25",
      accentLine: "via-emerald-500/50",
      glow: "bg-emerald-500/[0.08] dark:bg-emerald-500/[0.12]",
      deltaPct: k.leads.deltaPct,
      deltaTone: "good",
    },
    {
      label: "Calls",
      value: formatNumber(k.calls.current),
      sub: "GHL call log",
      href: "/analytics",
      icon: PhoneCall,
      iconClass: "bg-rose-500/12 text-rose-500 ring-rose-500/25",
      accentLine: "via-rose-500/50",
      glow: "bg-rose-500/[0.08] dark:bg-rose-500/[0.12]",
      deltaPct: k.calls.deltaPct,
      deltaTone: "good",
    },
    {
      label: "GSC Clicks",
      value: formatNumber(k.gscClicks.current),
      sub: "Organic traffic",
      href: "/analytics",
      icon: MousePointerClick,
      iconClass: "bg-accent/12 text-accent ring-accent/25",
      accentLine: "via-accent/50",
      glow: "bg-accent/[0.08] dark:bg-accent/[0.12]",
      deltaPct: k.gscClicks.deltaPct,
      deltaTone: "good",
    },
    {
      label: "GSC Impressions",
      value: formatNumber(k.gscImpressions.current),
      sub: "Organic surface",
      href: "/analytics",
      icon: Eye,
      iconClass: "bg-sky-500/12 text-sky-500 ring-sky-500/25",
      accentLine: "via-sky-500/50",
      glow: "bg-sky-500/[0.08] dark:bg-sky-500/[0.12]",
      deltaPct: k.gscImpressions.deltaPct,
      deltaTone: "good",
    },
    {
      label: "GA Sessions",
      value: formatNumber(k.sessions.current),
      sub: "All channels",
      href: "/analytics",
      icon: Activity,
      iconClass: "bg-primary/12 text-primary ring-primary/25",
      accentLine: "via-primary/50",
      glow: "bg-primary/[0.08] dark:bg-primary/[0.12]",
      deltaPct: k.sessions.deltaPct,
      deltaTone: "good",
    },
  ];

  // Shared chrome class lists (PulseCard surface) — kept inline since this is a
  // server component and the values are static. See docs/ui-patterns.md.
  // `analytics-card-elevated` is the app-canvas theme hook — picks up the
  // reference's lifted-glass panel chrome (teal-tinted gradient + hairline
  // border + deep shadow + backdrop blur) in dark mode. The Tailwind
  // gradient stops below paint the light-mode equivalent.
  const PULSE_SURFACE = [
    "analytics-card-elevated",
    "relative overflow-hidden rounded-2xl",
    "ring-1 ring-border/70 bg-gradient-to-b from-primary/[0.04] via-card to-card",
    "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
  ].join(" ");

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-5 lg:p-6 space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            <Sparkles className="h-3 w-3 text-primary" />
            <span>{today}</span>
          </p>
          <h1 className="text-[22px] sm:text-[26px] font-bold tracking-tight leading-tight">
            Welcome back, <span className="text-brand-gradient">{session.user.name?.split(" ")[0]}</span>
          </h1>
        </div>
      </div>

      {/* ── Section 1: Project Management ─────────────────────────────────
          Sketch layout: 2x2 stat grid (left) | Urgent panel | Overdue panel.
          Panels span both grid rows so their height matches the stat block. */}
      <section className="space-y-3">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary shrink-0">
              <Sparkles className="h-3 w-3" />
              {isClient ? "Snapshot" : "Project & Task Summary"}
            </p>
            <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
          </div>
          <p className="text-[12px] text-muted-foreground pl-5">
            {isClient
              ? "How your projects are tracking and what's moving this week."
              : "Snapshot of your projects, priorities, and what needs attention today."}
          </p>
        </div>

        <div className="grid gap-3 sm:gap-4 lg:grid-cols-4 lg:auto-rows-fr">
          {/* 2x2 stat tiles — col-span-2, row-span-2 */}
          <div className="lg:col-span-2 lg:row-span-2 grid grid-cols-2 gap-3 sm:gap-4">
            {(isClient ? clientStatCards : pmStatCards).map((card) => (
              <CompactStatCard key={card.label} card={card} surface={PULSE_SURFACE} />
            ))}
          </div>

          {/* Side panel 1 — internal: Urgent & High; CLIENT: Coming up */}
          {isClient ? (
            <div className={`${PULSE_SURFACE} lg:row-span-2 flex flex-col`}>
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
              />
              <span
                aria-hidden
                className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-primary/[0.08] dark:bg-transparent blur-3xl"
              />
              <div className="relative px-4 pt-4 pb-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-primary shrink-0 ring-1 ring-inset ring-primary/25">
                    <Calendar className="h-[15px] w-[15px]" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[13px] font-semibold tracking-tight">Coming up</h3>
                    <p className="text-[10.5px] text-muted-foreground mt-0.5">
                      {clientUpcomingTasks.length} due in the next 7 days
                    </p>
                  </div>
                </div>
              </div>
              <div className="relative flex-1 min-h-0 overflow-y-auto scroll-modern">
                {clientUpcomingTasks.length === 0 ? (
                  <div className="flex flex-col items-center justify-center text-center py-8 px-4">
                    <p className="text-[12px] font-semibold text-foreground/90">Nothing due this week</p>
                    <p className="text-[10.5px] text-muted-foreground mt-0.5">
                      The team has no deadlines scheduled in the next 7 days.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-0.5 px-2 pb-3">
                    {clientUpcomingTasks.map((task) => (
                      <Link
                        key={task.id}
                        href={task.subproject ? `/projects/${task.projectId}/${task.subproject.id}` : `/projects/${task.projectId}`}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60 transition-colors group"
                      >
                        <div className="h-1.5 w-1.5 rounded-full shrink-0 bg-primary" />
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-medium truncate leading-tight">{task.title}</p>
                          <div className="flex items-center gap-1 mt-0.5">
                            <FolderKanban className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
                            <p className="text-[10px] text-muted-foreground truncate">
                              {task.project.name}
                              {task.assignees.length > 0 &&
                                ` · ${task.assignees.map((a) => a.name ?? "Unknown").join(", ")}`}
                            </p>
                          </div>
                        </div>
                        {task.dueDate && (
                          <span className="text-[10px] font-medium shrink-0 flex items-center gap-0.5 rounded px-1 py-0.5 bg-muted/70 text-muted-foreground">
                            <Calendar className="h-2.5 w-2.5" />
                            {new Date(task.dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          </span>
                        )}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className={`${PULSE_SURFACE} lg:row-span-2 flex flex-col`}>
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/50 to-transparent"
              />
              <span
                aria-hidden
                className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-amber-500/[0.08] dark:bg-transparent blur-3xl"
              />
              <div className="relative px-4 pt-4 pb-3 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/12 text-amber-500 shrink-0 ring-1 ring-inset ring-amber-500/25">
                      <AlertTriangle className="h-[15px] w-[15px]" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[13px] font-semibold tracking-tight">Urgent &amp; High</h3>
                      <p className="text-[10.5px] text-muted-foreground mt-0.5">
                        {urgentHighTasks.length} need{urgentHighTasks.length === 1 ? "s" : ""} attention
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/my-tasks?priority=URGENT,HIGH"
                    className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors flex items-center gap-1 shrink-0"
                  >
                    All
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
              <div className="relative flex-1 min-h-0 overflow-y-auto scroll-modern">
                {urgentHighTasks.length === 0 ? (
                  <div className="flex flex-col items-center justify-center text-center py-8 px-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 mb-2 ring-1 ring-inset ring-emerald-500/20">
                      <CheckCircle2 className="h-5 w-5 text-emerald-500" strokeWidth={2} />
                    </div>
                    <p className="text-[12px] font-semibold text-foreground/90">All caught up</p>
                    <p className="text-[10.5px] text-muted-foreground mt-0.5">No urgent tasks.</p>
                  </div>
                ) : (
                  <div className="space-y-0.5 px-2 pb-3">
                    {urgentHighTasks.map((task) => {
                      const isOverdue = task.dueDate && new Date(task.dueDate) < now;
                      return (
                        <Link
                          key={task.id}
                          href={task.subproject ? `/projects/${task.projectId}/${task.subproject.id}` : `/projects/${task.projectId}`}
                          className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60 transition-colors group"
                        >
                          <div
                            className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                              task.priority === "URGENT" ? "bg-rose-500" : "bg-amber-500"
                            }`}
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-[12px] font-medium truncate leading-tight">{task.title}</p>
                            <div className="flex items-center gap-1 mt-0.5">
                              <FolderKanban className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
                              <p className="text-[10px] text-muted-foreground truncate">
                                {task.project.name}
                              </p>
                            </div>
                          </div>
                          {task.dueDate && (
                            <span
                              className={`text-[10px] font-medium shrink-0 flex items-center gap-0.5 rounded px-1 py-0.5 ${
                                isOverdue ? "bg-rose-500/10 text-rose-500" : "bg-muted/70 text-muted-foreground"
                              }`}
                            >
                              <Calendar className="h-2.5 w-2.5" />
                              {new Date(task.dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Side panel 2 — internal: Overdue; CLIENT: Awaiting your input */}
          {isClient ? (
            <div className={`${PULSE_SURFACE} lg:row-span-2 flex flex-col`}>
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-500/50 to-transparent"
              />
              <span
                aria-hidden
                className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-amber-500/[0.08] dark:bg-transparent blur-3xl"
              />
              <div className="relative px-4 pt-4 pb-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/12 text-amber-500 shrink-0 ring-1 ring-inset ring-amber-500/25">
                    <AlertTriangle className="h-[15px] w-[15px]" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[13px] font-semibold tracking-tight">Awaiting your input</h3>
                    <p className="text-[10.5px] text-muted-foreground mt-0.5">
                      {clientAwaitingTasks.length === 0
                        ? "You're all caught up"
                        : `${clientAwaitingTasks.length} need${clientAwaitingTasks.length === 1 ? "s" : ""} your attention`}
                    </p>
                  </div>
                </div>
              </div>
              <div className="relative flex-1 min-h-0 overflow-y-auto scroll-modern">
                {clientAwaitingTasks.length === 0 ? (
                  <div className="flex flex-col items-center justify-center text-center py-8 px-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 mb-2 ring-1 ring-inset ring-emerald-500/20">
                      <CheckCircle2 className="h-5 w-5 text-emerald-500" strokeWidth={2} />
                    </div>
                    <p className="text-[12px] font-semibold text-foreground/90">All caught up</p>
                    <p className="text-[10.5px] text-muted-foreground mt-0.5">
                      Nothing waiting on you right now.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-0.5 px-2 pb-3">
                    {clientAwaitingTasks.map((task) => {
                      const isOverdue = task.dueDate && new Date(task.dueDate) < now;
                      return (
                        <Link
                          key={task.id}
                          href={task.subproject ? `/projects/${task.projectId}/${task.subproject.id}` : `/projects/${task.projectId}`}
                          className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60 transition-colors group"
                        >
                          <div
                            className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                              isOverdue ? "bg-rose-500" : task.priority === "URGENT" ? "bg-rose-500" : "bg-amber-500"
                            }`}
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-[12px] font-medium truncate leading-tight">{task.title}</p>
                            <div className="flex items-center gap-1 mt-0.5">
                              <FolderKanban className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
                              <p className="text-[10px] text-muted-foreground truncate">{task.project.name}</p>
                            </div>
                          </div>
                          {task.dueDate && (
                            <span
                              className={`text-[10px] font-medium shrink-0 whitespace-nowrap rounded px-1 py-0.5 ${
                                isOverdue ? "bg-rose-500/10 text-rose-500" : "bg-muted/70 text-muted-foreground"
                              }`}
                            >
                              {isOverdue
                                ? formatOverdue(new Date(task.dueDate))
                                : new Date(task.dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className={`${PULSE_SURFACE} lg:row-span-2 flex flex-col`}>
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-rose-500/50 to-transparent"
              />
              <span
                aria-hidden
                className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-rose-500/[0.08] dark:bg-transparent blur-3xl"
              />
              <div className="relative px-4 pt-4 pb-3 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-500/12 text-rose-500 shrink-0 ring-1 ring-inset ring-rose-500/25">
                      <Clock className="h-[15px] w-[15px]" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[13px] font-semibold tracking-tight">Overdue</h3>
                      <p className="text-[10.5px] text-muted-foreground mt-0.5">
                        {overdueTasks.length} past due
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/my-tasks?dueDate=overdue"
                    className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors flex items-center gap-1 shrink-0"
                  >
                    All
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
              <div className="relative flex-1 min-h-0 overflow-y-auto scroll-modern">
                {overdueTasks.length === 0 ? (
                  <div className="flex flex-col items-center justify-center text-center py-8 px-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 mb-2 ring-1 ring-inset ring-emerald-500/20">
                      <CheckCircle2 className="h-5 w-5 text-emerald-500" strokeWidth={2} />
                    </div>
                    <p className="text-[12px] font-semibold text-foreground/90">Nothing overdue</p>
                    <p className="text-[10.5px] text-muted-foreground mt-0.5">Great job staying on top of things.</p>
                  </div>
                ) : (
                  <div className="space-y-0.5 px-2 pb-3">
                    {overdueTasks.map((task) => (
                      <Link
                        key={task.id}
                        href={task.subproject ? `/projects/${task.projectId}/${task.subproject.id}` : `/projects/${task.projectId}`}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60 transition-colors group"
                      >
                        <div className="h-1.5 w-1.5 rounded-full shrink-0 bg-rose-500" />
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-medium truncate leading-tight">{task.title}</p>
                          <div className="flex items-center gap-1 mt-0.5">
                            <FolderKanban className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
                            <p className="text-[10px] text-muted-foreground truncate">{task.project.name}</p>
                          </div>
                        </div>
                        <span className="text-[10px] font-medium text-rose-500 shrink-0 whitespace-nowrap bg-rose-500/10 rounded px-1 py-0.5">
                          {formatOverdue(new Date(task.dueDate!))}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ── CLIENT-only: Project status ────────────────────────────────────
          Per-project progress bar + counts so the client can scan health
          across their portfolio at a glance. Skipped when only one project
          is linked (the headline "Overall progress" tile already covers it). */}
      {isClient && clientProjectStatuses.length > 1 && (
        <section className="space-y-3">
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary shrink-0">
                <Sparkles className="h-3 w-3" />
                Project Status
              </p>
              <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
            </div>
            <p className="text-[12px] text-muted-foreground pl-5">
              How each of your projects is tracking.
            </p>
          </div>

          <div className={PULSE_SURFACE}>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
            />
            <div className="relative divide-y divide-border/30">
              {clientProjectStatuses.map((p) => (
                <Link
                  key={p.id}
                  href={`/projects/${p.id}`}
                  className="flex items-center gap-4 px-4 py-3 hover:bg-muted/40 transition-colors group"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold truncate leading-tight group-hover:text-primary transition-colors">
                      {p.name}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {p.doneTasks} of {p.totalTasks} task{p.totalTasks === 1 ? "" : "s"} done
                      {" · "}
                      Updated {formatDistanceToNowShort(new Date(p.updatedAt))}
                    </p>
                  </div>

                  {/* Progress bar */}
                  <div className="hidden sm:flex flex-col items-end gap-1 min-w-[140px]">
                    <span className="text-[11px] font-semibold tabular-nums text-foreground">
                      {p.progress}%
                    </span>
                    <div className="h-1.5 w-full rounded-full bg-muted-foreground/15 overflow-hidden ring-1 ring-inset ring-foreground/[0.03]">
                      <div
                        className={`h-full rounded-full transition-[width] duration-500 ease-out ${
                          p.progress === 100
                            ? "bg-gradient-to-r from-emerald-500/80 to-emerald-400"
                            : p.progress >= 60
                              ? "bg-gradient-to-r from-cyan-500/75 to-cyan-400"
                              : "bg-gradient-to-r from-primary/70 to-primary"
                        }`}
                        style={{ width: `${p.progress}%` }}
                      />
                    </div>
                  </div>

                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground transition-all group-hover:text-foreground group-hover:translate-x-0.5 shrink-0" />
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ── CLIENT-only: Recent activity ───────────────────────────────────
          High-signal feed of what the team has been doing on the client's
          projects (created, moved, commented, attached). Reads from
          ActivityLog so it surfaces motion even when no tasks are Done yet. */}
      {isClient && (
        <section className="space-y-3">
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary shrink-0">
                <Sparkles className="h-3 w-3" />
                Recent Activity
              </p>
              <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
            </div>
            <p className="text-[12px] text-muted-foreground pl-5">
              Latest moves the team has made on your projects.
            </p>
          </div>

          <div className={PULSE_SURFACE}>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
            />
            <div className="relative">
              {clientActivity.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-10 px-4">
                  <p className="text-[12px] font-semibold text-foreground/90">No activity yet</p>
                  <p className="text-[10.5px] text-muted-foreground mt-0.5">
                    Once the team starts working on your projects, you&apos;ll see it here.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-border/30">
                  {clientActivity.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex items-start gap-3 px-4 py-2.5 hover:bg-muted/30 transition-colors"
                    >
                      <ClientActivityIcon type={entry.type} />
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] leading-snug">
                          <span className="font-semibold text-foreground">
                            {entry.user.name ?? "Someone"}
                          </span>{" "}
                          <span className="text-muted-foreground">
                            {clientActivityVerb(entry.type, entry.metadata)}
                          </span>{" "}
                          <Link
                            href={`/projects/${entry.project.id}`}
                            className="font-medium text-foreground/85 hover:text-primary transition-colors"
                          >
                            {entry.project.name}
                          </Link>
                        </p>
                      </div>
                      <span className="text-[10px] font-medium shrink-0 text-muted-foreground whitespace-nowrap">
                        {formatDistanceToNowShort(new Date(entry.createdAt))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}

      {/* ── Section 2: SEO Analytics Summary ───────────────────────────────
          Sketch layout: left col (2/3) stacks Leads-daily + Conversion Funnel;
          right col (1/3) is a 2x3 grid of compact KPI tiles. */}
      <section className="space-y-3">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary shrink-0">
              <Sparkles className="h-3 w-3" />
              SEO Analytics Summary
            </p>
            <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
            <Link
              href="/analytics"
              className="inline-flex items-center gap-1 shrink-0 rounded-full bg-primary/10 hover:bg-primary/15 text-primary ring-1 ring-inset ring-primary/25 px-2.5 py-1 text-[11px] font-semibold transition-colors"
            >
              Full analytics
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <p className="text-[12px] text-muted-foreground pl-5">
            Performance across your campaigns · {homeAnalytics.windowLabel.toLowerCase()}.
          </p>
        </div>

        {homeAnalytics.scope === "client-empty" ? (
          <div className={`${PULSE_SURFACE} px-4 py-6 text-center`}>
            <p className="text-[13px] font-semibold text-foreground/90">
              Your analytics aren&apos;t connected yet
            </p>
            <p className="text-[11.5px] text-muted-foreground mt-1">
              Contact your account manager to wire up your campaign data.
            </p>
          </div>
        ) : !homeAnalytics.configured ? (
          <div className={`${PULSE_SURFACE} px-4 py-3 text-[12px] text-muted-foreground`}>
            Marketing analytics are not configured yet.
          </div>
        ) : (
          <div className="grid gap-3 sm:gap-4 lg:grid-cols-3 lg:items-stretch">
            {/* Left column — Leads daily on top, 3×2 KPI grid below */}
            <div className="lg:col-span-2 flex flex-col gap-3 sm:gap-4">
              {/* Leads — daily */}
              <div className={PULSE_SURFACE}>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
            />
            <span
              aria-hidden
              className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-primary/[0.08] dark:bg-transparent blur-3xl"
            />
            <div className="relative px-4 pt-4 pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-500 shrink-0 ring-1 ring-inset ring-emerald-500/25">
                    <TrendingUp className="h-[17px] w-[17px]" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[14px] font-semibold tracking-tight">Leads — daily</h3>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Forms + LSA combined · {homeAnalytics.windowLabel.toLowerCase()}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  {homeAnalytics.windowLabel}
                </span>
              </div>
            </div>
            <div className="relative px-4 pb-4">
              <LeadsSparkline buckets={k.leadsByDay} />
            </div>
          </div>

              {/* 6 KPI tiles — 3×2 grid below the chart */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 lg:auto-rows-fr">
                {mktStatCards.map((card) => (
                  <CompactStatCard key={card.label} card={card} surface={PULSE_SURFACE} />
                ))}
              </div>
            </div>

            {/* Right column — Overall analysis (narrative bullets, SEO-weighted) */}
            <div className={`${PULSE_SURFACE} h-full flex flex-col`}>
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent"
              />
              <span
                aria-hidden
                className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full bg-accent/[0.08] dark:bg-transparent blur-3xl"
              />
              <div className="relative px-4 pt-4 pb-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/12 text-accent shrink-0 ring-1 ring-inset ring-accent/25">
                    <Sparkles className="h-[17px] w-[17px]" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[14px] font-semibold tracking-tight">
                      {homeAnalytics.scope === "client" ? "Your performance" : "Overall analysis"}
                    </h3>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      SEO-weighted · {homeAnalytics.windowLabel.toLowerCase()}
                      {homeAnalytics.scope !== "client" &&
                        ` · ${homeAnalytics.analysis.clientsEvaluated} active client${homeAnalytics.analysis.clientsEvaluated === 1 ? "" : "s"}`}
                    </p>
                  </div>
                </div>
              </div>
              <div className="relative px-4 pb-4 flex-1 min-h-0">
                <HeadlineRead
                  bullets={
                    homeAnalytics.scope === "client"
                      ? homeAnalytics.headline
                      : homeAnalytics.analysis.bullets
                  }
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ── Company Pulse (admin/manager only) ── */}
      {companyPulse && <CompanyPulse data={companyPulse} />}
    </div>
  );
}

// ─── CompactStatCard ──────────────────────────────────────────────────────────
// Dense KPI tile used on the Home page. Lighter padding, smaller number,
// optional delta pill — matches the SEO Command Dashboard density.

type CardLike = {
  label: string;
  value: string;
  sub: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  iconClass: string;
  accentLine: string;
  glow: string;
  deltaPct?: number | null;
  deltaTone?: "good" | "bad" | "neutral";
};

function CompactStatCard({ card, surface }: { card: CardLike; surface: string }) {
  const { label, value, sub, href, icon: Icon, iconClass, accentLine, glow, deltaPct, deltaTone } = card;
  return (
    <Link href={href} className="group block">
      <div
        className={`${surface} h-full transition-all duration-300 group-hover:-translate-y-0.5 group-hover:ring-primary/30 dark:group-hover:ring-primary/30 cursor-pointer`}
      >
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent ${accentLine} to-transparent`}
        />
        <span
          aria-hidden
          className={`pointer-events-none absolute -top-12 -right-12 h-28 w-28 rounded-full blur-3xl transition-opacity duration-500 opacity-70 dark:opacity-0 group-hover:opacity-100 dark:group-hover:opacity-0 ${glow}`}
        />

        <div className="relative px-3.5 py-2.5">
          <div className="flex items-center gap-2 mb-1.5">
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-lg ring-1 ring-inset shrink-0 ${iconClass}`}
            >
              <Icon className="h-[13px] w-[13px]" />
            </div>
            <p className="flex-1 min-w-0 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground truncate">
              {label}
            </p>
            {deltaPct !== undefined ? (
              <DeltaPill pct={deltaPct} tone={deltaTone ?? "neutral"} />
            ) : (
              <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground transition-all group-hover:text-foreground group-hover:translate-x-0.5 group-hover:-translate-y-0.5 shrink-0" />
            )}
          </div>
          <p className="text-[22px] sm:text-[24px] leading-none font-bold tabular-nums tracking-tight text-foreground">
            {value}
          </p>
          <p className="text-[10.5px] text-muted-foreground truncate mt-1">{sub}</p>
        </div>
      </div>
    </Link>
  );
}

// ─── HeadlineRead ────────────────────────────────────────────────────────────
// Compact "Headline read" list — same narrative bullets the /analytics page
// shows in the Overall Analysis card, sized for the home-page sidebar.

function HeadlineRead({ bullets }: { bullets: NarrativeBullet[] }) {
  if (bullets.length === 0) {
    return (
      <p className="text-[12px] text-muted-foreground py-3 text-center">
        Not enough data yet to summarize this period.
      </p>
    );
  }
  return (
    <>
      <div className="flex items-center gap-2 mb-2">
        <Lightbulb className="h-3.5 w-3.5 text-primary" />
        <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground font-semibold">
          Headline read
        </p>
      </div>
      <ul className="divide-y divide-border/30">
        {bullets.map((b, i) => (
          <HeadlineRow key={i} bullet={b} />
        ))}
      </ul>
    </>
  );
}

function HeadlineRow({ bullet }: { bullet: NarrativeBullet }) {
  const toneClass =
    bullet.tone === "positive"
      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 ring-emerald-500/20"
      : bullet.tone === "negative"
        ? "bg-rose-500/10 text-rose-600 dark:text-rose-300 ring-rose-500/20"
        : "bg-muted/60 text-muted-foreground ring-border/40";
  const Icon =
    bullet.tone === "positive"
      ? ArrowUp
      : bullet.tone === "negative"
        ? ArrowDown
        : bullet.label.toLowerCase().includes("rank")
          ? Minus
          : MessageSquare;
  return (
    <li className="flex items-start gap-2.5 py-1.5">
      <span
        className={cn(
          "shrink-0 inline-flex items-center justify-center rounded-full h-5 w-5 ring-1 ring-inset",
          toneClass
        )}
      >
        <Icon className="h-3 w-3" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[9.5px] uppercase tracking-[0.12em] text-muted-foreground font-semibold leading-tight">
          {bullet.label}
        </p>
        <p className="text-[11.5px] text-foreground/90 leading-snug mt-0.5">
          {bullet.text}
        </p>
      </div>
    </li>
  );
}

function DeltaPill({ pct, tone }: { pct: number | null; tone: "good" | "bad" | "neutral" }) {
  if (pct === null || pct === undefined) {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ring-1 ring-inset bg-muted/60 text-muted-foreground ring-border/40">
        New
      </span>
    );
  }
  const positive = pct >= 0;
  let good: boolean;
  if (tone === "neutral") {
    good = positive;
  } else if (tone === "good") {
    good = positive;
  } else {
    good = !positive;
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ring-1 ring-inset",
        good
          ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25"
          : "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25"
      )}
    >
      {positive ? (
        <ArrowUpRight className="h-2.5 w-2.5" />
      ) : (
        <ArrowDownRight className="h-2.5 w-2.5" />
      )}
      {positive ? "+" : ""}
      {pct}%
    </span>
  );
}
