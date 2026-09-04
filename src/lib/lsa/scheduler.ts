import prisma from "@/lib/prisma";
import { Prisma, LsaLeadStatus, LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import type { ConversationEntry } from "./ads-types";
import {
  isAdsReplyConfigured,
  searchLeads,
  searchLeadConversations,
  appendLeadConversation,
  leadResourceName,
} from "./ads-api";
import { draftLeadReply, selectTemplate } from "./reply-drafter";
import { configToDrafterConfig, parseFollowups } from "./automation-config";
import { initialFollowupState, advanceFollowup } from "./followups";
import { notifyDiscord } from "@/lib/notifications/discord";

const BATCH = 50;

export function classifyLatestConsumerMessage(entries: ConversationEntry[]): {
  hasConsumerReplyAfterAdvertiser: boolean;
  latestConsumerText: string | null;
} {
  const sorted = [...entries].sort((a, b) => (a.eventAt ?? "").localeCompare(b.eventAt ?? ""));
  let lastAdvertiserAt: string | null = null;
  let latestConsumerText: string | null = null;
  let hasReplyAfter = false;
  for (const e of sorted) {
    if (e.participantType === "ADVERTISER") lastAdvertiserAt = e.eventAt;
    if (e.participantType === "CONSUMER") {
      latestConsumerText = e.text ?? latestConsumerText;
      if (lastAdvertiserAt && (e.eventAt ?? "") > lastAdvertiserAt) hasReplyAfter = true;
    }
  }
  return { hasConsumerReplyAfterAdvertiser: hasReplyAfter, latestConsumerText };
}

export async function tickLsaPoller(): Promise<{ ran: number; failed: number }> {
  if (!isAdsReplyConfigured()) return { ran: 0, failed: 0 };
  const configs = await prisma.lsaAutomationConfig.findMany({ where: { enabled: true } });
  let ran = 0;
  let failed = 0;

  for (const cfg of configs) {
    try {
      const leads = await searchLeads(cfg.lsaCustomerId, 7);
      for (const lead of leads) {
        if (lead.leadType !== "MESSAGE") continue;
        const existing = await prisma.lsaLead.findUnique({ where: { googleLeadId: lead.googleLeadId } });
        if (existing && existing.status !== LsaLeadStatus.NEW) continue;
        const resource = lead.resourceName || leadResourceName(cfg.lsaCustomerId, lead.googleLeadId);
        const convo = await searchLeadConversations(cfg.lsaCustomerId, resource);
        const { hasConsumerReplyAfterAdvertiser, latestConsumerText } =
          classifyLatestConsumerMessage(convo);

        if (!existing) {
          // NEW lead — claim the row FIRST so the DB unique constraint on
          // googleLeadId is the idempotency guard, not the external send.
          // If another tick already claimed this lead (P2002), skip it
          // entirely rather than risk a duplicate customer-facing send.
          let row;
          try {
            row = await prisma.lsaLead.create({
              data: {
                googleLeadId: lead.googleLeadId,
                lsaCustomerId: cfg.lsaCustomerId,
                leadType: lead.leadType,
                contactName: lead.contactName,
                phone: lead.phone,
                categoryId: lead.categoryId,
                serviceId: lead.serviceId,
                status: LsaLeadStatus.NEW,
                leadCreatedAt: lead.createdAt ? new Date(lead.createdAt.replace(" ", "T")) : null,
                lastMessageAt: new Date(),
                nextFollowupAt: null,
                followupIndex: 0,
                sequenceComplete: false,
              },
            });
          } catch (e) {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
              continue;
            }
            throw e;
          }

          // Belt-and-suspenders: trust Google's own conversation history too
          // — if it already shows an advertiser reply, don't send again.
          const alreadyReplied = convo.some((e) => e.participantType === "ADVERTISER");
          if (!alreadyReplied) {
            const drafter = configToDrafterConfig(cfg);
            const { template } = selectTemplate(drafter, { phone: lead.phone }, new Date());
            const reply = await draftLeadReply({
              template,
              businessInfo: cfg.businessInfo,
              replyInstructions: cfg.replyInstructions,
              leadMessage: latestConsumerText ?? "",
              contactName: lead.contactName,
            });
            await appendLeadConversation(cfg.lsaCustomerId, resource, reply);
            await prisma.lsaMessage.createMany({
              data: [
                ...(latestConsumerText
                  ? [{ leadId: row.id, direction: LsaMessageDirection.INBOUND, source: LsaMessageSource.LEAD, body: latestConsumerText }]
                  : []),
                { leadId: row.id, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.AUTO_REPLY, body: reply },
              ],
            });
            const fu = initialFollowupState(parseFollowups(cfg.followups), new Date());
            await prisma.lsaLead.update({
              where: { id: row.id },
              data: {
                nextFollowupAt: fu.nextFollowupAt,
                followupIndex: fu.followupIndex,
                sequenceComplete: fu.sequenceComplete,
                lastMessageAt: new Date(),
              },
            });
            if (cfg.alertsEnabled) {
              await notifyDiscord("lsa-leads", {
                embeds: [{ title: `New LSA lead: ${lead.contactName ?? "Unknown"}`, description: latestConsumerText ?? "(no message)", color: 0x36d399 }],
              });
            }
          }
          ran += 1;
        } else if (
          hasConsumerReplyAfterAdvertiser &&
          existing.status === LsaLeadStatus.NEW
        ) {
          // Lead replied — stop the sequence and alert. Use a conditional
          // claim (updateMany + count check) so two overlapping ticks can't
          // both insert the inbound message + fire the Discord alert.
          const claimed = await prisma.lsaLead.updateMany({
            where: { id: existing.id, status: LsaLeadStatus.NEW },
            data: { status: LsaLeadStatus.RESPONDED, nextFollowupAt: null, lastMessageAt: new Date() },
          });
          if (claimed.count === 1) {
            if (latestConsumerText) {
              await prisma.lsaMessage.create({
                data: { leadId: existing.id, direction: LsaMessageDirection.INBOUND, source: LsaMessageSource.LEAD, body: latestConsumerText },
              });
            }
            if (cfg.alertsEnabled) {
              await notifyDiscord("lsa-leads", {
                embeds: [{ title: `LSA lead replied: ${existing.contactName ?? "Unknown"}`, description: latestConsumerText ?? "", color: 0x18cfe3 }],
              });
            }
            ran += 1;
          }
        }
      }
    } catch (err) {
      console.error(`[lsa-poller] failed for ${cfg.lsaCustomerId}:`, err instanceof Error ? err.message : err);
      failed += 1;
    }
  }
  return { ran, failed };
}

