import {
  agencyForLsaCustomer,
  agencyManagerId,
  dropAgencyGoogleToken,
  getAgencyGoogleToken,
} from "@/lib/agencies/google";
import { adsDeveloperToken } from "./oauth";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import {
  AccountReport,
  AccountReportSearchResponse,
  LsaApiError,
} from "./types";

const BASE = "https://localservices.googleapis.com/v1";
const CACHE_TTL_MS = 15 * 60 * 1000;

type CacheEntry<T> = { data: T; expiresAt: number };

const globalForLsaCache = globalThis as unknown as {
  lsaAccountReportCache: Map<string, CacheEntry<AccountReport | null>> | undefined;
  lsaSmsCountCache: Map<string, CacheEntry<number>> | undefined;
};

function getReportCache(): Map<string, CacheEntry<AccountReport | null>> {
  if (!globalForLsaCache.lsaAccountReportCache) {
    globalForLsaCache.lsaAccountReportCache = new Map();
  }
  return globalForLsaCache.lsaAccountReportCache;
}
function getSmsCache(): Map<string, CacheEntry<number>> {
  if (!globalForLsaCache.lsaSmsCountCache) {
    globalForLsaCache.lsaSmsCountCache = new Map();
  }
  return globalForLsaCache.lsaSmsCountCache;
}

function reportCacheKey(customerId: string, startDate: string, endDate: string) {
  return `${customerId}|${startDate}|${endDate}`;
}

/** Parse a YYYY-MM-DD into the day/month/year params Google expects. */
function dateParts(iso: string): { day: number; month: number; year: number } {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) throw new Error(`Invalid ISO date: ${iso}`);
  return { day: d, month: m, year: y };
}

// Google's Local Services API expects `:` and `;` in the `query` param to be
// LITERAL, not percent-encoded. URLSearchParams encodes them, so we build
// the query string by hand and only encode user-controlled segments.
function buildAccountReportUrl(
  managerCustomerId: string,
  customerId: string,
  startDate: string,
  endDate: string
): string {
  const s = dateParts(startDate);
  const e = dateParts(endDate);
  const query = `manager_customer_id:${managerCustomerId};customer_id:${customerId}`;
  return (
    `${BASE}/accountReports:search` +
    `?query=${query}` +
    `&startDate.day=${s.day}&startDate.month=${s.month}&startDate.year=${s.year}` +
    `&endDate.day=${e.day}&endDate.month=${e.month}&endDate.year=${e.year}`
  );
}

function buildDetailedLeadReportsUrl(
  managerCustomerId: string,
  customerId: string,
  startDate: string,
  endDate: string,
  leadType?: string
): string {
  const s = dateParts(startDate);
  const e = dateParts(endDate);
  const baseQuery = `manager_customer_id:${managerCustomerId};customer_id:${customerId}`;
  const query = leadType ? `${baseQuery};lead_type:${leadType}` : baseQuery;
  return (
    `${BASE}/detailedLeadReports:search` +
    `?query=${query}` +
    `&startDate.day=${s.day}&startDate.month=${s.month}&startDate.year=${s.year}` +
    `&endDate.day=${e.day}&endDate.month=${e.month}&endDate.year=${e.year}` +
    `&pageSize=1`
  );
}

/** The agency that owns this customer id (house agency when no client lists it). */
async function agencyOf(customerId: string): Promise<string> {
  return (await agencyForLsaCustomer(customerId)) ?? HOUSE_AGENCY_ID;
}

/** The manager account a report runs under: the owning agency's (Magnet's included). */
async function managerFor(customerId: string): Promise<string | undefined> {
  return agencyManagerId(await agencyOf(customerId));
}

