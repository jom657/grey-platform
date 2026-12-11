import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { isVaultConfigured } from "@/lib/vault/config";
import { ensureClientVaultCollection } from "@/lib/vault/collections";

export type VaultCollectionJob = { clientAccountId: string };

export const vaultQueue = new Queue<VaultCollectionJob>("vault", {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: true },
});

/**
 * Create a new client's vault collection in the background. Best-effort: never
 * throws, never blocks client creation. Inline fallback when Redis is down.
 */
export async function enqueueVaultCollection(clientAccountId: string): Promise<void> {
  if (!isVaultConfigured()) return;
  try {
    await vaultQueue.add("collection", { clientAccountId }, { jobId: `vault-collection-${clientAccountId}` });
  } catch {
    void ensureClientVaultCollection(clientAccountId).catch((err) =>
      console.error("[vault] inline collection create failed:", clientAccountId, (err as Error).message)
    );
  }
}
