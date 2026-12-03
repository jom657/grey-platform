import { tenantDb } from "@/lib/tenant/db";
import { getAgencyFeatures, lsaEnabledFor } from "@/lib/platform/agency-info";

// Read-only automation settings for one of the agency's clients (spec §6.6:
// agencies "check" them; editing is a later decision). Only automations in
// the agency's package are shown, and every query names safe fields: no
// WordPress logins, passwords, signatures, prompts or Drive folders.

export type AutomationState = "on" | "off" | "not_set_up";

export interface PortalAutomationRow {
  key: string;
  label: string;
  state: AutomationState;
  details: string[];
}

const REPLY_MODE: Record<string, string> = {
  MANUAL: "Replies are written by the team",
  AUTO_DRAFT: "Replies are drafted for approval",
  AUTO_POST: "Replies are posted automatically",
};
const CADENCE: Record<string, string> = {
  WEEKLY: "Weekly",
  TWICE_WEEKLY: "Twice a week",
  BIWEEKLY: "Every two weeks",
  MONTHLY: "Monthly",
  DAILY: "Daily",
};

function cadence(v: string | null | undefined): string {
  return v ? (CADENCE[v] ?? v.toLowerCase().replace(/_/g, " ")) : "";
}

function onOff(v: boolean | null | undefined): AutomationState {
  return v === null || v === undefined ? "not_set_up" : v ? "on" : "off";
}

/** The client's automations, or null for another agency's client. */
export async function getPortalAutomations(agencyId: string, clientId: string): Promise<PortalAutomationRow[] | null> {
  const db = tenantDb(agencyId);
  const client = await db.clientAccount.findFirst({
    where: { id: clientId },
    select: { id: true, lsaCustomerId: true, callrailLeadsEnabledAt: true },
  });
  if (!client) return null;

  const features = await getAgencyFeatures(agencyId);
  const has = (f: string) => features.includes("*") || features.includes(f);
  const where = { clientAccountId: client.id };
  const rows: PortalAutomationRow[] = [];

  if (has("tool:gbp")) {
    const g = await db.gbpAutomationConfig.findFirst({
      where,
      select: { enabled: true, monitorEnabled: true, replyMode: true, autoPostMinStars: true, postsEnabled: true, postAutoPublish: true, postCadence: true },
    });
    rows.push({
      key: "gbp-reviews",
      label: "Google review replies",
      state: g ? onOff(g.enabled) : "not_set_up",
      details: g
        ? [REPLY_MODE[String(g.replyMode)] ?? "", String(g.replyMode) === "AUTO_POST" ? `Auto-posted for ${g.autoPostMinStars}+ star reviews` : "", g.monitorEnabled ? "New reviews are monitored" : ""].filter(Boolean)
        : [],
    });
    rows.push({
      key: "gbp-posts",
      label: "Google Business Profile posts",
      state: g ? onOff(g.postsEnabled) : "not_set_up",
      details: g && g.postsEnabled ? [cadence(g.postCadence), g.postAutoPublish ? "Published automatically" : "Approved before publishing"].filter(Boolean) : [],
    });
  }

  if (has("tool:lsa")) {
    const enabled = await lsaEnabledFor(client.lsaCustomerId);
    rows.push({ key: "lsa", label: "Local Services Ads lead replies", state: onOff(enabled), details: [] });
  }

  if (has("tool:content")) {
    const b = await db.blogAutomationConfig.findFirst({ where, select: { cadence: true, autoPublish: true, approveTopicsFirst: true } });
    rows.push({
      key: "blog",
      label: "Blog posts",
      state: b ? "on" : "not_set_up",
      details: b ? [cadence(String(b.cadence)), b.approveTopicsFirst ? "Topics approved first" : "", b.autoPublish ? "Published automatically" : "Approved before publishing"].filter(Boolean) : [],
    });
  }

  if (has("tool:photos")) {
    const p = await db.photoAutomationConfig.findFirst({ where, select: { autoPublish: true, maxPerRun: true } });
    rows.push({
      key: "photos",
      label: "Photo optimization",
      state: p ? "on" : "not_set_up",
      details: p ? [`Up to ${p.maxPerRun} photos per run`, p.autoPublish ? "Published automatically" : "Approved before publishing"] : [],
    });
  }

  if (has("tool:seo-fixes")) {
    const s = await db.seoFixConfig.findFirst({ where, select: { enabled: true, cap: true, lastScanAt: true } });
    rows.push({
      key: "seo-fixes",
      label: "SEO fixes",
      state: s ? onOff(s.enabled) : "not_set_up",
      details: s ? [`Up to ${s.cap} fixes per scan`, s.lastScanAt ? `Last scan ${s.lastScanAt.toISOString().slice(0, 10)}` : "Not scanned yet"] : [],
    });
  }

  const custom = await db.automationClient.findMany({
    where,
    select: { enabled: true, automation: { select: { key: true, name: true } } },
  });
  for (const c of custom) {
    if (!has(`automation:${c.automation.key}`)) continue;
    rows.push({ key: `automation:${c.automation.key}`, label: c.automation.name, state: c.enabled ? "on" : "off", details: [] });
  }

  if (client.callrailLeadsEnabledAt) {
    rows.push({ key: "callrail", label: "Call lead alerts", state: "on", details: [] });
  }

  return rows;
}
