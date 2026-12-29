import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { queueEmail } from "@/lib/notifications/email-queue";
import prisma from "@/lib/prisma";

/**
 * GET /api/email/test?type=assignment
 * Test email notifications (development only)
 *
 * Types: assignment, due_soon, overdue, comment, mention, invitation
 */
export async function GET(request: Request) {
  // Only allow in development
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not available in production" }, { status: 403 });
  }

  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type") || "assignment";

  try {
    // Get a sample task for testing
    const task = await prisma.task.findFirst({
      where: {
        OR: [
          { assignees: { some: { id: session.user.id } } },
          { creatorId: session.user.id },
        ],
      },
      select: { id: true, projectId: true, title: true },
    });

    // Get a sample project for testing
    const project = await prisma.project.findFirst({
      where: {
        members: { some: { id: session.user.id } },
      },
      select: { id: true, name: true },
    });

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    });

    let result;
    const testerName = user?.name || user?.email || "Test User";

    switch (type) {
      case "assignment":
        if (!task) {
          return NextResponse.json({ error: "No task found for testing" }, { status: 404 });
        }
        result = await queueEmail(session.user.id, "TASK_ASSIGNED", {
          taskId: task.id,
          metadata: { assignerName: testerName },
        });
        break;

      case "due_soon":
        if (!task) {
          return NextResponse.json({ error: "No task found for testing" }, { status: 404 });
        }
        result = await queueEmail(session.user.id, "TASK_DUE_SOON", {
          taskId: task.id,
        });
        break;

      case "overdue":
        if (!task) {
          return NextResponse.json({ error: "No task found for testing" }, { status: 404 });
        }
        result = await queueEmail(session.user.id, "TASK_OVERDUE", {
          taskId: task.id,
        });
        break;

      case "comment":
        if (!task) {
          return NextResponse.json({ error: "No task found for testing" }, { status: 404 });
        }
        result = await queueEmail(session.user.id, "COMMENT_ADDED", {
          taskId: task.id,
          metadata: {
            commenterName: testerName,
            commentPreview: "This is a test comment to verify email notifications are working correctly.",
          },
        });
        break;

      case "mention":
        if (!task) {
          return NextResponse.json({ error: "No task found for testing" }, { status: 404 });
        }
        result = await queueEmail(session.user.id, "MENTION", {
          taskId: task.id,
          metadata: {
            mentionerName: testerName,
            commentPreview: "Hey @you, this is a test mention in a comment.",
          },
        });
        break;

      case "invitation":
        if (!project) {
          return NextResponse.json({ error: "No project found for testing" }, { status: 404 });
        }
        result = await queueEmail(session.user.id, "PROJECT_INVITATION", {
          projectId: project.id,
          metadata: { inviterName: testerName },
        });
        break;

      default:
        return NextResponse.json({ error: "Invalid type. Use: assignment, due_soon, overdue, comment, mention, invitation" }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      type,
      result,
      message: result.sent
        ? "Email sent immediately!"
        : result.queued
          ? "Email queued for digest"
          : "Email not sent (check preferences or API key)",
    });
  } catch (error) {
    console.error("Test email error:", error);
    return NextResponse.json({ error: "Failed to send test email" }, { status: 500 });
  }
}
