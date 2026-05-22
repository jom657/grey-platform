# LSA Google API Integration — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a live, API-driven KPI panel to the existing Local Service Ads card on `/analytics` (single-client-filtered view only), pulling Charged Leads / Total Cost / Phone Calls / Connected Calls / Missed Calls / Cost-per-Lead / Reviews / Avg Rating directly from Google's Local Services REST API (`accountReports:search` + `detailedLeadReports:search`). Supports multiple LSA customer IDs per client via comma-separated values in the existing `clients.lsa_customer_id` magnet-DB column.

**Architecture:** Thin OAuth-authenticated REST client in `src/lib/lsa/` (oauth + api + types). One server action `getLsaKpis()` fans out per customer ID, optionally aggregates, returns a typed payload. New client component `LsaKpiPanel` renders at the top of `LsaSection.tsx` with its own date range + account picker. 15-min in-memory cache, full degradation when env vars are missing.

**Tech Stack:** Next.js 16 server actions, React 19 + `useTransition`, native `fetch` for Google REST, shadcn/ui (Input, Button, Select), Tailwind v4, lucide-react. No new npm deps.

**Branch:** `staging` (continue from current branch — no worktree needed; spec already committed at `0bb3572`).

**Spec:** `docs/superpowers/specs/2026-05-19-lsa-google-api-integration-design.md`

**Verification:** This codebase has no automated tests for the analytics module — the spec explicitly states manual verification. Every task ends with `npx tsc --noEmit` (or `npm run lint` for UI tasks) and a commit. Task 11 is the final browser-based verification pass.

---

## Files map

### New files
- `src/lib/lsa/oauth.ts` — OAuth access-token refresh (module-level cache)
- `src/lib/lsa/types.ts` — API response + UI-facing types
- `src/lib/lsa/api.ts` — `fetchAccountReport` + `fetchSmsLeadCount`, 15-min in-memory cache
- `src/actions/lsa.ts` — `getLsaKpis()` server action with per-account fan-out + aggregation
- `src/components/analytics/sections/LsaKpiPanel.tsx` — Client component: date range + account picker + 6 KPI tiles + reviews row

### Modified files
- `src/lib/magnet/detailed-types.ts` — add `customerIds: string[]` to `LsaSection` type
- `src/lib/magnet/detailed-queries.ts` — split comma-separated `lsa_customer_id`; thread per-client IDs into `LsaSection` payload (only when single-client scope)
- `src/components/analytics/sections/LsaSection.tsx` — render `<LsaKpiPanel customerIds={data.customerIds} />` above existing subsections
- `src/components/analytics/clients/ClientEditSheet.tsx` — add comma-separated hint under LSA Customer ID field
- `CLAUDE.md` — document `GOOGLE_ADS_*` env vars + LSA API integration

---

## Task 1: Thread `customerIds` through magnet-DB layer

**Files:**
- Modify: `src/lib/magnet/detailed-types.ts:116-125`
- Modify: `src/lib/magnet/detailed-queries.ts:398-465` (lsaSection — accept arg change, populate field)
- Modify: `src/lib/magnet/detailed-queries.ts:1003-1049` (computeDetailedAnalytics — pass scope info)

Why first: every downstream task depends on the section payload carrying the customer IDs the panel needs.

- [ ] **Step 1: Add `customerIds` to LsaSection type**

In `src/lib/magnet/detailed-types.ts`, find the `LsaSection` block (currently lines 116–125) and add `customerIds: string[]`:

```ts
export type LsaSection = {
  summary: LsaSummary;
  priorSummary?: LsaSummary;
  byType: { lead_type: string; count: number }[];
  byStatus: { lead_status: string; count: number }[];
  byCharged: { lead_charged: string; count: number }[];
  daily: { date: string; count: number }[];
  dailyPrior?: { value: number }[];
  recentMessages: { date: string; lead: string; message_text: string }[];
  /** Per-client LSA customer IDs. Populated ONLY when the dashboard is
   *  filtered to a single client; empty array on the all-clients view so
   *  the KPI panel knows to render nothing. */
  customerIds: string[];
};
```

- [ ] **Step 2: Update `emptyLsa()` to include the new field**

Find the `emptyLsa()` helper (search file for `function emptyLsa` in `detailed-queries.ts`) and add `customerIds: [],` to the returned object. If you can't locate it, search:

```bash
grep -n "function emptyLsa" src/lib/magnet/detailed-queries.ts
```

Add the field in the returned object so TS compiles after step 1.

- [ ] **Step 3: Add a `splitCustomerIds` helper at the top of detailed-queries.ts**

Add near the other helpers (right after the imports, before the first query function):

```ts
/** Split a comma-separated LSA customer_id string into a clean array. */
function splitCustomerIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
```

- [ ] **Step 4: Update `lsaSection()` to accept + return the per-client IDs**

Change the `lsaSection` signature (currently at line 398) to also receive the per-client IDs, and include them on the returned object. Replace the entire function header and the final `return` block:

