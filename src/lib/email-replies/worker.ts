import { Worker } from "bullmq";
import { getWorkerRedisConnection } from "@/lib/agents/queue";
import { EMAIL_REPLY_QUEUE, type EmailReplyJob } from "@/lib/email-replies/queue";
import { runDraft } from "@/lib/email-replies/draft";

/** One draft at a time: the sidecar's Max subscription is shared with the other agents. */
export function startEmailReplyWorker() {
  const worker = new Worker<EmailReplyJob>(EMAIL_REPLY_QUEUE, async (job) => runDraft(job.data.replyId), {
    connection: getWorkerRedisConnection(),
    concurrency: 1,
  });
  worker.on("failed", (job, err) => console.error(`[email-reply] draft ${job?.data.replyId} failed:`, err.message));
  return worker;
}
