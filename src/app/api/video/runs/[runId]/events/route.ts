import { NextResponse } from "next/server";
import { rejectIfClient } from "@/lib/role-guards";
import { activeTeamRole } from "@/lib/team-role";
import { liveStreamResponse, sseData } from "@/lib/agents/skills/event-stream";
import { isRunId, subscribeRun, unsubscribeRun } from "@/lib/agents/skills/run-broadcaster";

export const dynamic = "force-dynamic";

// SSE stream of live sidecar frames for one video editor run (any team role).
// In-memory broadcaster → relies on the run + this route sharing one process
// (single Railway instance); the project page also polls as a fallback.
export async function GET(req: Request, ctx: { params: Promise<{ runId: string }> }) {
  const s = await rejectIfClient();
  if (!s.ok) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { runId } = await ctx.params;
  if (!isRunId(runId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return liveStreamResponse({
    first: sseData({ type: "subscribed", runId }),
    listen: (sink) => {
      subscribeRun(runId, sink);
      return () => unsubscribeRun(runId, sink);
    },
    stillAllowed: async () => (await activeTeamRole(s.userId)) !== null,
    signal: req.signal,
  });
}
