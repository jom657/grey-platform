"use server";

import { lsaDigits, whiteLabelLsaRows } from "@/lib/lsa/clients";
import { getAgencyScope, scopedMagnetClientIds } from "@/lib/agencies/scope";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { buildProjectLookup, resolveMagnetClient } from "@/lib/magnet/mapping";
import { appendLeadConversation, provideLeadFeedback, leadResourceName } from "@/lib/lsa/ads-api";
import {
  listActiveLsaCustomerIds,
  listLinkedLsaCustomerIds,
  syncClientLeads,
  RECONCILE_WINDOW_DAYS,
} from "@/lib/lsa/sync";
import { missingLsaAdsEnvVars } from "@/lib/lsa/oauth";
import { tickLsaSync, tickLsaReply } from "@/lib/lsa/scheduler";
import { getSchedulerHeartbeat, type JobBeat } from "@/lib/scheduler-heartbeat";
import { notifyWhatsappSchema } from "@/lib/lsa/config-schema";
import { analyzeLeadsForCustomer } from "@/lib/lsa/auto-rate-run";
import {
  processCallLeadsForCustomer,
  transcribeCallMessage,
  archiveCallMessage,
  archivePendingCallsForCustomer,
  summarizeCall,
} from "@/lib/lsa/call-intel";
import { resolveLsaRecordingsFolder } from "@/lib/lsa/recordings-drive";
import { sendClientWeeklyReport } from "@/lib/lsa/weekly-report";
import { syncLeadStatus, type PortalAction } from "@/lib/lsa/portal-sync";
import { humanizeService } from "@/lib/lsa/format";
import { Prisma, LsaLeadStatus, LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import type { LsaAutomationConfig } from "@prisma/client";

const TOOLS_PATH = "/tools/lsa";

export type LsaAccountView = {
  lsaCustomerId: string;
  businessName: string;
  magnetClientId: number;
  projectId: string | null;
  projectName: string | null;
  enabled: boolean;
  hasConfig: boolean;
  unreadCount: number;
  /** Magnet client is inactive (client_status = false). Shown read-only in the
   *  Inactive tab — sync, replies and every per-client action skip these. */
  inactive: boolean;
};

function splitIds(raw: string | null): string[] {
  return (raw ?? "").split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}

export async function listLsaAccounts(): Promise<LsaAccountView[]> {
  await requireAdminOrManager();
  if (!isMagnetConfigured()) return [];

  // Active clients first, so a customer id shared by an active and an inactive
  // client row is listed as active (dedup below keeps the first).
  let clients = await magnetQuery<{
    id: number;
    business_name: string;
    lsa_customer_id: string | null;
    inactive: boolean;
  }>(
    "SELECT id, business_name, lsa_customer_id, (client_status = false) AS inactive FROM clients WHERE lsa_customer_id IS NOT NULL AND lsa_customer_id <> '' ORDER BY (client_status = false) ASC, id ASC"
  );

  const agencyScope = await getAgencyScope();
  const inScope = await scopedMagnetClientIds(agencyScope);
  if (inScope) clients = clients.filter((c) => inScope.has(c.id));
  // White-label ids are withheld from analytics, so they come from the hub. Rows
  // that aren't ready still show so the team can see them, but nothing runs.
  const whiteLabelRows = (await whiteLabelLsaRows()).filter(
    (r) => r.hasFeature && (!agencyScope || r.agencyId === agencyScope),
  );
  clients = [
    ...clients,
    ...whiteLabelRows.map((r) => ({
      id: r.magnetClientId ?? 0,
      business_name: r.businessName,
      lsa_customer_id: r.lsaCustomerId,
      inactive: !r.active,
    })),
  ];
  const configs = await prisma.lsaAutomationConfig.findMany();
  const configByCust = new Map(configs.map((c) => [c.lsaCustomerId, c]));
  const projectLookup = await buildProjectLookup(clients.map((c) => c.id));

  // Unread = conversations with a consumer message newer than the last time
  // the client's inbox was opened (lastInboundAt > lastReadAt).
  const allCustIds = [...new Set(clients.flatMap((c) => splitIds(c.lsa_customer_id)))];
  const leadRows = allCustIds.length
    ? await prisma.lsaLead.findMany({
        where: { lsaCustomerId: { in: allCustIds } },
        select: { lsaCustomerId: true, lastInboundAt: true, lastReadAt: true },
      })
    : [];
  const unreadByCust = new Map<string, number>();
  for (const l of leadRows) {
    const unread =
      l.lastInboundAt != null && (l.lastReadAt == null || l.lastInboundAt > l.lastReadAt);
    if (unread) unreadByCust.set(l.lsaCustomerId, (unreadByCust.get(l.lsaCustomerId) ?? 0) + 1);
  }

  // One row per UNIQUE LSA customer id: automation config is keyed per LSA
  // account (LsaAutomationConfig.lsaCustomerId is unique), and the magnet
  // `clients` table can reference the same customer id from more than one
  // client row. First client wins for the display name/project link.
  const rows: LsaAccountView[] = [];
  const seen = new Set<string>();
  for (const c of clients) {
    const proj = projectLookup.get(c.id);
    for (const custId of splitIds(c.lsa_customer_id)) {
      if (seen.has(custId)) continue;
      seen.add(custId);
      const cfg = configByCust.get(custId);
      rows.push({
        lsaCustomerId: custId,
        businessName: c.business_name,
        magnetClientId: c.id,
        projectId: proj?.projectId ?? null,
        projectName: proj?.projectName ?? null,
        enabled: cfg?.enabled ?? false,
        hasConfig: !!cfg,
        unreadCount: unreadByCust.get(custId) ?? 0,
        inactive: c.inactive === true,
      });
    }
  }
  return rows;
}

export type LsaAccountMeta = {
  lsaCustomerId: string;
  businessName: string;
  projectId: string | null;
};

// Lightweight name/project lookup for the dedicated lead pages' headers.
export async function getLsaAccountMeta(
  lsaCustomerId: string
): Promise<LsaAccountMeta> {
  await requireActiveLsaClient(lsaCustomerId);
  const fallback: LsaAccountMeta = {
    lsaCustomerId,
    businessName: `LSA #${lsaCustomerId}`,
    projectId: null,
  };
  const whiteLabel = (await whiteLabelLsaRows()).find((r) => lsaDigits(r.lsaCustomerId) === lsaDigits(lsaCustomerId));
  if (whiteLabel) {
    const lookup = whiteLabel.magnetClientId != null ? await buildProjectLookup([whiteLabel.magnetClientId]) : null;
    return {
      lsaCustomerId,
      businessName: whiteLabel.businessName,
      projectId: (whiteLabel.magnetClientId != null ? lookup?.get(whiteLabel.magnetClientId)?.projectId : null) ?? null,
    };
  }
  if (!isMagnetConfigured()) return fallback;
  const rows = await magnetQuery<{ id: number; business_name: string }>(
    "SELECT id, business_name FROM clients WHERE $1 = ANY(string_to_array(replace(lsa_customer_id, ' ', ''), ',')) LIMIT 1",
    [lsaCustomerId]
  );
  const c = rows[0];
  if (!c) return fallback;
  const lookup = await buildProjectLookup([c.id]);
  return {
    lsaCustomerId,
    businessName: c.business_name || fallback.businessName,
    projectId: lookup.get(c.id)?.projectId ?? null,
  };
}

export async function getLsaConfig(lsaCustomerId: string): Promise<LsaAutomationConfig | null> {
  await requireAdminOrManager();
  return prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
}

const followupSchema = z.object({
  delayMinutes: z.number().int().positive(),
  template: z.string().trim().min(1),
});

const configSchema = z.object({
  lsaCustomerId: z.string().trim().min(1),
  businessName: z.string().trim().optional().nullable(),
  businessInfo: z.string().trim().optional().nullable(),
  replyInstructions: z.string().trim().optional().nullable(),
  initialTemplate: z.string().trim().min(1, "An initial reply template is required"),
  followups: z.array(followupSchema).max(4, "At most 4 follow-ups"),
  afterHoursTemplate: z.string().trim().optional().nullable(),
  noPhoneTemplate: z.string().trim().optional().nullable(),
  businessHours: z.object({ start: z.number().int().min(0).max(23), end: z.number().int().min(0).max(23) }).nullable(),
  timezone: z.string().trim().min(1).refine((v) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  }, "Invalid timezone"),
  alertsEnabled: z.boolean(),
  notifyWhatsapp: notifyWhatsappSchema.optional(),
  rateInstructions: z.string().trim().optional().nullable(),
  autoRateEnabled: z.boolean().optional(),
  autoRateAutoSubmit: z.boolean().optional(),
  rateMessageAnalysis: z.boolean().optional(),
  rateCallAnalysis: z.boolean().optional(),
  callTranscription: z.boolean().optional(),
  weeklyReportEnabled: z.boolean().optional(),
  portalSyncEnabled: z.boolean().optional(),
});