```ts
async function lsaSection(
  customerIds: string[],
  perClientCustomerIds: string[],
  win: WindowRange
): Promise<LsaSection> {
  if (customerIds.length === 0) return emptyLsa();
  // ... existing Promise.all + parsing logic unchanged ...

  // At the end where it currently returns the section, add customerIds:
  return {
    summary,
    priorSummary,
    byType,
    byStatus,
    byCharged,
    daily,
    dailyPrior,
    recentMessages,
    customerIds: perClientCustomerIds,
  };
}
```

Note: the existing flat `customerIds` arg keeps powering the magnet-DB SQL queries (semantics unchanged). The new `perClientCustomerIds` is purely metadata for the UI.

- [ ] **Step 5: Update `computeDetailedAnalytics` to compute both arrays**

In `src/lib/magnet/detailed-queries.ts:1003-1049`, replace the `lsaIds` line and the `lsaSection(...)` call:

```ts
// OLD: const lsaIds = clients.map((c) => c.lsa_customer_id).filter((v): v is string => !!v);
// NEW:
const lsaIds = clients.flatMap((c) => splitCustomerIds(c.lsa_customer_id));
// Per-client metadata: only populated when scope is one client, so the
// KPI panel renders only on the filtered view.
const perClientLsaIds =
  clients.length === 1 ? splitCustomerIds(clients[0].lsa_customer_id) : [];
```

Then change the call:

```ts
// OLD: lsaSection(lsaIds, win),
// NEW:
lsaSection(lsaIds, perClientLsaIds, win),
```

- [ ] **Step 6: Type-check**

Run:

```bash
npx tsc --noEmit
```

Expected: PASS. (If `emptyLsa()` is defined further down the file and you missed updating it in step 2, TS will catch it here.)

- [ ] **Step 7: Commit**

```bash
git add src/lib/magnet/detailed-types.ts src/lib/magnet/detailed-queries.ts
git commit -m "feat(analytics): thread per-client LSA customer IDs into LsaSection payload

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: OAuth token refresh module

**Files:**
- Create: `src/lib/lsa/oauth.ts`

- [ ] **Step 1: Create `src/lib/lsa/oauth.ts`**

```ts
// Refresh OAuth access tokens for the Google Local Services API.
// Reuses a single in-memory token across requests; refreshes when within
// 5 minutes of expiry. Single-Railway-instance deploy means one token per
// process is sufficient.

type CachedToken = {
  accessToken: string;
  expiresAt: number; // epoch ms
};

const globalForLsa = globalThis as unknown as {
  lsaToken: CachedToken | undefined;
};

const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export class LsaOauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LsaOauthError";
  }
}

export function isLsaConfigured(): boolean {
  return !!(
    process.env.GOOGLE_ADS_CLIENT_ID &&
    process.env.GOOGLE_ADS_CLIENT_SECRET &&
    process.env.GOOGLE_ADS_REFRESH_TOKEN &&
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN &&
    process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID
  );
}

export async function getAccessToken(): Promise<string> {
  const clientId = process.env.GOOGLE_ADS_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new LsaOauthError(
      "Missing GOOGLE_ADS_CLIENT_ID / GOOGLE_ADS_CLIENT_SECRET / GOOGLE_ADS_REFRESH_TOKEN env vars."
    );
  }

  const cached = globalForLsa.lsaToken;
  const now = Date.now();
  if (cached && cached.expiresAt - REFRESH_BUFFER_MS > now) {
    return cached.accessToken;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new LsaOauthError(
      `OAuth refresh failed (${res.status}): ${text.slice(0, 200)}`
    );
  }

  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token || !json.expires_in) {
    throw new LsaOauthError("OAuth refresh returned an invalid response.");
  }

  globalForLsa.lsaToken = {
    accessToken: json.access_token,
    expiresAt: now + json.expires_in * 1000,
  };
  return json.access_token;
}
```

- [ ] **Step 2: Type-check**

```bash
npx tsc --noEmit
```

Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/lib/lsa/oauth.ts
git commit -m "feat(lsa): OAuth token refresh module for Google Local Services API

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: API types

**Files:**
- Create: `src/lib/lsa/types.ts`

- [ ] **Step 1: Create `src/lib/lsa/types.ts`**

```ts
// Types for the Google Local Services API and the aggregated shapes we
// expose to the UI.

/** Money type as returned by Google APIs (google.type.Money). */
export type GoogleMoney = {
  currencyCode: string;
  /** Integer dollars (or whatever the major currency unit is). String per spec. */
  units?: string;
  /** Nanos (10^-9). Combined with units gives the full amount. */
  nanos?: number;
};

/** Raw shape of one accountReport from accountReports:search. */
export type AccountReport = {
  accountId: string;
  businessName?: string;
  currentPeriodChargedLeads?: string;
  currentPeriodConnectedCalls?: string;
  currentPeriodPhoneCalls?: string;
  currentPeriodTotalCost?: GoogleMoney;
  previousPeriodChargedLeads?: string;
  previousPeriodConnectedCalls?: string;
  previousPeriodPhoneCalls?: string;
  previousPeriodTotalCost?: GoogleMoney;
  totalReview?: number;
  averageFiveStarRating?: number;
  averageWeeklyBudget?: number;
};

export type AccountReportSearchResponse = {
  accountReports?: AccountReport[];
};

