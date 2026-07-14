# Rank Tracker (live SERP positions) — Design

**Date:** 2026-06-24
**Status:** Approved — response shape verified via live probe. Implementing.
**Roadmap item:** Tier 2 #11 of the Analytics SEO roadmap.

## Goal

A single-client **"Rank Tracker"** tab showing live Google SERP positions for the
client's top keywords, with SERP features + competitors — context GSC's lagged
average position can't provide. Via DataForSEO (shared client, reused by #13).

## Verified API shape (live probe 2026-06-24)

`POST https://api.dataforseo.com/v3/serp/google/organic/live/advanced`, Basic
auth, body `[{ keyword, location_code: 2840, language_code: "en", device:
"desktop", depth: 20 }]`. Response: `tasks[0].result[0].items[]`; `status_code
20000` = ok; `cost` ≈ $0.0035/call. Item `type` ∈ `organic, local_pack,
featured_snippet, ai_overview, people_also_ask, product_considerations,
related_searches`. Organic items: `rank_group` (organic position), `domain`,
`title`, `url`. local_pack items: `domain`, `title`, `rating`, `url`.

## Approach

On-demand client-side panel (live SERP calls are slow + cost per keyword), 24h
cache, Refresh. New shared DataForSEO client reused by #13.

## Data layer

**`src/lib/dataforseo/client.ts`** (shared):
- `isDataForSeoConfigured()` → `!!(DATAFORSEO_LOGIN && DATAFORSEO_PASSWORD)`.
- `dfsPost<T>(path, body): Promise<T>` — Basic auth header, POST JSON, throw on
  non-2xx or `status_code >= 40000`.

**`src/lib/dataforseo/rank-tracker.ts`**:
```ts
export type RankKeywordRow = {
  keyword: string;
  position: number | null;   // client's organic rank_group; null = not in depth
  url: string | null;
  features: string[];         // friendly SERP-feature labels present
  inLocalPack: boolean;
  topCompetitors: string[];   // top 3 organic domains excluding the client
};
export type RankTrackerData = {
  domain: string;
  location: string;           // "United States"
  rows: RankKeywordRow[];
  avgPosition: number | null; // mean of found positions
  topRankingCount: number;    // # rows with position ≤ 3
};
export type RankTrackerResult =
  | { configured: false; reason: "no-key" | "no-website" | "no-keywords" | "magnet-missing" }
  | ({ configured: true } & RankTrackerData);
```
- `buildRankTracker(domain, keywords[], { bypassCache, cacheKey })` — for each
  keyword call the SERP endpoint (desktop, US, depth 20). Parse: client organic
  position = first organic item whose normalized domain == client domain →
  `rank_group`; features = distinct non-organic item types mapped to labels
  (Local pack, Featured snippet, AI Overview, People also ask); `inLocalPack` =
  any local_pack item domain matches client; topCompetitors = first 3 organic
  domains ≠ client. 24h in-memory cache keyed by client id (bypassable). A
  per-keyword call that throws → row with `position:null, features:[]` (skipped
  from avg).

Domain normalize: lowercase, strip `www.`.

## Server action — `src/actions/analytics.ts` `getRankTracker(magnetClientId, { bypassCache })`

- `requireAnalyticsAccess()` + scope (like `getSiteHealth`).
- `!isMagnetConfigured()` → `magnet-missing`; `!isDataForSeoConfigured()` → `no-key`.
- `SELECT website FROM clients WHERE id=$1`; no website → `no-website`.
- Top keywords: `SELECT query, SUM(impressions) imp FROM google_search_console
  WHERE id_client=$1 AND date >= (CURRENT_DATE - INTERVAL '30 days') AND query
  IS NOT NULL AND query <> '' GROUP BY query ORDER BY imp DESC LIMIT 15`. Empty
  → `no-keywords`.
- `buildRankTracker(domain, keywords, { bypassCache, cacheKey: magnetClientId })`.

## View — `src/components/analytics/source-views/RankTrackerView.tsx`

`"use client"`, on-demand (useEffect → useTransition → getRankTracker), Refresh
(bypassCache). Caveat line: "Live country-level (US) desktop SERP via DataForSEO."
States: loading (~10–30s), not-configured (tailored per reason), data:
- Summary tiles: **Avg position**, **In top 3**, **Keywords tracked**.
- Table: **Keyword · Position · SERP features (chips) · Top competitors**, with a
  local-pack badge when `inLocalPack`.

## Tab wiring

- `source-registry.ts` — add `"rankTracker"` to `SourceId`; SOURCES entry (label
  "Rank Tracker", short "Ranks", subtitle "Live SERP positions", `Icon: Search`,
  `--accent` color, no `detailedKey` → single-client only).
- `AnalyticsOverviewView.tsx` — add `"rankTracker"` to `hiddenIds` when
  `!filteringByClient`; dispatch case passing `magnetClientId`.

## Cost / scope

~15 live SERP calls per run (~$0.05), cached 24h. Out of scope v1: admin keyword
lists, mobile/geo-specific SERP (no client location field), historical rank
trend, alerts.

## Verification

- `npx tsc --noEmit` clean.
- Single-client → Rank Tracker: keywords load from GSC, positions + features +
  competitors render; Refresh re-runs. No key → not-configured; portfolio hides.
