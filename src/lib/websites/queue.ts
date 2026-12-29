// Website build steps go through BullMQ when Redis is up; otherwise they run inline, one at a time (local
// development only), like src/lib/agency-agents/queue.ts.
import { Queue } from "bullmq";
import { RUNNER_UNAVAILABLE } from "@/lib/agency-agents/run-shared";
import { getRedisConnection } from "@/lib/agents/queue";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";
import { addWithTimeout } from "@/lib/platform/queue-add";
import prisma from "@/lib/prisma";
import { websiteChannel } from "@/lib/websites/read";

export const WEBSITE_QUEUE = "website-builder";

export type WebsiteJob = { messageId: string };

const websiteQueue = new Queue<WebsiteJob>(WEBSITE_QUEUE, {
  connection: getRedisConnection(),
  // A job only throws before its reply is claimed (the database is away), so trying again for about
  // 4 minutes never runs a step twice. After a last failed try nothing is written, as the database is
  // still away: the reply stays QUEUED, and failStaleReplies (read.ts) ends it once it is 2 hours old.
  defaultJobOptions: { attempts: 8, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: 200, removeOnFail: 200 },
});

/** Marks a still waiting reply FAILED and tells the open chat. */
async function failQueuedReply(messageId: string): Promise<void> {
  const failed = await prisma.websiteMessage.updateManyAndReturn({
    where: { id: messageId, status: "QUEUED" },
    data: { status: "FAILED", error: RUNNER_UNAVAILABLE, finishedAt: new Date() },
    select: { buildId: true },
  });
  for (const m of failed) broadcastRunEvent(websiteChannel(m.buildId), { type: "error", message: RUNNER_UNAVAILABLE });
}

let inline: Promise<void> = Promise.resolve();

/** Production never runs inline: with Redis down the reply is marked FAILED with a public message. */
export async function enqueueWebsiteRun(messageId: string): Promise<void> {
  try {
    // Bounded: a plain add waits forever while Redis reconnects. A late add after the timeout is
    // harmless (the run claims QUEUED -> RUNNING only, and the jobId dedupes).
    await addWithTimeout(websiteQueue, "run", { messageId }, { jobId: `run-${messageId}` });
    return;
  } catch (err) {
    console.error("[website-builder] enqueue failed:", (err as Error).message);
  }
  if (process.env.NODE_ENV === "production") {
    await failQueuedReply(messageId);
    return;
  }
  inline = inline
    .then(async () => {
      const { runWebsiteMessage } = await import("@/lib/websites/run");
      await runWebsiteMessage(messageId);
    })
    .catch((e) => console.error("[website-builder] inline run failed:", e));
}