export type LsaConfigInput = z.infer<typeof configSchema>;

const LSA_TOOL_OFF = "LSA isn't turned on for this client's agency.";

async function lsaToolIsOff(lsaCustomerId: string): Promise<boolean> {
  const row = (await whiteLabelLsaRows()).find((r) => lsaDigits(r.lsaCustomerId) === lsaDigits(lsaCustomerId));
  return !!row && !row.hasFeature;
}

export async function upsertLsaConfig(input: LsaConfigInput): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;
  await prisma.lsaAutomationConfig.upsert({
    where: { lsaCustomerId: d.lsaCustomerId },
    create: {
      lsaCustomerId: d.lsaCustomerId,
      businessName: d.businessName ?? null,
      businessInfo: d.businessInfo ?? null,
      replyInstructions: d.replyInstructions ?? null,
      initialTemplate: d.initialTemplate,
      followups: d.followups,
      afterHoursTemplate: d.afterHoursTemplate ?? null,
      noPhoneTemplate: d.noPhoneTemplate ?? null,
      businessHours: d.businessHours ?? Prisma.DbNull,
      timezone: d.timezone,
      alertsEnabled: d.alertsEnabled,
      notifyWhatsapp: d.notifyWhatsapp ?? Prisma.DbNull,
      rateInstructions: d.rateInstructions ?? null,
      autoRateEnabled: d.autoRateEnabled ?? false,
      autoRateAutoSubmit: d.autoRateAutoSubmit ?? false,
      rateMessageAnalysis: d.rateMessageAnalysis ?? true,
      rateCallAnalysis: d.rateCallAnalysis ?? false,
      callTranscription: d.callTranscription ?? false,
      weeklyReportEnabled: d.weeklyReportEnabled ?? false,
      portalSyncEnabled: d.portalSyncEnabled ?? false,
    },
    update: {
      businessName: d.businessName ?? null,
      businessInfo: d.businessInfo ?? null,
      replyInstructions: d.replyInstructions ?? null,
      initialTemplate: d.initialTemplate,
      followups: d.followups,
      afterHoursTemplate: d.afterHoursTemplate ?? null,
      noPhoneTemplate: d.noPhoneTemplate ?? null,
      businessHours: d.businessHours ?? Prisma.DbNull,
      timezone: d.timezone,
      alertsEnabled: d.alertsEnabled,
      notifyWhatsapp: d.notifyWhatsapp ?? Prisma.DbNull,
      rateInstructions: d.rateInstructions ?? null,
      autoRateEnabled: d.autoRateEnabled ?? false,
      autoRateAutoSubmit: d.autoRateAutoSubmit ?? false,
      rateMessageAnalysis: d.rateMessageAnalysis ?? true,
      rateCallAnalysis: d.rateCallAnalysis ?? false,
      callTranscription: d.callTranscription ?? false,
      weeklyReportEnabled: d.weeklyReportEnabled ?? false,
      portalSyncEnabled: d.portalSyncEnabled ?? false,
    },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

export async function toggleLsaAutomation(
  lsaCustomerId: string,
  enabled: boolean
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const existing = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!existing) return { error: "Configure the account before enabling it." };
  if (enabled && (await lsaToolIsOff(lsaCustomerId))) return { error: LSA_TOOL_OFF };
  await prisma.lsaAutomationConfig.update({ where: { lsaCustomerId }, data: { enabled } });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Project-scoped inbox + lead-action server actions
// ---------------------------------------------------------------------------

// Re-derives the project's LSA customer id(s) server-side (never trust the
// client). Membership check mirrors requireProjectLocationId in
// src/actions/crm.ts — deliberately NOT requireProjectMembership from
// @/lib/agents/auth, which requires an AI-Agents ClientProjectLink that has
// nothing to do with LSA linkage (Project.magnetClientId) and would wrongly
// block LSA-only projects with no AI client configured.
async function requireProjectLsaCustomerIds(projectId: string): Promise<string[]> {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      magnetClientId: true,
      ownerId: true,
      members: { select: { id: true } },
      clientUsers: { select: { id: true } },
    },
  });
  if (!project) throw new Error("Project not found");

  const me = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const isPrivileged = me?.role === "ADMIN" || me?.role === "MANAGER";

  const isOwner = project.ownerId === session.user.id;
  const isMember = project.members.some((m) => m.id === session.user.id);
  const isClient = project.clientUsers.some((c) => c.id === session.user.id);

  if (!isPrivileged && !isOwner && !isMember && !isClient) {
    throw new Error("Forbidden");
  }

  if (project.magnetClientId == null) {
    throw new Error("This project has no linked LSA account.");
  }
  const resolved = await resolveMagnetClient(project);
  if (!resolved.linked || !resolved.magnetClient.lsa_customer_id) {
    throw new Error("This project has no linked LSA account.");
  }
  return resolved.magnetClient.lsa_customer_id.split(",").map((s) => s.trim()).filter(Boolean);
}

