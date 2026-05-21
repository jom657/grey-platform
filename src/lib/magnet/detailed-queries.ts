import { magnetQuery } from "./db";
import {
  fetchBingRankAndTraffic,
  isBingConfigured,
  normalizeBingSiteUrl,
  type BingDailyStat,
} from "../bing/api";
import type { MagnetClient, WindowRange } from "./types";
import type {
  BingSection,
  BingSummary,
  CombinedTotals,
  DetailedAnalytics,
  FbAdsSection,
  FbAdsSummary,
  GaSection,
  GaSummary,
  GhlCallsSection,
  GhlCallsSummary,
  GhlFormsSection,
  GoogleAdsSection,
  GoogleAdsSummary,
  GscSection,
  GscSummary,
  LlmTrafficSection,
  LlmTrafficSummary,
  LsaSection,
  LsaSummary,
} from "./detailed-types";

// ── helpers ────────────────────────────────────────────────────────────────────

type AnyRow = Record<string, unknown>;
const num = (v: unknown): number => {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown, fallback = "(unknown)"): string => {
  if (v == null) return fallback;
  return String(v) || fallback;
};


function emptyFb(): FbAdsSection {
  return {
    summary: {
      impressions: 0,
      clicks: 0,
      spend: 0,
      cpc: 0,
      cpm: 0,
      ctr: 0,
      reach: 0,
      frequency: 0,
      cost_per_lead: 0,
      leads: 0,
      actions: 0,
    },
    perAccount: [],
    daily: [],
    dailyPriorSpend: [],
  };
}

function emptyGoogleAds(): GoogleAdsSection {
  return {
    summary: {
      impressions: 0,
      clicks: 0,
      interactions: 0,
      ctr: 0,
      avg_cpc: 0,
      cost: 0,
      conversions: 0,
      conv_rate: 0,
      phone_calls: 0,
      search_impression_share: 0,
    },
    perCampaign: [],
    daily: [],
    dailyPriorCost: [],
  };
}

function emptyLsa(): LsaSection {
  return {
    summary: { total: 0, charged: 0, notCharged: 0, chargedRate: 0 },
    byType: [],
    byStatus: [],
    byCreditState: [],
    byService: [],
    daily: [],
    dailyPrior: [],
    recentMessages: [],
    customerIds: [],
  };
}

/** Split a comma-separated LSA customer_id string into a clean array. */
function splitLsaCustomerIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function emptyForms(): GhlFormsSection {
  return {
    summary: { total: 0 },
    byFormType: [],
    bySource: [],
    byMedium: [],
    bySourceMedium: [],
    byPageVisitType: [],
    daily: [],
    dailyPrior: [],
    recent: [],
  };
}

function emptyCalls(): GhlCallsSection {
  return {
    summary: { total: 0, totalDurationSeconds: 0, avgDurationSeconds: 0 },
    byDirection: [],
    byStatus: [],
    daily: [],
    dailyPrior: [],
    recent: [],
  };
}

function emptyGsc(): GscSection {
  return {
    summary: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 },
    daily: [],
    dailyPriorClicks: [],
    topQueries: [],
    topPages: [],
    byDevice: [],
    byCountry: [],
  };
}

function emptyGa(): GaSection {
  return {
    summary: { activeUsers: 0, newUsers: 0, totalUsers: 0, eventCount: 0 },
    keyMetricsDaily: [],
    dailyPriorActiveUsers: [],
    sessionsByChannel: [],
    sourceMedium: [],
    usersByCountry: [],
    topPages: [],
    topEvents: [],
  };
}

// ── Facebook Ads ───────────────────────────────────────────────────────────────

function buildFbSummary(row: AnyRow | undefined): FbAdsSummary {
  const r = row ?? {};
  const impressions = num(r.impressions);
  const clicks = num(r.clicks);
  const spend = num(r.spend);
  return {
    impressions,
    clicks,
    spend,
    cpc: clicks > 0 ? spend / clicks : 0,
    cpm: impressions > 0 ? (spend / impressions) * 1000 : 0,
    ctr: impressions > 0 ? clicks / impressions : 0,
    reach: num(r.reach),
    frequency: num(r.frequency),
    cost_per_lead: num(r.cost_per_lead),
    leads: num(r.leads),
    actions: num(r.actions),
  };
}

async function fbSummaryQuery(accountIds: string[], start: string, end: string) {
  return magnetQuery<AnyRow>(
    `SELECT COALESCE(SUM(impressions), 0)::bigint AS impressions,
            COALESCE(SUM(clicks), 0)::bigint AS clicks,
            COALESCE(SUM(spend), 0) AS spend,
            COALESCE(SUM(leads), 0) AS leads,
            COALESCE(SUM(actions), 0) AS actions,
            COALESCE(MAX(reach), 0) AS reach,
            COALESCE(AVG(frequency), 0) AS frequency,
            COALESCE(AVG(cost_per_lead), 0) AS cost_per_lead
       FROM fb_ads
      WHERE account_id = ANY($1::text[])
        AND date >= $2::date AND date < $3::date`,
    [accountIds, start, end]
  );
}

