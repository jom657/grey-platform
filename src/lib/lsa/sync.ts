import prisma from "@/lib/prisma";
import {
  LsaLeadStatus,
  LsaMessageDirection,
  LsaMessageSource,
  Prisma,
  type LsaLead,
} from "@prisma/client";
import type { ConversationEntry } from "./ads-types";
import {
  isAdsReplyConfigured,
  searchLeads,
  searchLeadConversations,
  leadResourceName,
  getAccountTimeZone,
} from "./ads-api";
import { zonedNaiveToUtc, LSA_DISPLAY_TZ } from "./tz";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { whiteLabelLsaCustomerIds } from "@/lib/agencies/recipients";
import { lsaDigits, readyWhiteLabelLsaIds, whiteLabelLsaRows } from "./clients";
import { notifyDiscord } from "@/lib/notifications/discord";
import { notifyLeadEvent } from "./notify";

// A "new lead" / "consumer reply" alert only fires when the underlying event is
// genuinely recent — so a manual reconcile or a catch-up backfill (e.g. right
// after prod env vars are fixed) never blasts alerts for leads that already came
// in hours/days ago. Real-time captures (the 2-min cron) still alert normally.
const ALERT_FRESH_MS = 15 * 60_000;

const WINDOW_DAYS = 3;
// Manual reconcile looks back a bit further than the crons so charge/credit/
// Google-status changes that finalize a few days after a lead is created (Google
// settles charges late) get refreshed on the existing rows — these fields come
// FREE from the leads query, no per-lead conversation fetch. The 2-/10-min crons
// stay at WINDOW_DAYS for cheap near-real-time.
export const RECONCILE_WINDOW_DAYS = 7;
const CONVO_CAP = 25; // max conversation fetches per client per sync (quota)
const FRESHNESS_MS = 9 * 60_000;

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

export function isActiveClient(clientStatus: boolean | null): boolean {
  return clientStatus !== false;
}

/**
 * Parse a Google Ads datetime ("YYYY-MM-DD HH:MM:SS[.ffffff]") to a Date.
 * Google returns these as naive wall-clock strings in the ACCOUNT's timezone,
 * so callers pass that tz to anchor the instant correctly (no where-it-ran
 * drift). Omitting tz treats the value as UTC.
 */
export function parseAdsDate(
  s: string | null | undefined,
  timeZone?: string | null
): Date | null {
  return zonedNaiveToUtc(s, timeZone);
}

/** Newest consumer (inbound) message time in a conversation, or null. */
export function latestConsumerEventAt(
  entries: ConversationEntry[],
  timeZone?: string | null
): Date | null {
  let max: number | null = null;
  for (const e of entries) {
    if (e.participantType !== "CONSUMER" || !e.eventAt) continue;
    const d = parseAdsDate(e.eventAt, timeZone);
    if (d) max = max == null ? d.getTime() : Math.max(max, d.getTime());
  }
  return max == null ? null : new Date(max);
}

export function needsConversationFetch(
  existing:
    | { status: LsaLeadStatus; firstAutoReplyAt: Date | null; lastSyncedAt: Date | null }
    | null,
  now: Date,
  freshnessMs: number = FRESHNESS_MS
): boolean {
  if (!existing) return true;
  if (existing.status === LsaLeadStatus.BOOKED || existing.status === LsaLeadStatus.ARCHIVED) {
    return false;
  }
  if (existing.status === LsaLeadStatus.NEW && existing.firstAutoReplyAt == null) return true;
  const fresh =
    existing.lastSyncedAt != null && now.getTime() - existing.lastSyncedAt.getTime() < freshnessMs;
  return !fresh;
}

export function needsFirstReply(
  lead: { status: LsaLeadStatus; firstAutoReplyAt: Date | null },
  hasAdvertiserMessage: boolean
): boolean {
  return lead.status === LsaLeadStatus.NEW && lead.firstAutoReplyAt == null && !hasAdvertiserMessage;
}

/**
 * LSA customer ids the automation runs for: every id on an active magnet client
 * (client_status != false), plus ids on an INACTIVE client whose auto-reply was
 * explicitly turned on from the LSA Automation page. Inactive clients without
 * auto-reply on stay out (no sync, no replies).
 */
