import { DelayedError, Worker, type Job } from "bullmq";
import prisma from "@/lib/prisma";
import { getWorkerRedisConnection } from "@/lib/agents/queue";
import { AGENCY_AGENT_QUEUE, type AgencyAgentJob } from "@/lib/agency-agents/queue";
import { runChatMessage } from "@/lib/agency-agents/chat-run";
import { acquireAgencySlot, releaseAgencySlot } from "@/lib/agency-agents/run-registry";

const BUSY_DELAY_MS = 5000;

function maxConcurrent(): number {
  const n = Number.parseInt(process.env.AGENT_MAX_CONCURRENT ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : 2;
}

/** One job: wait (delayed) while the agency's slot is taken, otherwise run and always release. */
export async function processAgentJob(job: Job<AgencyAgentJob>, token?: string): Promise<void> {
  const { messageId } = job.data;
  const message = await prisma.agentChatMessage.findUnique({
    where: { id: messageId },
    select: { chat: { select: { agencyId: true, agency: { select: { kind: true } } } } },
  });
  if (!message) return;
  const { agencyId, agency } = message.chat;
  if (!acquireAgencySlot(agencyId, agency.kind === "HOUSE")) {
    await job.moveToDelayed(Date.now() + BUSY_DELAY_MS, token);
    throw new DelayedError();
  }
  try {
    await runChatMessage(messageId);
  } finally {
    releaseAgencySlot(agencyId);
  }
}

/** Local-development inline path: waits for the agency's slot (runs are already chained one at a time). */
export async function processAgentJobInline(messageId: string): Promise<void> {
  const message = await prisma.agentChatMessage.findUnique({
    where: { id: messageId },
    select: { chat: { select: { agencyId: true, agency: { select: { kind: true } } } } },
  });
  if (!message) return;
  const { agencyId, agency } = message.chat;
  for (let i = 0; i < 60 && !acquireAgencySlot(agencyId, agency.kind === "HOUSE"); i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (i === 59) return;
  }
  try {
    await runChatMessage(messageId);
  } finally {
    releaseAgencySlot(agencyId);
  }
}

export function startAgencyAgentWorker() {
  const worker = new Worker<AgencyAgentJob>(AGENCY_AGENT_QUEUE, processAgentJob, {
    connection: getWorkerRedisConnection(),
    concurrency: maxConcurrent(),
  });
  worker.on("failed", (job, err) => console.error(`[agency-agent] run ${job?.data.messageId} failed:`, err.message));
  return worker;
}
