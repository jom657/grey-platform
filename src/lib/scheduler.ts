import cron from "node-cron";
import { sendDailyDigests, sendWeeklyDigests, processEmailQueue } from "@/actions/email";

let started = false;

export function startScheduler() {
  if (started) return;
  started = true;

  // Process email queue every hour (instant emails that failed, etc.)
  cron.schedule("0 * * * *", async () => {
    try {
      await processEmailQueue();
    } catch (err) {
      console.error("[Scheduler] processEmailQueue failed:", err);
    }
  });

  // Daily digest — 9 AM Manila time (UTC+8 = 01:00 UTC)
  cron.schedule("0 1 * * *", async () => {
    console.log("[Scheduler] Sending daily digests...");
    try {
      const result = await sendDailyDigests();
      console.log(`[Scheduler] Daily digests: sent=${result.sent}, errors=${result.errors}`);
    } catch (err) {
      console.error("[Scheduler] sendDailyDigests failed:", err);
    }
  });

  // Weekly digest — Monday 9 AM Manila time (UTC+8 = Monday 01:00 UTC)
  cron.schedule("0 1 * * 1", async () => {
    console.log("[Scheduler] Sending weekly digests...");
    try {
      const result = await sendWeeklyDigests();
      console.log(`[Scheduler] Weekly digests: sent=${result.sent}, errors=${result.errors}`);
    } catch (err) {
      console.error("[Scheduler] sendWeeklyDigests failed:", err);
    }
  });

  console.log("[Scheduler] Cron jobs registered (daily digest: 9 AM PHT, weekly: Monday 9 AM PHT)");
}