export type LsaLeadListItem = {
  id: string;
  googleLeadId: string;
  contactName: string | null;
  phone: string | null;
  status: LsaLeadStatus;
  lastMessageAt: string | null;
  feedbackSubmitted: boolean;
  serviceId?: string | null;
  preview?: string | null;
  rating?: string | null;
  reasonCategory?: string | null;
  ratingProposal?: "GOOD" | "BAD" | null;
  leadType?: string;
  leadCharged?: boolean | null;
  creditState?: string | null;
};

export type LsaThreadMessage = {
  id: string;
  direction: LsaMessageDirection;
  source: LsaMessageSource;
  body: string;
  sentAt: string;
  callDurationMillis?: number | null;
  hasRecording?: boolean;
  hasRecordingUrl?: boolean;
};

export async function listProjectLsaLeads(projectId: string): Promise<LsaLeadListItem[]> {
  const custIds = await requireProjectLsaCustomerIds(projectId);
  const leads = await prisma.lsaLead.findMany({
    where: { lsaCustomerId: { in: custIds } },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    include: { messages: { orderBy: { sentAt: "desc" }, take: 1 } },
  });
  return leads.map((l) => ({
    id: l.id,
    googleLeadId: l.googleLeadId,
    contactName: l.contactName,
    phone: l.phone,
    status: l.status,
    lastMessageAt: l.lastMessageAt?.toISOString() ?? null,
    feedbackSubmitted: l.feedbackSubmitted,
    serviceId: l.serviceId,
    preview: l.messages[0]?.body ?? null,
  }));
}

