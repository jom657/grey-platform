"use server";

// Agency portal actions for the Local Services Ads tool page (/portal/tools/lsa) and its leads inbox.
// LSA models are platform-only (keyed by the Ads customer id), so tenantDb can't reach them. Every
// action proves the id first with ownedLsaCustomer (an ACTIVE client of the session's agency, with
// tool:lsa), then reads or writes only rows of that id. Reads use portalAuth() (a team MEMBER may
// read). Every write runs, in order:
//   1. requirePortalWrite()
//   2. ownership (ownedLsaCustomer; the lead helpers also check the lead is under that id):
//      another agency's id and a missing id are both "Not found"
//   3. the feature (tool:lsa; Run now also needs portalMayRunNow and the 24 h agency limit)
//   4. the shared LSA helper (src/lib/lsa/*).
// Agency users never see raw provider errors; team viewers do.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { portalAuth, type PortalContext } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agencyFeatures, portalMayRunNow } from "@/lib/agencies/features";
import { RUN_NOW_REFUSED } from "@/lib/agencies/constants";
import { lsaClientRowFor, lsaDigits, ownedLsaCustomer } from "@/lib/lsa/clients";
import { LSA_AGENCY_FIELDS, lsaConfigPatchSchema, saveLsaConfig } from "@/lib/lsa/config-write";
import {
  dismissLsaProposalWith,
  sendLsaReplyWith,
  setLsaLeadStatusWith,
  submitLsaFeedbackWith,
  submitLsaProposalWith,
} from "@/lib/lsa/lead-actions";
import { humanizeService } from "@/lib/lsa/format";
import { syncClientLeads } from "@/lib/lsa/sync";
import { analyzeLeadsForCustomer } from "@/lib/lsa/auto-rate-run";
import { takeAgencyRunNow } from "@/lib/tool-pages/run-now";
import { loadLsaPage, type LsaPageData } from "@/lib/tool-pages/lsa";
import { portalErrorText, type ToolTab } from "@/lib/tool-pages/types";
import type { LsaAutomationConfig } from "@prisma/client";
import type { LsaLeadDetail, LsaLeadListItem, LsaThreadMessage } from "@/actions/lsa-automation";

type Result = { ok: true } | { ok: false; error: string };
type WriteCheck = Awaited<ReturnType<typeof requirePortalWrite>>;
type Writer = Extract<WriteCheck, { ok: true }>["me"];

const PATH = "/portal/tools/lsa";
const NOT_FOUND = "Not found";
const FEATURE_OFF = "Local Services Ads isn't turned on for your agency.";
const NOT_SET_UP = "Local Services Ads isn't set up for this client yet.";
/**
 * A new account's first reply until the agency writes its own. No placeholders: when the sidecar
 * is down the reply drafter sends the template as it is (src/lib/lsa/reply-drafter.ts).
 */
const STARTER_TEMPLATE = "Hi, thanks for reaching out. We got your message and will get back to you shortly.";
/** Helper texts an agency user may see as they are. Anything else is a provider or internal error. */
const PLAIN = new Set([NOT_FOUND, "Already handled", "Message is empty", "No proposal to submit for this lead"]);
const TABS: readonly ToolTab[] = ["review", "clients", "history"];

async function hasLsa(agencyId: string): Promise<boolean> {
  return (await agencyFeatures(agencyId)).includes("tool:lsa");
}

/** What the viewer is shown for a helper's error: the team gets it raw, agency users a plain text. */
function shown(me: PortalContext, error: string): string {
  if (me.viewer === "team" || PLAIN.has(error)) return error;
  return portalErrorText("other");
}

function revalidate() {
  try {
    revalidatePath(PATH, "layout");
  } catch {
    // Outside a request scope.
  }
}

const idString = z.string().min(1).max(200);
/** The stored form of an LSA id (ClientDataSourceId keeps the digits). */
const canonical = (lsaCustomerId: string) => lsaDigits(lsaCustomerId);

/** The id's owner when it is one of this agency's ACTIVE clients' ids and tool:lsa is on. */
async function owned(agencyId: string, lsaCustomerId: string) {
  if (!idString.safeParse(lsaCustomerId).success || !lsaDigits(lsaCustomerId)) return null;
  return ownedLsaCustomer(agencyId, lsaCustomerId);
}

