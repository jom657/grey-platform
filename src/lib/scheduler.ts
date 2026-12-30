import cron from "node-cron";
import { sendDailyDigests, sendWeeklyDigests } from "@/lib/notifications/email-queue";
import { tickScheduledSkills } from "@/lib/agents/skills/scheduler";
import { tickAutomations } from "@/lib/automations/scheduler";
import {
  tickLsaSync,
  tickLsaReply,
  tickLsaFollowups,
  tickLsaAutoRate,
  tickLsaCallIntel,
  tickLsaWeeklyReport,
} from "@/lib/lsa/scheduler";
import { tickCallrailLeads } from "@/lib/callrail/tick";
import { reconcileFormsForAllLocations } from "@/lib/crm/reconcile-forms";
import { reconcileCallsForAllLocations } from "@/lib/crm/reconcile-calls";
import { tickGbpMonitor, tickGbpAutoDraft, tickGbpAutoPost } from "@/lib/gbp/scheduler";
import { publishDueGbpPosts, tickGbpPosts } from "@/lib/gbp/post-scheduler";
import { publishDueClientSocialPosts } from "@/lib/blog/social-post-scheduler";
import { markSchedulerStarted, recordBeat } from "@/lib/scheduler-heartbeat";
import { runOverdueJob } from "@/lib/notifications/overdue-job";
import { heartbeat } from "@/lib/platform/heartbeat";
import { draftDueReports } from "@/lib/reports/monthly/schedule";
import { runNightlyRetention } from "@/lib/retention/nightly";
import { reconcileIssues } from "@/lib/platform-health/reconcile";
import { sendHealthDigest } from "@/lib/platform-health/alerts";
import { sendAiUsageAlerts } from "@/lib/ai-usage/alerts";
import { tickSeoFixFollowups } from "@/lib/seo-autopilot/followups";
import { importSeoUtilsGrids } from "@/lib/seo-utils/import";
import { runDueMapGrids } from "@/lib/map-grids/runner";
import { runDueAiVisibility } from "@/lib/ai-visibility/runner";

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

  // Automations scheduler — every minute, fire any enabled Automation whose
  // nextRunAt has passed (fans out over its enrolled clients).
  cron.schedule("* * * * *", async () => {
    try {
      const result = await tickAutomations();
      if (result.ran > 0 || result.failed > 0) {
        console.log(`[Scheduler] Automations tick: ran=${result.ran}, failed=${result.failed}`);
      }
    } catch (err) {
      console.error("[Scheduler] tickAutomations failed:", err);
    }
  });

  // LSA reply pass — every 10 minutes. Syncs enabled+active accounts and sends
  // the first auto-reply to new message leads (claim-guarded). Was every 2 min:
  // one lead search per enabled account (~30) every 2 min spent the developer
  // token's Basic 15k/day operations cap (confirmed 2026-11-19, rateName
  // "Number of operations for basic access"). Offset from tickLsaSync (:00).
  // Single-Railway-instance caveat: same as the other ticks.
  cron.schedule("5-59/10 * * * *", async () => {
    try {
      const { ran, failed } = await tickLsaReply();
      if (ran > 0 || failed > 0) console.log(`[scheduler] lsa reply: ${ran} sent, ${failed} failed`);
      recordBeat("lsa-reply", true, `ran=${ran} failed=${failed}`);
    } catch (err) {
      console.error("[scheduler] lsa reply crashed:", err);
      recordBeat("lsa-reply", false, err instanceof Error ? err.message : String(err));
    }
  });

  // LSA sync — every 10 minutes. Read-only ingestion for view-only (active,
  // not-enabled) accounts, so their messages are viewable in the Tools page.
  cron.schedule("*/10 * * * *", async () => {
    try {
      const { synced, failed } = await tickLsaSync();
      if (synced > 0 || failed > 0) console.log(`[scheduler] lsa sync: ${synced} synced, ${failed} failed`);
      recordBeat("lsa-sync", true, `synced=${synced} failed=${failed}`);
    } catch (err) {
      console.error("[scheduler] lsa sync crashed:", err);
      recordBeat("lsa-sync", false, err instanceof Error ? err.message : String(err));
    }
  });

  // Overdue notices + due-soon reminders — one set-based job every 15 min (the notification
  // check route only reads). Idempotent: a notice is unique per (user, task, dueDate) and a
  // reminder is claimed by the UPDATE that fires it. Single-instance caveat as above.
  cron.schedule("7-59/15 * * * *", async () => {
    try {
      const { created, reminders } = await runOverdueJob(new Date());
      recordBeat("overdue", true, `created=${created}, reminders=${reminders}`);
      await heartbeat("overdue");
    } catch (err) {
      console.error("[scheduler] overdue job crashed:", err);
      recordBeat("overdue", false, err instanceof Error ? err.message : String(err));
    }
  });

  // Retention — nightly 02:20 Manila (18:20 UTC). Batched deletes/resets per
  // src/lib/retention/rules.ts; always unscoped here. Pings the "retention" heartbeat on success.
  cron.schedule("20 18 * * *", () => runNightlyRetention());

  // Platform health — every 15 min, rebuild the PlatformIssue table (set-based).
  // Live only, like every job here; before go-live pages call ensureFreshIssues().
  cron.schedule("11-59/15 * * * *", async () => {
    try {
      const { opened, resolved, open } = await reconcileIssues();
      recordBeat("platform-health", true, `open=${open} opened=${opened} resolved=${resolved}`);
    } catch (err) {
      console.error("[scheduler] platform health reconcile crashed:", err);
      recordBeat("platform-health", false, err instanceof Error ? err.message : String(err));
    }
  });

  // Platform health Discord digest — hourly at :20. New problems, or ones open
  // more than 24 h and not alerted in 24 h. notifyDiscord obeys OUTBOUND_MODE.
  cron.schedule("20 * * * *", async () => {
    try {
      const { sent, count } = await sendHealthDigest();
      recordBeat("platform-health-alerts", true, `sent=${sent} count=${count}`);
    } catch (err) {
      console.error("[scheduler] platform health digest crashed:", err);
      recordBeat("platform-health-alerts", false, err instanceof Error ? err.message : String(err));
    }
  });

  // AI usage alerts: agencies near their run cap, large calls, weekly budget.
  // Daily 14:00 UTC. Rows are marked only after Discord accepts the message.
  cron.schedule("0 14 * * *", async () => {
    try {
      const { sent, nearCap, largeCalls, overBudget } = await sendAiUsageAlerts();
      recordBeat("ai-usage-alerts", true, `sent=${sent} nearCap=${nearCap} largeCalls=${largeCalls} overBudget=${overBudget}`);
    } catch (err) {
      console.error("[ai-usage] daily alerts crashed:", err);
      recordBeat("ai-usage-alerts", false, err instanceof Error ? err.message : String(err));
    }
  });

  // GBP Reputation Manager — poll (not push): notificationSetting is owned by
  // AdviceLocal, so we never touch it. Monitor every 15 min for enabled clients:
  // sync reviews (batched) + alert new (negatives first). Single-instance caveat.
  cron.schedule("*/15 * * * *", async () => {
    try {
      const { ran, newReviews, alerted } = await tickGbpMonitor();
      if (ran || newReviews || alerted)
        console.log(`[scheduler] gbp monitor: ${ran} clients, ${newReviews} new, ${alerted} alerted`);
    } catch (err) {
      console.error("[scheduler] gbp monitor crashed:", err);
    }
  });

  // GBP auto-draft — every 15 min, pre-draft replies for AUTO_DRAFT/AUTO_POST clients.
  cron.schedule("3-59/15 * * * *", async () => {
    try {
      const { ran, drafted } = await tickGbpAutoDraft();
      if (ran || drafted) console.log(`[scheduler] gbp auto-draft: ${ran} clients, ${drafted} drafted`);
    } catch (err) {
      console.error("[scheduler] gbp auto-draft crashed:", err);
    }
  });

  // GBP auto-post — every 15 min, staggered after auto-draft. Posts drafts that
  // clear the guardrail (>= minStars AND above negative threshold), claim-guarded.
  cron.schedule("6-59/15 * * * *", async () => {
    try {
      const { ran, posted } = await tickGbpAutoPost();
      if (ran || posted) console.log(`[scheduler] gbp auto-post: ${ran} clients, ${posted} posted`);
    } catch (err) {
      console.error("[scheduler] gbp auto-post crashed:", err);
    }
  });

  // GBP local posts — every 30 min. Per-client cadence is enforced by nextPostAt
  // inside the tick; this only decides how often we check for due clients.
  cron.schedule("9-59/30 * * * *", async () => {
    try {
      const { ran, queued, published, failed } = await tickGbpPosts();
      if (ran || queued || published || failed)
        console.log(
          `[scheduler] gbp posts: ${ran} clients, ${queued} queued, ${published} published, ${failed} failed`
        );
    } catch (err) {
      console.error("[scheduler] gbp posts crashed:", err);
    }
  });

  // Scheduled posts — every 5 min. Publishes posts whose scheduled time has come (agent actions
  // approved with a future time): Business Profile posts, then social posts on the client's own
  // channels. A failure leaves the post FAILED, never SCHEDULED again.
  cron.schedule("*/5 * * * *", async () => {
    try {
      const gbp = await publishDueGbpPosts();
      const social = await publishDueClientSocialPosts();
      if (gbp.published || gbp.failed || social.published || social.failed)
        console.log(
          `[scheduler] scheduled posts: gbp ${gbp.published} published, ${gbp.failed} failed; social ${social.published} published, ${social.failed} failed`
        );
      recordBeat(
        "scheduled-posts",
        true,
        `gbp published=${gbp.published} failed=${gbp.failed} social published=${social.published} failed=${social.failed}`
      );
    } catch (err) {
      console.error("[scheduler] scheduled posts crashed:", err);
      recordBeat("scheduled-posts", false, err instanceof Error ? err.message : String(err));
    }
  });

  // LSA follow-ups — every minute. Sends due follow-ups for leads that
  // haven't replied.
  cron.schedule("* * * * *", async () => {
    try {
      const { ran, failed } = await tickLsaFollowups();
      if (ran > 0 || failed > 0) console.log(`[scheduler] lsa follow-ups: ${ran} sent, ${failed} failed`);
      recordBeat("lsa-followups", true, `ran=${ran} failed=${failed}`);
    } catch (err) {
      console.error("[scheduler] lsa follow-ups crashed:", err);
      recordBeat("lsa-followups", false, err instanceof Error ? err.message : String(err));
    }
  });

  // SEO Autopilot follow-ups — daily 19:30 UTC (3:30 AM PHT). Live checks for
  // fixes marked done + 28-day before/after results once they're due.
  // CallRail call leads for white-label clients: catches missed webhooks and sends
  // calls that were waiting for a recording.
  cron.schedule("*/5 * * * *", async () => {
    try {
      const { checked } = await tickCallrailLeads();
      recordBeat("callrail-leads", true, `checked=${checked}`);
    } catch (err) {
      console.error("[scheduler] callrail leads crashed:", err);
      recordBeat("callrail-leads", false, err instanceof Error ? err.message : String(err));
    }
  });

  cron.schedule("30 19 * * *", async () => {
    try {
      const { verified, measured } = await tickSeoFixFollowups();
      if (verified > 0 || measured > 0) console.log(`[scheduler] seo fix follow-ups: ${verified} checked, ${measured} measured`);
      recordBeat("seo-fix-followups", true, `verified=${verified} measured=${measured}`);
    } catch (err) {
      console.error("[scheduler] seo fix follow-ups crashed:", err);
      recordBeat("seo-fix-followups", false, err instanceof Error ? err.message : String(err));
    }
  });

  // SEO Utils Maps-grid import — daily 20:30 UTC, after the GBP loader. Reads the
  // read-only bridge on srv1176248; a no-op when SEO_UTILS_BRIDGE_* is unset.
  cron.schedule("30 20 * * *", async () => {
    try {
      const { reports, newLinks, runs, skipped } = await importSeoUtilsGrids();
      if (!skipped) console.log(`[scheduler] seo utils grids: reports=${reports} newLinks=${newLinks} runs=${runs}`);
      recordBeat("seo-utils-grids", true, skipped ?? `runs=${runs} newLinks=${newLinks}`);
    } catch (err) {
      console.error("[scheduler] seo utils grids crashed:", err);
      recordBeat("seo-utils-grids", false, err instanceof Error ? err.message : String(err));
    }
  });

  // Map rank grids — daily 09:15 UTC. Scans every due grid (nextRunAt passed, active,
  // client ACTIVE, agency has tool:map-grids) one at a time; each grid is rescanned
  // monthly. A paid API read, so it only runs where schedulers run (live).
  cron.schedule("15 9 * * *", async () => {
    try {
      const { scanned, failed } = await runDueMapGrids();
      if (scanned) console.log(`[scheduler] map grids: scanned=${scanned} failed=${failed}`);
      recordBeat("map-grids", true, `scanned=${scanned} failed=${failed}`);
    } catch (err) {
      console.error("[scheduler] map grids crashed:", err);
      recordBeat("map-grids", false, err instanceof Error ? err.message : String(err));
    }
  });

  // AI visibility — daily 09:45 UTC. One check per client per calendar month (client ACTIVE,
  // agency has tool:ai-visibility, Brain has services): ChatGPT, Gemini and Google AI Mode answers.
  // A paid API read, so it only runs where schedulers run (live).
  cron.schedule("45 9 * * *", async () => {
    try {
      const { checked, failed } = await runDueAiVisibility();
      if (checked) console.log(`[scheduler] ai visibility: checked=${checked} failed=${failed}`);
      recordBeat("ai-visibility", true, `checked=${checked} failed=${failed}`);
    } catch (err) {
      console.error("[scheduler] ai visibility crashed:", err);
      recordBeat("ai-visibility", false, err instanceof Error ? err.message : String(err));
    }
  });

  // LSA auto-rate sweep — hourly. Opt-in per client (autoRateEnabled). The AI
  // proposes GOOD/BAD ratings for eligible leads. Proposals await human review
  // unless the client has autoRateAutoSubmit on, in which case high-confidence
  // proposals are submitted to Google in the same pass.
  cron.schedule("0 * * * *", async () => {
    try {
      const { ran, proposed, submitted } = await tickLsaAutoRate();
      if (ran > 0 || proposed > 0 || submitted > 0)
        console.log(
          `[scheduler] lsa auto-rate: ${ran} clients, ${proposed} proposed, ${submitted} auto-submitted`
        );
    } catch (err) {
      console.error("[scheduler] lsa auto-rate crashed:", err);
    }
  });

  // LSA call intelligence — hourly, at :30 to offset from the auto-rate sweep.
  // Opt-in per client (rateCallAnalysis): download + transcribe call recordings
  // and summarize them. Ratings for calls come from the auto-rate sweep above.
  cron.schedule("30 * * * *", async () => {
    try {
      const { ran, transcribed, archived } = await tickLsaCallIntel();
      if (ran > 0 || transcribed > 0 || archived > 0)
        console.log(
          `[scheduler] lsa call-intel: ${ran} clients, ${transcribed} transcribed, ${archived} recordings archived`
        );
    } catch (err) {
      console.error("[scheduler] lsa call-intel crashed:", err);
    }
  });

  // LSA weekly WhatsApp report — Monday 9 AM Manila (UTC+8 = Monday 01:00 UTC).
  // Opt-in per client (weeklyReportEnabled): posts a 7-day summary to the
  // client's WhatsApp group.
  cron.schedule("0 1 * * 1", async () => {
    try {
      const { ran, sent } = await tickLsaWeeklyReport();
      if (ran > 0 || sent > 0)
        console.log(`[scheduler] lsa weekly report: ${ran} clients, ${sent} sent`);
    } catch (err) {
      console.error("[scheduler] lsa weekly report crashed:", err);
    }
  });

  // NOTE: the hourly processEmailQueue cron was intentionally removed. It sent
  // every PENDING row as an individual email, which flooded users with one
  // email per task event. Queued (non-mention) emails are now delivered solely
  // through the once-a-day digest (sendDailyDigests / sendWeeklyDigests).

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

  // Monthly client reports: on each client's report day, draft last month's report (13:00 UTC).
  // Drafts only; publishing and emailing stay a person's click.
  cron.schedule(
    "0 13 * * *",
    async () => {
      try {
        const r = await draftDueReports();
        console.log(`[Scheduler] monthly report drafts: drafted=${r.drafted} failed=${r.failed}`);
      } catch (err) {
        console.error("[Scheduler] draftDueReports failed:", err);
      }
    },
    { timezone: "UTC" },
  );

  // GHL → magnet DB reconcile — 2 AM Manila time. Picks up the last
  // 3 days of form submissions + call logs from every connected
  // sub-account. We pin `timezone: "UTC"` explicitly so the trigger
  // doesn't drift if the host ever boots with a non-UTC TZ env (Railway
  // defaults to UTC but it isn't guaranteed across redeploys).
  //
  // Why 3 days, not 2: a redeploy or transient outage that straddles
  // 18:00 UTC can miss a tick. A 3-day window means the next successful
  // tick self-heals the gap. Per-row upserts are ON CONFLICT DO NOTHING
  // so the overlap costs nothing.
  //
  // We call the underlying lib functions directly rather than the
  // requireAdminOrManager-gated server action since this is a system
  // context with no session.
  //
  // Caveat: single Railway replica only. Multi-replica deploys would
  // need DB-level locking to avoid double-runs — same constraint as
  // the existing skill scheduler.
  cron.schedule(
    "0 18 * * *",
    async () => {
      console.log(
        "[Scheduler] Starting GHL reconcile (forms + calls, 3 days back)…"
      );
      const startedAt = Date.now();
      try {
        const [forms, calls] = await Promise.all([
          reconcileFormsForAllLocations({ daysBack: 3 }),
          reconcileCallsForAllLocations({ daysBack: 3 }),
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
    },
    { timezone: "UTC" }
  );

  // Boot-time self-heal: if the previous container missed last night's
  // 18:00 UTC tick (redeploy window, crash, scaling event), kick off a
  // catch-up reconcile shortly after startup. The 3-day window above
  // already covers most gaps, but a missed tick means up to ~48h with
  // zero fresh ingestion. Idempotent + non-blocking — failures just log
  // and the next nightly tick will retry.
  //
  // Delayed 60s so the rest of boot (Prisma warmup, worker startup)
  // settles first. Fired as a Promise we don't await so it can't block
  // the scheduler from registering.
  setTimeout(() => {
    void (async () => {
      console.log("[Scheduler] Boot-time GHL catch-up reconcile starting…");
      const startedAt = Date.now();
      try {
        const [forms, calls] = await Promise.all([
          reconcileFormsForAllLocations({ daysBack: 3 }),
          reconcileCallsForAllLocations({ daysBack: 3 }),
        ]);
        const formsInserted = forms.reduce((s, r) => s + r.inserted, 0);
        const callsInserted = calls.reduce((s, r) => s + r.inserted, 0);
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        console.log(
          `[Scheduler] Boot-time GHL catch-up done in ${elapsedSec}s: ` +
            `forms inserted=${formsInserted}, calls inserted=${callsInserted}, ` +
            `locations=${forms.length}`
        );
      } catch (err) {
        console.error("[Scheduler] Boot-time GHL catch-up failed:", err);
      }
    })();
  }, 60_000);

  markSchedulerStarted();
  console.log(
    "[Scheduler] Cron jobs registered (digests: 9 AM PHT daily / Mon weekly; GHL reconcile: 2 AM PHT / 18:00 UTC; +boot-time catch-up in 60s)"
  );
}
