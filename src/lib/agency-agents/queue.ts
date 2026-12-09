// Agent chat runs go through BullMQ when Redis is up; otherwise they run inline
// in-process (local development only), like src/lib/email-replies/queue.ts.
import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";

export const AGENCY_AGENT_QUEUE = "agency-agent";

export type AgencyAgentJob = { messageId: string };

export const agencyAgentQueue = new Queue<AgencyAgentJob>(AGENCY_AGENT_QUEUE, {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 1, removeOnComplete: 200, removeOnFail: 200 },
});

export async function enqueueAgentRun(messageId: string): Promise<void> {
  try {
    await agencyAgentQueue.add("run", { messageId }, { jobId: `run:${messageId}` });
  } catch {
    const { runChatMessage } = await import("@/lib/agency-agents/chat-run");
    runChatMessage(messageId).catch((err) => console.error("[agency-agent] inline run failed:", err));
  }
}
