import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { checkInboxApiToken } from "@/lib/email-tasks/auth";
import { ensureClientRequestsSubproject } from "@/lib/client-tickets/ensure-subproject";
import { notifyDiscord } from "@/lib/notifications/discord";
import { buildEmailTaskEmbed } from "@/lib/notifications/discord-formatters";
import { requestDraft } from "@/lib/email-replies/draft";

// Best-effort: a reply draft never fails the inbox routine's request.
async function draftReply(taskId: string) {
  try {
    await requestDraft(taskId, {});
  } catch (err) {
    console.error("[inbox/tasks] reply draft failed:", err);
  }
}

// LLM tool callers (n8n MCP via $fromAI, Claude tools, etc.) sometimes
// pass arrays as JSON-encoded strings rather than real arrays — the LLM
// outputs JSON text and the transport doesn't re-parse it. Accept either
// shape transparently.
//
// Also: when there's no value to pass for an optional array field, some
// LLMs default to placeholder strings like "N/A" / "none" / "test" /
// empty string instead of omitting the field. Treat any non-JSON string
// as null so the .nullish() wrapper takes over — better to drop silently
// than 400 the whole request over a placeholder.
const parseMaybeJsonString = (val: unknown): unknown => {
  if (typeof val !== "string") return val;
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) {
    // Non-JSON placeholder ("N/A", "none", "test", etc.) → treat as
    // missing. The .nullish() on the field accepts null.
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    // Looked like JSON but parse failed — return null so the request
    // succeeds with no links/subtasks rather than rejecting the whole
    // task. Real broken arrays should be rare; placeholders are common.
    return null;
  }
};

const BodySchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(20_000),
  requestCategory: z.enum(["FEATURE", "BUG", "CONTENT", "SEO_CONCERN", "OTHER"]),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]),
  sourceThreadId: z.string().min(1).max(200),
  sourceMessageId: z.string().min(1).max(200),
  sourceFromEmail: z.string().email(),
  sourceUrl: z.string().url(),
  // Optional — populates the Task's Links section. Used by the
  // meeting-notes routine to attach Loom/Zoom recording URLs and
  // Google Doc transcript URLs. Inserted as TaskLink rows after the
  // task is created. Max 20 links per task to keep the UI sane.
  // `.nullish()` so empty/null/undefined all behave the same — n8n
  // sometimes serializes "no value" as null and we don't want that
  // to 400 the request. preprocess() also accepts JSON-string arrays
  // for the same reason — LLM tool callers stringify arrays.
  links: z.preprocess(
    parseMaybeJsonString,
    z
      .array(
        z.object({
          url: z.string().url(),
          title: z.string().max(200).nullish(),
        }),
      )
      .max(20)
      .nullish(),
  ),
  // Optional — Discord channel to ping on successful create. Each value
  // maps to its own webhook env var (DISCORD_WEBHOOK_EMAIL_TASKS,
  // DISCORD_WEBHOOK_MEETING_NOTES, etc.). Defaults to "email-tasks" so
  // existing callers (the inbox routine) keep their current behavior.
  notifyChannel: z
    .enum(["email-tasks", "meeting-notes", "client-requests", "whatsapp-tasks"])
    .nullish(),
  // Optional — auto-populates the task's Subtasks. Used by the
  // meeting-notes routine to turn each "Suggested next step" into a
  // checkable subtask row. Inserted in array order (position 0..N-1).
  // Max 50 to keep the UI sane. preprocess() accepts JSON-string arrays
  // same as `links` above.
  subtasks: z.preprocess(
    parseMaybeJsonString,
    z
      .array(
        z.object({
          title: z.string().min(1).max(200),
          description: z.string().max(2000).nullish(),
        }),
      )
      .max(50)
      .nullish(),
  ),
});

