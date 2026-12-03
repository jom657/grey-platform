import { Worker } from "bullmq";
import type { ServiceCode } from "@prisma/client";
import { getWorkerRedisConnection } from "@/lib/agents/queue";
import { provisionProject } from "./provision";
import type { ProvisioningJob } from "./queue";

export function startProvisioningWorker() {
  const worker = new Worker<ProvisioningJob>(
    "provisioning",
    async (job) => {
      const codes = job.data.codes as ServiceCode[] | undefined;
      const summary = await provisionProject(job.data.projectId, { codes });
      console.log("[provisioning] done", job.data.projectId, codes ?? "all", JSON.stringify(summary));
    },
    { connection: getWorkerRedisConnection(), concurrency: 2 },
  );
  worker.on("failed", (job, err) =>
    console.error("[provisioning] job failed:", job?.data?.projectId ?? "?", err.message),
  );
  return worker;
}