async function fbSection(accountIds: string[], win: WindowRange): Promise<FbAdsSection> {
  if (accountIds.length === 0) return emptyFb();

  const [perAccountRows, dailyRows, currentSummaryRows, priorSummaryRows] = await Promise.all([
    magnetQuery<AnyRow>(
      `SELECT account_id,
              MAX(account_name) AS account_name,
              MAX(business_manager) AS business_manager,
              COALESCE(SUM(impressions), 0)::bigint AS impressions,
              COALESCE(SUM(clicks), 0)::bigint AS clicks,
              COALESCE(SUM(spend), 0) AS spend,
              COALESCE(SUM(leads), 0) AS leads,
              COALESCE(SUM(actions), 0) AS actions,
              COALESCE(MAX(reach), 0) AS reach,
              COALESCE(AVG(frequency), 0) AS frequency,
              COALESCE(AVG(cost_per_lead), 0) AS cost_per_lead
         FROM fb_ads
        WHERE account_id = ANY($1::text[])
          AND date >= $2::date AND date < $3::date
        GROUP BY account_id`,
      [accountIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date,
              COALESCE(SUM(spend), 0) AS spend,
              COALESCE(SUM(impressions), 0)::bigint AS impressions,
              COALESCE(SUM(clicks), 0)::bigint AS clicks,
              COALESCE(SUM(leads), 0) AS leads
         FROM fb_ads
        WHERE account_id = ANY($1::text[])
          AND date >= $2::date AND date < $3::date
        GROUP BY date
        ORDER BY date ASC`,
      [accountIds, win.currentStart, win.currentEnd]
    ),
    fbSummaryQuery(accountIds, win.currentStart, win.currentEnd),
    fbSummaryQuery(accountIds, win.priorStart, win.priorEnd),
  ]);

  const perAccount = perAccountRows.map((r) => {
    const impressions = num(r.impressions);
    const clicks = num(r.clicks);
    const spend = num(r.spend);
    return {
      account_id: str(r.account_id),
      account_name: r.account_name ? String(r.account_name) : null,
      business_manager: r.business_manager ? String(r.business_manager) : null,
      impressions,
      clicks,
      spend,
      cpc: clicks > 0 ? spend / clicks : 0,
      cpm: impressions > 0 ? (spend / impressions) * 1000 : 0,
      ctr: impressions > 0 ? clicks / impressions : 0,
      reach: num(r.reach),
      frequency: num(r.frequency),
      cost_per_lead: num(r.cost_per_lead),
      leads: num(r.leads),
      actions: num(r.actions),
    };
  }).sort((a, b) => b.spend - a.spend);

  return {
    summary: buildFbSummary(currentSummaryRows[0]),
    priorSummary: buildFbSummary(priorSummaryRows[0]),
    perAccount,
    daily: dailyRows.map((r) => ({
      date: String(r.date),
      spend: num(r.spend),
      impressions: num(r.impressions),
      clicks: num(r.clicks),
      leads: num(r.leads),
    })),
  };
}

// ── Google Ads ─────────────────────────────────────────────────────────────────

function buildGoogleAdsSummary(row: AnyRow | undefined): GoogleAdsSummary {
  const s = row ?? {};
  const s_impressions = num(s.impressions);
  const s_clicks = num(s.clicks);
  const s_interactions = num(s.interactions);
  const s_cost = num(s.cost);
  const s_conversions = num(s.conversions);
  return {
    impressions: s_impressions,
    clicks: s_clicks,
    interactions: s_interactions,
    ctr: s_impressions > 0 ? s_clicks / s_impressions : 0,
    avg_cpc: s_clicks > 0 ? s_cost / s_clicks : 0,
    cost: s_cost,
    conversions: s_conversions,
    conv_rate: s_interactions > 0 ? s_conversions / s_interactions : 0,
    phone_calls: num(s.phone_calls),
    search_impression_share: num(s.search_impression_share),
  };
}

async function googleAdsSummaryQuery(customerIds: string[], start: string, end: string) {
  return magnetQuery<AnyRow>(
    `SELECT COALESCE(SUM(impressions), 0)::bigint AS impressions,
            COALESCE(SUM(clicks), 0)::bigint AS clicks,
            COALESCE(SUM(interactions), 0)::bigint AS interactions,
            COALESCE(SUM(cost), 0) AS cost,
            COALESCE(SUM(conversions), 0) AS conversions,
            COALESCE(SUM(phone_calls), 0)::bigint AS phone_calls,
            COALESCE(AVG(search_impression_share), 0) AS search_impression_share
       FROM google_ads
      WHERE customer_id = ANY($1::text[])
        AND date >= $2::date AND date < $3::date`,
    [customerIds, start, end]
  );
}

async function googleAdsSection(
  customerIds: string[],
  win: WindowRange
): Promise<GoogleAdsSection> {
  if (customerIds.length === 0) return emptyGoogleAds();

  const [perCampaignRows, dailyRows, currentSummaryRows, priorSummaryRows] = await Promise.all([
    magnetQuery<AnyRow>(
      `SELECT customer_id,
              MAX(account_name) AS account_name,
              campaign_id,
              MAX(campaign_name) AS campaign_name,
              COALESCE(SUM(impressions), 0)::bigint AS impressions,
              COALESCE(SUM(clicks), 0)::bigint AS clicks,
              COALESCE(SUM(interactions), 0)::bigint AS interactions,
              COALESCE(SUM(cost), 0) AS cost,
              COALESCE(SUM(conversions), 0) AS conversions,
              COALESCE(SUM(phone_calls), 0)::bigint AS phone_calls,
              COALESCE(AVG(search_impression_share), 0) AS search_impression_share
         FROM google_ads
        WHERE customer_id = ANY($1::text[])
          AND date >= $2::date AND date < $3::date
        GROUP BY customer_id, campaign_id
        ORDER BY cost DESC
        LIMIT 50`,
      [customerIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date,
              COALESCE(SUM(cost), 0) AS cost,
              COALESCE(SUM(impressions), 0)::bigint AS impressions,
              COALESCE(SUM(clicks), 0)::bigint AS clicks,
              COALESCE(SUM(conversions), 0) AS conversions
         FROM google_ads
        WHERE customer_id = ANY($1::text[])
          AND date >= $2::date AND date < $3::date
        GROUP BY date
        ORDER BY date ASC`,
      [customerIds, win.currentStart, win.currentEnd]
    ),
    googleAdsSummaryQuery(customerIds, win.currentStart, win.currentEnd),
    googleAdsSummaryQuery(customerIds, win.priorStart, win.priorEnd),
  ]);

  const perCampaign = perCampaignRows.map((r) => {
    const impressions = num(r.impressions);
    const clicks = num(r.clicks);
    const cost = num(r.cost);
    const interactions = num(r.interactions);
    const conversions = num(r.conversions);
    return {
      customer_id: str(r.customer_id),
      account_name: r.account_name ? String(r.account_name) : null,
      campaign_id: r.campaign_id ? String(r.campaign_id) : null,
      campaign_name: r.campaign_name ? String(r.campaign_name) : null,
      impressions,
      clicks,
      interactions,
      ctr: impressions > 0 ? clicks / impressions : 0,
      avg_cpc: clicks > 0 ? cost / clicks : 0,
      cost,
      conversions,
      conv_rate: interactions > 0 ? conversions / interactions : 0,
      phone_calls: num(r.phone_calls),
      search_impression_share: num(r.search_impression_share),
    };
  });

  return {
    summary: buildGoogleAdsSummary(currentSummaryRows[0]),
    priorSummary: buildGoogleAdsSummary(priorSummaryRows[0]),
    perCampaign,
    daily: dailyRows.map((r) => ({
      date: String(r.date),
      cost: num(r.cost),
      impressions: num(r.impressions),
      clicks: num(r.clicks),
      conversions: num(r.conversions),
    })),
  };
}

// ── Local Service Ads ──────────────────────────────────────────────────────────

function buildLsaSummary(row: AnyRow | undefined): LsaSummary {
  const total = num(row?.total);
  const charged = num(row?.charged);
  return {
    total,
    charged,
    notCharged: total - charged,
    chargedRate: total > 0 ? charged / total : 0,
  };
}

async function lsaSummaryQuery(customerIds: string[], start: string, end: string) {
  return magnetQuery<AnyRow>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE LOWER(COALESCE(lead_charged,'')) = 'true' OR LOWER(COALESCE(lead_charged,'')) = 'yes' OR LOWER(COALESCE(lead_charged,'')) = 'charged')::int AS charged
       FROM lsa_leads
      WHERE customer_id = ANY($1::text[])
        AND date >= $2::timestamp AND date < $3::timestamp`,
    [customerIds, start, end]
  );
}

/**
 * Run the magnet-DB-backed LSA section queries for an arbitrary date range.
 * Used by `lsaSection()` for the initial SSR window AND by the
 * `getLsaSubsections` server action that powers the panel's date picker.
 *
 * Returns the section payload MINUS `customerIds`/`priorSummary`/`dailyPrior`
 * (those are SSR-only metadata for the initial render).
 */
export async function fetchLsaSubsectionsForRange(
  customerIds: string[],
  startISO: string,
  endISO: string
): Promise<Omit<LsaSection, "customerIds" | "priorSummary" | "dailyPrior">> {
  if (customerIds.length === 0) {
    return {
      summary: { total: 0, charged: 0, notCharged: 0, chargedRate: 0 },
      byType: [],
      byStatus: [],
      byCreditState: [],
      byService: [],
      daily: [],
      recentMessages: [],
    };
  }

  const [
    byTypeRows,
    byStatusRows,
    byCreditStateRows,
    byServiceRows,
    dailyRows,
    recentRows,
    currentSummaryRows,
  ] = await Promise.all([
    magnetQuery<AnyRow>(
      `SELECT COALESCE(lead_type, '(none)') AS lead_type, COUNT(*)::int AS count
         FROM lsa_leads
        WHERE customer_id = ANY($1::text[])
          AND date >= $2::timestamp AND date < $3::timestamp
        GROUP BY lead_type
        ORDER BY count DESC`,
      [customerIds, startISO, endISO]
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(lead_status, '(none)') AS lead_status, COUNT(*)::int AS count
         FROM lsa_leads
        WHERE customer_id = ANY($1::text[])
          AND date >= $2::timestamp AND date < $3::timestamp
        GROUP BY lead_status
        ORDER BY count DESC`,
      [customerIds, startISO, endISO]
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(NULLIF(credit_state, ''), '(none)') AS credit_state,
              COUNT(*)::int AS count
         FROM lsa_leads
        WHERE customer_id = ANY($1::text[])
          AND date >= $2::timestamp AND date < $3::timestamp
        GROUP BY credit_state
        ORDER BY count DESC`,
      [customerIds, startISO, endISO]
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(NULLIF(service_id, ''), '(none)') AS service_id,
              COUNT(*)::int AS count
         FROM lsa_leads
        WHERE customer_id = ANY($1::text[])
          AND date >= $2::timestamp AND date < $3::timestamp
        GROUP BY service_id
        ORDER BY count DESC
        LIMIT 10`,
      [customerIds, startISO, endISO]
    ),
    // Fill every day in the range with 0 when there are no leads, so the
    // sparkline draws a continuous baseline instead of stitching only
    // populated days into a misleading curve. End is exclusive in our
    // half-open interval, so generate_series stops one day before end.
    magnetQuery<AnyRow>(
      `SELECT to_char(d::date, 'YYYY-MM-DD') AS date,
              COALESCE(COUNT(l.id), 0)::int AS count
         FROM generate_series(
                $2::timestamp,
                $3::timestamp - INTERVAL '1 day',
                INTERVAL '1 day'
              ) AS d
         LEFT JOIN lsa_leads l
           ON l.date::date = d::date
          AND l.customer_id = ANY($1::text[])
        GROUP BY d
        ORDER BY d ASC`,
      [customerIds, startISO, endISO]
    ),
    magnetQuery<AnyRow>(
      `SELECT to_char(date, 'YYYY-MM-DD"T"HH24:MI:SS') AS date,
              customer_id, channel, message_text
         FROM lsa_leads_message
        WHERE customer_id = ANY($1::text[])
          AND date >= $2::timestamp AND date < $3::timestamp
        ORDER BY date DESC
        LIMIT 15`,
      [customerIds, startISO, endISO]
    ),
    lsaSummaryQuery(customerIds, startISO, endISO),
  ]);

  return {
    summary: buildLsaSummary(currentSummaryRows[0]),
    byType: byTypeRows.map((r) => ({
      lead_type: str(r.lead_type),
      count: num(r.count),
    })),
    byStatus: byStatusRows.map((r) => ({
      lead_status: str(r.lead_status),
      count: num(r.count),
    })),
    byCreditState: byCreditStateRows.map((r) => ({
      credit_state: str(r.credit_state),
      count: num(r.count),
    })),
    byService: byServiceRows.map((r) => ({
      service_id: str(r.service_id),
      count: num(r.count),
    })),
    daily: dailyRows.map((r) => ({
      date: String(r.date),
      count: num(r.count),
    })),
    recentMessages: recentRows.map((r) => ({
      date: String(r.date),
      customer_id: str(r.customer_id),
      channel: r.channel ? str(r.channel) : null,
      message_text: str(r.message_text, ""),
    })),
  };
}

