// Per-section "is there anything to show?" predicates. A section is hidden
// from the dashboard when both the current AND prior period have zero
// activity — the typical signal that the platform isn't linked for this
// client. We check prior too so an active client with a quiet window still
// renders the section (with the zero values in context).
//
// These run on already-fetched DetailedAnalytics blocks, so there's no
// extra DB cost.

import type {
  FbAdsSection,
  GaSection,
  GhlCallsSection,
  GhlFormsSection,
  GoogleAdsSection,
  GscSection,
  LsaSection,
} from "@/lib/analytics/detailed-types";

export function isFbAdsEmpty(d: FbAdsSection): boolean {
  const cur = d.summary;
  const pri = d.priorSummary;
  const curZero =
    cur.spend === 0 &&
    cur.impressions === 0 &&
    cur.clicks === 0 &&
    cur.leads === 0;
  if (!curZero) return false;
  if (!pri) return d.perAccount.length === 0;
  return (
    pri.spend === 0 &&
    pri.impressions === 0 &&
    pri.clicks === 0 &&
    pri.leads === 0
  );
}

export function isGoogleAdsEmpty(d: GoogleAdsSection): boolean {
  const cur = d.summary;
  const pri = d.priorSummary;
  const curZero =
    cur.cost === 0 &&
    cur.impressions === 0 &&
    cur.clicks === 0 &&
    cur.conversions === 0;
  if (!curZero) return false;
  if (!pri) return d.perCampaign.length === 0;
  return (
    pri.cost === 0 &&
    pri.impressions === 0 &&
    pri.clicks === 0 &&
    pri.conversions === 0
  );
}

export function isLsaEmpty(d: LsaSection): boolean {
  const cur = d.summary.total;
  const pri = d.priorSummary?.total ?? 0;
  // customerIds means LSA is wired up even if the window happens to be empty
  // — show the section so the user can verify it's connected.
  if (d.customerIds.length > 0) return false;
  return cur === 0 && pri === 0;
}

export function isGhlFormsEmpty(d: GhlFormsSection): boolean {
  const cur = d.summary.total;
  const pri = d.priorSummary?.total ?? 0;
  return cur === 0 && pri === 0;
}

export function isGhlCallsEmpty(d: GhlCallsSection): boolean {
  const cur = d.summary.total;
  const pri = d.priorSummary?.total ?? 0;
  return cur === 0 && pri === 0;
}

export function isGscEmpty(d: GscSection): boolean {
  const cur = d.summary;
  const pri = d.priorSummary;
  const curZero = cur.clicks === 0 && cur.impressions === 0;
  if (!curZero) return false;
  if (!pri) return true;
  return pri.clicks === 0 && pri.impressions === 0;
}

export function isGaEmpty(d: GaSection): boolean {
  const cur = d.summary;
  const pri = d.priorSummary;
  const curZero =
    cur.activeUsers === 0 &&
    cur.totalUsers === 0 &&
    cur.eventCount === 0;
  if (!curZero) return false;
  if (!pri) return true;
  return (
    pri.activeUsers === 0 &&
    pri.totalUsers === 0 &&
    pri.eventCount === 0
  );
}