export async function listActiveLsaCustomerIds(): Promise<Set<string>> {
  if (!isMagnetConfigured()) return new Set();
  const rows = await magnetQuery<{ lsa_customer_id: string | null; inactive: boolean }>(
    "SELECT lsa_customer_id, (client_status = false) AS inactive FROM clients WHERE lsa_customer_id IS NOT NULL AND lsa_customer_id <> ''"
  );
  const ids = new Set<string>();
  const inactiveIds = new Set<string>();
  for (const r of rows) {
    for (const id of (r.lsa_customer_id ?? "").split(",").map((s) => s.trim())) {
      if (!id) continue;
      if (r.inactive === true) inactiveIds.add(id);
      else ids.add(id);
    }
  }
  const pending = [...inactiveIds].filter((id) => !ids.has(id));
  if (pending.length) {
    const enabled = await prisma.lsaAutomationConfig.findMany({
      where: { enabled: true, lsaCustomerId: { in: pending } },
      select: { lsaCustomerId: true },
    });
    for (const c of enabled) ids.add(c.lsaCustomerId);
  }
  // White-label ids aren't in analytics. Only ones that can run on their agency's
  // Google login belong here.
  const whiteLabel = await whiteLabelLsaCustomerIds();
  for (const id of [...ids]) {
    if (whiteLabel.has(lsaDigits(id))) ids.delete(id);
  }
  for (const id of await readyWhiteLabelLsaIds()) ids.add(id);
  return ids;
}

/** Every LSA customer id linked to a magnet client, active or not. Used to
 *  gate the LSA Automation page's per-client actions, which may manage
 *  inactive clients too. */
export async function listLinkedLsaCustomerIds(): Promise<Set<string>> {
  if (!isMagnetConfigured()) return new Set();
  const rows = await magnetQuery<{ lsa_customer_id: string | null }>(
    "SELECT lsa_customer_id FROM clients WHERE lsa_customer_id IS NOT NULL AND lsa_customer_id <> ''"
  );
  const ids = new Set<string>();
  for (const r of rows) {
    for (const id of (r.lsa_customer_id ?? "").split(",").map((s) => s.trim())) {
      if (id) ids.add(id);
    }
  }
  // An agency without the tool isn't linked, so its pages and actions refuse.
  for (const r of await whiteLabelLsaRows()) {
    if (r.hasFeature) ids.add(r.lsaCustomerId);
  }
  return ids;
}

export type SyncedLead = {
  lead: LsaLead;
  conversationFetched: boolean;
  hasAdvertiserMessage: boolean;
  latestConsumerText: string | null;
};

/**
 * Read-only ingestion for one LSA account: upsert MESSAGE leads + inbound
 * (consumer) messages from Google's conversation. Never sends. Returns the
 * persisted rows + conversation facts so the reply pass needn't re-fetch.
 */
