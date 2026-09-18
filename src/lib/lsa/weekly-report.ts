import prisma from "@/lib/prisma";
import { sendSystemMessageToProject } from "@/lib/whatsapp/agent-send";
import { resolveProjectForLsaCustomer } from "./notify-resolve";

const WEEK_MS = 7 * 86_400_000;

export type WeeklyStats = {
  total: number;
  priorTotal: number;
  calls: number;
  messages: number;
  charged: number;
  credited: number;
  newCount: number;
  responded: number;
  booked: number;
  // Call outcome categories (only counted for calls that were analyzed).
  won: number;
  lost: number;
  followup: number;
  spam: number;
  analyzedCalls: number;
};

type LeadRow = {
  leadType: string;
  leadCharged: boolean | null;
  creditState: string | null;
  status: string;
  callCategory: string | null;
  leadCreatedAt: Date | null;
};

/** Bucket the last 14 days of leads into this-week + prior-week counters. */
export function computeWeeklyStats(rows: LeadRow[], now: Date): WeeklyStats {
  const curStart = new Date(now.getTime() - WEEK_MS);
  const priorStart = new Date(now.getTime() - 2 * WEEK_MS);
  const s: WeeklyStats = {
    total: 0,
    priorTotal: 0,
    calls: 0,
    messages: 0,
    charged: 0,
    credited: 0,
    newCount: 0,
    responded: 0,
    booked: 0,
    won: 0,
    lost: 0,
    followup: 0,
    spam: 0,
    analyzedCalls: 0,
  };
  for (const r of rows) {
    const at = r.leadCreatedAt;
    if (!at) continue;
    if (at >= priorStart && at < curStart) {
      s.priorTotal += 1;
      continue;
    }
    if (at < curStart) continue; // older than the prior window
    // Current week.
    s.total += 1;
    if (r.leadType === "PHONE_CALL") s.calls += 1;
    else s.messages += 1;
    if (r.creditState === "CREDITED") s.credited += 1;
    else if (r.leadCharged) s.charged += 1;
    if (r.status === "NEW") s.newCount += 1;
    else if (r.status === "RESPONDED") s.responded += 1;
    else if (r.status === "BOOKED") s.booked += 1;
    switch (r.callCategory) {
      case "WON":
        s.won += 1;
        s.analyzedCalls += 1;
        break;
      case "LOST":
        s.lost += 1;
        s.analyzedCalls += 1;
        break;
      case "NEEDS_FOLLOWUP":
        s.followup += 1;
        s.analyzedCalls += 1;
        break;
      case "SPAM":
        s.spam += 1;
        s.analyzedCalls += 1;
        break;
    }
  }
  return s;
}

function deltaLabel(cur: number, prior: number): string {
  if (prior === 0) return cur > 0 ? " (new this week)" : "";
  const pct = Math.round(((cur - prior) / prior) * 100);
  if (pct === 0) return " (no change vs last week)";
  return ` (${pct > 0 ? "▲" : "▼"}${Math.abs(pct)}% vs last week)`;
}

function fmtRange(now: Date): string {
  const start = new Date(now.getTime() - WEEK_MS);
  const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  return `${start.toLocaleDateString("en-US", opts)} – ${now.toLocaleDateString("en-US", opts)}`;
}

/** Human-readable WhatsApp text for the weekly report. Pure — unit-testable. */
export function formatWeeklyReport(businessName: string | null, s: WeeklyStats, now: Date): string {
  const lines: string[] = [];
  lines.push(`📊 LSA weekly report${businessName ? ` — ${businessName}` : ""}`);
  lines.push(fmtRange(now));
  lines.push("");
  lines.push(`Leads: ${s.total}${deltaLabel(s.total, s.priorTotal)}`);
  lines.push(`• 📞 Calls: ${s.calls}   • 💬 Messages: ${s.messages}`);
  lines.push("");
  lines.push(`Charged: ${s.charged}   Credited: ${s.credited}`);
  lines.push(`Status: ${s.newCount} new · ${s.responded} responded · ${s.booked} booked`);
  if (s.analyzedCalls > 0) {
    lines.push("");
    lines.push(
      `Call outcomes: ${s.won} won · ${s.lost} lost · ${s.followup} follow-up · ${s.spam} spam`
    );
  }
  return lines.join("\n");
}

/**
 * Build the weekly-report text for one client (last 7 days + prior-week delta).
 * Returns null only when there's nothing to say AND no prior activity (a brand
 * new / dormant account) — otherwise a "0 leads" report is still informative.
 */
export async function buildWeeklyReport(
  lsaCustomerId: string,
  opts?: { now?: Date; businessName?: string | null }
): Promise<{ text: string; stats: WeeklyStats } | null> {
  const now = opts?.now ?? new Date();
  const since = new Date(now.getTime() - 2 * WEEK_MS);
  const rows = await prisma.lsaLead.findMany({
    where: { lsaCustomerId, leadCreatedAt: { gte: since } },
    select: {
      leadType: true,
      leadCharged: true,
      creditState: true,
      status: true,
      callCategory: true,
      leadCreatedAt: true,
    },
  });
  const stats = computeWeeklyStats(rows, now);
  if (stats.total === 0 && stats.priorTotal === 0) return null;

  let businessName = opts?.businessName ?? null;
  if (businessName === undefined || businessName === null) {
    const cfg = await prisma.lsaAutomationConfig.findUnique({
      where: { lsaCustomerId },
      select: { businessName: true },
    });
    businessName = cfg?.businessName ?? null;
  }
  return { text: formatWeeklyReport(businessName, stats, now), stats };
}

/**
 * Build + send the weekly report to the client's WhatsApp group. Best-effort —
 * never throws. Returns whether it sent, a preview of the text, and a reason
 * when it didn't (no WhatsApp group, no activity, wrong provider in dev, etc.).
 */
export async function sendClientWeeklyReport(
  lsaCustomerId: string,
  opts?: { now?: Date }
): Promise<{ ok: boolean; sent: boolean; preview?: string; reason?: string }> {
  try {
    const built = await buildWeeklyReport(lsaCustomerId, opts);
    if (!built) return { ok: true, sent: false, reason: "No LSA activity to report" };

    const projectId = await resolveProjectForLsaCustomer(lsaCustomerId);
    if (!projectId) {
      return { ok: true, sent: false, preview: built.text, reason: "No linked WhatsApp group for this client" };
    }
    const res = await sendSystemMessageToProject({ projectId, body: built.text });
    if (!res.ok) {
      // WRONG_PROVIDER = baileys/dev (silent no-op) — report the preview, not an error.
      const devNoop = res.code === "WRONG_PROVIDER";
      return {
        ok: devNoop,
        sent: false,
        preview: built.text,
        reason: devNoop ? "WhatsApp not active in this environment" : res.error,
      };
    }
    return { ok: true, sent: true, preview: built.text };
  } catch (err) {
    return {
      ok: false,
      sent: false,
      reason: err instanceof Error ? err.message : "Weekly report failed",
    };
  }
}