/** UI-facing per-account block — fields normalized to numbers, money as decimal. */
export type LsaPerAccountReport = {
  customerId: string;
  businessName: string | null;
  currencyCode: string;
  chargedLeads: number;
  totalCost: number;
  phoneCalls: number;
  connectedCalls: number;
  missedCalls: number;
  costPerLead: number; // 0 when chargedLeads == 0
  smsMessages: number; // 0 when API not callable or returns nothing
  totalReviews: number;
  averageRating: number;
  prior: {
    chargedLeads: number;
    totalCost: number;
    phoneCalls: number;
    connectedCalls: number;
    missedCalls: number;
    costPerLead: number;
    smsMessages: number;
  };
};

/** Aggregated KPIs (either single account when mode='<customerId>' or summed when 'all'). */
export type LsaKpis = {
  currencyCode: string;
  chargedLeads: number;
  totalCost: number;
  phoneCalls: number;
  connectedCalls: number;
  missedCalls: number;
  costPerLead: number;
  smsMessages: number;
  totalReviews: number;
  averageRating: number;
  prior: {
    chargedLeads: number;
    totalCost: number;
    phoneCalls: number;
    connectedCalls: number;
    missedCalls: number;
    costPerLead: number;
    smsMessages: number;
  };
};

export type LsaAccountError = {
  customerId: string;
  message: string;
};

export class LsaApiError extends Error {
  customerId: string;
  status?: number;
  constructor(message: string, customerId: string, status?: number) {
    super(message);
    this.name = "LsaApiError";
    this.customerId = customerId;
    this.status = status;
  }
}
```

- [ ] **Step 2: Type-check + commit**

```bash
npx tsc --noEmit
git add src/lib/lsa/types.ts
git commit -m "feat(lsa): API + UI type definitions

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

Expected: PASS.

---

## Task 4: REST client + in-memory cache

**Files:**
- Create: `src/lib/lsa/api.ts`

- [ ] **Step 1: Create `src/lib/lsa/api.ts`**

```ts
import { getAccessToken } from "./oauth";
import {
  AccountReport,
  AccountReportSearchResponse,
  LsaApiError,
} from "./types";

const BASE = "https://localservices.googleapis.com/v1";
const CACHE_TTL_MS = 15 * 60 * 1000;

type CacheEntry<T> = { data: T; expiresAt: number };

const globalForLsaCache = globalThis as unknown as {
  lsaAccountReportCache: Map<string, CacheEntry<AccountReport | null>>;
  lsaSmsCountCache: Map<string, CacheEntry<number>>;
};

function getReportCache() {
  if (!globalForLsaCache.lsaAccountReportCache) {
    globalForLsaCache.lsaAccountReportCache = new Map();
  }
  return globalForLsaCache.lsaAccountReportCache;
}
function getSmsCache() {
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

function buildAccountReportUrl(
  managerCustomerId: string,
  customerId: string,
  startDate: string,
  endDate: string
): string {
  const s = dateParts(startDate);
  const e = dateParts(endDate);
  const query = `manager_customer_id:${managerCustomerId};customer_id:${customerId}`;
  const params = new URLSearchParams({
    query,
    "startDate.day": String(s.day),
    "startDate.month": String(s.month),
    "startDate.year": String(s.year),
    "endDate.day": String(e.day),
    "endDate.month": String(e.month),
    "endDate.year": String(e.year),
  });
  return `${BASE}/accountReports:search?${params.toString()}`;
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
  const params = new URLSearchParams({
    query,
    "startDate.day": String(s.day),
    "startDate.month": String(s.month),
    "startDate.year": String(s.year),
    "endDate.day": String(e.day),
    "endDate.month": String(e.month),
    "endDate.year": String(e.year),
    pageSize: "1", // we only need totalSize / counting, not the rows
  });
  return `${BASE}/detailedLeadReports:search?${params.toString()}`;
}

async function authedJson<T>(
  url: string,
  customerId: string
): Promise<T> {
  const token = await getAccessToken();
  const developerToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  if (!developerToken) {
    throw new LsaApiError("GOOGLE_ADS_DEVELOPER_TOKEN is not set.", customerId);
  }

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      "developer-token": developerToken,
    },
  });

  if (!res.ok) {
    const text = await res.text();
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
  const managerCustomerId = process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID;
  if (!managerCustomerId) {
    throw new LsaApiError(
      "GOOGLE_LSA_MANAGER_CUSTOMER_ID is not set.",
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
  const managerCustomerId = process.env.GOOGLE_LSA_MANAGER_CUSTOMER_ID;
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
    const json = await authedJson<{ totalSize?: number; detailedLeadReports?: unknown[] }>(
      url,
      customerId
    );
    const count = json.totalSize ?? json.detailedLeadReports?.length ?? 0;
    cache.set(key, { data: count, expiresAt: now + CACHE_TTL_MS });
    return count;
  } catch {
    // Best effort — Messages tile gracefully degrades to 0/—.
    return 0;
  }
}

/** Convert a GoogleMoney to a plain number (assumes 0 nanos most of the time). */
export function moneyToNumber(m: AccountReport["currentPeriodTotalCost"]): number {
  if (!m) return 0;
  const units = m.units ? Number(m.units) : 0;
  const nanos = m.nanos ? m.nanos / 1_000_000_000 : 0;
  return units + nanos;
}

/** Convert a number-string from the API to a number (fallback to 0). */
export function intOrZero(v: string | undefined): number {
  if (!v) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
```

