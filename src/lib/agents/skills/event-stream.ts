// The SSE response of the live pages: a snapshot first, then a channel's events, and a `: ping`
// comment every 25 s to keep proxies from closing the connection. The route checks who is asking
// before it calls this. In-memory broadcaster kept on globalThis (Next loads separate module
// copies for the worker and the route): relies on both running in one process (single Railway
// instance); the chat panel reloads the chat when a run ends and polls while one is live.
import { subscribeRun, unsubscribeRun, type RunSink } from "@/lib/agents/skills/run-broadcaster";
import type { ChatEvent } from "@/lib/agency-agents/chat-events";

const PING_MS = 25_000;

export async function eventStreamResponse(o: { channel: string; snapshot: () => Promise<ChatEvent> }): Promise<Response> {
  // Subscribe before reading the snapshot, holding events until the snapshot is sent, so a
  // `done` or `error` broadcast between the read and the subscription isn't lost.
  const encoder = new TextEncoder();
  const { channel } = o;
  const held: Uint8Array[] = [];
  let forward: ((chunk: Uint8Array) => void) | null = null;
  const sink: RunSink = { enqueue: (chunk) => (forward ? forward(chunk) : void held.push(chunk)) };
  subscribeRun(channel, sink);

  let snapshot: ChatEvent;
  try {
    snapshot = await o.snapshot();
  } catch (e) {
    unsubscribeRun(channel, sink);
    throw e;
  }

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