export async function syncClientLeads(
  lsaCustomerId: string,
  opts?: { windowDays?: number; suppressAlerts?: boolean }
): Promise<SyncedLead[]> {
  if (!isAdsReplyConfigured()) return [];
  const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  const alertsOn = !!cfg?.alertsEnabled;
  // Reconcile/backfill callers suppress alerts entirely; the crons leave it off
  // and rely on the per-event freshness check below.
  const suppressAlerts = !!opts?.suppressAlerts;
  const now = new Date();
  // Account timezone anchors Google's naive datetimes to the right instant.
  const accountTz = await getAccountTimeZone(lsaCustomerId);
  const fresh = (d: Date | null | undefined) =>
    !!d && now.getTime() - d.getTime() <= ALERT_FRESH_MS;
  const leads = await searchLeads(lsaCustomerId, opts?.windowDays ?? WINDOW_DAYS);
  const out: SyncedLead[] = [];
  let fetches = 0;

  for (const lead of leads) {
    const isMessage = lead.leadType === "MESSAGE";
    const existing = await prisma.lsaLead.findUnique({ where: { googleLeadId: lead.googleLeadId } });

    // MESSAGE leads: fetch the text conversation on the usual freshness cadence.
    // PHONE_CALL leads: fetch once to capture the recording (phone_call_details),
    // then skip — the recording is static, so refetching wastes quota.
    let callCaptured = false;
    if (!isMessage && existing) {
      callCaptured =
        (await prisma.lsaMessage.count({
          where: { leadId: existing.id, source: LsaMessageSource.CALL },
        })) > 0;
    }
    const shouldFetch =
      fetches < CONVO_CAP &&
      (isMessage ? needsConversationFetch(existing, now) : !callCaptured);
    let convo: ConversationEntry[] = [];
    let hasAdvertiserMessage = false;
    let latestConsumerText: string | null = null;
    let consumerReplied = false;
    let latestInboundAt: Date | null = null;
    if (shouldFetch) {
      fetches += 1;
      const resource = lead.resourceName || leadResourceName(lsaCustomerId, lead.googleLeadId);
      convo = await searchLeadConversations(lsaCustomerId, resource);
      hasAdvertiserMessage = convo.some((e) => e.participantType === "ADVERTISER");
      const cls = classifyLatestConsumerMessage(convo);
      latestConsumerText = cls.latestConsumerText;
      consumerReplied = cls.hasConsumerReplyAfterAdvertiser;
      latestInboundAt = latestConsumerEventAt(convo, accountTz);
    }

    let row: LsaLead | null = existing;
    let created = false;
    if (!existing) {
      try {
        row = await prisma.lsaLead.create({
          data: {
            googleLeadId: lead.googleLeadId,
            lsaCustomerId,
            leadType: lead.leadType,
            contactName: lead.contactName,
            phone: lead.phone,
            categoryId: lead.categoryId,
            serviceId: lead.serviceId,
            leadCharged: lead.leadCharged,
            creditState: lead.creditState,
            googleStatus: lead.leadStatus || null,
            note: lead.note,
            status: LsaLeadStatus.NEW,
            leadCreatedAt: parseAdsDate(lead.createdAt, accountTz),
            lastMessageAt: latestInboundAt ?? parseAdsDate(lead.createdAt, accountTz) ?? now,
            lastSyncedAt: shouldFetch ? now : null,
            lastInboundAt: latestInboundAt,
          },
        });
        created = true;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          row = await prisma.lsaLead.findUnique({ where: { googleLeadId: lead.googleLeadId } });
        } else {
          throw e;
        }
      }
    } else {
      // Contact-detail backfill is FREE — phone/name come from searchLeads
      // (the whole contact_details object), not the conversation fetch — so
      // apply it even when we don't refetch the conversation. Phone is
      // populated on message + call leads; name appears on some leads.
      const data: Prisma.LsaLeadUpdateInput = {};
      if (lead.contactName && lead.contactName !== existing.contactName) {
        data.contactName = lead.contactName;
      }
      if (lead.phone && lead.phone !== existing.phone) {
        data.phone = lead.phone;
      }
      if (lead.leadCharged != null && lead.leadCharged !== existing.leadCharged) {
        data.leadCharged = lead.leadCharged;
      }
      if (lead.creditState && lead.creditState !== existing.creditState) {
        data.creditState = lead.creditState;
      }
      if (lead.note && lead.note !== existing.note) {
        data.note = lead.note;
      }
      if (lead.leadStatus && lead.leadStatus !== existing.googleStatus) {
        data.googleStatus = lead.leadStatus;
      }
      // Self-heal creation time for rows ingested before the timezone fix
      // (leadCreatedAt is FREE from searchLeads, no conversation fetch needed).
      const parsedCreated = parseAdsDate(lead.createdAt, accountTz);
      if (parsedCreated && existing.leadCreatedAt?.getTime() !== parsedCreated.getTime()) {
        data.leadCreatedAt = parsedCreated;
      }

      // Conversation-derived updates only when we actually fetched it.
      let transitionedToResponded = false;
      if (shouldFetch) {
        data.lastSyncedAt = now;
        if (latestInboundAt) {
          data.lastInboundAt = latestInboundAt;
          data.lastMessageAt = latestInboundAt; // real message time, not sync time
        }
        // Consumer reply → RESPONDED (never overwrite a human BOOKED/ARCHIVED).
        if (existing.status === LsaLeadStatus.NEW && consumerReplied) {
          data.status = LsaLeadStatus.RESPONDED;
          data.nextFollowupAt = null;
          transitionedToResponded = true;
        }
      }

      if (Object.keys(data).length > 0) {
        row = await prisma.lsaLead.update({ where: { id: existing.id }, data });
      }
      const alertReply = transitionedToResponded && !suppressAlerts && fresh(latestInboundAt);
      if (alertReply && alertsOn) {
        await notifyDiscord("lsa-leads", {
          embeds: [
            {
              title: `LSA lead replied: ${existing.contactName ?? "Unknown"}`,
              description: latestConsumerText ?? "",
              color: 0x18cfe3,
            },
          ],
        });
      }
      if (alertReply && row) {
        await notifyLeadEvent({
          config: cfg,
          lead: row,
          event: "consumerReply",
          preview: latestConsumerText,
          at: latestInboundAt,
          timeZone: LSA_DISPLAY_TZ,
        });
      }
    }

    // Inbound (consumer) messages — deduped by googleConversationId.
    if (shouldFetch && row) {
      const rowId = row.id;
      const inbound = convo
        .filter(
          (e) =>
            e.participantType === "CONSUMER" &&
            e.googleConversationId &&
            !e.callRecordingUrl // phone-call events are handled as CALL messages below
        )
        .map((e) => ({
          leadId: rowId,
          direction: LsaMessageDirection.INBOUND,
          source: LsaMessageSource.LEAD,
          body: e.text ?? "",
          googleConversationId: e.googleConversationId,
          // Store the REAL message time from Google, not the insert time.
          sentAt: parseAdsDate(e.eventAt, accountTz) ?? new Date(),
        }));
      if (inbound.length > 0) {
        await prisma.lsaMessage.createMany({ data: inbound, skipDuplicates: true });
      }

      // Outbound (advertiser) messages — replies made anywhere (our app, the
      // LSA dashboard, or another tool) so the thread mirrors Google. Our own
      // app-sent replies exist as OUTBOUND rows with a null googleConversationId;
      // claim the matching Google event onto them (by body) instead of inserting
      // a duplicate. Everything else is inserted, deduped by googleConversationId.
      const advertiser = convo.filter(
        (e) => e.participantType === "ADVERTISER" && e.googleConversationId
      );
      if (advertiser.length > 0) {
        const localOut = await prisma.lsaMessage.findMany({
          where: {
            leadId: rowId,
            direction: LsaMessageDirection.OUTBOUND,
            googleConversationId: null,
          },
        });
        const claimed = new Set<string>();
        const toInsert: Prisma.LsaMessageCreateManyInput[] = [];
        for (const e of advertiser) {
          const body = (e.text ?? "").trim();
          const match = localOut.find((o) => !claimed.has(o.id) && o.body.trim() === body);
          if (match) {
            claimed.add(match.id);
            await prisma.lsaMessage.update({
              where: { id: match.id },
              data: {
                googleConversationId: e.googleConversationId,
                sentAt: parseAdsDate(e.eventAt, accountTz) ?? match.sentAt,
              },
            });
          } else {
            toInsert.push({
              leadId: rowId,
              direction: LsaMessageDirection.OUTBOUND,
              source: LsaMessageSource.MANUAL,
              body: e.text ?? "",
              googleConversationId: e.googleConversationId,
              sentAt: parseAdsDate(e.eventAt, accountTz) ?? new Date(),
            });
          }
        }
        if (toInsert.length > 0) {
          await prisma.lsaMessage.createMany({ data: toInsert, skipDuplicates: true });
        }
      }

      // Call recordings (PHONE_CALL) — one row per call event; the transcript is
      // filled in later by the call-intel pipeline. Deduped by googleConversationId.
      const callEntries = convo.filter((e) => e.callRecordingUrl && e.googleConversationId);
      if (callEntries.length > 0) {
        const callIds = callEntries.map((e) => e.googleConversationId as string);
        // Self-heal: an older bug stored the call event as an empty LEAD message
        // (same googleConversationId), which blocked the CALL insert. Remove any
        // non-CALL row occupying these ids first.
        await prisma.lsaMessage.deleteMany({
          where: { googleConversationId: { in: callIds }, source: { not: LsaMessageSource.CALL } },
        });
        await prisma.lsaMessage.createMany({
          data: callEntries.map((e) => ({
            leadId: rowId,
            direction: LsaMessageDirection.INBOUND,
            source: LsaMessageSource.CALL,
            body: "",
            googleConversationId: e.googleConversationId,
            callRecordingUrl: e.callRecordingUrl,
            callDurationMillis: e.callDurationMillis,
            sentAt: parseAdsDate(e.eventAt, accountTz) ?? new Date(),
          })),
          skipDuplicates: true,
        });
      }
    }

    // Alerts fire only for genuinely fresh, real-time captures — never on a
    // reconcile/backfill of leads that already came in a while ago.
    const alertNewLead = created && !!row && !suppressAlerts && fresh(row?.leadCreatedAt);
    if (alertNewLead && alertsOn) {
      await notifyDiscord("lsa-leads", {
        embeds: [
          {
            title: `New LSA lead: ${row!.contactName ?? "Unknown"}`,
            description: latestConsumerText ?? "(no message yet)",
            color: 0x36d399,
          },
        ],
      });
    }
    if (alertNewLead) {
      await notifyLeadEvent({
        config: cfg,
        lead: row!,
        event: "newLead",
        preview: latestConsumerText,
        at: row!.leadCreatedAt,
        timeZone: LSA_DISPLAY_TZ,
      });
    }

    if (row) {
      out.push({
        lead: row,
        conversationFetched: shouldFetch,
        hasAdvertiserMessage,
        latestConsumerText,
      });
    }
  }
  return out;
}