async function lsaSection(
  customerIds: string[],
  perClientCustomerIds: string[],
  win: WindowRange
): Promise<LsaSection> {
  if (customerIds.length === 0) return emptyLsa();

  const [current, priorSummaryRows] = await Promise.all([
    fetchLsaSubsectionsForRange(customerIds, win.currentStart, win.currentEnd),
    lsaSummaryQuery(customerIds, win.priorStart, win.priorEnd),
  ]);

  return {
    ...current,
    priorSummary: buildLsaSummary(priorSummaryRows[0]),
    customerIds: perClientCustomerIds,
  };
}

// ── GHL Forms ──────────────────────────────────────────────────────────────────

async function ghlFormsTotalQuery(locationIds: string[], start: string, end: string) {
  return magnetQuery<AnyRow>(
    `SELECT COUNT(*)::int AS total
       FROM ghl_forms_submitted
      WHERE location_id = ANY($1::text[])
        AND created_date >= $2::date AND created_date < $3::date`,
    [locationIds, start, end]
  );
}

async function ghlFormsSection(
  locationIds: string[],
  win: WindowRange
): Promise<GhlFormsSection> {
  if (locationIds.length === 0) return emptyForms();

  const [
    totalRows,
    priorTotalRows,
    byFormTypeRows,
    bySourceRows,
    byMediumRows,
    bySourceMediumRows,
    byPageVisitRows,
    dailyRows,
    recentRows,
  ] = await Promise.all([
    ghlFormsTotalQuery(locationIds, win.currentStart, win.currentEnd),
    ghlFormsTotalQuery(locationIds, win.priorStart, win.priorEnd),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(form_type, '(none)') AS form_type, COUNT(*)::int AS count
         FROM ghl_forms_submitted
        WHERE location_id = ANY($1::text[])
          AND created_date >= $2::date AND created_date < $3::date
        GROUP BY form_type
        ORDER BY count DESC
        LIMIT 25`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(source, '(none)') AS source, COUNT(*)::int AS count
         FROM ghl_forms_submitted
        WHERE location_id = ANY($1::text[])
          AND created_date >= $2::date AND created_date < $3::date
        GROUP BY source
        ORDER BY count DESC
        LIMIT 25`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(medium, '(none)') AS medium, COUNT(*)::int AS count
         FROM ghl_forms_submitted
        WHERE location_id = ANY($1::text[])
          AND created_date >= $2::date AND created_date < $3::date
        GROUP BY medium
        ORDER BY count DESC
        LIMIT 25`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(source, '(none)') || ' / ' || COALESCE(medium, '(none)') AS label,
              COUNT(*)::int AS count
         FROM ghl_forms_submitted
        WHERE location_id = ANY($1::text[])
          AND created_date >= $2::date AND created_date < $3::date
        GROUP BY label
        ORDER BY count DESC
        LIMIT 25`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(page_visit_type, '(none)') AS page_visit_type, COUNT(*)::int AS count
         FROM ghl_forms_submitted
        WHERE location_id = ANY($1::text[])
          AND created_date >= $2::date AND created_date < $3::date
        GROUP BY page_visit_type
        ORDER BY count DESC`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    // Daily series: LEFT JOIN against a continuous date series so days
    // with zero submissions still render. Without this the area chart
    // would skip empty days and the curve would distort against the
    // x-axis ticks. Same pattern as leadsByDay in queries.ts.
    magnetQuery<AnyRow>(
      `WITH days AS (
         SELECT generate_series($2::date, $3::date - INTERVAL '1 day', INTERVAL '1 day')::date AS d
       ),
       counts AS (
         SELECT created_date AS d, COUNT(*)::int AS c
           FROM ghl_forms_submitted
          WHERE location_id = ANY($1::text[])
            AND created_date >= $2::date AND created_date < $3::date
          GROUP BY created_date
       )
       SELECT to_char(days.d, 'YYYY-MM-DD') AS date,
              COALESCE(counts.c, 0)::int AS count
         FROM days
         LEFT JOIN counts ON counts.d = days.d
        ORDER BY days.d ASC`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT to_char(created_date, 'YYYY-MM-DD') AS created_date,
              full_name, form_type, source, medium, page_url, page_visit_type
         FROM ghl_forms_submitted
        WHERE location_id = ANY($1::text[])
          AND created_date >= $2::date AND created_date < $3::date
        ORDER BY created_date DESC
        LIMIT 25`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
  ]);

  return {
    summary: { total: num(totalRows[0]?.total) },
    priorSummary: { total: num(priorTotalRows[0]?.total) },
    byFormType: byFormTypeRows.map((r) => ({ form_type: str(r.form_type), count: num(r.count) })),
    bySource: bySourceRows.map((r) => ({ source: str(r.source), count: num(r.count) })),
    byMedium: byMediumRows.map((r) => ({ medium: str(r.medium), count: num(r.count) })),
    bySourceMedium: bySourceMediumRows.map((r) => ({ label: str(r.label), count: num(r.count) })),
    byPageVisitType: byPageVisitRows.map((r) => ({
      page_visit_type: str(r.page_visit_type),
      count: num(r.count),
    })),
    daily: dailyRows.map((r) => ({ date: String(r.date), count: num(r.count) })),
    recent: recentRows.map((r) => ({
      created_date: String(r.created_date),
      full_name: r.full_name ? String(r.full_name) : null,
      form_type: r.form_type ? String(r.form_type) : null,
      source: r.source ? String(r.source) : null,
      medium: r.medium ? String(r.medium) : null,
      page_url: r.page_url ? String(r.page_url) : null,
      page_visit_type: r.page_visit_type ? String(r.page_visit_type) : null,
    })),
  };
}

