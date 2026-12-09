// Reply drafts run on the sidecar one at a time (shared Max subscription). BullMQ
// when Redis is up; otherwise an in-process chain keeps the same one-at-a-time rule.
import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/agents/queue";
import { addWithTimeout } from "@/lib/platform/queue-add";

export type EmailReplyJob = { replyId: string };

export const EMAIL_REPLY_QUEUE = "email-reply";

export const emailReplyQueue = new Queue<EmailReplyJob>(EMAIL_REPLY_QUEUE, {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 1, removeOnComplete: 200, removeOnFail: 200 },
});

let inline: Promise<void> = Promise.resolve();

export async function enqueueDraft(replyId: string): Promise<void> {
  try {
    // Bounded: a plain add waits forever while Redis reconnects (src/lib/platform/queue-add.ts).
    await addWithTimeout(emailReplyQueue, "draft", { replyId }, { jobId: `draft:${replyId}` });
  } catch {
    const { runDraft } = await import("@/lib/email-replies/draft");
    inline = inline
      .then(() => runDraft(replyId))
      .catch((err) => console.error("[email-reply] inline draft failed:", err));
  }
}