- [ ] **Step 2: Type-check + commit**

```bash
npx tsc --noEmit
git add src/lib/lsa/api.ts
git commit -m "feat(lsa): REST client for accountReports + SMS lead counts with 15min cache

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

Expected: PASS.

---

## Task 5: `getLsaKpis` server action

**Files:**
- Create: `src/actions/lsa.ts`

- [ ] **Step 1: Create `src/actions/lsa.ts`**

```ts
"use server";

import { requireAdminOrManager } from "@/lib/agents/auth";
import {
  fetchAccountReport,
  fetchSmsLeadCount,
  intOrZero,
  moneyToNumber,
} from "@/lib/lsa/api";
import { isLsaConfigured } from "@/lib/lsa/oauth";
import {
  LsaApiError,
  LsaKpis,
  LsaPerAccountReport,
  LsaAccountError,
} from "@/lib/lsa/types";

export type LsaKpisResult =
  | {
      configured: false;
      reason: "env-vars-missing";
    }
  | {
      configured: true;
      mode: "all" | string; // string = a specific customerId
      windowLabel: string;
      kpis: LsaKpis;
      perAccount: LsaPerAccountReport[];
      errors: LsaAccountError[];
    };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function emptyKpis(): LsaKpis {
  return {
    currencyCode: "USD",
    chargedLeads: 0,
    totalCost: 0,
    phoneCalls: 0,
    connectedCalls: 0,
    missedCalls: 0,
    costPerLead: 0,
    smsMessages: 0,
    totalReviews: 0,
    averageRating: 0,
    prior: {
      chargedLeads: 0,
      totalCost: 0,
      phoneCalls: 0,
      connectedCalls: 0,
      missedCalls: 0,
      costPerLead: 0,
      smsMessages: 0,
    },
  };
}

async function loadAccount(
  customerId: string,
  startDate: string,
  endDate: string,
  bypassCache: boolean
): Promise<LsaPerAccountReport> {
  const [report, smsCount] = await Promise.all([
    fetchAccountReport(customerId, startDate, endDate, { bypassCache }),
    fetchSmsLeadCount(customerId, startDate, endDate, { bypassCache }),
  ]);

  const chargedLeads = intOrZero(report?.currentPeriodChargedLeads);
  const totalCost = moneyToNumber(report?.currentPeriodTotalCost);
  const phoneCalls = intOrZero(report?.currentPeriodPhoneCalls);
  const connectedCalls = intOrZero(report?.currentPeriodConnectedCalls);
  const missedCalls = Math.max(0, phoneCalls - connectedCalls);
  const costPerLead = chargedLeads > 0 ? totalCost / chargedLeads : 0;

  const priorCharged = intOrZero(report?.previousPeriodChargedLeads);
  const priorCost = moneyToNumber(report?.previousPeriodTotalCost);
  const priorPhone = intOrZero(report?.previousPeriodPhoneCalls);
  const priorConnected = intOrZero(report?.previousPeriodConnectedCalls);
  const priorMissed = Math.max(0, priorPhone - priorConnected);
  const priorCpl = priorCharged > 0 ? priorCost / priorCharged : 0;

  return {
    customerId,
    businessName: report?.businessName ?? null,
    currencyCode: report?.currentPeriodTotalCost?.currencyCode ?? "USD",
    chargedLeads,
    totalCost,
    phoneCalls,
    connectedCalls,
    missedCalls,
    costPerLead,
    smsMessages: smsCount,
    totalReviews: report?.totalReview ?? 0,
    averageRating: report?.averageFiveStarRating ?? 0,
    prior: {
      chargedLeads: priorCharged,
      totalCost: priorCost,
      phoneCalls: priorPhone,
      connectedCalls: priorConnected,
      missedCalls: priorMissed,
      costPerLead: priorCpl,
      // SMS prior period isn't returned by the API; leave 0 (Messages tile
      // simply doesn't show a delta arrow).
      smsMessages: 0,
    },
  };
}