// ── GHL Calls ──────────────────────────────────────────────────────────────────

function buildGhlCallsSummary(row: AnyRow | undefined): GhlCallsSummary {
  return {
    total: num(row?.total),
    totalDurationSeconds: num(row?.total_seconds),
    avgDurationSeconds: num(row?.avg_seconds),
  };
}

async function ghlCallsSummaryQuery(locationIds: string[], start: string, end: string) {
  return magnetQuery<AnyRow>(
    `SELECT COUNT(*)::int AS total,
            COALESCE(SUM(EXTRACT(EPOCH FROM duration)), 0) AS total_seconds,
            COALESCE(AVG(EXTRACT(EPOCH FROM duration)), 0) AS avg_seconds
       FROM ghl_calls_all_subaccounts
      WHERE location_id = ANY($1::text[])
        AND event_time >= $2::timestamp AND event_time < $3::timestamp`,
    [locationIds, start, end]
  );
}

async function ghlCallsSection(
  locationIds: string[],
  win: WindowRange
): Promise<GhlCallsSection> {
  if (locationIds.length === 0) return emptyCalls();

  const [currentSummaryRows, priorSummaryRows, byDirectionRows, byStatusRows, dailyRows, recentRows] = await Promise.all([
    ghlCallsSummaryQuery(locationIds, win.currentStart, win.currentEnd),
    ghlCallsSummaryQuery(locationIds, win.priorStart, win.priorEnd),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(direction, '(none)') AS direction, COUNT(*)::int AS count
         FROM ghl_calls_all_subaccounts
        WHERE location_id = ANY($1::text[])
          AND event_time >= $2::timestamp AND event_time < $3::timestamp
        GROUP BY direction
        ORDER BY count DESC`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT COALESCE(call_status, '(none)') AS call_status, COUNT(*)::int AS count
         FROM ghl_calls_all_subaccounts
        WHERE location_id = ANY($1::text[])
          AND event_time >= $2::timestamp AND event_time < $3::timestamp
        GROUP BY call_status
        ORDER BY count DESC`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    // Daily series: LEFT JOIN against a continuous date series so days
    // with zero calls still render — matches the ghl_forms daily query.
    magnetQuery<AnyRow>(
      `WITH days AS (
         SELECT generate_series($2::date, $3::date - INTERVAL '1 day', INTERVAL '1 day')::date AS d
       ),
       counts AS (
         SELECT event_time::date AS d, COUNT(*)::int AS c
           FROM ghl_calls_all_subaccounts
          WHERE location_id = ANY($1::text[])
            AND event_time >= $2::timestamp AND event_time < $3::timestamp
          GROUP BY event_time::date
       )
       SELECT to_char(days.d, 'YYYY-MM-DD') AS date,
              COALESCE(counts.c, 0)::int AS count
         FROM days
         LEFT JOIN counts ON counts.d = days.d
        ORDER BY days.d ASC`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
    magnetQuery<AnyRow>(
      `SELECT to_char(event_time, 'YYYY-MM-DD"T"HH24:MI:SS') AS event_time,
              contact_name, contact_phone, number_name, direction, call_status,
              duration::text AS duration,
              COALESCE(EXTRACT(EPOCH FROM duration), 0) AS duration_seconds,
              from_number, to_number
         FROM ghl_calls_all_subaccounts
        WHERE location_id = ANY($1::text[])
          AND event_time >= $2::timestamp AND event_time < $3::timestamp
        ORDER BY event_time DESC
        LIMIT 25`,
      [locationIds, win.currentStart, win.currentEnd]
    ),
  ]);

  return {
    summary: buildGhlCallsSummary(currentSummaryRows[0]),
    priorSummary: buildGhlCallsSummary(priorSummaryRows[0]),
    byDirection: byDirectionRows.map((r) => ({ direction: str(r.direction), count: num(r.count) })),
    byStatus: byStatusRows.map((r) => ({ call_status: str(r.call_status), count: num(r.count) })),
    daily: dailyRows.map((r) => ({ date: String(r.date), count: num(r.count) })),
    recent: recentRows.map((r) => ({
      event_time: String(r.event_time),
      contact_name: r.contact_name ? String(r.contact_name) : null,
      contact_phone: r.contact_phone ? String(r.contact_phone) : null,
      number_name: r.number_name ? String(r.number_name) : null,
      direction: r.direction ? String(r.direction) : null,
      call_status: r.call_status ? String(r.call_status) : null,
      duration: r.duration ? String(r.duration) : null,
      duration_seconds: num(r.duration_seconds),
      from_number: r.from_number ? String(r.from_number) : null,
      to_number: r.to_number ? String(r.to_number) : null,
    })),
  };
}

// ── GSC ────────────────────────────────────────────────────────────────────────

function buildGscSummary(row: AnyRow | undefined): GscSummary {
  const s_clicks = num(row?.clicks);
  const s_impressions = num(row?.impressions);
  return {
    clicks: s_clicks,
    impressions: s_impressions,
    ctr: s_impressions > 0 ? s_clicks / s_impressions : 0,
    avgPosition: num(row?.avg_position),
  };
}

async function gscSummaryQuery(clientIds: number[], start: string, end: string) {
  return magnetQuery<AnyRow>(
    `SELECT COALESCE(SUM(clicks), 0)::bigint AS clicks,
            COALESCE(SUM(impressions), 0)::bigint AS impressions,
            CASE WHEN SUM(impressions) > 0
                 THEN SUM(position * impressions)::float / SUM(impressions)
                 ELSE 0 END AS avg_position
       FROM gsc_by_date
      WHERE id_client = ANY($1::int[])
        AND date >= $2::date AND date < $3::date`,
    [clientIds, start, end]
  );
}

async function gscSection(clientIds: number[], win: WindowRange): Promise<GscSection> {
  if (clientIds.length === 0) return emptyGsc();

  const [currentSummaryRows, priorSummaryRows, dailyRows, topQueriesRows, topPagesRows, byDeviceRows, byCountryRows] =
    await Promise.all([
      gscSummaryQuery(clientIds, win.currentStart, win.currentEnd),
      gscSummaryQuery(clientIds, win.priorStart, win.priorEnd),
      magnetQuery<AnyRow>(
        `SELECT to_char(date, 'YYYY-MM-DD') AS date,
                COALESCE(SUM(clicks), 0)::bigint AS clicks,
                COALESCE(SUM(impressions), 0)::bigint AS impressions,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(clicks)::float / SUM(impressions)
                     ELSE 0 END AS ctr,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(position * impressions)::float / SUM(impressions)
                     ELSE 0 END AS position
           FROM gsc_by_date
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
          GROUP BY date
          ORDER BY date ASC`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        `SELECT query,
                COALESCE(SUM(clicks), 0)::bigint AS clicks,
                COALESCE(SUM(impressions), 0)::bigint AS impressions,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(clicks)::float / SUM(impressions)
                     ELSE 0 END AS ctr,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(position * impressions)::float / SUM(impressions)
                     ELSE 0 END AS position
           FROM google_search_console
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
            AND query IS NOT NULL AND query <> ''
          GROUP BY query
          ORDER BY clicks DESC
          LIMIT 20`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        `SELECT page,
                COALESCE(SUM(clicks), 0)::bigint AS clicks,
                COALESCE(SUM(impressions), 0)::bigint AS impressions,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(clicks)::float / SUM(impressions)
                     ELSE 0 END AS ctr,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(position * impressions)::float / SUM(impressions)
                     ELSE 0 END AS position
           FROM google_search_console
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
            AND page IS NOT NULL AND page <> ''
          GROUP BY page
          ORDER BY clicks DESC
          LIMIT 20`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        `SELECT COALESCE(device, '(unknown)') AS device,
                COALESCE(SUM(clicks), 0)::bigint AS clicks,
                COALESCE(SUM(impressions), 0)::bigint AS impressions,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(clicks)::float / SUM(impressions)
                     ELSE 0 END AS ctr,
                CASE WHEN SUM(impressions) > 0
                     THEN SUM(position * impressions)::float / SUM(impressions)
                     ELSE 0 END AS position
           FROM google_search_console
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
          GROUP BY device
          ORDER BY clicks DESC`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        `SELECT COALESCE(country, '(unknown)') AS country,
                COALESCE(SUM(clicks), 0)::bigint AS clicks,
                COALESCE(SUM(impressions), 0)::bigint AS impressions
           FROM google_search_console
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
          GROUP BY country
          ORDER BY clicks DESC
          LIMIT 15`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
    ]);

  return {
    summary: buildGscSummary(currentSummaryRows[0]),
    priorSummary: buildGscSummary(priorSummaryRows[0]),
    daily: dailyRows.map((r) => ({
      date: String(r.date),
      clicks: num(r.clicks),
      impressions: num(r.impressions),
      ctr: num(r.ctr),
      position: num(r.position),
    })),
    topQueries: topQueriesRows.map((r) => ({
      query: str(r.query),
      clicks: num(r.clicks),
      impressions: num(r.impressions),
      ctr: num(r.ctr),
      position: num(r.position),
    })),
    topPages: topPagesRows.map((r) => ({
      page: str(r.page),
      clicks: num(r.clicks),
      impressions: num(r.impressions),
      ctr: num(r.ctr),
      position: num(r.position),
    })),
    byDevice: byDeviceRows.map((r) => ({
      device: str(r.device),
      clicks: num(r.clicks),
      impressions: num(r.impressions),
      ctr: num(r.ctr),
      position: num(r.position),
    })),
    byCountry: byCountryRows.map((r) => ({
      country: str(r.country),
      clicks: num(r.clicks),
      impressions: num(r.impressions),
    })),
  };
}

// ── GA ─────────────────────────────────────────────────────────────────────────

async function gaKeyMetricsSummaryQuery(clientIds: number[], start: string, end: string) {
  return magnetQuery<AnyRow>(
    `SELECT COALESCE(SUM(active_users), 0)::bigint AS active_users,
            COALESCE(SUM(new_users), 0)::bigint AS new_users,
            COALESCE(SUM(total_users), 0)::bigint AS total_users,
            COALESCE(SUM(event_count), 0)::bigint AS event_count
       FROM ga_key_metrics
      WHERE id_client = ANY($1::int[])
        AND date >= $2::date AND date < $3::date`,
    [clientIds, start, end]
  );
}

function buildGaSummary(row: AnyRow | undefined): GaSummary {
  return {
    activeUsers: num(row?.active_users),
    newUsers: num(row?.new_users),
    totalUsers: num(row?.total_users),
    eventCount: num(row?.event_count),
  };
}

async function gaSection(clientIds: number[], win: WindowRange): Promise<GaSection> {
  if (clientIds.length === 0) return emptyGa();

  const [keyDailyRows, channelRows, sourceMediumRows, countryRows, pageRows, eventRows, priorSummaryRows] =
    await Promise.all([
      magnetQuery<AnyRow>(
        `SELECT to_char(date, 'YYYY-MM-DD') AS date,
                COALESCE(SUM(active_users), 0)::bigint AS active_users,
                COALESCE(SUM(new_users), 0)::bigint AS new_users,
                COALESCE(SUM(total_users), 0)::bigint AS total_users,
                COALESCE(SUM(event_count), 0)::bigint AS event_count
           FROM ga_key_metrics
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
          GROUP BY date
          ORDER BY date ASC`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        `SELECT COALESCE(channel, '(unknown)') AS channel,
                COALESCE(SUM(sessions), 0)::bigint AS sessions
           FROM ga_sessions_by_channel
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
          GROUP BY channel
          ORDER BY sessions DESC`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        `SELECT COALESCE(source_medium, '(unknown)') AS source_medium,
                COALESCE(SUM(sessions), 0)::bigint AS sessions,
                COALESCE(SUM(total_users), 0)::bigint AS total_users,
                COALESCE(SUM(engaged_sessions), 0)::bigint AS engaged_sessions,
                COALESCE(SUM(event_count), 0)::bigint AS event_count
           FROM ga_source_medium_data
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
          GROUP BY source_medium
          ORDER BY sessions DESC
          LIMIT 25`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        `SELECT COALESCE(country, '(unknown)') AS country,
                COALESCE(SUM(active_user), 0)::bigint AS active_users
           FROM ga_users_by_country
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
          GROUP BY country
          ORDER BY active_users DESC
          LIMIT 15`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        `SELECT COALESCE(page_title, '(unknown)') AS page_title,
                COALESCE(SUM(screen_page_view), 0)::bigint AS views
           FROM ga_views_by_page_title
          WHERE id_client = ANY($1::int[])
            AND date >= $2::date AND date < $3::date
          GROUP BY page_title
          ORDER BY views DESC
          LIMIT 20`,
        [clientIds, win.currentStart, win.currentEnd]
      ),
      magnetQuery<AnyRow>(
        // ga_events.id_client is `character varying` (the other GA tables use
        // integer) — pass the ids as text and compare against the varchar column.
        `SELECT COALESCE(event_name, '(unknown)') AS event_name,
                COALESCE(SUM(event_count), 0)::bigint AS count
           FROM ga_events
          WHERE id_client = ANY($1::text[])
            AND date >= $2::date AND date < $3::date
          GROUP BY event_name
          ORDER BY count DESC
          LIMIT 20`,
        [clientIds.map(String), win.currentStart, win.currentEnd]
      ),
      gaKeyMetricsSummaryQuery(clientIds, win.priorStart, win.priorEnd),
    ]);

  const keyMetricsDaily = keyDailyRows.map((r) => ({
    date: String(r.date),
    active_users: num(r.active_users),
    new_users: num(r.new_users),
    total_users: num(r.total_users),
    event_count: num(r.event_count),
  }));

  // Roll up the daily series into summary totals.
  const summary = keyMetricsDaily.reduce(
    (acc, r) => {
      acc.activeUsers += r.active_users;
      acc.newUsers += r.new_users;
      acc.totalUsers += r.total_users;
      acc.eventCount += r.event_count;
      return acc;
    },
    { activeUsers: 0, newUsers: 0, totalUsers: 0, eventCount: 0 }
  );

  return {
    summary,
    priorSummary: buildGaSummary(priorSummaryRows[0]),
    keyMetricsDaily,
    sessionsByChannel: channelRows.map((r) => ({
      channel: str(r.channel),
      sessions: num(r.sessions),
    })),
    sourceMedium: sourceMediumRows.map((r) => ({
      source_medium: str(r.source_medium),
      sessions: num(r.sessions),
      total_users: num(r.total_users),
      engaged_sessions: num(r.engaged_sessions),
      event_count: num(r.event_count),
    })),
    usersByCountry: countryRows.map((r) => ({
      country: str(r.country),
      active_users: num(r.active_users),
    })),
    topPages: pageRows.map((r) => ({
      page_title: str(r.page_title),
      views: num(r.views),
    })),
    topEvents: eventRows.map((r) => ({
      event_name: str(r.event_name),
      count: num(r.count),
    })),
  };
}

// ── Bing Webmaster (live API) ──────────────────────────────────────────────────

function emptyBing(configured: boolean): BingSection {
  return {
    configured,
    summary: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 },
    daily: [],
    perSite: [],
  };
}

/** Sum daily rows and compute impressions-weighted avg position. */
function buildBingSummary(rows: BingDailyStat[]): BingSummary {
  let clicks = 0;
  let impressions = 0;
  let weightedPos = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    weightedPos += r.avgImpressionPosition * r.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    avgPosition: impressions > 0 ? weightedPos / impressions : 0,
  };
}

