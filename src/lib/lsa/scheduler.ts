import prisma from "@/lib/prisma";
import { LsaLeadStatus, LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import {
  isAdsReplyConfigured,
  appendLeadConversation,
  leadResourceName,
  adsQuotaPausedUntil,
  AdsQuotaPausedError,
} from "./ads-api";
import { draftLeadReply, selectTemplate } from "./reply-drafter";
import { configToDrafterConfig, parseFollowups } from "./automation-config";
import { initialFollowupState, advanceFollowup } from "./followups";
import { syncClientLeads, needsFirstReply, listActiveLsaCustomerIds } from "./sync";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { ClientLoginError } from "@/lib/platform/client-login";
import { refreshPendingAdsLinks } from "@/lib/platform/ads-link";
import { lsaDigits, readyLsaCustomerIds } from "./clients";
import { notifyLeadEvent } from "./notify";
import { analyzeLeadsForCustomer, autoSubmitRatingsForCustomer } from "./auto-rate-run";
import { processCallLeadsForCustomer, archivePendingCallsForCustomer } from "./call-intel";
import { sendClientWeeklyReport } from "./weekly-report";

const BATCH = 50;

/**
 * Ingestion for VIEW-ONLY clients: sync every active client with an LSA id
 * that is NOT enabled (enabled clients are synced every 10 min by
 * tickLsaReply). Read-only — never sends.
 */
export async function tickLsaSync(): Promise<{ synced: number; failed: number }> {
  // Quota spent: rejected calls still count, so calling now only extends it.
  if (!isAdsReplyConfigured() || adsQuotaPausedUntil()) return { synced: 0, failed: 0 };
  // Grey-manager ids run only once their link is ACTIVE; re-read pending ones
  // at most once a day each (one manager-level query, never per lead).
  await refreshPendingAdsLinks().catch((err) =>
    console.error("[lsa-sync] link status refresh failed:", err instanceof Error ? err.message : err),
  );
  const activeIds = await listActiveLsaCustomerIds();
  const enabled = new Set(
    (
      await prisma.lsaAutomationConfig.findMany({
        where: { enabled: true },
        select: { lsaCustomerId: true },
      })
    ).map((c) => c.lsaCustomerId)
  );
  let synced = 0;
  let failed = 0;
  for (const id of activeIds) {
    if (enabled.has(id)) continue; // covered by tickLsaReply
    if (adsQuotaPausedUntil(id)) continue;
    try {
      await syncClientLeads(id);
      synced += 1;
    } catch (err) {
      console.error(`[lsa-sync] failed for ${id}:`, err instanceof Error ? err.message : err);
      failed += 1;
    }
  }
  return { synced, failed };
}

/**
 * Reply pass for ENABLED + ACTIVE clients: sync (fresh) then send the first
 * auto-reply to NEW leads that haven't been replied to. The firstAutoReplyAt
 * claim is the idempotency guard against a double customer-facing send.
 */
export async function tickLsaReply(): Promise<{ ran: number; failed: number }> {
  if (!isAdsReplyConfigured() || adsQuotaPausedUntil()) return { ran: 0, failed: 0 };
  const activeIds = await listActiveLsaCustomerIds();
  const configs = await prisma.lsaAutomationConfig.findMany({ where: { enabled: true } });
  let ran = 0;
  let failed = 0;

  for (const cfg of configs) {
    if (!activeIds.has(cfg.lsaCustomerId)) continue; // cancelled client — skip
    if (adsQuotaPausedUntil(cfg.lsaCustomerId)) continue;
    try {
      const synced = await syncClientLeads(cfg.lsaCustomerId);
      for (const s of synced) {
        if (s.lead.leadType !== "MESSAGE") continue; // calls can't be replied to
        if (!needsFirstReply(s.lead, s.hasAdvertiserMessage)) continue;
        const now = new Date();
        const claimed = await prisma.lsaLead.updateMany({
          where: { id: s.lead.id, firstAutoReplyAt: null, status: LsaLeadStatus.NEW },
          data: { firstAutoReplyAt: now },
        });
        if (claimed.count !== 1) continue; // another tick claimed it

        const drafter = configToDrafterConfig(cfg);
        const { template } = selectTemplate(drafter, { phone: s.lead.phone }, now);
        const reply = await draftLeadReply({
          template,
          businessInfo: cfg.businessInfo,
          replyInstructions: cfg.replyInstructions,
          leadMessage: s.latestConsumerText ?? "",
          contactName: s.lead.contactName,
        });
        const resource = leadResourceName(cfg.lsaCustomerId, s.lead.googleLeadId);
        try {
          await appendLeadConversation(cfg.lsaCustomerId, resource, reply);
        } catch (err) {
          // Quota-paused or no usable login: nothing went out, so release the
          // claim and the lead gets its first reply once calls can go again.
          if (err instanceof AdsQuotaPausedError || err instanceof ClientLoginError) {
            await prisma.lsaLead.updateMany({
              where: { id: s.lead.id, firstAutoReplyAt: now },
              data: { firstAutoReplyAt: null },
            });
          }
          throw err;
        }
        await prisma.lsaMessage.create({
          data: {
            leadId: s.lead.id,
            direction: LsaMessageDirection.OUTBOUND,
            source: LsaMessageSource.AUTO_REPLY,
            body: reply,
          },
        });
        await notifyLeadEvent({
          config: cfg,
          lead: s.lead,
          event: "autoReply",
          preview: reply,
        });
        const fu = initialFollowupState(parseFollowups(cfg.followups), now);
        await prisma.lsaLead.update({
          where: { id: s.lead.id },
          data: {
            nextFollowupAt: fu.nextFollowupAt,
            followupIndex: fu.followupIndex,
            sequenceComplete: fu.sequenceComplete,
            lastMessageAt: now,
          },
        });
        ran += 1;
      }
    } catch (err) {
      console.error(
        `[lsa-reply] failed for ${cfg.lsaCustomerId}:`,
        err instanceof Error ? err.message : err
      );
      failed += 1;
    }
  }
  return { ran, failed };
}

export async function tickLsaFollowups(): Promise<{ ran: number; failed: number }> {
  if (!isAdsReplyConfigured() || adsQuotaPausedUntil()) return { ran: 0, failed: 0 };
  const now = new Date();
  const dueWhere = {
    status: LsaLeadStatus.NEW,
    sequenceComplete: false,
    nextFollowupAt: { lte: now, not: null },
  };
  const ready = new Set([...(await readyLsaCustomerIds())].map(lsaDigits));
  // Leads whose agency login isn't usable stay due until it is. Leave them out
  // of the batch, or 50 of them would starve every other client's follow-ups.
  const dueAccounts = await prisma.lsaLead.findMany({
    where: dueWhere,
    distinct: ["lsaCustomerId"],
    select: { lsaCustomerId: true },
  });
  const parked = dueAccounts
    .map((a) => a.lsaCustomerId)
    .filter((id) => !ready.has(lsaDigits(id)));
  const due = await prisma.lsaLead.findMany({
    where: { ...dueWhere, ...(parked.length ? { lsaCustomerId: { notIn: parked } } : {}) },
    orderBy: { nextFollowupAt: "asc" },
    take: BATCH,
  });
  let ran = 0;
  let failed = 0;

  for (const lead of due) {
    // Not on our Google login, and its agency's isn't usable right now.
    const leadId = lsaDigits(lead.lsaCustomerId);
    if (!ready.has(leadId)) continue;
    try {
      const cfg = await prisma.lsaAutomationConfig.findUnique({
        where: { lsaCustomerId: lead.lsaCustomerId },
      });
      if (!cfg || !cfg.enabled) {
        await prisma.lsaLead.update({
          where: { id: lead.id },
          data: { nextFollowupAt: null, sequenceComplete: true },
        });
        continue;
      }
      const steps = parseFollowups(cfg.followups);
      const step = advanceFollowup(steps, lead.followupIndex, now);
      const claimed = await prisma.lsaLead.updateMany({
        where: {
          id: lead.id,
          followupIndex: lead.followupIndex,
          sequenceComplete: false,
          status: LsaLeadStatus.NEW,
        },
        data: {
          followupIndex: step.followupIndex,
          nextFollowupAt: step.nextFollowupAt,
          sequenceComplete: step.sequenceComplete,
          lastMessageAt: new Date(),
        },
      });
      if (claimed.count !== 1) continue;

      if (step.templateToSend) {
        const resource = leadResourceName(lead.lsaCustomerId, lead.googleLeadId);
        const reply = await draftLeadReply({
          template: step.templateToSend,
          businessInfo: cfg.businessInfo,
          replyInstructions: cfg.replyInstructions,
          leadMessage: "",
          contactName: lead.contactName,
        });
        await appendLeadConversation(lead.lsaCustomerId, resource, reply);
        await prisma.lsaMessage.create({
          data: {
            leadId: lead.id,
            direction: LsaMessageDirection.OUTBOUND,
            source: LsaMessageSource.FOLLOWUP,
            body: reply,
          },
        });
        await notifyLeadEvent({
          config: cfg,
          lead,
          event: "autoReply",
          preview: reply,
        });
      }
      if (step.sequenceComplete) {
        await notifyLeadEvent({
          config: cfg,
          lead,
          event: "sequenceComplete",
          followupCount: steps.length,
        });
      }
      ran += 1;
    } catch (err) {
      console.error(
        `[lsa-followups] failed for lead ${lead.id}:`,
        err instanceof Error ? err.message : err
      );
      try {
        await prisma.lsaLead.update({
          where: { id: lead.id },
          // A lost login or a quota pause means nothing went out, so put the
          // lead back to send later. Any other failure ends the sequence.
          data:
            err instanceof AgencyConnectionError || err instanceof ClientLoginError || err instanceof AdsQuotaPausedError
              ? { followupIndex: lead.followupIndex, nextFollowupAt: lead.nextFollowupAt, sequenceComplete: false }
              : { nextFollowupAt: null },
        });
      } catch {}
      failed += 1;
    }
  }
  return { ran, failed };
}

/**
 * Opt-in Auto-Rate sweep: for enabled + active clients with message analysis on,
 * judge eligible leads and store proposals for human review (never sends).
 */
export async function tickLsaAutoRate(): Promise<{
  ran: number;
  proposed: number;
  submitted: number;
}> {
  const configs = await prisma.lsaAutomationConfig.findMany({
    where: {
      autoRateEnabled: true,
      OR: [{ rateMessageAnalysis: true }, { rateCallAnalysis: true }],
    },
    select: { lsaCustomerId: true, autoRateAutoSubmit: true },
  });
  if (configs.length === 0) return { ran: 0, proposed: 0, submitted: 0 };
  const activeIds = await listActiveLsaCustomerIds();
  let ran = 0;
  let proposed = 0;
  let submitted = 0;
  for (const cfg of configs) {
    if (!activeIds.has(cfg.lsaCustomerId)) continue; // cancelled client — skip
    try {
      const res = await analyzeLeadsForCustomer(cfg.lsaCustomerId);
      proposed += res.proposed;
      // Fully-automatic clients: submit high-confidence proposals to Google.
      if (cfg.autoRateAutoSubmit) {
        const sub = await autoSubmitRatingsForCustomer(cfg.lsaCustomerId);
        submitted += sub.submitted;
      }
      ran += 1;
    } catch (err) {
      console.error(
        `[lsa-autorate] tick failed for ${cfg.lsaCustomerId}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return { ran, proposed, submitted };
}

/**
 * Call-intelligence sweep:
 *  1. For opted-in clients (callTranscription / rateCallAnalysis), download +
 *     transcribe pending recordings and summarize them (archives via buffer
 *     reuse). Ratings come from tickLsaAutoRate once a transcript exists.
 *  2. For EVERY active client, archive any not-yet-saved call recordings to
 *     Drive — independent of the toggles above — so recordings are saved
 *     automatically without a manual Reconcile. Idempotent: calls already
 *     archived in step 1 (or a prior sweep) are skipped by the null-file filter,
 *     so nothing is downloaded twice.
 */
export async function tickLsaCallIntel(): Promise<{
  ran: number;
  transcribed: number;
  archived: number;
}> {
  const activeIds = await listActiveLsaCustomerIds();
  if (activeIds.size === 0) return { ran: 0, transcribed: 0, archived: 0 };

  // Step 1 — transcription/summary for opted-in clients.
  const configs = await prisma.lsaAutomationConfig.findMany({
    where: { OR: [{ callTranscription: true }, { rateCallAnalysis: true }] },
    select: { lsaCustomerId: true },
  });
  let ran = 0;
  let transcribed = 0;
  for (const cfg of configs) {
    if (!activeIds.has(cfg.lsaCustomerId)) continue; // cancelled client — skip
    try {
      const res = await processCallLeadsForCustomer(cfg.lsaCustomerId);
      transcribed += res.transcribed;
      ran += 1;
    } catch (err) {
      console.error(
        `[lsa-callintel] tick failed for ${cfg.lsaCustomerId}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  // Step 2 — auto-archive recordings for every active client (no toggle needed).
  let archived = 0;
  for (const id of activeIds) {
    try {
      const res = await archivePendingCallsForCustomer(id);
      archived += res.saved;
    } catch (err) {
      console.error(
        `[lsa-callintel] archive failed for ${id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return { ran, transcribed, archived };
}

/**
 * Weekly WhatsApp report sweep: for active clients that opted in
 * (weeklyReportEnabled), post a 7-day LSA summary to their WhatsApp group.
 * Runs once a week from src/lib/scheduler.ts. Best-effort per client.
 */
export async function tickLsaWeeklyReport(): Promise<{ ran: number; sent: number }> {
  const configs = await prisma.lsaAutomationConfig.findMany({
    where: { weeklyReportEnabled: true },
    select: { lsaCustomerId: true },
  });
  if (configs.length === 0) return { ran: 0, sent: 0 };
  const activeIds = await listActiveLsaCustomerIds();
  let ran = 0;
  let sent = 0;
  for (const cfg of configs) {
    if (!activeIds.has(cfg.lsaCustomerId)) continue; // cancelled client — skip
    try {
      const res = await sendClientWeeklyReport(cfg.lsaCustomerId);
      if (res.sent) sent += 1;
      ran += 1;
    } catch (err) {
      console.error(
        `[lsa-weekly] tick failed for ${cfg.lsaCustomerId}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return { ran, sent };
}