function aggregate(accounts: LsaPerAccountReport[]): LsaKpis {
  if (accounts.length === 0) return emptyKpis();
  const currencyCode =
    accounts.find((a) => a.currencyCode)?.currencyCode ?? "USD";

  const totals = accounts.reduce(
    (acc, a) => {
      acc.chargedLeads += a.chargedLeads;
      acc.totalCost += a.totalCost;
      acc.phoneCalls += a.phoneCalls;
      acc.connectedCalls += a.connectedCalls;
      acc.missedCalls += a.missedCalls;
      acc.smsMessages += a.smsMessages;
      acc.totalReviews += a.totalReviews;
      // weighted-avg numerator/denominator
      acc.ratingWeighted += a.averageRating * a.totalReviews;
      acc.ratingDenominator += a.totalReviews;

      acc.prior.chargedLeads += a.prior.chargedLeads;
      acc.prior.totalCost += a.prior.totalCost;
      acc.prior.phoneCalls += a.prior.phoneCalls;
      acc.prior.connectedCalls += a.prior.connectedCalls;
      acc.prior.missedCalls += a.prior.missedCalls;
      acc.prior.smsMessages += a.prior.smsMessages;
      return acc;
    },
    {
      chargedLeads: 0,
      totalCost: 0,
      phoneCalls: 0,
      connectedCalls: 0,
      missedCalls: 0,
      smsMessages: 0,
      totalReviews: 0,
      ratingWeighted: 0,
      ratingDenominator: 0,
      prior: {
        chargedLeads: 0,
        totalCost: 0,
        phoneCalls: 0,
        connectedCalls: 0,
        missedCalls: 0,
        smsMessages: 0,
      },
    }
  );

  const costPerLead =
    totals.chargedLeads > 0 ? totals.totalCost / totals.chargedLeads : 0;
  const priorCpl =
    totals.prior.chargedLeads > 0
      ? totals.prior.totalCost / totals.prior.chargedLeads
      : 0;
  const averageRating =
    totals.ratingDenominator > 0
      ? totals.ratingWeighted / totals.ratingDenominator
      : 0;

  return {
    currencyCode,
    chargedLeads: totals.chargedLeads,
    totalCost: totals.totalCost,
    phoneCalls: totals.phoneCalls,
    connectedCalls: totals.connectedCalls,
    missedCalls: totals.missedCalls,
    costPerLead,
    smsMessages: totals.smsMessages,
    totalReviews: totals.totalReviews,
    averageRating,
    prior: {
      chargedLeads: totals.prior.chargedLeads,
      totalCost: totals.prior.totalCost,
      phoneCalls: totals.prior.phoneCalls,
      connectedCalls: totals.prior.connectedCalls,
      missedCalls: totals.prior.missedCalls,
      costPerLead: priorCpl,
      smsMessages: totals.prior.smsMessages,
    },
  };
}

export async function getLsaKpis(input: {
  customerIds: string[];
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  mode: "all" | string; // "all" or a specific customer ID
  bypassCache?: boolean;
}): Promise<LsaKpisResult> {
  await requireAdminOrManager();

  if (!isLsaConfigured()) {
    return { configured: false, reason: "env-vars-missing" };
  }

  if (!ISO_DATE.test(input.startDate) || !ISO_DATE.test(input.endDate)) {
    throw new Error("startDate / endDate must be YYYY-MM-DD");
  }
  if (input.endDate < input.startDate) {
    throw new Error("endDate must be on or after startDate");
  }

  const ids = input.customerIds.filter((id) => id && id.trim().length > 0);
  const targetIds =
    input.mode === "all"
      ? ids
      : ids.filter((id) => id === input.mode);

  const settled = await Promise.allSettled(
    targetIds.map((id) =>
      loadAccount(id, input.startDate, input.endDate, !!input.bypassCache)
    )
  );

  const perAccount: LsaPerAccountReport[] = [];
  const errors: LsaAccountError[] = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") {
      perAccount.push(r.value);
    } else {
      const id = targetIds[i];
      const message =
        r.reason instanceof LsaApiError
          ? r.reason.message
          : r.reason instanceof Error
            ? r.reason.message
            : "Unknown error";
      errors.push({ customerId: id, message });
    }
  });

  const kpis = aggregate(perAccount);
  const windowLabel = `${input.startDate} → ${input.endDate}`;

  return {
    configured: true,
    mode: input.mode,
    windowLabel,
    kpis,
    perAccount,
    errors,
  };
}
```

- [ ] **Step 2: Type-check + commit**

```bash
npx tsc --noEmit
git add src/actions/lsa.ts
git commit -m "feat(lsa): getLsaKpis server action with per-account fan-out + aggregation

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

Expected: PASS.

---

## Task 6: `LsaKpiPanel` component

**Files:**
- Create: `src/components/analytics/sections/LsaKpiPanel.tsx`

- [ ] **Step 1: Create `src/components/analytics/sections/LsaKpiPanel.tsx`**