/**
 * Fans out per client website, hits the Bing API once each (cached for an
 * hour inside `fetchBingRankAndTraffic`), and aggregates the daily series.
 * Cross-client aggregation on the all-clients view is honest because the
 * Bing API returns absolute counts per site — sums compose cleanly.
 */
async function bingSection(
  clients: MagnetClient[],
  win: WindowRange
): Promise<BingSection> {
  if (!isBingConfigured()) return emptyBing(false);

  // Normalize once so we can also key the per-site rollup with the canonical
  // form Bing recognizes. Skip clients without a website set entirely.
  const targets = clients
    .map((c) => ({
      client: c,
      site: normalizeBingSiteUrl(c.website),
    }))
    .filter((t): t is { client: MagnetClient; site: string } => !!t.site);

  if (targets.length === 0) return emptyBing(true);

  // Run in parallel; individual failures already degrade to [] inside
  // fetchBingRankAndTraffic, so this Promise.all never rejects.
  const fetched = await Promise.all(
    targets.map(async (t) => ({
      site: t.site,
      label: t.client.business_name ?? t.client.client_name ?? t.site,
      rows: await fetchBingRankAndTraffic(t.site),
    }))
  );

  // Slice each series by the analytics window. The magnet window stores
  // `currentEnd` as exclusive (next-day midnight), matching the rest of
  // the codebase — keep the `<` comparison.
  const filter = (rows: BingDailyStat[], start: string, end: string) =>
    rows.filter((r) => r.date >= start && r.date < end);

  // Accumulate daily totals across sites for the chart.
  const dailyMap = new Map<
    string,
    { clicks: number; impressions: number; weightedPos: number }
  >();
  const allCurrentRows: BingDailyStat[] = [];
  const allPriorRows: BingDailyStat[] = [];
  const perSite: BingSection["perSite"] = [];

  for (const f of fetched) {
    const current = filter(f.rows, win.currentStart, win.currentEnd);
    const prior = filter(f.rows, win.priorStart, win.priorEnd);
    allCurrentRows.push(...current);
    allPriorRows.push(...prior);

    for (const r of current) {
      const cur = dailyMap.get(r.date) ?? {
        clicks: 0,
        impressions: 0,
        weightedPos: 0,
      };
      cur.clicks += r.clicks;
      cur.impressions += r.impressions;
      cur.weightedPos += r.avgImpressionPosition * r.impressions;
      dailyMap.set(r.date, cur);
    }

    const siteSummary = buildBingSummary(current);
    if (siteSummary.clicks > 0 || siteSummary.impressions > 0) {
      perSite.push({
        site: f.label,
        clicks: siteSummary.clicks,
        impressions: siteSummary.impressions,
        avgPosition: siteSummary.avgPosition,
      });
    }
  }

  const daily = Array.from(dailyMap.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({
      date,
      clicks: v.clicks,
      impressions: v.impressions,
      avgPosition: v.impressions > 0 ? v.weightedPos / v.impressions : 0,
    }));

  perSite.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

  return {
    configured: true,
    summary: buildBingSummary(allCurrentRows),
    priorSummary: buildBingSummary(allPriorRows),
    daily,
    perSite,
  };
}