async function loadOwnedLead(projectId: string, leadId: string) {
  const custIds = await requireProjectLsaCustomerIds(projectId);
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || !custIds.includes(lead.lsaCustomerId)) throw new Error("Lead not found for this project");
  return lead;
}

export async function getLsaLeadThread(
  projectId: string,
  leadId: string
): Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }> {
  const lead = await loadOwnedLead(projectId, leadId);
  const messages = await prisma.lsaMessage.findMany({ where: { leadId }, orderBy: { sentAt: "asc" } });
  return {
    lead: {
      id: lead.id,
      googleLeadId: lead.googleLeadId,
      contactName: lead.contactName,
      phone: lead.phone,
      status: lead.status,
      lastMessageAt: lead.lastMessageAt?.toISOString() ?? null,
      feedbackSubmitted: lead.feedbackSubmitted,
      serviceId: lead.serviceId,
    } satisfies LsaLeadListItem,
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      source: m.source,
      body: m.body,
      sentAt: m.sentAt.toISOString(),
    })) satisfies LsaThreadMessage[],
  };
}

export async function sendLsaManualReply(
  projectId: string,
  leadId: string,
  text: string
): Promise<{ ok: true } | { error: string }> {
  const body = text.trim();
  if (!body) return { error: "Message is empty" };
  const lead = await loadOwnedLead(projectId, leadId);
  try {
    await appendLeadConversation(lead.lsaCustomerId, leadResourceName(lead.lsaCustomerId, lead.googleLeadId), body);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Send failed" };
  }
  await prisma.lsaMessage.create({
    data: { leadId, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.MANUAL, body },
  });
  // A human has taken over this thread — stop the auto follow-up sequence so
  // tickLsaFollowups doesn't fire a scheduled follow-up on top of this reply.
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { lastMessageAt: new Date(), nextFollowupAt: null, sequenceComplete: true },
  });
  revalidatePath(`/projects/${projectId}`);
  return { ok: true };
}

export async function markLsaLead(
  projectId: string,
  leadId: string,
  status: "BOOKED" | "ARCHIVED" | "NEW"
): Promise<{ ok: true } | { error: string }> {
  await loadOwnedLead(projectId, leadId);
  // Internal-only status — NOT written to Google (lead_status is read-only).
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: {
      status: LsaLeadStatus[status],
      ...(status === "BOOKED" || status === "ARCHIVED"
        ? { nextFollowupAt: null, sequenceComplete: true }
        : {}),
    },
  });
  revalidatePath(`/projects/${projectId}`);
  return { ok: true };
}

export async function submitLsaLeadFeedback(
  projectId: string,
  leadId: string,
  rating: "GOOD" | "BAD",
  reason?: string
): Promise<{ ok: true } | { error: string }> {
  const lead = await loadOwnedLead(projectId, leadId);
  try {
    await provideLeadFeedback(
      lead.lsaCustomerId,
      leadResourceName(lead.lsaCustomerId, lead.googleLeadId),
      rating,
      reason
    );
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Feedback failed" };
  }
  await prisma.lsaLead.update({ where: { id: leadId }, data: { feedbackSubmitted: true, rating } });
  revalidatePath(`/projects/${projectId}`);
  return { ok: true };
}

/* ---- Admin (Tools page) client-scoped, read-only lead viewer ---- */

// Re-derives eligibility server-side: admin/manager AND the LSA account is
// linked to a magnet client. Inactive clients are allowed here: the LSA
// Automation page can still manage (and turn on) their auto-reply.
async function requireActiveLsaClient(lsaCustomerId: string): Promise<void> {
  await requireAdminOrManager();
  const linked = await listLinkedLsaCustomerIds();
  if (!linked.has(lsaCustomerId)) {
    throw new Error("This LSA account is not linked to a client.");
  }
}