export async function tickLsaFollowups(): Promise<{ ran: number; failed: number }> {
  if (!isAdsReplyConfigured()) return { ran: 0, failed: 0 };
  const now = new Date();
  const due = await prisma.lsaLead.findMany({
    where: {
      status: LsaLeadStatus.NEW,
      sequenceComplete: false,
      nextFollowupAt: { lte: now, not: null },
    },
    take: BATCH,
  });
  let ran = 0;
  let failed = 0;

  for (const lead of due) {
    try {
      const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId: lead.lsaCustomerId } });
      if (!cfg || !cfg.enabled) {
        await prisma.lsaLead.update({ where: { id: lead.id }, data: { nextFollowupAt: null, sequenceComplete: true } });
        continue;
      }
      const steps = parseFollowups(cfg.followups);
      const step = advanceFollowup(steps, lead.followupIndex, now);

      // Claim BEFORE sending — mirrors the poller's reply-detection branch.
      // node-cron does not serialize invocations, so two overlapping ticks
      // could both read the same due lead; the conditional updateMany makes
      // the DB row the idempotency guard instead of the external send.
      const claimed = await prisma.lsaLead.updateMany({
        where: { id: lead.id, followupIndex: lead.followupIndex, sequenceComplete: false, status: LsaLeadStatus.NEW },
        data: {
          followupIndex: step.followupIndex,
          nextFollowupAt: step.nextFollowupAt,
          sequenceComplete: step.sequenceComplete,
          lastMessageAt: new Date(),
        },
      });
      if (claimed.count !== 1) continue; // another tick already advanced this lead

      if (step.templateToSend) {
        const resource = leadResourceName(lead.lsaCustomerId, lead.googleLeadId);
        const drafter = configToDrafterConfig(cfg);
        const reply = await draftLeadReply({
          template: step.templateToSend,
          businessInfo: cfg.businessInfo,
          replyInstructions: cfg.replyInstructions,
          leadMessage: "", // follow-ups don't personalize off a new message
          contactName: lead.contactName,
        });
        await appendLeadConversation(lead.lsaCustomerId, resource, reply);
        await prisma.lsaMessage.create({
          data: { leadId: lead.id, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.FOLLOWUP, body: reply },
        });
      }
      ran += 1;
    } catch (err) {
      console.error(`[lsa-followups] failed for lead ${lead.id}:`, err instanceof Error ? err.message : err);
      // Advance nextFollowupAt off so a broken row doesn't wedge the tick.
      try {
        await prisma.lsaLead.update({ where: { id: lead.id }, data: { nextFollowupAt: null } });
      } catch {}
      failed += 1;
    }
  }
  return { ran, failed };
}