// ── LLM Traffic ────────────────────────────────────────────────────────────────

// Source-medium patterns that identify traffic from AI assistants. ILIKE
// matched against the `source_medium` column. Pulled from the agency's
// existing dashboard query — extended to cover the major chat surfaces.
// NOTE: deliberately omitting `OR source_medium IS NULL` from the legacy
// query — that branch swept in all unattributed traffic, which is not what
// "LLM traffic" should report.
const LLM_SOURCE_PATTERNS = [
  "%gpt%",
  "%chatgpt%",
  "%openai%",
  "%neeva%",
  "%writesonic%",
  "%nimble%",
  "%outrider%",
  "%perplexity%",
  "%google.bard%",
  "%bard%",
  "%edgeservices%",
  "%gemini.google%",
  "%gemini%",
  "%claude%",
  "%anthropic%",
  "%copilot%",
];

function emptyLlm(): LlmTrafficSection {
  return {
    summary: { sessions: 0, totalUsers: 0, engagementRate: 0, eventCount: 0 },
    daily: [],
    byPage: [],
    bySource: [],
  };
}

async function llmSection(
  clientIds: number[],
  win: WindowRange
): Promise<LlmTrafficSection> {
  if (clientIds.length === 0) return emptyLlm();

  // We hand the patterns through as a single parameter array, then OR a set
  // of ILIKE comparisons against each. Postgres' `ANY(... ILIKE ...)` would
  // be cleaner but isn't supported, so we expand client-side into one
  // placeholder per pattern.
  const patternPlaceholders = LLM_SOURCE_PATTERNS.map(
    (_, i) => `source_medium ILIKE $${i + 4}`
  ).join(" OR ");
  const llmClause = `(${patternPlaceholders})`;
  const llmArgs = LLM_SOURCE_PATTERNS;

  const baseArgs = (start: string, end: string): unknown[] => [
    clientIds,
    start,
    end,
    ...llmArgs,
  ];

  const [
    currentRows,
    priorRows,
    dailyRows,
    priorDailyRows,
    pageRows,
    sourceRows,
  ] = await Promise.all([
    // Current — flat sum, used for headline tiles + weighted eng rate.
    magnetQuery<AnyRow>(
      `SELECT COALESCE(SUM(sessions), 0)::bigint AS sessions,
              COALESCE(SUM(total_users), 0)::bigint AS total_users,
              COALESCE(SUM(event_count), 0)::bigint AS event_count,
              COALESCE(SUM(engagement_rate * sessions), 0)::float AS weighted_er
         FROM ga_source_medium_data
        WHERE id_client = ANY($1::int[])
          AND date >= $2::date AND date < $3::date
          AND ${llmClause}`,
      baseArgs(win.currentStart, win.currentEnd)
    ),
    // Prior period (same length).
    magnetQuery<AnyRow>(
      `SELECT COALESCE(SUM(sessions), 0)::bigint AS sessions,
              COALESCE(SUM(total_users), 0)::bigint AS total_users,
              COALESCE(SUM(event_count), 0)::bigint AS event_count,
              COALESCE(SUM(engagement_rate * sessions), 0)::float AS weighted_er
         FROM ga_source_medium_data
        WHERE id_client = ANY($1::int[])
          AND date >= $2::date AND date < $3::date
          AND ${llmClause}`,
      baseArgs(win.priorStart, win.priorEnd)
    ),
    // Daily current — drives the Sessions-vs-Events chart.
    magnetQuery<AnyRow>(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date,
              COALESCE(SUM(sessions), 0)::bigint AS sessions,
              COALESCE(SUM(total_users), 0)::bigint AS users,
              COALESCE(SUM(event_count), 0)::bigint AS event_count
         FROM ga_source_medium_data
        WHERE id_client = ANY($1::int[])
          AND date >= $2::date AND date < $3::date
          AND ${llmClause}
        GROUP BY date
        ORDER BY date ASC`,
      baseArgs(win.currentStart, win.currentEnd)
    ),
    // Daily prior — for the overlay line on the sparkline.
    magnetQuery<AnyRow>(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date,
              COALESCE(SUM(sessions), 0)::bigint AS sessions
         FROM ga_source_medium_data
        WHERE id_client = ANY($1::int[])
          AND date >= $2::date AND date < $3::date
          AND ${llmClause}
        GROUP BY date
        ORDER BY date ASC`,
      baseArgs(win.priorStart, win.priorEnd)
    ),
    // Per-(source, page) breakdown — bottom table.
    magnetQuery<AnyRow>(
      `SELECT TRIM(SPLIT_PART(source_medium, '/', 1)) AS source,
              COALESCE(page_title, '(unknown)') AS page_title,
              COALESCE(SUM(sessions), 0)::bigint AS sessions,
              COALESCE(SUM(total_users), 0)::bigint AS total_users,
              COALESCE(SUM(event_count), 0)::bigint AS event_count,
              COALESCE(SUM(engagement_rate * sessions), 0)::float AS weighted_er
         FROM ga_source_medium_data
        WHERE id_client = ANY($1::int[])
          AND date >= $2::date AND date < $3::date
          AND ${llmClause}
        GROUP BY source, page_title
        ORDER BY sessions DESC
        LIMIT 50`,
      baseArgs(win.currentStart, win.currentEnd)
    ),
    // Source rollup — for the donut.
    magnetQuery<AnyRow>(
      `SELECT TRIM(SPLIT_PART(source_medium, '/', 1)) AS source,
              COALESCE(SUM(sessions), 0)::bigint AS sessions,
              COALESCE(SUM(total_users), 0)::bigint AS total_users,
              COALESCE(SUM(event_count), 0)::bigint AS event_count
         FROM ga_source_medium_data
        WHERE id_client = ANY($1::int[])
          AND date >= $2::date AND date < $3::date
          AND ${llmClause}
        GROUP BY source
        ORDER BY sessions DESC
        LIMIT 15`,
      baseArgs(win.currentStart, win.currentEnd)
    ),
  ]);

  const buildSummary = (rows: AnyRow[]): LlmTrafficSummary => {
    const r = rows[0] ?? {};
    const sessions = num(r.sessions);
    const weighted = num(r.weighted_er);
    return {
      sessions,
      totalUsers: num(r.total_users),
      eventCount: num(r.event_count),
      engagementRate: sessions > 0 ? weighted / sessions : 0,
    };
  };

  return {
    summary: buildSummary(currentRows),
    priorSummary: buildSummary(priorRows),
    daily: dailyRows.map((r) => ({
      date: String(r.date),
      sessions: num(r.sessions),
      users: num(r.users),
      event_count: num(r.event_count),
    })),
    dailyPriorSessions: priorDailyRows.map((r) => ({ value: num(r.sessions) })),
    byPage: pageRows.map((r) => {
      const sessions = num(r.sessions);
      const weighted = num(r.weighted_er);
      return {
        source: str(r.source, "(direct)"),
        pageTitle: str(r.page_title),
        sessions,
        totalUsers: num(r.total_users),
        eventCount: num(r.event_count),
        engagementRate: sessions > 0 ? weighted / sessions : 0,
      };
    }),
    bySource: sourceRows.map((r) => ({
      source: str(r.source, "(direct)"),
      sessions: num(r.sessions),
      totalUsers: num(r.total_users),
      eventCount: num(r.event_count),
    })),
  };
}

