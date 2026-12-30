import { NextResponse } from "next/server";
import { eventStreamResponse } from "@/lib/agents/skills/event-stream";
import { isModuleEnabled } from "@/lib/platform/modules";
import prisma from "@/lib/prisma";
import { teamMember, websiteUser } from "@/lib/websites/access";
import { websiteChannel } from "@/lib/websites/read";

export const dynamic = "force-dynamic";

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

// SSE stream of one website build's events, for our team only: anyone else and an unknown build
// both 404. The first event is a snapshot of the latest reply, then the run's events
// (eventStreamResponse). A reader who loses their place on our team, or the module going off, closes
// it at the next ping.
export async function GET(req: Request, ctx: { params: Promise<{ buildId: string }> }) {
  const me = await websiteUser();
  if (!me) return notFound();
  const { buildId } = await ctx.params;
  if (!buildId || buildId.length > 64) return notFound();
  const build = await prisma.websiteBuild.findUnique({ where: { id: buildId }, select: { id: true } });
  if (!build) return notFound();

  return eventStreamResponse({
    channel: websiteChannel(buildId),
    stillAllowed: async () => isModuleEnabled("websites") && (await teamMember(me.userId)) !== null,
    signal: req.signal,
    snapshot: async () => {
      const latest = await prisma.websiteMessage.findFirst({
        where: { buildId, role: "ASSISTANT" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { status: true, content: true },
      });
      return { type: "snapshot", status: latest?.status ?? "", content: latest?.content ?? "" };
    },
  });
}
