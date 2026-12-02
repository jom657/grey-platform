// Company Pulse for the dashboard: aggregate SQL on indexed columns, scoped by agency
// (Project.agencyId), never collections loaded into JS. Open task = completedAt IS NULL
// (Task.completedAt is maintained by the database). The scope is display only.
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type {
  CompanyPulseData,
  ProjectAttentionRow,
} from "@/components/dashboard/company-pulse";

/** null = all agencies, otherwise one agency id (what getAgencyScope returns). */
export type AgencyScope = string | null;
export type PulseData = CompanyPulseData;

const DAY_MS = 24 * 60 * 60 * 1000;

// Bucket boundaries are UTC (the columns hold UTC and Postgres date_trunc buckets them
// that way; weeks start on Monday). Keys are the bucket start as an ISO string.
const startOfUtcDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const startOfUtcWeek = (d: Date) => {
  const day = startOfUtcDay(d);
  const back = (day.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(day.getTime() - back * DAY_MS);
};
const startOfUtcMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const subUtcMonths = (d: Date, n: number) => {
  // Same as date-fns subMonths: clamp the day to the target month's length.
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      target.getUTCFullYear(),
      target.getUTCMonth(),
      Math.min(d.getUTCDate(), last),
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds(),
      d.getUTCMilliseconds(),
    ),
  );
};

type AttentionRaw = {
  id: string;
  name: string;
  ownerName: string | null;
  ownerImage: string | null;
  count: number;
  totalTasks: number;
};

export async function getPulse(scope: AgencyScope, now: Date = new Date()): Promise<PulseData> {
  const oneYearAgo = subUtcMonths(now, 12);
  // ISO strings cast to timestamp: the column is timestamp without time zone holding UTC.
  const nowTs = Prisma.sql`${now.toISOString()}::timestamp`;
  const yearAgoTs = Prisma.sql`${oneYearAgo.toISOString()}::timestamp`;
  const agencyFilter = scope ? Prisma.sql`AND p."agencyId" = ${scope}` : Prisma.empty;

  // Top-5 projects by a count of open tasks. totalTasks counts every task in the project.
  const attention = (cond: Prisma.Sql) => prisma.$queryRaw<AttentionRaw[]>`
    SELECT p.id, p.name, u.name AS "ownerName", u.image AS "ownerImage",
           count(*) FILTER (WHERE ${cond})::int AS count,
           count(*)::int AS "totalTasks"
    FROM "Project" p
    JOIN "User" u ON u.id = p."ownerId"
    JOIN "Task" t ON t."projectId" = p.id
    WHERE p.status <> 'COMPLETED' ${agencyFilter}
    GROUP BY p.id, u.id
    HAVING count(*) FILTER (WHERE ${cond}) > 0
    ORDER BY count DESC, p.id
    LIMIT 5`;

  const [overdueTotal, topOverdue, topUrgent, statuses, workload, buckets] = await Promise.all([
    prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n
      FROM "Task" t JOIN "Project" p ON p.id = t."projectId"
      WHERE p.status <> 'COMPLETED' ${agencyFilter}
        AND t."completedAt" IS NULL AND t."dueDate" < ${nowTs}`,
    attention(Prisma.sql`t."completedAt" IS NULL AND t."dueDate" < ${nowTs}`),
    attention(Prisma.sql`t."completedAt" IS NULL AND t.priority IN ('URGENT', 'HIGH')`),
    prisma.project.groupBy({
      by: ["status"],
      where: scope ? { agencyId: scope } : {},
      _count: { id: true },
    }),
    prisma.$queryRaw<
      { id: string; name: string | null; image: string | null; isActive: boolean; count: number }[]
    >`
      SELECT u.id, u.name, u.image, u."isActive", count(*)::int AS count
      FROM "Task" t
      JOIN "Project" p ON p.id = t."projectId"
      JOIN "_TaskAssignees" ta ON ta."A" = t.id
      JOIN "User" u ON u.id = ta."B"
      WHERE p.status <> 'COMPLETED' ${agencyFilter} AND t."completedAt" IS NULL
      GROUP BY u.id
      ORDER BY count DESC, u.id`,
    // Completions of the last 12 months at three granularities, in one pass over the
    // matching tasks (Task(projectId, completedAt) index). Every project status counts.
    prisma.$queryRaw<{ g: string; b: Date; n: number }[]>`
      WITH c AS (
        SELECT t."completedAt" AS ts
        FROM "Task" t JOIN "Project" p ON p.id = t."projectId"
        WHERE t."completedAt" >= ${yearAgoTs} ${agencyFilter}
      )
      SELECT 'day' AS g, date_trunc('day', ts) AS b, count(*)::int AS n FROM c GROUP BY 2
      UNION ALL
      SELECT 'week', date_trunc('week', ts), count(*)::int FROM c GROUP BY 2
      UNION ALL
      SELECT 'month', date_trunc('month', ts), count(*)::int FROM c GROUP BY 2`,
  ]);

  const rows = (r: AttentionRaw[]): ProjectAttentionRow[] =>
    r.map((p) => ({
      id: p.id,
      name: p.name,
      ownerName: p.ownerName,
      ownerImage: p.ownerImage,
      count: p.count,
      totalTasks: p.totalTasks,
    }));

  const lookup = (g: string) => {
    const m = new Map<string, number>();
    for (const r of buckets) if (r.g === g) m.set(new Date(r.b).toISOString(), r.n);
    return m;
  };
  const dayMap = lookup("day");
  const weekMap = lookup("week");
  const monthMap = lookup("month");

  // Zero-fill: the last 30 days, 12 weeks and 12 months.
  const daily: { date: string; count: number }[] = [];
  for (let i = 29; i >= 0; i--) {
    const date = startOfUtcDay(new Date(now.getTime() - i * DAY_MS)).toISOString();
    daily.push({ date, count: dayMap.get(date) ?? 0 });
  }
  const weekly: { date: string; count: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const date = startOfUtcWeek(new Date(now.getTime() - i * 7 * DAY_MS)).toISOString();
    weekly.push({ date, count: weekMap.get(date) ?? 0 });
  }
  const monthly: { date: string; count: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const date = startOfUtcMonth(subUtcMonths(now, i)).toISOString();
    monthly.push({ date, count: monthMap.get(date) ?? 0 });
  }

  return {
    totalOverdue: overdueTotal[0]?.n ?? 0,
    topOverdue: rows(topOverdue),
    topUrgent: rows(topUrgent),
    workload: workload.map((w) => ({
      id: w.id,
      name: w.name ?? "Unknown",
      image: w.image,
      count: w.count,
      isDeactivated: !w.isActive,
    })),
    pipeline: statuses.map((g) => ({ status: g.status, count: g._count.id })),
    throughput: { daily, weekly, monthly },
  };
}
