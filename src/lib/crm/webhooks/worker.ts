// BullMQ worker for CRM webhook events.
//
// Mirrors the pattern from src/lib/agents/workers/*.ts — Worker reads
// from the queue, calls a per-job processor, logs failures. Concurrency
// is set to 4 because webhook handlers are short (most are pure DB
// upserts) and HighLevel can burst events during high-traffic windows.
//
// Failure mode when Redis is unavailable: the worker constructor will
// hang on its first connection attempt, then the IORedis retry
// strategy in lib/agents/queue.ts fails it permanently. The webhook
// route handles this case by falling back to inline processing — see
// the route file for the fallback path.

import { Worker } from "bullmq";
import { getWorkerRedisConnection } from "@/lib/agents/queue";
import { dispatchWebhookEvent } from "./dispatch";
import type { CrmWebhookJob } from "../queue";

export function startCrmWebhookWorker() {
  const worker = new Worker<CrmWebhookJob>(
    "crm-webhook",
    async (job) => {
      const { eventId } = job.data;
      await dispatchWebhookEvent(eventId);
    },
    { connection: getWorkerRedisConnection(), concurrency: 4 }
  );

  worker.on("failed", (job, err) =>
    console.error(
      "[crm-webhook] event failed:",
      job?.data?.eventId ?? "?",
      err.message
    )
  );

  return worker;
}
