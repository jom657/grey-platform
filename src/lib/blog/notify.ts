// In-app (+ Discord for the team) notifications for the client review step.
// Best-effort: a failed notification never fails the action that triggered it.
import prisma from "@/lib/prisma";
import { withoutAgencyUsers } from "@/lib/notifications/team-recipients";
import { notifyDiscord } from "@/lib/notifications/discord";

const blogTabUrl = (projectId: string) => `/projects/${projectId}?tab=content`;

async function projectFor(clientAccountId: string) {
  return prisma.project.findFirst({
    where: { clientAccountId },
    select: {
      id: true,
      ownerId: true,
      members: { select: { id: true } },
      clientUsers: { select: { id: true } },
    },
  });
}

/** Tell the client's portal users a draft is waiting for them. */
export async function notifyClientOfShare(post: { clientAccountId: string; title: string }) {
  try {
    const project = await projectFor(post.clientAccountId);
    if (!project || project.clientUsers.length === 0) return;
    await prisma.notification.createMany({
      data: project.clientUsers.map((u) => ({
        userId: u.id,
        type: "PROJECT_UPDATED" as const,
        title: "A blog post needs your approval",
        message: `"${post.title}" is ready for you to read. Approve it, post it now, or ask for changes.`,
        linkUrl: blogTabUrl(project.id),
      })),
    });
  } catch (e) {
    console.error("[blog] client notification failed:", e);
  }
}

const DECISION_TEXT = {
  APPROVED: "approved",
  POSTED: "posted to their website",
  CHANGES_REQUESTED: "asked for changes on",
  KEYWORDS_APPROVED: "approved keywords for",
  KEYWORDS_REJECTED: "rejected the keyword list for",
} as const;

/** Tell the team (project owner + members, and Discord) what the client decided. */
export async function notifyTeamOfClientDecision(input: {
  clientAccountId: string;
  clientName: string;
  decision: keyof typeof DECISION_TEXT;
  subject: string;
  note?: string | null;
}) {
  const what = `${input.clientName} ${DECISION_TEXT[input.decision]} "${input.subject}"`;
  try {
    const project = await projectFor(input.clientAccountId);
    if (project) {
      // The owner of a lazily created project can be agency staff: they get no team notifications.
      const ids = await withoutAgencyUsers([...new Set([project.ownerId, ...project.members.map((m) => m.id)])]);
      await prisma.notification.createMany({
        data: ids.map((userId) => ({
          userId,
          type: "PROJECT_UPDATED" as const,
          title: "Blog: client decision",
          message: input.note ? `${what}: ${input.note}` : what,
          linkUrl: blogTabUrl(project.id),
        })),
      });
    }
  } catch (e) {
    console.error("[blog] team notification failed:", e);
  }
  await notifyDiscord("blog-syndication", { content: input.note ? `${what}\n> ${input.note}` : what });
}
