import { magnetQuery } from "./db";
import type { MagnetClient, WindowRange } from "./types";

/**
 * Lead-level reads for the project Analytics summary: the latest leads (forms,
 * LSA, inbound calls) and cost per lead for Facebook + Google Ads. Read-only.
 */

export type RecentLead = {
  /** ISO date or date-time. */
  at: string;
  source: "form" | "lsa" | "call";
  /** Contact name when the source has one. */
  name: string | null;
  /** Short detail: LSA "Phone call · Booked", call duration, form page. */
  detail: string | null;
};

export type ChannelCost = {
  channel: "facebook" | "googleAds";
  spend: number;
  leads: number;
  priorSpend: number;
  priorLeads: number;
};

type AnyRow = Record<string, unknown>;
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

function splitIds(v: string | null): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const LSA_TYPE: Record<string, string> = { PHONE_CALL: "Phone call", MESSAGE: "Message", BOOKING: "Booking" };
const LSA_STATUS: Record<string, string> = {
  NEW: "New",
  ACTIVE: "Active",
  BOOKED: "Booked",
  DECLINED: "Declined",
  EXPIRED: "Expired",
  DISABLED: "Disabled",
  CONSUMER_DECLINED: "Declined",
  WIPED_OUT: "Removed",
};

export function lsaDetail(type: string | null, status: string | null): string | null {
  const parts = [
    type ? LSA_TYPE[type] ?? type : null,
    status ? LSA_STATUS[status] ?? status : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** "/services/drain-cleaning" from a full page URL; null for the home page. */
export function pagePath(url: string | null): string | null {
  if (!url) return null;
  try {
    const p = new URL(url).pathname.replace(/\/+$/, "");
    return p || null;
  } catch {
    return null;
  }
}

function fmtDuration(v: unknown): string | null {
  // node-postgres returns intervals as objects ({ minutes, seconds }) or strings.
  if (v == null) return null;
  let secs: number;
  if (typeof v === "object") {
    const o = v as { hours?: number; minutes?: number; seconds?: number };
    secs = (o.hours ?? 0) * 3600 + (o.minutes ?? 0) * 60 + (o.seconds ?? 0);
  } else {
    const m = String(v).match(/(\d+):(\d+):(\d+)/);
    if (!m) return null;
    secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  if (!secs) return null;
  const mm = Math.floor(secs / 60);
  const ss = Math.round(secs % 60);
  return mm > 0 ? `${mm} min ${ss} s` : `${ss} s`;
}

/** Newest `limit` leads in the current window across forms, LSA and inbound calls. */
export async function recentLeads(
  client: MagnetClient,
  win: WindowRange,
  limit = 10
): Promise<RecentLead[]> {
  const ghl = splitIds(client.ghl_location_id);
  const lsa = splitIds(client.lsa_customer_id);
  const [forms, lsaRows, calls] = await Promise.all([
    ghl.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT to_char(created_date, 'YYYY-MM-DD') AS at, full_name, page_url
             FROM ghl_forms_submitted
            WHERE location_id = ANY($1::text[])
              AND created_date >= $2::date AND created_date < $3::date
            ORDER BY created_date DESC, id DESC
            LIMIT $4`,
          [ghl, win.currentStart, win.currentEnd, limit]
        ),
    lsa.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT to_char(date, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, lead_type, lead_status
             FROM lsa_leads
            WHERE customer_id = ANY($1::text[])
              AND date >= $2::timestamp AND date < $3::timestamp
            ORDER BY date DESC
            LIMIT $4`,
          [lsa, win.currentStart, win.currentEnd, limit]
        ),
    ghl.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(
          `SELECT to_char(event_time, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, contact_name, duration
             FROM ghl_calls_all_subaccounts
            WHERE location_id = ANY($1::text[])
              AND direction = 'inbound'
              AND event_time >= $2::timestamp AND event_time < $3::timestamp
            ORDER BY event_time DESC
            LIMIT $4`,
          [ghl, win.currentStart, win.currentEnd, limit]
        ),
  ]);

  const all: RecentLead[] = [
    ...forms.map((r) => ({
      at: String(r.at),
      source: "form" as const,
      name: r.full_name ? String(r.full_name).trim() || null : null,
      detail: pagePath(r.page_url ? String(r.page_url) : null),
    })),
    ...lsaRows.map((r) => ({
      at: String(r.at),
      source: "lsa" as const,
      name: null,
      detail: lsaDetail(
        r.lead_type ? String(r.lead_type) : null,
        r.lead_status ? String(r.lead_status) : null
      ),
    })),
    ...calls.map((r) => ({
      at: String(r.at),
      source: "call" as const,
      name: r.contact_name ? String(r.contact_name).trim() || null : null,
      detail: fmtDuration(r.duration),
    })),
  ];
  // Forms carry a date only, so they sort after timed rows from the same day.
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return all.slice(0, limit);
}

/** Spend + leads for Facebook Ads (its own `leads`) and Google Ads (conversions). */
export async function channelCosts(client: MagnetClient, win: WindowRange): Promise<ChannelCost[]> {
  const fb = splitIds(client.fb_account_id);
  const gads = splitIds(client.google_ads_id);
  const sumSql = (table: string, idCol: string, spendCol: string, leadsCol: string) =>
    `SELECT COALESCE(SUM(${spendCol}) FILTER (WHERE date >= $2::date AND date < $3::date), 0) AS spend,
            COALESCE(SUM(${leadsCol}) FILTER (WHERE date >= $2::date AND date < $3::date), 0) AS leads,
            COALESCE(SUM(${spendCol}) FILTER (WHERE date >= $4::date AND date < $2::date), 0) AS prior_spend,
            COALESCE(SUM(${leadsCol}) FILTER (WHERE date >= $4::date AND date < $2::date), 0) AS prior_leads
       FROM ${table}
      WHERE ${idCol} = ANY($1::text[])
        AND date >= $4::date AND date < $3::date`;

  const out: ChannelCost[] = [];
  const [fbRows, gRows] = await Promise.all([
    fb.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(sumSql("fb_ads", "account_id", "spend", "leads"), [
          fb, win.currentStart, win.currentEnd, win.priorStart,
        ]),
    gads.length === 0
      ? Promise.resolve<AnyRow[]>([])
      : magnetQuery<AnyRow>(sumSql("google_ads", "customer_id", "cost", "conversions"), [
          gads, win.currentStart, win.currentEnd, win.priorStart,
        ]),
  ]);
  const push = (channel: ChannelCost["channel"], r: AnyRow | undefined) => {
    if (!r) return;
    const row: ChannelCost = {
      channel,
      spend: num(r.spend),
      leads: num(r.leads),
      priorSpend: num(r.prior_spend),
      priorLeads: num(r.prior_leads),
    };
    if (row.spend + row.priorSpend > 0) out.push(row);
  };
  push("facebook", fbRows[0]);
  push("googleAds", gRows[0]);
  return out;
}
