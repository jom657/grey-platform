// The email context for mail addressed to a platform user (Task E1). Team
// members and agency staff get team email (the grey account in the platform's
// name). A CLIENT user is a client: the mail goes as the agency of the project
// it is about, else of the user's first portal project. A CLIENT user with no
// project gets an empty context, which sendEmail refuses.
import prisma from "@/lib/prisma";
import { TEAM_EMAIL, type EmailContext } from "@/lib/email";

export async function emailContextForUser(userId: string, projectId?: string | null): Promise<EmailContext> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, clientOf: { select: { id: true }, orderBy: { createdAt: "asc" }, take: 1 } },
  });
  if (!user || user.role !== "CLIENT") return TEAM_EMAIL;
  if (projectId) return { projectId };
  const first = user.clientOf[0];
  return first ? { projectId: first.id } : {};
}
