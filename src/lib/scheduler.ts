import cron from "node-cron";
import { sendDailyDigests, sendWeeklyDigests, processEmailQueue } from "@/actions/email";
import { tickScheduledSkills } from "@/lib/agents/skills/scheduler";
import { reconcileFormsForAllLocations } from "@/lib/crm/reconcile-forms";
import { reconcileCallsForAllLocations } from "@/lib/crm/reconcile-calls";

let started = false;

export function startScheduler() {
  if (started) return;
  started = true;

  // Skill scheduler — every minute, fire any ScheduledSkill rows that are
  // due. Tick is idempotent + capped at 50 rows per pass.
  cron.schedule("* * * * *", async () => {
    try {
      const result = await tickScheduledSkills();
      if (result.ran > 0 || result.failed > 0) {
        console.log(`[Scheduler] Skill tick: ran=${result.ran}, failed=${result.failed}`);
      }
    } catch (err) {
      console.error("[Scheduler] tickScheduledSkills failed:", err);
    }
  });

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

  // GHL → magnet DB reconcile — 2 AM Manila time (UTC+8 = 18:00 UTC the
  // previous day). Picks up the last 2 days of form submissions + call
  // logs from every connected sub-account. The 2-day window catches
  // anything that arrived late or was missed by webhooks (once Phase 2
  // lands) while staying cheap enough to fit a single nightly run.
  //
  // We call the underlying lib functions directly rather than the
  // requireAdminOrManager-gated server action since this is a system
  // context with no session.
  //
  // Caveat: single Railway replica only. Multi-replica deploys would
  // need DB-level locking to avoid double-runs — same constraint as
  // the existing skill scheduler.
  cron.schedule("0 18 * * *", async () => {
    console.log("[Scheduler] Starting GHL reconcile (forms + calls, 2 days back)…");
    const startedAt = Date.now();
    try {
      const [forms, calls] = await Promise.all([
        reconcileFormsForAllLocations({ daysBack: 2 }),
        reconcileCallsForAllLocations({ daysBack: 2 }),
      ]);

      const formsInserted = forms.reduce((s, r) => s + r.inserted, 0);
      const callsInserted = calls.reduce((s, r) => s + r.inserted, 0);
      const formFailures = forms.filter((r) => r.error).length;
      const callFailures = calls.filter((r) => r.error).length;
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);

      console.log(
        `[Scheduler] GHL reconcile done in ${elapsedSec}s: ` +
          `forms inserted=${formsInserted} failures=${formFailures} | ` +
          `calls inserted=${callsInserted} failures=${callFailures} | ` +
          `locations=${forms.length}`
      );

      // Per-location errors aren't fatal but are worth surfacing in
      // logs so operators can spot a sub-account whose token went bad.
      // We cap at 5 to avoid log spam on widespread outages.
      const sample = [
        ...forms.filter((r) => r.error).slice(0, 3),
        ...calls.filter((r) => r.error).slice(0, 2),
      ];
      for (const r of sample) {
        console.warn(
          `[Scheduler] GHL reconcile failure: ${r.locationName ?? r.locationId} — ${r.error}`
        );
      }
    } catch (err) {
      console.error("[Scheduler] GHL reconcile crashed:", err);
    }
  });

  console.log(
    "[Scheduler] Cron jobs registered (digests: 9 AM PHT daily / Mon weekly; GHL reconcile: 2 AM PHT)"
  );
}
