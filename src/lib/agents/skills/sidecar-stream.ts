// Reading the sidecar's streamed answer to one agent run (POST /platform/agent and /platform/website).
import { sidecarRefusal } from "@/lib/agents/skills/sidecar-request";
import { parseSseFrames } from "@/lib/agents/skills/sidecar";

/** Relays every SSE frame and returns the last `done` frame with a text result, as it came. An `error`
 *  frame wins over it. */
export async function readSidecarStream(res: Response, onFrame?: (frame: object) => void): Promise<Record<string, unknown>> {
  if (!res.body) throw new Error(sidecarRefusal(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done: Record<string, unknown> | null = null;
  let errorMessage: string | null = null;

  for (;;) {
    const { done: eof, value } = await reader.read();
    if (eof) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSseFrames(buffer);
    buffer = parsed.rest;
    for (const frame of parsed.frames) {
      onFrame?.(frame);
      const rec = frame as Record<string, unknown>;
      if (rec.type === "done" && typeof rec.result === "string") done = rec;
      else if (rec.type === "error") errorMessage = typeof rec.message === "string" ? rec.message : "sidecar error";
    }
  }
  if (errorMessage) throw new Error(errorMessage);
  if (!done) throw new Error("Sidecar stream ended without a result");
  return done;
}

/** Runs a sidecar call, naming its abort errors. `signal` is the caller's own. */
export async function withSidecarAbortErrors<T>(signal: AbortSignal | undefined, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    if (name === "TimeoutError") throw new Error("Sidecar call timed out");
    if (name === "AbortError") {
      // The caller's own signal: a cancel (e.g. worker shutdown), not a timeout. Otherwise the
      // abort can only have come from the timeout signal.
      throw new Error(signal?.aborted ? "Sidecar call cancelled" : "Sidecar call timed out");
    }
    throw err;
  }
}