/**
 * Steps 2–3 of the guard order. `w` is the result of requirePortalWrite() (step 1), called first in
 * every exported write. ownedLsaCustomer also refuses a feature-off agency; the agency is then told
 * the tool is off (that says nothing about another agency's ids).
 */
async function gate(
  w: WriteCheck,
  lsaCustomerId: string,
): Promise<{ ok: true; me: Writer; id: string; clientAccountId: string } | { ok: false; error: string }> {
  if (!w.ok) return w;
  const mine = await owned(w.me.agencyId, lsaCustomerId);
  const featureOn = await hasLsa(w.me.agencyId);
  if (!mine) return { ok: false, error: featureOn ? NOT_FOUND : FEATURE_OFF };
  if (!featureOn) return { ok: false, error: FEATURE_OFF };
  return { ok: true, me: w.me, id: canonical(lsaCustomerId), clientAccountId: mine.clientAccountId };
}

/** The reader's session and the id when the agency owns it (null otherwise). */
async function readable(
  me: PortalContext | null,
  lsaCustomerId: string,
): Promise<{ me: PortalContext; id: string; businessName: string } | null> {
  if (!me) throw new Error("Please sign in again.");
  const mine = await owned(me.agencyId, lsaCustomerId);
  if (!mine || !(await hasLsa(me.agencyId))) return null;
  return { me, id: canonical(lsaCustomerId), businessName: mine.businessName };
}

/** A lead of this id, compared as digits (older rows may hold dashes). */
async function leadOf(id: string, leadId: string) {
  if (!idString.safeParse(leadId).success) return null;
  const lead = await prisma.lsaLead.findUnique({ where: { id: leadId } });
  return lead && lsaDigits(lead.lsaCustomerId) === id ? lead : null;
}

type ThreadRow = {
  id: string;
  direction: LsaThreadMessage["direction"];
  source: LsaThreadMessage["source"];
  body: string;
  sentAt: Date;
  callDurationMillis?: number | null;
  callRecordingDriveFileId?: string | null;
  callRecordingUrl?: string | null;
};

/**
 * Recordings play, transcribe and archive through team-only routes and actions, so only the team host
 * (`viewer === "team" && canWrite`) gets the flags; agency users and a read-only MEMBER get false. The
 * Drive file id and the Google URL never leave the server.
 */
function threadMessages(messages: ThreadRow[], me: PortalContext): LsaThreadMessage[] {
  const teamHost = me.viewer === "team" && me.canWrite;
  return messages.map((m) => ({
    id: m.id,
    direction: m.direction,
    source: m.source,
    body: m.body,
    sentAt: new Date(m.sentAt).toISOString(),
    callDurationMillis: m.callDurationMillis ?? null,
    hasRecording: teamHost && !!m.callRecordingDriveFileId,
    hasRecordingUrl: teamHost && !!m.callRecordingUrl,
  }));
}

/* ---------------------------------------------------------------- reads */

export type PortalLsaPage =
  | { featureOn: false }
  | {
      featureOn: true;
      tab: ToolTab;
      canRunNow: boolean;
      canWrite: boolean;
      /** "team" for a team ADMIN / MANAGER (team-only settings show), else "portal". */
      host: "team" | "portal";
      data: LsaPageData;
    };

/** The page's data for the session's agency. With no `?tab=`, To review when it has items, else Clients. */
export async function getPortalLsaPage(rawTab?: string, rawPage?: string): Promise<PortalLsaPage> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  if (!(await hasLsa(me.agencyId))) return { featureOn: false };
  const page = Number.parseInt(rawPage ?? "", 10) || 1;
  const opts = { rawErrors: me.viewer === "team" };
  const asked = TABS.find((t) => t === rawTab);
  let tab: ToolTab = asked ?? "review";
  let data = await loadLsaPage(me.agencyId, tab, page, opts);
  if (!asked && data.counts.review === 0) {
    tab = "clients";
    data = await loadLsaPage(me.agencyId, tab, page, opts);
  }
  return {
    featureOn: true,
    tab,
    canRunNow: me.canWrite && (await portalMayRunNow(me, "lsa")),
    canWrite: me.canWrite,
    host: me.viewer === "team" && me.canWrite ? "team" : "portal",
    data,
  };
}

