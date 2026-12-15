// The scheduler's nightly entry point. Always unscoped: only tests pass an id prefix
// to runRetention, and they call it directly. Then it removes stale team MCP upload rows
// (links never used, uploads that never finished) and fails stale transcript claims: its own step, so a failure there is
// logged and never stops the job.
import { heartbeat } from "@/lib/platform/heartbeat";
import { recordBeat } from "@/lib/scheduler-heartbeat";
import { runRetention } from "./run";

/** Loaded on use: the upload helpers pull in Drive code the retention rules don't need. */
async function sweepUploads(): Promise<number> {
  const { sweepStaleUploads } = await import("@/lib/team-mcp/files");
  return sweepStaleUploads();
}

export async function runNightlyRetention(
  run: typeof runRetention = runRetention,
  sweep: () => Promise<number> = sweepUploads,
): Promise<void> {
  try {
    const result = await run(new Date());
    const total = Object.values(result).reduce((a, b) => a + b, 0);
    console.log(`[Scheduler] Retention: ${total} rows`, result);
    recordBeat("retention", true, `rows=${total}`);
    await heartbeat("retention");
  } catch (err) {
    console.error("[Scheduler] retention failed:", err);
    recordBeat("retention", false, err instanceof Error ? err.message : String(err));
  }
  try {
    const removed = await sweep();
    console.log(`[Scheduler] Retention: ${removed} stale uploads and transcripts cleared`);
  } catch (err) {
    console.error("[Scheduler] retention: stale uploads and transcripts sweep failed:", err);
  }
}