export async function POST(req: Request): Promise<Response> {
  const auth = checkInboxApiToken(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.reason }, { status: auth.status });
  }

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid body", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const body = parsed.data;
  // Which routine posted it: only real client emails get reply drafts.
  const sourceKind = body.notifyChannel === "meeting-notes" ? "meeting-notes" : "email";

  const project = await prisma.project.findUnique({
    where: { id: body.projectId },
    select: { id: true, ownerId: true },
  });
  if (!project) {
    return NextResponse.json({ error: "Unknown projectId" }, { status: 404 });
  }

  // Dedup branch — task for this thread already exists.
  const existing = await prisma.task.findUnique({
    where: { sourceThreadId: body.sourceThreadId },
    select: { id: true, projectId: true, sourceMessageId: true, sourceKind: true },
  });
  if (existing) {
    // Same message redelivered (retry / Gmail re-fetch) → no-op.
    if (existing.sourceMessageId === body.sourceMessageId) {
      return NextResponse.json(
        { taskId: existing.id, alreadyExisted: true },
        { status: 200 },
      );
    }

    // New message on the same thread → append as a comment on the task.
    const ownerProject = await prisma.project.findUnique({
      where: { id: existing.projectId },
      select: { ownerId: true },
    });
    if (ownerProject) {
      await prisma.comment.create({
        data: {
          taskId: existing.id,
          authorId: ownerProject.ownerId,
          content: [
            `📧 Follow-up email from ${body.sourceFromEmail}`,
            "",
            body.description,
            "",
            `🔗 ${body.sourceUrl}`,
            `🤖 Auto-imported from inbox`,
          ].join("\n"),
        },
      });
      await prisma.task.update({
        where: { id: existing.id },
        data: { sourceMessageId: body.sourceMessageId },
      });
      if (existing.sourceKind === "email") await draftReply(existing.id);
    }
    return NextResponse.json(
      { taskId: existing.id, alreadyExisted: true },
      { status: 200 },
    );
  }

  // Fresh task path.
  // All inbox auto-imports (regular emails AND meeting notes) land in
  // the Client Requests subproject. Previously these were split into
  // separate per-source boards ("Email Tasks" / "Meeting Notes"), but
  // since almost every triaged email is from a client anyway, the
  // unified bucket is simpler and matches how the team thinks about
  // incoming work.
  const { subprojectId, newColumnId } = await ensureClientRequestsSubproject(
    project.id,
  );

  // Position = max(position) + 1 in the target column.
  const last = await prisma.task.findFirst({
    where: { columnId: newColumnId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  const position = (last?.position ?? -1) + 1;

  const task = await prisma.task.create({
    data: {
      title: body.title,
      description: body.description,
      priority: body.priority,
      requestCategory: body.requestCategory,
      projectId: project.id,
      subprojectId,
      columnId: newColumnId,
      creatorId: project.ownerId,
      position,
      sourceThreadId: body.sourceThreadId,
      sourceMessageId: body.sourceMessageId,
      sourceFromEmail: body.sourceFromEmail,
      sourceUrl: body.sourceUrl,
      sourceKind,
    },
    select: {
      id: true,
      createdAt: true,
      project: { select: { name: true } },
    },
  });

  // Attach links (meeting recordings, transcripts, reference docs).
  // Inserted as TaskLink rows so they appear in the task's Links section
  // instead of being buried in the description markdown. Best-effort —
  // a failure here logs but does not roll back the task.
  if (body.links?.length) {
    try {
      await prisma.taskLink.createMany({
        data: body.links.map((l, i) => ({
          taskId: task.id,
          url: l.url,
          title: l.title ?? null,
          position: i,
        })),
      });
    } catch (err) {
      console.error("[inbox/tasks] taskLink.createMany failed:", err);
    }
  }

  // Auto-populate subtasks. Used by the meeting-notes routine to turn
  // each "Suggested next step" line into a checkable subtask. Same
  // best-effort pattern as links — a failure here doesn't roll back
  // the task creation.
  if (body.subtasks?.length) {
    try {
      await prisma.subtask.createMany({
        data: body.subtasks.map((s, i) => ({
          taskId: task.id,
          title: s.title,
          description: s.description ?? null,
          position: i,
        })),
      });
    } catch (err) {
      console.error("[inbox/tasks] subtask.createMany failed:", err);
    }
  }

  // Fire Discord notification — notifier never throws past its helper, but
  // wrap anyway so a bug in our formatter can't 500 the route.
  try {
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    await notifyDiscord(body.notifyChannel ?? "email-tasks", {
      embeds: [
        buildEmailTaskEmbed({
          projectName: task.project.name,
          taskTitle: body.title,
          taskDescription: body.description,
          requestCategory: body.requestCategory,
          priority: body.priority,
          sourceFromEmail: body.sourceFromEmail,
          taskUrl: `${baseUrl}/projects/${project.id}/${subprojectId}?taskId=${task.id}`,
          createdAt: task.createdAt,
        }),
      ],
    });
  } catch (err) {
    console.error("[inbox/tasks] Discord notification failed:", err);
  }

  if (sourceKind === "email") await draftReply(task.id);

  return NextResponse.json(
    { taskId: task.id, alreadyExisted: false },
    { status: 201 },
  );
}