/** The account's name for the leads pages, null when it isn't the agency's. */
export async function getPortalLsaAccount(lsaCustomerId: string): Promise<{ lsaCustomerId: string; businessName: string } | null> {
  const r = await readable(await portalAuth(), lsaCustomerId);
  return r ? { lsaCustomerId: r.id, businessName: r.businessName } : null;
}

/** One account's settings, null when it isn't the agency's or has none yet. */
export async function getPortalLsaSettings(lsaCustomerId: string): Promise<LsaAutomationConfig | null> {
  const r = await readable(await portalAuth(), lsaCustomerId);
  if (!r) return null;
  const config = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId: r.id } });
  if (!config || r.me.viewer === "team") return config;
  // Agency users never see the team-only switches (cost or Google; LSA_TEAM_FIELDS) or the platform's
  // Discord alerts (R9): they read as off, and the portal save strips them.
  return { ...config, portalSyncEnabled: false, callTranscription: false, rateMessageAnalysis: false, rateCallAnalysis: false, alertsEnabled: false };
}

/** The account's leads, newest first (empty when it isn't the agency's). */
export async function listPortalLsaLeads(lsaCustomerId: string): Promise<LsaLeadListItem[]> {
  const r = await readable(await portalAuth(), lsaCustomerId);
  if (!r) return [];
  const leads = await prisma.lsaLead.findMany({ where: { lsaCustomerId: r.id }, orderBy: { lastMessageAt: "desc" }, take: 200 });
  const latest = leads.length
    ? await prisma.lsaMessage.findMany({
        where: { leadId: { in: leads.map((l) => l.id) } },
        orderBy: { sentAt: "desc" },
        select: { leadId: true, body: true },
      })
    : [];
  const previewOf = new Map<string, string>();
  for (const m of latest) if (!previewOf.has(m.leadId)) previewOf.set(m.leadId, m.body);
  return leads.map((l) => ({
    id: l.id,
    googleLeadId: l.googleLeadId,
    contactName: l.contactName ?? null,
    phone: l.phone ?? null,
    status: l.status,
    lastMessageAt: l.lastMessageAt?.toISOString() ?? null,
    feedbackSubmitted: l.feedbackSubmitted,
    serviceId: l.serviceId ?? null,
    preview: previewOf.get(l.id) ?? null,
    rating: l.rating ?? null,
    reasonCategory: l.ratingReasonCategory ?? null,
    ratingProposal: (l.ratingProposal as "GOOD" | "BAD" | null) ?? null,
    leadType: l.leadType,
    leadCharged: l.leadCharged ?? null,
    creditState: l.creditState ?? null,
  }));
}

/** One lead's conversation, null when the lead isn't under this agency's id. */
export async function getPortalLsaLeadThread(
  lsaCustomerId: string,
  leadId: string,
): Promise<{ lead: LsaLeadListItem; messages: LsaThreadMessage[] } | null> {
  const r = await readable(await portalAuth(), lsaCustomerId);
  if (!r) return null;
  const lead = await leadOf(r.id, leadId);
  if (!lead) return null;
  const messages = await prisma.lsaMessage.findMany({ where: { leadId: lead.id }, orderBy: { sentAt: "asc" } });
  return {
    lead: {
      id: lead.id,
      googleLeadId: lead.googleLeadId,
      contactName: lead.contactName ?? null,
      phone: lead.phone ?? null,
      status: lead.status,
      lastMessageAt: lead.lastMessageAt?.toISOString() ?? null,
      feedbackSubmitted: lead.feedbackSubmitted,
      serviceId: lead.serviceId ?? null,
    },
    messages: threadMessages(messages, r.me),
  };
}

/**
 * One lead in full, null when it isn't under this agency's id. The Google sync pilot (and its raw
 * error) is team-only, so agency users get it switched off.
 */
