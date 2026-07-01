import { Queue } from "bullmq";
import type { ServiceCode } from "@prisma/client";
import { getRedisConnection } from "@/lib/agents/queue";
import { provisionProject } from "./provision";

export type ProvisioningJob = { projectId: string; codes?: string[] };

export const provisioningQueue = new Queue<ProvisioningJob>("provisioning", {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 2, backoff: { type: "exponential", delay: 5000 } },
});

/**
 * Enqueue a provisioning job. Pass `codes` to provision only those services
 * (e.g. when one onboarding section completes); omit for a full sweep. If Redis
 * is unavailable, fall back to inline processing (fire-and-forget) — never
 * blocks or throws to the caller.
 */
export async function enqueueProvisioning(
  projectId: string,
  codes?: ServiceCode[],
): Promise<void> {
  // Distinct jobId per code-set so a per-service job and a later full sweep
  // aren't collapsed into one.
  const jobId = `provision:${projectId}:${
    codes && codes.length ? [...codes].sort().join(",") : "all"
  }`;
  try {
    await provisioningQueue.add("provision", { projectId, codes }, { jobId });
  } catch {
    void provisionProject(projectId, { codes }).catch((err) =>
      console.error("[provisioning] inline fallback failed:", projectId, (err as Error).message),
    );
  }
}
