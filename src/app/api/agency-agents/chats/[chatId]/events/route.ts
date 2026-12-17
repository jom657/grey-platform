import { NextResponse } from "next/server";
import { portalAuth } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant/db";
import { subscribeRun, unsubscribeRun, type RunSink } from "@/lib/agents/skills/run-broadcaster";
import { chatChannel, type ChatEvent } from "@/lib/agency-agents/chat-events";
import { visibleWork } from "@/lib/agency-agents/visibility";

export const dynamic = "force-dynamic";

const PING_MS = 25_000;

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

// SSE stream of one agent chat's events (Plan 5, Task 5), for agency staff and the team working in
// that agency's portal (read-only viewers included). The chat is looked up through
// tenantDb(portal agency) and the viewer's filter: another agency's chat, our team's own chat (for an
// agency user) and a missing one all 404. Checked once, when the stream opens: a chat's level never
// changes after it is created. The first event is a
// snapshot of the latest reply, then the run's events; a `: ping` comment every 25 s keeps proxies
// from closing the connection. In-memory broadcaster kept on globalThis (Next loads separate module
// copies for the worker and this route): relies on both running in one process (single Railway
// instance); the chat panel reloads the chat when a run ends and polls while one is live.
export async function GET(_req: Request, ctx: { params: Promise<{ chatId: string }> }) {
  const me = await portalAuth();
  if (!me) return notFound();
  const { chatId } = await ctx.params;
  if (!chatId) return notFound();

  const db = tenantDb(me.agencyId);
  const chat = await db.agentChat.findFirst({ where: { id: chatId, ...visibleWork(me) }, select: { id: true } });
  if (!chat) return notFound();

  // Subscribe before reading the snapshot, holding events until the snapshot is sent, so a
  // `done` or `error` broadcast between the read and the subscription isn't lost.
  const encoder = new TextEncoder();
  const channel = chatChannel(chatId);
  const held: Uint8Array[] = [];
  let forward: ((chunk: Uint8Array) => void) | null = null;
  const sink: RunSink = { enqueue: (chunk) => (forward ? forward(chunk) : void held.push(chunk)) };
  subscribeRun(channel, sink);

  let latest: { status: string | null; content: string } | null;
  try {
    latest = await db.agentChatMessage.findFirst({
      where: { chatId, role: "ASSISTANT" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { status: true, content: true },
    });
  } catch (e) {
    unsubscribeRun(channel, sink);
    throw e;
  }
  const snapshot: ChatEvent = { type: "snapshot", status: latest?.status ?? "", content: latest?.content ?? "" };

  let ping: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (ping) clearInterval(ping);
    ping = null;
    forward = null;
    unsubscribeRun(channel, sink);
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`));
      for (const chunk of held.splice(0)) controller.enqueue(chunk);
      forward = (chunk) => controller.enqueue(chunk);
      ping = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          stop();
        }
      }, PING_MS);
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
