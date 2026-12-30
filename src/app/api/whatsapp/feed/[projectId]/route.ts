import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { liveStreamResponse } from "@/lib/agents/skills/event-stream";
import { isTeamRole } from "@/lib/team-role";
import { subscribeFeed, unsubscribeFeed } from "@/lib/whatsapp/broadcaster";
import prisma from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** An active ADMIN, or an active team member of the project. Never a client, even one linked to it. */
async function maySeeFeed(userId: string, projectId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      role: true,
      isActive: true,
      projects: { where: { id: projectId }, select: { id: true } },
    },
  });
  if (!user?.isActive || !isTeamRole(user.role)) return false;
  return user.role === "ADMIN" || user.projects.length > 0;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const userId = (await auth())?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await params;
  if (!(await maySeeFeed(userId, projectId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  return liveStreamResponse({
    first: ": heartbeat\n\n",
    listen: (sink) => {
      subscribeFeed(projectId, sink);
      return () => unsubscribeFeed(projectId, sink);
    },
    stillAllowed: () => maySeeFeed(userId, projectId),
    signal: req.signal,
  });
}
