"use server";

import { lsaClientRowFor, lsaClientRows } from "@/lib/lsa/clients";
import { getAgencyScope } from "@/lib/agencies/scope";
import { clientExternalIds } from "@/lib/platform/data-source-ids";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { submitRatingOnce, type SubmitRatingResult } from "@/lib/lsa/submit-rating";
import {
  listActiveLsaCustomerIds,
  listLinkedLsaCustomerIds,
  syncClientLeads,
  RECONCILE_WINDOW_DAYS,
} from "@/lib/lsa/sync";
import { missingLsaAdsEnvVars } from "@/lib/lsa/oauth";
import { tickLsaSync, tickLsaReply } from "@/lib/lsa/scheduler";
import { getSchedulerHeartbeat, type JobBeat } from "@/lib/scheduler-heartbeat";
import { lsaConfigSchema, saveLsaConfig, LSA_TEAM_FIELDS } from "@/lib/lsa/config-write";
import {
  setLsaLeadStatusWith,
  sendLsaReplyWith,
  dismissLsaProposalWith,
  submitLsaProposalWith,
} from "@/lib/lsa/lead-actions";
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
import { LsaLeadStatus, LsaMessageDirection, LsaMessageSource } from "@prisma/client";
import type { LsaAutomationConfig } from "@prisma/client";

const TOOLS_PATH = "/tools/lsa";

export type LsaAccountView = {
  lsaCustomerId: string;
  businessName: string;
  clientAccountId: string;
  projectId: string | null;
  projectName: string | null;
  enabled: boolean;
  hasConfig: boolean;
  unreadCount: number;
  /** The client isn't ACTIVE. Shown read-only in the
   *  Inactive tab — sync, replies and every per-client action skip these. */
  inactive: boolean;
};

export async function listLsaAccounts(): Promise<LsaAccountView[]> {
  await requireAdminOrManager();
  // Every agency's LSA accounts (Magnet included) come from ClientDataSourceId.
  // Rows that aren't ready still show so the team can see them, but nothing runs.
  const agencyScope = await getAgencyScope();
  const clients = (await lsaClientRows())
    .filter((r) => r.hasFeature && (!agencyScope || r.agencyId === agencyScope))
    // Active clients first, so an id shared across rows is listed as active.
    .sort((x, y) => Number(y.active) - Number(x.active));
  const configs = await prisma.lsaAutomationConfig.findMany();
  const configByCust = new Map(configs.map((c) => [c.lsaCustomerId, c]));

  // Unread = conversations with a consumer message newer than the last time
  // the client's inbox was opened (lastInboundAt > lastReadAt).
  const allCustIds = [...new Set(clients.map((c) => c.lsaCustomerId))];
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
  // account (LsaAutomationConfig.lsaCustomerId is unique).
  const rows: LsaAccountView[] = [];
  const seen = new Set<string>();
  for (const c of clients) {
    if (seen.has(c.lsaCustomerId)) continue;
    seen.add(c.lsaCustomerId);
    const cfg = configByCust.get(c.lsaCustomerId);
    rows.push({
      lsaCustomerId: c.lsaCustomerId,
      businessName: c.businessName,
      clientAccountId: c.clientAccountId,
      projectId: c.projectId,
      projectName: c.projectName,
      enabled: cfg?.enabled ?? false,
      hasConfig: !!cfg,
      unreadCount: unreadByCust.get(c.lsaCustomerId) ?? 0,
      inactive: !c.active,
    });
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
  const row = await lsaClientRowFor(lsaCustomerId);
  if (!row) return fallback;
  return { lsaCustomerId, businessName: row.businessName || fallback.businessName, projectId: row.projectId };
}

export async function getLsaConfig(lsaCustomerId: string): Promise<LsaAutomationConfig | null> {
  await requireActiveLsaClient(lsaCustomerId);
  return prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
}

export type LsaConfigInput = z.infer<typeof lsaConfigSchema>;

const LSA_TOOL_OFF = "LSA isn't turned on for this client's agency.";

async function lsaToolIsOff(lsaCustomerId: string): Promise<boolean> {
  const row = await lsaClientRowFor(lsaCustomerId);
  return !!row && !row.hasFeature;
}

export async function upsertLsaConfig(input: LsaConfigInput): Promise<{ ok: true } | { error: string }> {
  await requireActiveLsaClient(input.lsaCustomerId);
  const parsed = lsaConfigSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const { lsaCustomerId, ...patch } = parsed.data;
  // Merges: a switch the form leaves out keeps its stored value.
  const res = await saveLsaConfig(lsaCustomerId, patch, LSA_TEAM_FIELDS);
  if ("error" in res) return res;
  revalidatePath(TOOLS_PATH);
  return res;
}

export async function toggleLsaAutomation(
  lsaCustomerId: string,
  enabled: boolean
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const existing = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!existing) return { error: "Configure the account before enabling it." };
  if (enabled && (await lsaToolIsOff(lsaCustomerId))) return { error: LSA_TOOL_OFF };
  const res = await saveLsaConfig(lsaCustomerId, { enabled }, LSA_TEAM_FIELDS);
  if ("error" in res) return res;
  revalidatePath(TOOLS_PATH);
  return res;
}