// ── Aggregator ─────────────────────────────────────────────────────────────────

export async function computeDetailedAnalytics(
  clients: MagnetClient[],
  win: WindowRange,
  scopeLabel: string
): Promise<DetailedAnalytics> {
  const fbIds = clients.map((c) => c.fb_account_id).filter((v): v is string => !!v);
  const gaIds = clients.map((c) => c.google_ads_id).filter((v): v is string => !!v);
  const ghlIds = clients.map((c) => c.ghl_location_id).filter((v): v is string => !!v);
  const lsaIds = clients.flatMap((c) => splitLsaCustomerIds(c.lsa_customer_id));
  // Per-client metadata: only populated when scope is one client, so the
  // KPI panel renders only on the single-client filtered view.
  const perClientLsaIds =
    clients.length === 1 ? splitLsaCustomerIds(clients[0].lsa_customer_id) : [];
  const idClients = clients.map((c) => c.id);

  const [fbAds, googleAds, lsa, ghlForms, ghlCalls, gsc, ga, llm, bing] =
    await Promise.all([
      fbSection(fbIds, win),
      googleAdsSection(gaIds, win),
      lsaSection(lsaIds, perClientLsaIds, win),
      ghlFormsSection(ghlIds, win),
      ghlCallsSection(ghlIds, win),
      gscSection(idClients, win),
      gaSection(idClients, win),
      llmSection(idClients, win),
      bingSection(clients, win),
    ]);

  const totals: CombinedTotals = {
    totalSpend: fbAds.summary.spend + googleAds.summary.cost,
    totalLeads: ghlForms.summary.total + lsa.summary.total,
    totalCalls: ghlCalls.summary.total,
    totalSessions: ga.sessionsByChannel.reduce((s, r) => s + r.sessions, 0),
    totalImpressions:
      fbAds.summary.impressions + googleAds.summary.impressions + gsc.summary.impressions,
    totalClicks: fbAds.summary.clicks + googleAds.summary.clicks + gsc.summary.clicks,
    totalConversions:
      googleAds.summary.conversions + ghlForms.summary.total + lsa.summary.total,
    totalUsers: ga.summary.totalUsers,
  };

  return {
    configured: true,
    scopeLabel,
    totals,
    fbAds,
    googleAds,
    lsa,
    ghlForms,
    ghlCalls,
    gsc,
    bing,
    ga,
    llm,
  };
}

export function emptyDetailedAnalytics(scopeLabel: string): DetailedAnalytics {
  return {
    configured: false,
    scopeLabel,
    totals: {
      totalSpend: 0,
      totalLeads: 0,
      totalCalls: 0,
      totalSessions: 0,
      totalImpressions: 0,
      totalClicks: 0,
      totalConversions: 0,
      totalUsers: 0,
    },
    fbAds: emptyFb(),
    googleAds: emptyGoogleAds(),
    lsa: emptyLsa(),
    ghlForms: emptyForms(),
    ghlCalls: emptyCalls(),
    gsc: emptyGsc(),
    bing: emptyBing(false),
    ga: emptyGa(),
    llm: emptyLlm(),
  };
}
