import { Worker } from "bullmq";
import { getWorkerRedisConnection } from "@/lib/agents/queue";
import { ensureClientVaultCollection } from "@/lib/vault/collections";
import type { VaultCollectionJob } from "@/lib/vault/queue";

export function startVaultWorker() {
  const worker = new Worker<VaultCollectionJob>(
    "vault",
    async (job) => {
      const col = await ensureClientVaultCollection(job.data.clientAccountId);
      console.log("[vault] collection ready", job.data.clientAccountId, col?.name ?? "(not configured)");
    },
    { connection: getWorkerRedisConnection(), concurrency: 1 }
  );
  worker.on("failed", (job, err) =>
    console.error("[vault] collection job failed:", job?.data?.clientAccountId ?? "?", err.message)
  );
  return worker;
}
