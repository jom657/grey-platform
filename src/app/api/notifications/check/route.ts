import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

// A pure read: the unread count and the newest notices for the signed-in user.
// Overdue notices and reminders are created by the scheduled job
// (src/lib/notifications/overdue-job.ts), never here. Two statements.
export const dynamic = "force-dynamic";

const LATEST = 20;

type Row = {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  isDismissed: boolean;
  taskId: string | null;
  linkUrl: string | null;
  userId: string;
  snoozedUntil: Date | null;
  createdAt: Date;
  tId: string | null;
  tTitle: string | null;
  tProjectId: string | null;
  tSubprojectId: string | null;
  pName: string | null;
};

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;
  const now = new Date();

  try {
    const [unread, rows] = await Promise.all([
      prisma.notification.count({
        where: {
          userId,
          isRead: false,
          isDismissed: false,
          OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
        },
      }),
      // One statement with the task and project joined in (Prisma's include would be one
      // statement per relation here).
      prisma.$queryRaw<Row[]>`
        SELECT n."id", n."type", n."title", n."message", n."isRead", n."isDismissed", n."taskId",
               n."linkUrl", n."userId", n."snoozedUntil", n."createdAt",
               t."id" AS "tId", t."title" AS "tTitle", t."projectId" AS "tProjectId",
               t."subprojectId" AS "tSubprojectId", p."name" AS "pName"
        FROM "Notification" n
        LEFT JOIN "Task" t ON t."id" = n."taskId"
        LEFT JOIN "Project" p ON p."id" = t."projectId"
        WHERE n."userId" = ${userId} AND NOT n."isDismissed"
          AND (n."snoozedUntil" IS NULL OR n."snoozedUntil" <= ${now}::timestamp)
        ORDER BY n."createdAt" DESC
        LIMIT ${LATEST}
      `,
    ]);

    const latest = rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      message: r.message,
      isRead: r.isRead,
      isDismissed: r.isDismissed,
      taskId: r.taskId,
      linkUrl: r.linkUrl,
      userId: r.userId,
      snoozedUntil: r.snoozedUntil,
      createdAt: r.createdAt,
      task: r.tId
        ? {
            id: r.tId,
            title: r.tTitle,
            projectId: r.tProjectId,
            subprojectId: r.tSubprojectId,
            project: { id: r.tProjectId, name: r.pName },
          }
        : null,
    }));

    return NextResponse.json({ unread, latest }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Error checking notifications:", error);
    return NextResponse.json({ error: "Failed to check notifications" }, { status: 500 });
  }
}

// Tabs opened before this change still POST; answer them the same way.
export async function POST() {
  return GET();
}
