// The SSE responses of the live pages. The route checks who is asking before it calls one of these;
// as its reader can lose the right to it while it is open, it passes `stillAllowed`, asked at every
// ping (a `: ping` comment every 25 s, which also keeps proxies from closing the connection).
// In-memory broadcaster kept on globalThis (Next loads separate module copies for the worker and the
// route): relies on both running in one process (single Railway instance); the chat panel reloads the
// chat when a run ends and polls while one is live.
import { subscribeRun, unsubscribeRun, type RunSink } from "@/lib/agents/skills/run-broadcaster";
import type { ChatEvent } from "@/lib/agency-agents/chat-events";

const PING_MS = 25_000;
const encoder = new TextEncoder();

/** One SSE message. */
export const sseData = (event: unknown): string => `data: ${JSON.stringify(event)}\n\n`;

/** May the reader still see this? A no, or a check that fails, closes the stream. There is no request
 *  any more when it runs, so it can't use auth(). */
type StillAllowed = () => Promise<boolean>;

/** `first`, then whatever `listen` hands to the sink, until the reader leaves or may no longer see it. */
export function liveStreamResponse(o: {
  first: string;
  /** Starts listening, and returns how to stop. */
  listen: (sink: RunSink) => () => void;
  stillAllowed: StillAllowed;
}): Response {
  let ping: ReturnType<typeof setInterval> | null = null;
  let unlisten = () => {};
  const stop = () => {
    if (ping) clearInterval(ping);
    ping = null;
    unlisten();
  };

  let asking = false;
  const checkReader = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (asking) return;
    asking = true;
    let allowed = false;
    try {
      allowed = await o.stillAllowed();
    } catch (e) {
      console.error("[event-stream] reader not checked, stream closed:", e);
    }
    asking = false;
    // No timer: the reader left while this was asked, and the stream is closed already.
    if (allowed || !ping) return;
    stop();
    controller.close();
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(o.first));
      unlisten = o.listen({ enqueue: (chunk) => controller.enqueue(chunk) });
      ping = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          stop();
          return;
        }
        void checkReader(controller);
      }, PING_MS);
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

/** A snapshot first, then a channel's events. */
export async function eventStreamResponse(o: {
  channel: string;
  snapshot: () => Promise<ChatEvent>;
  stillAllowed: StillAllowed;
}): Promise<Response> {
  // Subscribe before reading the snapshot, holding events until the snapshot is sent, so a
  // `done` or `error` broadcast between the read and the subscription isn't lost.
  const { channel, stillAllowed } = o;
  const held: Uint8Array[] = [];
  let forward: RunSink | null = null;
  const sink: RunSink = { enqueue: (chunk) => (forward ? forward.enqueue(chunk) : void held.push(chunk)) };
  subscribeRun(channel, sink);

  let snapshot: ChatEvent;
  try {
    snapshot = await o.snapshot();
  } catch (e) {
    unsubscribeRun(channel, sink);
    throw e;
  }

  return liveStreamResponse({
    first: sseData(snapshot),
    listen: (out) => {
      for (const chunk of held.splice(0)) out.enqueue(chunk);
      forward = out;
      return () => unsubscribeRun(channel, sink);
    },
    stillAllowed,
  });
}
