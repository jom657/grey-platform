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

type Reader = {
  /** May they still see this? A no closes the stream, and so do two checks in a row that fail or don't
   *  answer (one is let go: some screens don't come back by themselves after a short database hiccup).
   *  There is no request any more when it runs, so it can't use auth(). */
  stillAllowed: () => Promise<boolean>;
  /** The request's signal. Next.js never cancels a response whose reader was gone before it was sent. */
  signal: AbortSignal;
};

/** `first`, then whatever `listen` hands to the sink, until the reader leaves or may no longer see it. */
export function liveStreamResponse(
  o: {
    first: string;
    /** Starts listening, and returns how to stop. */
    listen: (sink: RunSink) => () => void;
  } & Reader,
): Response {
  let ping: ReturnType<typeof setInterval> | undefined;
  let unlisten = () => {};
  let over = false;
  const stop = () => {
    over = true;
    clearInterval(ping);
    unlisten();
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const end = () => {
        if (over) return;
        stop();
        controller.close();
      };

      let asking = false;
      let missed = 0; // checks in a row without an answer
      const checkReader = async () => {
        if (asking) {
          if (++missed > 1) end();
          return;
        }
        asking = true;
        try {
          if (await o.stillAllowed()) missed = 0;
          else end();
        } catch (e) {
          console.error("[event-stream] reader not checked:", e);
          if (++missed > 1) end();
        }
        asking = false;
      };

      controller.enqueue(encoder.encode(o.first));
      unlisten = o.listen({ enqueue: (chunk) => controller.enqueue(chunk) });
      if (o.signal.aborted) return end();
      o.signal.addEventListener("abort", end, { once: true });
      ping = setInterval(() => {
        controller.enqueue(encoder.encode(": ping\n\n"));
        void checkReader();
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
export async function eventStreamResponse(
  o: { channel: string; snapshot: () => Promise<ChatEvent> } & Reader,
): Promise<Response> {
  // Subscribe before reading the snapshot, holding events until the snapshot is sent, so a
  // `done` or `error` broadcast between the read and the subscription isn't lost.
  const { channel, stillAllowed, signal } = o;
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
    signal,
  });
}