```tsx
"use client";

import { useEffect, useState, useTransition } from "react";
import { RefreshCw, AlertCircle } from "lucide-react";
import { getLsaKpis, type LsaKpisResult } from "@/actions/lsa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MetricTile,
  Subsection,
  SUBCARD_CHROME,
  fmtMoney,
  fmtNum,
  fmtDecimal,
} from "../primitives";

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function LsaKpiPanel({ customerIds }: { customerIds: string[] }) {
  // Renders nothing on the all-clients view (upstream passes []).
  if (customerIds.length === 0) return null;

  const [startDate, setStartDate] = useState<string>(() => isoDaysAgo(30));
  const [endDate, setEndDate] = useState<string>(() => todayIso());
  const [mode, setMode] = useState<string>("all");
  const [data, setData] = useState<LsaKpisResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = (opts?: { bypassCache?: boolean }) => {
    setLoadError(null);
    startTransition(async () => {
      try {
        const result = await getLsaKpis({
          customerIds,
          startDate,
          endDate,
          mode,
          bypassCache: opts?.bypassCache,
        });
        setData(result);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "Failed to load LSA data");
      }
    });
  };

  // Initial load + re-load when mode changes (date changes require Filter click).
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  if (data && !data.configured) {
    return (
      <Subsection label="Live API metrics">
        <div className={`${SUBCARD_CHROME} p-4 text-[12.5px] text-muted-foreground`}>
          <p className="font-medium text-foreground/80 mb-1">
            LSA API not configured
          </p>
          <p>
            Set <code className="font-mono text-[11px]">GOOGLE_ADS_CLIENT_ID</code>,{" "}
            <code className="font-mono text-[11px]">GOOGLE_ADS_CLIENT_SECRET</code>,{" "}
            <code className="font-mono text-[11px]">GOOGLE_ADS_REFRESH_TOKEN</code>,{" "}
            <code className="font-mono text-[11px]">GOOGLE_ADS_DEVELOPER_TOKEN</code>, and{" "}
            <code className="font-mono text-[11px]">GOOGLE_LSA_MANAGER_CUSTOMER_ID</code>{" "}
            to enable live LSA metrics.
          </p>
        </div>
      </Subsection>
    );
  }

  const kpis = data?.configured ? data.kpis : null;
  const showSingleAccount = customerIds.length === 1;

  return (
    <Subsection
      label="Live API metrics"
      hint={data?.configured ? data.windowLabel : "Charged leads, cost, calls"}
    >
      {/* Controls row */}
      <div className="flex flex-wrap items-end gap-3 mb-3">
        {!showSingleAccount && (
          <div className="flex flex-col gap-1">
            <Label className="text-[11px] uppercase tracking-wide text-muted-foreground">
              Account
            </Label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              disabled={pending}
              className="h-8 rounded-md border border-border/60 bg-background px-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="all">All accounts ({customerIds.length})</option>
              {customerIds.map((id) => (
                <option key={id} value={id}>
                  #{id}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label className="text-[11px] uppercase tracking-wide text-muted-foreground">
            From
          </Label>
          <Input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            disabled={pending}
            className="h-8 w-[150px] text-[13px]"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label className="text-[11px] uppercase tracking-wide text-muted-foreground">
            To
          </Label>
          <Input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            disabled={pending}
            className="h-8 w-[150px] text-[13px]"
          />
        </div>
        <Button
          size="sm"
          onClick={() => load()}
          disabled={pending}
          className="h-8"
        >
          Filter
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => load({ bypassCache: true })}
          disabled={pending}
          className="h-8 w-8 p-0"
          title="Refresh (bypass cache)"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {/* Per-account error banners */}
      {data?.configured && data.errors.length > 0 && (
        <div className="mb-3 space-y-1.5">
          {data.errors.map((err) => (
            <div
              key={err.customerId}
              className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/[0.06] px-3 py-1.5 text-[12px] text-amber-700 dark:text-amber-300"
            >
              <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>
                Couldn&apos;t load account <span className="font-mono">#{err.customerId}</span>: {err.message}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Top-level load error */}
      {loadError && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/[0.06] px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-300">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* KPI grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <MetricTile
          label="Charged leads"
          accent="emerald"
          value={kpis ? fmtNum(kpis.chargedLeads) : "—"}
          prior={kpis ? fmtNum(kpis.prior.chargedLeads) : undefined}
          currentRaw={kpis?.chargedLeads}
          priorRaw={kpis?.prior.chargedLeads}
        />
        <MetricTile
          label="Total cost"
          accent="emerald"
          value={kpis ? fmtMoney(kpis.totalCost) : "—"}
          prior={kpis ? fmtMoney(kpis.prior.totalCost) : undefined}
          currentRaw={kpis?.totalCost}
          priorRaw={kpis?.prior.totalCost}
          positiveIsGood={false}
        />
        <MetricTile
          label="Phone calls"
          accent="emerald"
          value={kpis ? fmtNum(kpis.phoneCalls) : "—"}
          prior={kpis ? fmtNum(kpis.prior.phoneCalls) : undefined}
          currentRaw={kpis?.phoneCalls}
          priorRaw={kpis?.prior.phoneCalls}
        />
        <MetricTile
          label="Connected calls"
          accent="emerald"
          value={kpis ? fmtNum(kpis.connectedCalls) : "—"}
          prior={kpis ? fmtNum(kpis.prior.connectedCalls) : undefined}
          currentRaw={kpis?.connectedCalls}
          priorRaw={kpis?.prior.connectedCalls}
        />
        <MetricTile
          label="Missed calls"
          accent="rose"
          value={kpis ? fmtNum(kpis.missedCalls) : "—"}
          prior={kpis ? fmtNum(kpis.prior.missedCalls) : undefined}
          currentRaw={kpis?.missedCalls}
          priorRaw={kpis?.prior.missedCalls}
          positiveIsGood={false}
        />
        <MetricTile
          label="Cost / lead"
          accent="emerald"
          value={kpis && kpis.chargedLeads > 0 ? fmtMoney(kpis.costPerLead) : "—"}
          prior={
            kpis && kpis.prior.chargedLeads > 0
              ? fmtMoney(kpis.prior.costPerLead)
              : undefined
          }
          currentRaw={kpis?.chargedLeads ? kpis.costPerLead : undefined}
          priorRaw={
            kpis?.prior.chargedLeads ? kpis.prior.costPerLead : undefined
          }
          positiveIsGood={false}
        />
      </div>

      {/* Reviews + Messages row */}
      {kpis && (
        <div className="mt-3 flex flex-wrap items-center gap-4 text-[12.5px] text-muted-foreground">
          <span>
            Reviews:{" "}
            <span className="font-semibold text-foreground/80 tabular-nums">
              {fmtNum(kpis.totalReviews)}
            </span>
          </span>
          <span>
            ⭐{" "}
            <span className="font-semibold text-foreground/80 tabular-nums">
              {kpis.averageRating > 0 ? fmtDecimal(kpis.averageRating, 1) : "—"}
            </span>
          </span>
          <span>
            Messages:{" "}
            <span className="font-semibold text-foreground/80 tabular-nums">
              {kpis.smsMessages > 0 ? fmtNum(kpis.smsMessages) : "—"}
            </span>
          </span>
        </div>
      )}
    </Subsection>
  );
}
```

