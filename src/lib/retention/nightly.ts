// The scheduler's nightly entry point. Always unscoped: only tests pass an id prefix
// to runRetention, and they call it directly.
import { heartbeat } from "@/lib/platform/heartbeat";
import { recordBeat } from "@/lib/scheduler-heartbeat";
import { runRetention } from "./run";

export async function runNightlyRetention(run: typeof runRetention = runRetention): Promise<void> {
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
}
