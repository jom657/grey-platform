// BullMQ queue dedicated to CRM webhook processing.
//
// Separate from the agents queue (`lib/agents/queue.ts`) so an agents
// outage can't backlog webhook delivery and vice-versa. Same Redis
// connection helper is reused — there's no value in opening a second
// socket pool to the same instance.

import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";

/** Inbound webhook events. One job per persisted GhlWebhookEvent row;
 *  workers look the row up by id and dispatch to the right handler. */
export const crmWebhookQueue = new Queue("crm-webhook", {
  connection: getRedisConnection(),
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 5_000 },
    // Keep completed jobs around for 1 hour so the BullMQ dashboard
    // can show recent history; failed jobs persist for 24h for
    // operator inspection.
    removeOnComplete: { age: 3_600 },
    removeOnFail: { age: 86_400 },
  },
});

/** Payload shape we put on the queue. Tiny — the worker re-reads the
 *  row from Postgres so the queue itself never carries the full
 *  HighLevel payload (which can be 10s of KB). */
export type CrmWebhookJob = { eventId: string };