- [ ] **Step 2: Type-check + lint**

```bash
npx tsc --noEmit && npm run lint
```

Expected: PASS. If `MetricTile` or `Subsection` accept slightly different prop names than shown, check `src/components/analytics/primitives.tsx` and adjust call sites.

- [ ] **Step 3: Commit**

```bash
git add src/components/analytics/sections/LsaKpiPanel.tsx
git commit -m "feat(analytics): LsaKpiPanel — date range + account picker + 6 KPI tiles

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Mount `LsaKpiPanel` inside `LsaSection`

**Files:**
- Modify: `src/components/analytics/sections/LsaSection.tsx`

- [ ] **Step 1: Import and render the panel**

At the top of `src/components/analytics/sections/LsaSection.tsx`, add the import:

```tsx
import { LsaKpiPanel } from "./LsaKpiPanel";
```

Then inside the `<AnalyticsCard>` body, immediately after the `<SectionHeader … />` (currently followed by the "Headline metrics" Subsection), insert:

```tsx
<LsaKpiPanel customerIds={data.customerIds} />
```

The result should read:

```tsx
<AnalyticsCard accent="emerald" variant="container" className="scroll-mt-24">
  <SectionHeader
    icon={MapPin}
    title="Local Service Ads"
    subtitle="Leads & messages from Google LSA"
  />

  <LsaKpiPanel customerIds={data.customerIds} />

  <Subsection label="Headline metrics" hint="vs equal-length prior period">
    {/* existing tiles ... */}
```

The panel internally short-circuits to `null` when `customerIds.length === 0`, so the all-clients view renders identically to before.

- [ ] **Step 2: Type-check + lint + commit**

```bash
npx tsc --noEmit && npm run lint
git add src/components/analytics/sections/LsaSection.tsx
git commit -m "feat(analytics): mount LsaKpiPanel at top of Local Service Ads section

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

Expected: PASS.

---

## Task 8: Hint on LSA Customer ID field

**Files:**
- Modify: `src/components/analytics/clients/ClientEditSheet.tsx` (around lines 235-241)

- [ ] **Step 1: Replace the LSA Customer ID `<TextField>` with a hint-equipped version**

Find the existing block:

```tsx
<TextField
  name="lsa_customer_id"
  label="LSA Customer ID"
  register={register}
  errors={errors}
/>
```

Replace with:

```tsx
<div className="col-span-2">
  <TextField
    name="lsa_customer_id"
    label="LSA Customer ID"
    full
    register={register}
    errors={errors}
  />
  <p className="mt-1 text-[11px] text-muted-foreground">
    Multiple LSA accounts? Separate IDs with commas (e.g.{" "}
    <code className="font-mono">1705360921,1234567890</code>).
  </p>
</div>
```

This bumps the field to full-width so the hint reads cleanly. The other two-column platform IDs in that section stay where they are.

- [ ] **Step 2: Type-check + lint + commit**

```bash
npx tsc --noEmit && npm run lint
git add src/components/analytics/clients/ClientEditSheet.tsx
git commit -m "feat(analytics): comma-separated hint on LSA Customer ID field

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

Expected: PASS.

---

## Task 9: Document env vars + integration in CLAUDE.md

**Files:**
- Modify: `CLAUDE.md` (Environment Variables section + Analytics Module section)

- [ ] **Step 1: Add env vars to the Environment Variables block**

In `CLAUDE.md`, find the `# Analytics — read connection ...` section and add directly below it:

```env
# Analytics — Google Local Services API (LSA) live KPIs.
# When any of these are missing, the LSA KPI panel renders a
# "Not configured" notice; the magnet-DB-driven LSA sub-cards still work.
GOOGLE_ADS_CLIENT_ID="..."
GOOGLE_ADS_CLIENT_SECRET="..."
GOOGLE_ADS_REFRESH_TOKEN="..."       # must include adwords scope
GOOGLE_ADS_DEVELOPER_TOKEN="..."     # Google Ads developer token
GOOGLE_LSA_MANAGER_CUSTOMER_ID="6530692280"
```