export async function getPortalLsaLead(lsaCustomerId: string, leadId: string): Promise<LsaLeadDetail | null> {
  const r = await readable(await portalAuth(), lsaCustomerId);
  if (!r) return null;
  const lead = await leadOf(r.id, leadId);
  if (!lead) return null;
  const team = r.me.viewer === "team";
  const [messages, cfg] = await Promise.all([
    prisma.lsaMessage.findMany({ where: { leadId: lead.id }, orderBy: { sentAt: "asc" } }),
    prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId: r.id }, select: { portalSyncEnabled: true } }),
  ]);
  return {
    id: lead.id,
    googleLeadId: lead.googleLeadId,
    leadType: lead.leadType,
    service: humanizeService(lead.serviceId),
    category: humanizeService(lead.categoryId),
    contactName: lead.contactName ?? null,
    phone: lead.phone ?? null,
    leadCharged: lead.leadCharged ?? null,
    creditState: lead.creditState ?? null,
    googleStatus: lead.googleStatus ?? null,
    note: lead.note ?? null,
    callSummary: lead.callSummary ?? null,
    callCategory: lead.callCategory ?? null,
    googleStatusSyncState: team ? lead.googleStatusSyncState : "NONE",
    googleStatusSyncAction: team ? (lead.googleStatusSyncAction ?? null) : null,
    googleStatusSyncError: team ? (lead.googleStatusSyncError ?? null) : null,
    portalSyncEnabled: team ? (cfg?.portalSyncEnabled ?? false) : false,
    status: lead.status,
    leadCreatedAt: lead.leadCreatedAt?.toISOString() ?? null,
    lastMessageAt: lead.lastMessageAt?.toISOString() ?? null,
    feedbackSubmitted: lead.feedbackSubmitted,
    rating: lead.rating ?? null,
    ratingProposal: (lead.ratingProposal as "GOOD" | "BAD" | null) ?? null,
    reasonCategory: lead.ratingReasonCategory ?? null,
    rationale: lead.ratingRationale ?? null,
    confidence: lead.ratingConfidence ?? null,
    messages: threadMessages(messages, r.me),
  };
}

/* ---------------------------------------------------------------- leads */

/** Clear the account's unread badge (stamps every lead as read now). */
export async function markPortalLsaRead(lsaCustomerId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), lsaCustomerId);
  if (!g.ok) return g;
  await prisma.lsaLead.updateMany({ where: { lsaCustomerId: g.id }, data: { lastReadAt: new Date() } });
  revalidate();
  return { ok: true };
}

export async function sendPortalLsaReply(lsaCustomerId: string, leadId: string, text: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), lsaCustomerId);
  if (!g.ok) return g;
  const body = typeof text === "string" ? text.trim() : "";
  if (!body) return { ok: false, error: "Write a reply first." };
  if (body.length > 2000) return { ok: false, error: "Replies can be up to 2,000 characters." };
  const res = await sendLsaReplyWith(g.id, leadId, body, g.me.userId);
  if ("error" in res) return { ok: false, error: shown(g.me, res.error) };
  revalidate();
  return { ok: true };
}

const leadStatus = z.enum(["BOOKED", "ARCHIVED", "NEW"]);

export async function setPortalLsaLeadStatus(lsaCustomerId: string, leadId: string, status: "BOOKED" | "ARCHIVED" | "NEW"): Promise<Result> {
  const g = await gate(await requirePortalWrite(), lsaCustomerId);
  if (!g.ok) return g;
  const parsed = leadStatus.safeParse(status);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  const res = await setLsaLeadStatusWith(g.id, leadId, parsed.data);
  if ("error" in res) return { ok: false, error: shown(g.me, res.error) };
  revalidate();
  return { ok: true };
}

/** Send the AI's proposed rating to Google. A second submit is "Already handled". */
export async function submitPortalLsaProposal(lsaCustomerId: string, leadId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), lsaCustomerId);
  if (!g.ok) return g;
  const res = await submitLsaProposalWith(g.id, leadId);
  if ("error" in res) return { ok: false, error: shown(g.me, res.error) };
  revalidate();
  return { ok: true };
}

export async function dismissPortalLsaProposal(lsaCustomerId: string, leadId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), lsaCustomerId);
  if (!g.ok) return g;
  const res = await dismissLsaProposalWith(g.id, leadId);
  if ("error" in res) return { ok: false, error: shown(g.me, res.error) };
  revalidate();
  return { ok: true };
}

const feedbackSchema = z.object({ rating: z.enum(["GOOD", "BAD"]), reason: z.string().trim().max(500).optional() });

