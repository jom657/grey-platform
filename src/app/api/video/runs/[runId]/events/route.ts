import { NextResponse } from "next/server";
import { rejectIfClient } from "@/lib/role-guards";
import { isRunId, subscribeRun, unsubscribeRun, type RunSink } from "@/lib/agents/skills/run-broadcaster";

export const dynamic = "force-dynamic";

// SSE stream of live sidecar frames for one video editor run (any team role).
// In-memory broadcaster → relies on the run + this route sharing one process
// (single Railway instance); the project page also polls as a fallback.
export async function GET(_req: Request, ctx: { params: Promise<{ runId: string }> }) {
  const s = await rejectIfClient();
  if (!s.ok) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { runId } = await ctx.params;
  if (!isRunId(runId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const encoder = new TextEncoder();
  let sink: RunSink;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      sink = { enqueue: (chunk) => controller.enqueue(chunk) };
      subscribeRun(runId, sink);
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "subscribed", runId })}\n\n`));
    },
    cancel() {
      if (sink) unsubscribeRun(runId, sink);
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
  });
}