export async function listClientLsaLeads(lsaCustomerId: string): Promise<LsaLeadListItem[]> {
  await requireActiveLsaClient(lsaCustomerId);
  const leads = await prisma.lsaLead.findMany({
    where: { lsaCustomerId },
    orderBy: { lastMessageAt: "desc" },
    take: 200,
    include: { messages: { orderBy: { sentAt: "desc" }, take: 1 } },
  });
  return leads.map((l) => ({
    id: l.id,
    googleLeadId: l.googleLeadId,
    contactName: l.contactName,
    phone: l.phone,
    status: l.status,
    lastMessageAt: l.lastMessageAt?.toISOString() ?? null,
    feedbackSubmitted: l.feedbackSubmitted,
    serviceId: l.serviceId,
    preview: l.messages[0]?.body ?? null,
    rating: l.rating,
    reasonCategory: l.ratingReasonCategory,
    ratingProposal: (l.ratingProposal as "GOOD" | "BAD" | null) ?? null,
    leadType: l.leadType,
    leadCharged: l.leadCharged,
    creditState: l.creditState,
  }));
}

export async function getClientLsaLeadThread(
  lsaCustomerId: string,
  leadId: string
): Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] }> {
  await requireActiveLsaClient(lsaCustomerId);
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || lead.lsaCustomerId !== lsaCustomerId) throw new Error("Lead not found for this account");
  const messages = await prisma.lsaMessage.findMany({ where: { leadId }, orderBy: { sentAt: "asc" } });
  return {
    lead: {
      id: lead.id,
      googleLeadId: lead.googleLeadId,
      contactName: lead.contactName,
      phone: lead.phone,
      status: lead.status,
      lastMessageAt: lead.lastMessageAt?.toISOString() ?? null,
      feedbackSubmitted: lead.feedbackSubmitted,
      serviceId: lead.serviceId,
    },
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      source: m.source,
      body: m.body,
      sentAt: m.sentAt.toISOString(),
    })),
  };
}

export type LsaLeadDetail = {
  id: string;
  googleLeadId: string;
  leadType: string;
  service: string | null;
  category: string | null;
  contactName: string | null;
  phone: string | null;
  leadCharged: boolean | null;
  creditState: string | null;
  googleStatus: string | null;
  note: string | null;
  callSummary: string | null;
  callCategory: string | null;
  googleStatusSyncState: string;
  googleStatusSyncAction: string | null;
  googleStatusSyncError: string | null;
  portalSyncEnabled: boolean;
  status: LsaLeadStatus;
  leadCreatedAt: string | null;
  lastMessageAt: string | null;
  feedbackSubmitted: boolean;
  rating: string | null;
  ratingProposal: "GOOD" | "BAD" | null;
  reasonCategory: string | null;
  rationale: string | null;
  confidence: number | null;
  messages: LsaThreadMessage[];
};

// Full detail for one lead — powers the dedicated lead page (info panel +
// thread). Richer than getClientLsaLeadThread (adds rating/proposal/reason).
export async function getClientLsaLeadDetail(
  lsaCustomerId: string,
  leadId: string
): Promise<LsaLeadDetail> {
  await requireActiveLsaClient(lsaCustomerId);
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || lead.lsaCustomerId !== lsaCustomerId) {
    throw new Error("Lead not found for this account");
  }
  const messages = await prisma.lsaMessage.findMany({
    where: { leadId },
    orderBy: { sentAt: "asc" },
  });
  const cfg = await prisma.lsaAutomationConfig.findUnique({
    where: { lsaCustomerId },
    select: { portalSyncEnabled: true },
  });
  return {
    id: lead.id,
    googleLeadId: lead.googleLeadId,
    leadType: lead.leadType,
    service: humanizeService(lead.serviceId),
    category: humanizeService(lead.categoryId),
    contactName: lead.contactName,
    phone: lead.phone,
    leadCharged: lead.leadCharged,
    creditState: lead.creditState,
    googleStatus: lead.googleStatus,
    note: lead.note,
    callSummary: lead.callSummary,
    callCategory: lead.callCategory,
    googleStatusSyncState: lead.googleStatusSyncState,
    googleStatusSyncAction: lead.googleStatusSyncAction,
    googleStatusSyncError: lead.googleStatusSyncError,
    portalSyncEnabled: cfg?.portalSyncEnabled ?? false,
    status: lead.status,
    leadCreatedAt: lead.leadCreatedAt?.toISOString() ?? null,
    lastMessageAt: lead.lastMessageAt?.toISOString() ?? null,
    feedbackSubmitted: lead.feedbackSubmitted,
    rating: lead.rating,
    ratingProposal: (lead.ratingProposal as "GOOD" | "BAD" | null) ?? null,
    reasonCategory: lead.ratingReasonCategory,
    rationale: lead.ratingRationale,
    confidence: lead.ratingConfidence,
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      source: m.source,
      body: m.body,
      sentAt: m.sentAt.toISOString(),
      callDurationMillis: m.callDurationMillis,
      hasRecording: !!m.callRecordingDriveFileId,
      hasRecordingUrl: !!m.callRecordingUrl,
    })),
  };
}

