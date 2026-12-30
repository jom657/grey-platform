import { Worker } from "bullmq";
import { getWorkerRedisConnection } from "@/lib/agents/queue";
import { WEBSITE_QUEUE, type WebsiteJob } from "@/lib/websites/queue";
import { runWebsiteMessage } from "@/lib/websites/run";

/** One build step at a time over all agencies. It has no place among the AI agent's runs. */
export function startWebsiteWorker() {
  const worker = new Worker<WebsiteJob>(WEBSITE_QUEUE, (job) => runWebsiteMessage(job.data.messageId), {
    connection: getWorkerRedisConnection(),
    concurrency: 1,
  });
  worker.on("failed", (job, err) => console.error(`[website-builder] run ${job?.data.messageId} failed:`, err.message));
  return worker;
}
