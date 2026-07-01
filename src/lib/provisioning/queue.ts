import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { provisionProject } from "./provision";

export type ProvisioningJob = { projectId: string };

export const provisioningQueue = new Queue<ProvisioningJob>("provisioning", {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 2, backoff: { type: "exponential", delay: 5000 } },
});

/**
 * Enqueue a provisioning job. If Redis is unavailable, fall back to inline
 * processing (fire-and-forget) so provisioning still runs on single-instance /
 * Redis-down deployments — never blocks or throws to the caller.
 */
export async function enqueueProvisioning(projectId: string): Promise<void> {
  try {
    await provisioningQueue.add(
      "provision",
      { projectId },
      { jobId: `provision:${projectId}` },
    );
  } catch {
    void provisionProject(projectId).catch((err) =>
      console.error("[provisioning] inline fallback failed:", projectId, (err as Error).message),
    );
  }
}
