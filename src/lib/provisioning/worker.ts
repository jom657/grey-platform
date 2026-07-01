import { Worker } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { provisionProject } from "./provision";
import type { ProvisioningJob } from "./queue";

export function startProvisioningWorker() {
  const worker = new Worker<ProvisioningJob>(
    "provisioning",
    async (job) => {
      const summary = await provisionProject(job.data.projectId);
      console.log("[provisioning] done", job.data.projectId, JSON.stringify(summary));
    },
    { connection: getRedisConnection(), concurrency: 2 },
  );
  worker.on("failed", (job, err) =>
    console.error("[provisioning] job failed:", job?.data?.projectId ?? "?", err.message),
  );
  return worker;
}
