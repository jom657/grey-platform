// Agent chat runs go through BullMQ when Redis is up; otherwise they run inline
// in-process (local development only), like src/lib/email-replies/queue.ts.
import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { addWithTimeout } from "@/lib/platform/queue-add";

export const AGENCY_AGENT_QUEUE = "agency-agent";

export type AgencyAgentJob = { messageId: string };

export const agencyAgentQueue = new Queue<AgencyAgentJob>(AGENCY_AGENT_QUEUE, {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 1, removeOnComplete: 200, removeOnFail: 200 },
});

/** Marks a still-QUEUED reply FAILED with the public "runner unavailable" text and tells the open chat. */
export async function failQueuedMessage(messageId: string): Promise<void> {
  const { default: prisma } = await import("@/lib/prisma");
  const { RUNNER_UNAVAILABLE } = await import("@/lib/agency-agents/chat-run");
  const { broadcastRunEvent } = await import("@/lib/agents/skills/run-broadcaster");
  const { chatChannel } = await import("@/lib/agency-agents/chat-events");
  const failed = await prisma.agentChatMessage.updateMany({
    where: { id: messageId, status: "QUEUED" },
    data: { status: "FAILED", error: RUNNER_UNAVAILABLE, finishedAt: new Date() },
  });
  if (failed.count === 0) return;
  const m = await prisma.agentChatMessage.findUnique({ where: { id: messageId }, select: { chatId: true } });
  if (m) broadcastRunEvent(chatChannel(m.chatId), { type: "error", message: RUNNER_UNAVAILABLE });
}

let inline: Promise<void> = Promise.resolve();

/**
 * Production never runs inline (the caps live in the worker): with Redis down the reply is marked
 * FAILED with a public message. Local development chains runs one at a time and honours the slots.
 */
export async function enqueueAgentRun(messageId: string): Promise<void> {
  try {
    // Bounded: a plain add waits forever while Redis reconnects. A late add after the timeout is
    // harmless (the run claim is QUEUED -> RUNNING only, and the jobId dedupes).
    await addWithTimeout(agencyAgentQueue, "run", { messageId }, { jobId: `run-${messageId}` });
    return;
  } catch (err) {
    console.error("[agency-agent] enqueue failed:", (err as Error).message);
  }
  if (process.env.NODE_ENV === "production") {
    await failQueuedMessage(messageId);
    return;
  }
  inline = inline
    .then(async () => {
      const { processAgentJobInline } = await import("@/lib/agency-agents/worker");
      await processAgentJobInline(messageId);
    })
    .catch((e) => console.error("[agency-agent] inline run failed:", e));
}