/** Rate a lead by hand. Google takes one rating per lead; a second is "Already handled". */
export async function submitPortalLsaFeedback(
  lsaCustomerId: string,
  leadId: string,
  rating: "GOOD" | "BAD",
  reason?: string,
): Promise<Result> {
  const g = await gate(await requirePortalWrite(), lsaCustomerId);
  if (!g.ok) return g;
  const parsed = feedbackSchema.safeParse({ rating, reason });
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  const res = await submitLsaFeedbackWith(g.id, leadId, parsed.data.rating, parsed.data.reason || undefined);
  if ("error" in res) return { ok: false, error: shown(g.me, res.error) };
  revalidate();
  return { ok: true };
}

/* ---------------------------------------------------------------- settings */

/**
 * Agency fields the portal still doesn't take: `alertsEnabled` sends team alerts to the platform's
 * Discord, which agencies never see (as for Business Profile, ruling R8). Team-only fields
 * (LSA_TEAM_FIELDS minus LSA_AGENCY_FIELDS) aren't in the schema either, so both are stripped.
 */
const PORTAL_EXCLUDED: readonly string[] = ["alertsEnabled"];
const PORTAL_FIELDS = LSA_AGENCY_FIELDS.filter((k) => !PORTAL_EXCLUDED.includes(k));
const portalSettingsSchema = lsaConfigPatchSchema
  .pick(Object.fromEntries(PORTAL_FIELDS.map((k) => [k, true])) as { [K in (typeof PORTAL_FIELDS)[number]]: true })
  .strip();

export type PortalLsaSettingsPatch = z.input<typeof portalSettingsSchema>;

/** Save the agency fields of one account's settings. Team-only fields are dropped and keep their values. */
export async function savePortalLsaSettings(lsaCustomerId: string, patch: PortalLsaSettingsPatch): Promise<Result> {
  const g = await gate(await requirePortalWrite(), lsaCustomerId);
  if (!g.ok) return g;
  const parsed = portalSettingsSchema.safeParse(patch ?? {});
  // Our own validation texts (template required, timezone, follow-ups), safe to show.
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Some settings aren't valid. Check them and try again." };
  const res = await saveLsaConfig(g.id, parsed.data, PORTAL_FIELDS);
  if ("error" in res) return { ok: false, error: res.error };
  revalidate();
  return { ok: true };
}

/**
 * Add these accounts to the tool: each gets settings, switched off, with a starter reply the agency
 * finishes in settings. An account that already has settings is left alone. All or nothing.
 */
export async function addPortalLsaClients(lsaCustomerIds: string[]): Promise<Result> {
  const w = await requirePortalWrite();
  if (!w.ok) return w;
  const parsed = z.array(idString).max(500).safeParse(lsaCustomerIds);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  const ids = [...new Set(parsed.data.map(canonical))];
  if (ids.length === 0) return { ok: false, error: "Pick at least one account." };
  for (const id of ids) {
    const g = await gate(w, id);
    if (!g.ok) return g;
  }
  const existing = new Set(
    (await prisma.lsaAutomationConfig.findMany({ where: { lsaCustomerId: { in: ids } }, select: { lsaCustomerId: true } })).map(
      (c) => c.lsaCustomerId,
    ),
  );
  for (const id of ids.filter((i) => !existing.has(i))) {
    const res = await saveLsaConfig(id, { enabled: false, initialTemplate: STARTER_TEMPLATE }, PORTAL_FIELDS);
    if ("error" in res) return { ok: false, error: shown(w.me, res.error) };
  }
  revalidate();
  return { ok: true };
}

/* ---------------------------------------------------------------- run now */

/** Run now: pull the account's new leads from Google, then propose ratings for them. */
export async function runPortalLsaNow(lsaCustomerId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), lsaCustomerId);
  if (!g.ok) return g;
  if (!(await portalMayRunNow(g.me, "lsa"))) return { ok: false, error: RUN_NOW_REFUSED };
  if (!(await lsaClientRowFor(g.id))?.ready) return { ok: false, error: NOT_SET_UP };
  // One run per client per 24 h: a client's ids share it.
  const limited = await takeAgencyRunNow(g.me, tenantDb(g.me.agencyId), g.clientAccountId, "lsa");
  if (limited) return { ok: false, error: limited };
  try {
    // Like the team's manual pulls: no real-time alerts for what a manual pull finds.
    await syncClientLeads(g.id, { suppressAlerts: true });
    await analyzeLeadsForCustomer(g.id);
  } catch (e) {
    return { ok: false, error: shown(g.me, e instanceof Error ? e.message : "Sync failed") };
  }
  revalidate();
  return { ok: true };
}
