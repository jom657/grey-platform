import { DelayedError, Worker, type Job } from "bullmq";
import prisma from "@/lib/prisma";
import { getWorkerRedisConnection } from "@/lib/agents/queue";
import { AGENCY_AGENT_QUEUE, failQueuedMessage, type AgencyAgentJob } from "@/lib/agency-agents/queue";
import { runChatMessage } from "@/lib/agency-agents/chat-run";
import { acquireRunSlot, maxConcurrentRuns, releaseRunSlot } from "@/lib/agency-agents/run-registry";

const BUSY_DELAY_MS = 5000;

/** The place a message's run takes, from its stored chat. Null when the message is gone. */
async function slotFor(messageId: string) {
  const message = await prisma.agentChatMessage.findUnique({
    where: { id: messageId },
    select: { chat: { select: { agencyId: true, access: true } } },
  });
  return message?.chat ?? null;
}

/** Puts the job back for 5 seconds. Always throws: that is how BullMQ learns the job isn't finished. */
async function tryLater(job: Job<AgencyAgentJob>, token?: string): Promise<never> {
  await job.moveToDelayed(Date.now() + BUSY_DELAY_MS, token);
  throw new DelayedError();
}

/**
 * One job: wait (delayed) while its run place is taken or the database can't be read (no place is
 * held yet), otherwise run and always release.
 */
export async function processAgentJob(job: Job<AgencyAgentJob>, token?: string): Promise<void> {
  const { messageId } = job.data;
  let slot: Awaited<ReturnType<typeof slotFor>>;
  try {
    slot = await slotFor(messageId);
  } catch (err) {
    console.error(`[agency-agent] run ${messageId} waits, its message could not be read:`, err);
    return tryLater(job, token);
  }
  if (!slot) return;
  if (!acquireRunSlot(slot)) return tryLater(job, token);
  try {
    await runChatMessage(messageId);
  } finally {
    releaseRunSlot(slot);
  }
}

/** Local-development inline path: waits for its run place (runs are already chained one at a time). */
export async function processAgentJobInline(messageId: string): Promise<void> {
  const slot = await slotFor(messageId);
  if (!slot) return;
  // 60 one-second waits, with an acquire attempt after each; then fail visibly instead of leaving it QUEUED.
  let got = acquireRunSlot(slot);
  for (let i = 0; i < 60 && !got; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    got = acquireRunSlot(slot);
  }
  if (!got) {
    await failQueuedMessage(messageId);
    return;
  }
  try {
    await runChatMessage(messageId);
  } finally {
    releaseRunSlot(slot);
  }
}

export function startAgencyAgentWorker() {
  const worker = new Worker<AgencyAgentJob>(AGENCY_AGENT_QUEUE, processAgentJob, {
    connection: getWorkerRedisConnection(),
    concurrency: maxConcurrentRuns(),
  });
  worker.on("failed", (job, err) => console.error(`[agency-agent] run ${job?.data.messageId} failed:`, err.message));
  return worker;
}