// Clears the unread badge for a client by stamping every one of its leads as
// read now. Called when the operator opens the client's Messages inbox.
export async function markClientLsaRead(
  lsaCustomerId: string
): Promise<{ ok: true } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  await prisma.lsaLead.updateMany({
    where: { lsaCustomerId },
    data: { lastReadAt: new Date() },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

/**
 * Diagnostic: pull one client's leads live from the Google Ads API and report
 * what came back (or the raw API error). Use it to confirm the API + token +
 * account linkage actually work for a client without opening the inbox.
 */
export async function reconcileClientLsaMessages(
  lsaCustomerId: string
): Promise<
  { ok: true; leads: number; withMessages: number; savedRecordings: number } | { error: string }
> {
  await requireActiveLsaClient(lsaCustomerId);
  const missing = missingLsaAdsEnvVars();
  if (missing.length) {
    return {
      error: `LSA API isn't configured in this environment — set these in Railway: ${missing.join(", ")}`,
    };
  }
  try {
    const synced = await syncClientLeads(lsaCustomerId, {
      windowDays: RECONCILE_WINDOW_DAYS,
      suppressAlerts: true, // manual backfill — never fire real-time alerts
    });
    // Also save any not-yet-archived call recordings to the client's Drive so
    // they're playable right after the pull. Best-effort — never fails reconcile.
    const { saved } = await archivePendingCallsForCustomer(lsaCustomerId);
    revalidatePath(TOOLS_PATH);
    return {
      ok: true,
      leads: synced.length,
      withMessages: synced.filter((s) => s.conversationFetched).length,
      savedRecordings: saved,
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Reconcile failed" };
  }
}

/* ---- Admin (Tools page) client-scoped WRITE actions ---- */

async function loadClientOwnedLead(lsaCustomerId: string, leadId: string) {
  await requireActiveLsaClient(lsaCustomerId);
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || lead.lsaCustomerId !== lsaCustomerId) {
    throw new Error("Lead not found for this account");
  }
  return lead;
}

export async function sendClientLsaReply(
  lsaCustomerId: string,
  leadId: string,
  text: string
): Promise<{ ok: true } | { error: string }> {
  const body = text.trim();
  if (!body) return { error: "Message is empty" };
  const lead = await loadClientOwnedLead(lsaCustomerId, leadId);
  try {
    await appendLeadConversation(
      lead.lsaCustomerId,
      leadResourceName(lead.lsaCustomerId, lead.googleLeadId),
      body
    );
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Send failed" };
  }
  await prisma.lsaMessage.create({
    data: { leadId, direction: LsaMessageDirection.OUTBOUND, source: LsaMessageSource.MANUAL, body },
  });
  // A human took over → stop the automated follow-up sequence.
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { lastMessageAt: new Date(), nextFollowupAt: null, sequenceComplete: true },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

export async function markClientLsaLead(
  lsaCustomerId: string,
  leadId: string,
  status: "BOOKED" | "ARCHIVED" | "NEW"
): Promise<{ ok: true } | { error: string }> {
  await loadClientOwnedLead(lsaCustomerId, leadId);
  // Internal-only status — never written to Google (lead_status is read-only).
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: {
      status: LsaLeadStatus[status],
      ...(status === "BOOKED" || status === "ARCHIVED"
        ? { nextFollowupAt: null, sequenceComplete: true }
        : {}),
    },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

export async function submitClientLsaFeedback(
  lsaCustomerId: string,
  leadId: string,
  rating: "GOOD" | "BAD",
  reason?: string
): Promise<{ ok: true } | { error: string }> {
  const lead = await loadClientOwnedLead(lsaCustomerId, leadId);
  try {
    await provideLeadFeedback(
      lead.lsaCustomerId,
      leadResourceName(lead.lsaCustomerId, lead.googleLeadId),
      rating,
      reason
    );
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Feedback failed" };
  }
  await prisma.lsaLead.update({ where: { id: leadId }, data: { feedbackSubmitted: true, rating } });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

/** Project-tab Refresh: live pull for every LSA account linked to the project. */
export async function reconcileProjectLsaLeads(
  projectId: string
): Promise<{ ok: true; leads: number; withMessages: number } | { error: string }> {
  const custIds = await requireProjectLsaCustomerIds(projectId);
  const missing = missingLsaAdsEnvVars();
  if (missing.length) {
    return {
      error: `LSA API isn't configured in this environment — set these in Railway: ${missing.join(", ")}`,
    };
  }
  try {
    let leads = 0;
    let withMessages = 0;
    for (const id of custIds) {
      const s = await syncClientLeads(id, { suppressAlerts: true });
      leads += s.length;
      withMessages += s.filter((x) => x.conversationFetched).length;
    }
    revalidatePath(`/projects/${projectId}`);
    return { ok: true, leads, withMessages };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Reconcile failed" };
  }
}

/** Tools "Reconcile all active": live pull across every active LSA account. */
export async function reconcileAllActiveLsa(): Promise<
  | { ok: true; clients: number; leads: number; failed: number; savedRecordings: number }
  | { error: string }
> {
  await requireAdminOrManager();
  const missing = missingLsaAdsEnvVars();
  if (missing.length) {
    return {
      error: `LSA API isn't configured in this environment — set these in Railway: ${missing.join(", ")}`,
    };
  }
  const ids = [...(await listActiveLsaCustomerIds())];
  let leads = 0;
  let failed = 0;
  let clients = 0;
  let savedRecordings = 0;
  for (const id of ids) {
    try {
      const s = await syncClientLeads(id, {
        windowDays: RECONCILE_WINDOW_DAYS,
        suppressAlerts: true,
      });
      leads += s.length;
      clients += 1;
      // Save recordings per client (best-effort — a Drive miss won't fail the run).
      const { saved } = await archivePendingCallsForCustomer(id);
      savedRecordings += saved;
    } catch {
      failed += 1;
    }
  }
  revalidatePath(TOOLS_PATH);
  return { ok: true, clients, leads, failed, savedRecordings };
}

/* ---- Admin (Tools page) Auto-Rate (review-first) ---- */

export type AutoRateProposal = {
  leadId: string;
  googleLeadId: string;
  service: string | null;
  preview: string | null;
  proposal: "GOOD" | "BAD";
  reasonCategory: string;
  rationale: string;
  confidence: number;
  proposedAt: string | null;
};

export async function analyzeClientLsaLeads(
  lsaCustomerId: string
): Promise<{ ok: true; proposed: number } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  try {
    // Transcribe + summarize any pending call recordings first (gated by
    // rateCallAnalysis), so call leads have a transcript to rate.
    await processCallLeadsForCustomer(lsaCustomerId);
    const { proposed } = await analyzeLeadsForCustomer(lsaCustomerId);
    revalidatePath(TOOLS_PATH);
    return { ok: true, proposed };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Analysis failed" };
  }
}

export async function listClientLsaProposals(
  lsaCustomerId: string
): Promise<AutoRateProposal[]> {
  await requireActiveLsaClient(lsaCustomerId);
  const leads = await prisma.lsaLead.findMany({
    where: {
      lsaCustomerId,
      ratingProposal: { not: null },
      ratingDismissedAt: null,
      feedbackSubmitted: false,
    },
    orderBy: { ratingProposedAt: "desc" },
    take: 100,
    include: { messages: { orderBy: { sentAt: "desc" }, take: 1 } },
  });
  return leads.map((l) => ({
    leadId: l.id,
    googleLeadId: l.googleLeadId,
    service: humanizeService(l.serviceId),
    preview: l.messages[0]?.body ?? null,
    proposal: (l.ratingProposal as "GOOD" | "BAD") ?? "BAD",
    reasonCategory: l.ratingReasonCategory ?? "",
    rationale: l.ratingRationale ?? "",
    confidence: l.ratingConfidence ?? 0,
    proposedAt: l.ratingProposedAt?.toISOString() ?? null,
  }));
}

export async function submitClientLsaRating(
  lsaCustomerId: string,
  leadId: string
): Promise<{ ok: true } | { error: string }> {
  const lead = await loadClientOwnedLead(lsaCustomerId, leadId);
  if (lead.ratingProposal !== "GOOD" && lead.ratingProposal !== "BAD") {
    return { error: "No proposal to submit for this lead" };
  }
  const rating = lead.ratingProposal as "GOOD" | "BAD";
  try {
    await provideLeadFeedback(
      lead.lsaCustomerId,
      leadResourceName(lead.lsaCustomerId, lead.googleLeadId),
      rating,
      lead.ratingRationale ?? undefined
    );
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Feedback failed" };
  }
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { feedbackSubmitted: true, rating },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

/**
 * Manually transcribe one call recording on demand (the "Transcribe" button on a
 * call lead). Works regardless of the auto toggles. If call analysis is on, it
 * also summarizes the call right away.
 */
export async function transcribeClientLsaCall(
  lsaCustomerId: string,
  messageId: string
): Promise<{ ok: true } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  const msg = await prisma.lsaMessage.findUnique({
    where: { id: messageId },
    include: { lead: true },
  });
  if (!msg || msg.lead.lsaCustomerId !== lsaCustomerId || msg.source !== LsaMessageSource.CALL) {
    return { error: "Call not found for this account" };
  }
  if (!msg.callRecordingUrl) return { error: "This call has no recording" };
  try {
    const driveFolderId = await resolveLsaRecordingsFolder(lsaCustomerId);
    const transcript = await transcribeCallMessage(msg, { lsaCustomerId, driveFolderId });
    if (!transcript) return { error: "No transcript (empty or unreadable audio)" };
    const cfg = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
    if (cfg?.rateCallAnalysis) {
      const summary = await summarizeCall(transcript, cfg.businessInfo);
      if (summary) {
        await prisma.lsaLead.update({
          where: { id: msg.leadId },
          data: { callSummary: summary.summary, callCategory: summary.category },
        });
      }
    }
    revalidatePath(TOOLS_PATH);
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Transcription failed" };
  }
}

/**
 * Backfill: save one call's recording to the client's Drive without
 * re-transcribing. Powers the "Save recording" button on calls that were
 * transcribed before Drive archiving existed. New calls archive automatically
 * during transcription; this is only for the older ones.
 */
export async function archiveClientLsaCall(
  lsaCustomerId: string,
  messageId: string
): Promise<{ ok: true } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  const msg = await prisma.lsaMessage.findUnique({
    where: { id: messageId },
    include: { lead: true },
  });
  if (!msg || msg.lead.lsaCustomerId !== lsaCustomerId || msg.source !== LsaMessageSource.CALL) {
    return { error: "Call not found for this account" };
  }
  if (msg.callRecordingDriveFileId) {
    revalidatePath(TOOLS_PATH);
    return { ok: true };
  }
  if (!msg.callRecordingUrl) return { error: "This call has no recording" };
  const driveFolderId = await resolveLsaRecordingsFolder(lsaCustomerId);
  if (!driveFolderId) {
    return {
      error:
        "No Drive folder for this client — link the project's Google Drive folder first.",
    };
  }
  try {
    const fileId = await archiveCallMessage(msg, driveFolderId, lsaCustomerId);
    if (!fileId) return { error: "Could not save the recording to Drive." };
    revalidatePath(TOOLS_PATH);
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Saving the recording failed" };
  }
}

/**
 * Manually build + send the weekly WhatsApp report for one client now (the
 * "Send now" button). Works regardless of the weeklyReportEnabled toggle so an
 * operator can send/preview on demand. Returns a preview of the text and whether
 * it actually delivered (dev/no-group cases return the preview without sending).
 */
export async function sendClientLsaWeeklyReportNow(
  lsaCustomerId: string
): Promise<{ ok: true; sent: boolean; preview?: string; reason?: string } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  const res = await sendClientWeeklyReport(lsaCustomerId);
  if (!res.ok) return { error: res.reason ?? "Weekly report failed" };
  return { ok: true, sent: res.sent, preview: res.preview, reason: res.reason };
}

/**
 * Push a lead's Booked/Archive into the LSA provider dashboard (via the sidecar).
 * Review-first: only ever called from an operator click. Sets the internal status
 * too. Returns a friendly error string on any failure.
 */
export async function pushLeadStatusToGoogle(
  lsaCustomerId: string,
  leadId: string,
  action: PortalAction
): Promise<{ ok: true } | { error: string }> {
  await requireActiveLsaClient(lsaCustomerId);
  const res = await syncLeadStatus(lsaCustomerId, leadId, action);
  revalidatePath(TOOLS_PATH);
  if (!res.ok) return { error: `Google sync failed (${res.code}): ${res.error}` };
  return { ok: true };
}

export async function dismissClientLsaProposal(
  lsaCustomerId: string,
  leadId: string
): Promise<{ ok: true } | { error: string }> {
  await loadClientOwnedLead(lsaCustomerId, leadId);
  await prisma.lsaLead.update({
    where: { id: leadId },
    data: { ratingDismissedAt: new Date() },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

/**
 * Admin diagnostics for the LSA scheduler — answers, from the app, whether the
 * running prod process is configured, whether the cron scheduler booted, and
 * when each LSA job last fired. Read-only.
 */
export async function getLsaSchedulerDiagnostics(): Promise<{
  configured: boolean;
  missingEnvVars: string[];
  scheduler: { startedAt: string | null; jobs: Record<string, JobBeat> };
  now: string;
}> {
  await requireAdminOrManager();
  return {
    configured: missingLsaAdsEnvVars().length === 0,
    missingEnvVars: missingLsaAdsEnvVars(),
    scheduler: getSchedulerHeartbeat(),
    now: new Date().toISOString(),
  };
}

/**
 * Run the real auto-fetch cron ticks (sync + reply) once, on demand, so an admin
 * can test the automatic-ingestion path without waiting for the timer and
 * WITHOUT using Reconcile (a different code path). Returns per-tick counts, or a
 * clear error when the env isn't configured.
 */
export async function runLsaAutoFetchNow(): Promise<
  | { ok: true; sync: { synced: number; failed: number }; reply: { ran: number; failed: number } }
  | { error: string }
> {
  await requireAdminOrManager();
  const missing = missingLsaAdsEnvVars();
  if (missing.length) {
    return {
      error: `LSA API isn't configured in this environment — set these in Railway: ${missing.join(", ")}`,
    };
  }
  try {
    const sync = await tickLsaSync();
    const reply = await tickLsaReply();
    revalidatePath(TOOLS_PATH);
    return { ok: true, sync, reply };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Auto-fetch failed" };
  }
}