// ---------------------------------------------------------------------------
// Project-scoped inbox + lead-action server actions
// ---------------------------------------------------------------------------

// Re-derives the project's LSA customer id(s) server-side (never trust the
// client). Membership check mirrors requireProjectLocationId in
// src/actions/crm.ts — deliberately NOT requireProjectMembership from
// @/lib/agents/auth, which requires an AI-Agents ClientProjectLink that has
// nothing to do with LSA linkage (the client's LSA ids) and would wrongly
// block LSA-only projects with no AI client configured.
async function requireProjectLsaCustomerIds(projectId: string): Promise<string[]> {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      clientAccountId: true,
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

  // The project's client's LSA ids (ClientDataSourceId), for every agency.
  const ids = project.clientAccountId ? await clientExternalIds(project.clientAccountId, "GOOGLE_ADS") : [];
  if (ids.length === 0) throw new Error("This project has no linked LSA account.");
  return ids;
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
  const session = await auth();
  const res = await sendLsaReplyWith(lead.lsaCustomerId, leadId, body, session?.user?.id ?? "");
  if ("ok" in res) revalidatePath(`/projects/${projectId}`);
  return res;
}

export async function markLsaLead(
  projectId: string,
  leadId: string,
  status: "BOOKED" | "ARCHIVED" | "NEW"
): Promise<{ ok: true } | { error: string }> {
  const lead = await loadOwnedLead(projectId, leadId);
  const res = await setLsaLeadStatusWith(lead.lsaCustomerId, leadId, status);
  if ("ok" in res) revalidatePath(`/projects/${projectId}`);
  return res;
}

export async function submitLsaLeadFeedback(
  projectId: string,
  leadId: string,
  rating: "GOOD" | "BAD",
  reason?: string
): Promise<SubmitRatingResult> {
  const lead = await loadOwnedLead(projectId, leadId);
  const res = await submitRatingOnce(lead, rating, reason);
  if ("ok" in res) revalidatePath(`/projects/${projectId}`);
  return res;
}

/* ---- Admin (Tools page) client-scoped, read-only lead viewer ---- */

// Re-derives eligibility server-side: admin/manager AND the LSA account is on a
// client whose agency has tool:lsa. Inactive clients are allowed here: the LSA
// Automation page can still manage (and turn on) their auto-reply.
async function requireActiveLsaClient(lsaCustomerId: string): Promise<{ userId: string }> {
  const { userId } = await requireAdminOrManager();
  const linked = await listLinkedLsaCustomerIds();
  if (!linked.has(lsaCustomerId)) {
    throw new Error("This LSA account is not linked to a client.");
  }
  return { userId };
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
  const { userId } = await requireActiveLsaClient(lsaCustomerId);
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  if (!lead || lead.lsaCustomerId !== lsaCustomerId) {
    throw new Error("Lead not found for this account");
  }
  return Object.assign(lead, { userId });
}

export async function sendClientLsaReply(
  lsaCustomerId: string,
  leadId: string,
  text: string
): Promise<{ ok: true } | { error: string }> {
  const body = text.trim();
  if (!body) return { error: "Message is empty" };
  const { userId } = await loadClientOwnedLead(lsaCustomerId, leadId);
  const res = await sendLsaReplyWith(lsaCustomerId, leadId, body, userId);
  if ("ok" in res) revalidatePath(TOOLS_PATH);
  return res;
}

export async function markClientLsaLead(
  lsaCustomerId: string,
  leadId: string,
  status: "BOOKED" | "ARCHIVED" | "NEW"
): Promise<{ ok: true } | { error: string }> {
  await loadClientOwnedLead(lsaCustomerId, leadId);
  const res = await setLsaLeadStatusWith(lsaCustomerId, leadId, status);
  if ("ok" in res) revalidatePath(TOOLS_PATH);
  return res;
}

export async function submitClientLsaFeedback(
  lsaCustomerId: string,
  leadId: string,
  rating: "GOOD" | "BAD",
  reason?: string
): Promise<SubmitRatingResult> {
  const lead = await loadClientOwnedLead(lsaCustomerId, leadId);
  const res = await submitRatingOnce(lead, rating, reason);
  if ("ok" in res) revalidatePath(TOOLS_PATH);
  return res;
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
): Promise<SubmitRatingResult> {
  await loadClientOwnedLead(lsaCustomerId, leadId);
  const res = await submitLsaProposalWith(lsaCustomerId, leadId);
  if ("ok" in res) {
    revalidatePath(TOOLS_PATH);
    return { ok: true, alreadySubmitted: false };
  }
  // Same answer as before for a second click: already sent, nothing to do.
  if (res.error === "Already handled") return { ok: true, alreadySubmitted: true };
  return res;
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
  const res = await dismissLsaProposalWith(lsaCustomerId, leadId);
  // A second click is not an error for the team page.
  if ("ok" in res || res.error === "Already handled") {
    revalidatePath(TOOLS_PATH);
    return { ok: true };
  }
  return res;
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