async function authedJson<T>(url: string, customerId: string, retried = false): Promise<T> {
  const agencyId = await agencyOf(customerId);
  const token = await getAgencyGoogleToken(agencyId, "GOOGLE_ADS");
  const developerToken = adsDeveloperToken();

  // Local Services API only requires OAuth2; developer-token is optional
  // and only sent when explicitly configured.
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (developerToken) headers["developer-token"] = developerToken;

  const res = await fetch(url, { headers });

  // A cached agency token can die early; refreshing notices a revoked grant.
  if (res.status === 401 && !retried) {
    dropAgencyGoogleToken(agencyId, "GOOGLE_ADS");
    return authedJson<T>(url, customerId, true);
  }

  if (!res.ok) {
    const text = await res.text();
    // Server-side log helps debug Google's vague "INTERNAL" errors — the
    // URL it complained about is right here. Strips the OAuth token.
    console.error(
      `[lsa] ${res.status} ${url.replace(/access_token=[^&]+/, "access_token=***")} :: ${text.slice(0, 300)}`
    );
    throw new LsaApiError(
      `LSA API ${res.status}: ${text.slice(0, 200)}`,
      customerId,
      res.status
    );
  }
  return (await res.json()) as T;
}

/**
 * Fetch a single account report. Returns `null` when the API returns no
 * report for this customer/window (treated as a zero-result success).
 */
export async function fetchAccountReport(
  customerId: string,
  startDate: string,
  endDate: string,
  opts?: { bypassCache?: boolean }
): Promise<AccountReport | null> {
  const managerCustomerId = await managerFor(customerId);
  if (!managerCustomerId) {
    throw new LsaApiError(
      "This agency's Google Ads manager account isn't connected.",
      customerId
    );
  }

  const cache = getReportCache();
  const key = reportCacheKey(customerId, startDate, endDate);
  const now = Date.now();
  if (!opts?.bypassCache) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now) return hit.data;
  }

  const url = buildAccountReportUrl(
    managerCustomerId,
    customerId,
    startDate,
    endDate
  );
  const payload = await authedJson<AccountReportSearchResponse>(url, customerId);
  const report = payload.accountReports?.[0] ?? null;

  cache.set(key, { data: report, expiresAt: now + CACHE_TTL_MS });
  return report;
}

/**
 * Best-effort SMS lead count via detailedLeadReports:search. Returns 0 on
 * any failure so callers can still render the rest of the panel.
 */
export async function fetchSmsLeadCount(
  customerId: string,
  startDate: string,
  endDate: string,
  opts?: { bypassCache?: boolean }
): Promise<number> {
  const managerCustomerId = await managerFor(customerId);
  if (!managerCustomerId) return 0;

  const cache = getSmsCache();
  const key = `${customerId}|${startDate}|${endDate}|SMS`;
  const now = Date.now();
  if (!opts?.bypassCache) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now) return hit.data;
  }

  try {
    const url = buildDetailedLeadReportsUrl(
      managerCustomerId,
      customerId,
      startDate,
      endDate,
      "SMS"
    );
    // detailedLeadReports:search returns { detailedLeadReports: [...], totalSize? }
    // We just need totalSize for the count.
    const json = await authedJson<{
      totalSize?: number;
      detailedLeadReports?: unknown[];
    }>(url, customerId);
    const count = json.totalSize ?? json.detailedLeadReports?.length ?? 0;
    cache.set(key, { data: count, expiresAt: now + CACHE_TTL_MS });
    return count;
  } catch {
    // Best effort — Messages tile gracefully degrades to 0/—.
    return 0;
  }
}

/**
 * The cost field can come back either as a plain number (current API
 * behavior) or as a google.type.Money object {currencyCode, units, nanos}
 * depending on the API surface version. Handle both.
 */
export function moneyToNumber(
  m: AccountReport["currentPeriodTotalCost"] | number | string | undefined
): number {
  if (m == null) return 0;
  if (typeof m === "number") return Number.isFinite(m) ? m : 0;
  if (typeof m === "string") {
    const n = Number(m);
    return Number.isFinite(n) ? n : 0;
  }
  const units = m.units ? Number(m.units) : 0;
  const nanos = m.nanos ? m.nanos / 1_000_000_000 : 0;
  return units + nanos;
}

/** Convert a number-ish from the API (string OR number) to a JS number. */
export function intOrZero(v: string | number | undefined | null): number {
  if (v == null) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