- [ ] **Step 2: Update Analytics Module bullets**

In the same file, find the "Analytics Module" section. Under the **Files** subsection (look for the `**Lib (DB-facing)**` bullet), add a new bullet just below it:

```markdown
- **Lib (LSA live API)**: `src/lib/lsa/{oauth,api,types}.ts` — OAuth-authenticated client for Google Local Services `accountReports:search` + `detailedLeadReports:search`, with a 15-min in-memory cache. Read-only.
- **LSA actions**: `src/actions/lsa.ts` — `getLsaKpis()` server action (admin/manager). Fans out per LSA customer ID, optionally aggregates across multiple accounts per client. Returns `{ configured: false }` when env vars are missing.
- **LSA panel**: `src/components/analytics/sections/LsaKpiPanel.tsx` — client component rendered at the top of the existing LSA section. Owns its own date range (default last 30 days, independent of the global window) and account picker (when client has multiple comma-separated `lsa_customer_id` values). Renders only on the single-client filtered view (`/analytics?clientId=X`); hidden on the all-clients overview.
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: env vars + module notes for LSA Google API integration

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 10: Browser smoke verification (manual)

No automated tests exist for analytics in this codebase — verification is browser-based per the spec.

- [ ] **Step 1: Start the dev server**

```bash
npm run dev
```

Wait for `Ready in …` from Next. Visit `http://localhost:3000/analytics`.

- [ ] **Step 2: Verify the all-clients view is unchanged**

Open `/analytics` with no `?clientId=` param. Scroll to the Local Service Ads card. The new "Live API metrics" subsection must **NOT** appear (since `customerIds = []`). The existing sub-cards (Headline metrics, Daily leads, By type / status / charged, Recent messages) must render exactly as before.

- [ ] **Step 3: Verify single-client view shows the new panel**

In the header, click the client filter chip and pick a client that has an LSA customer ID set in the magnet DB. URL becomes `/analytics?clientId=X`. The LSA card now shows the new "Live API metrics" subsection at the top with:
  - Date pickers defaulted to last 30 days
  - "All accounts (N)" dropdown (or no dropdown if only one ID)
  - Filter + ↻ buttons
  - 6 KPI tiles (Charged leads, Total cost, Phone calls, Connected calls, Missed calls, Cost / lead)
  - Reviews + ⭐ + Messages row below

Values should match what's visible in your existing Magnet Marketing LSA reporting dashboard for that client.

- [ ] **Step 4: Verify date range refetch**

Change the From date back a few days, click **Filter**. Tiles re-render with new values. The Filter button shows the disabled state during the transition.

- [ ] **Step 5: Verify cache + refresh**

Click **Filter** with the same date range — should respond instantly (cache hit). Click the **↻** button — should hit the API again (visible delay, ~500ms-1s).

- [ ] **Step 6: Verify multi-account aggregation**

Open `/analytics/clients`, edit one client, add a second comma-separated LSA customer ID, save. Navigate to `/analytics?clientId=<that-client>`. The account dropdown now shows three options ("All accounts (2)", "#id1", "#id2"). "All accounts" should sum tiles; switching to a single account narrows them.

- [ ] **Step 7: Verify "Not configured" fallback**

Temporarily comment out `GOOGLE_ADS_DEVELOPER_TOKEN` in `.env.local`, restart dev server, reload a single-client `/analytics?clientId=X` page. The "Live API metrics" subsection should render the "LSA API not configured" notice. Existing magnet-DB sub-cards below must still render normally. Restore the env var when done.

- [ ] **Step 8: Verify both light + dark modes**

Toggle the theme (top-right). KPI tiles must inherit the standard sub-card chrome in both modes — no white-on-white or transparent backgrounds.

- [ ] **Step 9: Final type-check + lint**

```bash
npx tsc --noEmit && npm run lint
```

Expected: PASS.

- [ ] **Step 10: Final summary commit (only if verification surfaced fixes)**

If steps 2-8 required any tweaks, commit them with a descriptive message. Otherwise, skip — the prior commits stand.

---

## Self-review notes

- **Spec coverage:** Tasks 1–9 implement every "In scope" bullet of the spec. Task 10 covers the manual verification checklist. The single-client-only render rule (added during spec self-review) is enforced in Task 1 step 5 (`perClientLsaIds = … : []`) and Task 6 step 1 (early `return null`).
- **No placeholders:** Every step shows the exact code or command. The hint copy, error messages, and KPI tile labels are all final.
- **Type consistency:** `LsaKpis`, `LsaPerAccountReport`, `LsaAccountError`, `LsaApiError`, `LsaOauthError` are all defined in Task 3 and referenced by name in Tasks 4-6. The `customerIds: string[]` field added in Task 1 step 1 is read in Task 7 (`data.customerIds`) and passed unchanged to Task 6's `LsaKpiPanel` prop.
- **YAGNI:** No background sync, no DB cache, no per-account labels, no quota dashboard, no project-level mounting — all explicitly out of scope.
