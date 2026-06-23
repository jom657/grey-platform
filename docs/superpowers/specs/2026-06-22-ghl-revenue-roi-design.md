# Revenue / ROI via GHL Opportunities — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 2 #9 of the Analytics SEO roadmap (`memory/project_analytics_seo_roadmap.md`)

## Goal

Close the loop from leads to money: surface a client's GHL **opportunity pipeline
value and won revenue**, plus **ROAS** (won revenue ÷ paid ad spend) — the
retainer-justifying metric. Reuses the already-wired GHL OAuth (`crmFetch`).
Live API, single-client only.

## Approach

- **Live fetch via `crmFetch`** (reuses `GhlLocation` OAuth tokens, auto-refresh).
  No magnet table, no pipeline work.
- **Single-client only** (mirrors the LSA panel): only fetched when
  `clients.length === 1` and the client has a `ghl_location_id`. Portfolio-wide
  live fetching across every location would be slow and needs every client
  connected. Portfolio view → `ghlOpportunities = null` (section omitted).
- **Graceful "not connected"**: if the client has no `ghl_location_id`, no
  `GhlLocation` row, or the call fails, return `{ connected: false }` and the UI
  shows a "not connected" note (same spirit as LSA/Bing "not configured").

## Data layer — new `src/lib/crm/opportunities.ts`

- `fetchOpportunities(locationId): Promise<RawOpportunity[]>`
  - Paginate `GET /opportunities/search?location_id={id}&limit=100&page={n}` via
    `crmFetchJson`. Stop when a batch < 100 or no `meta.nextPage`; cap
    `MAX_OPP_PAGES = 5` (500 deals) to bound runtime. Defensive parsing.
  - 15-min in-memory cache keyed by `locationId` (module-level Map, like LSA).
- `buildOpportunitiesSection(locationId, win, paidSpend): Promise<GhlOpportunitiesSection>`
  - `try` fetch; on any error → `{ connected: false, ...zeros }`.
  - Filter deals to `createdAt` date in `[win.currentStart, win.currentEnd)`
    (string `YYYY-MM-DD` compare — consistent with forms/calls `created_date`).
  - Status buckets (GHL lowercase): `won` / `open` / `lost` / `abandoned`.
  - Compute: `wonRevenue` (Σ monetaryValue won), `openValue` (Σ open),
    `lostValue` (Σ lost), counts per status + total, `winRate` =
    won/(won+lost) (0 when denom 0), `avgDeal` = wonRevenue/wonCount,
    `roas` = paidSpend > 0 ? wonRevenue/paidSpend : null, `recentWon` (top 10 won
    by createdAt desc: name, value, createdAt).

## Wiring — `computeDetailedAnalytics` (`detailed-queries.ts`)

After the existing `Promise.all` + `totals` computation (so paid spend is known):

```ts
const perClientGhlId = clients.length === 1 ? (clients[0].ghl_location_id ?? null) : null;
const ghlOpportunities = perClientGhlId
  ? await buildOpportunitiesSection(perClientGhlId, win, totals.totalSpend)
  : null;
```

Add `ghlOpportunities` to both the real return object and
`emptyDetailedAnalytics` (`null`).

## Type — `src/lib/magnet/detailed-types.ts`

```ts
export type GhlOpportunityDeal = {
  name: string;
  value: number;
  status: string;       // won | open | lost | abandoned
  createdAt: string;    // ISO
};

export type GhlOpportunitiesSection = {
  connected: boolean;
  wonRevenue: number;
  openValue: number;
  lostValue: number;
  counts: { won: number; open: number; lost: number; abandoned: number; total: number };
  winRate: number;        // 0..1
  avgDeal: number;
  roas: number | null;    // wonRevenue / paidSpend; null when spend is 0
  paidSpend: number;
  recentWon: GhlOpportunityDeal[];
};
```

Add `ghlOpportunities: GhlOpportunitiesSection | null` to `DetailedAnalytics`.

## View

- New `src/components/analytics/source-views/OpportunitiesView.tsx`
  (`hideHeader` like Forms/Calls):
  - When `connected === false`: a centered "Revenue not connected — link this
    client's HighLevel sub-account to see opportunity revenue." note.
  - KPI row (`SourceKpiCard`): **Won revenue** (money), **Open pipeline**
    (money), **Win rate** (%), **ROAS** (e.g. `4.2×`, or "—" when no spend).
  - Secondary tiles / line: deals won, avg deal size, open/lost counts.
  - **Recent won deals** `TableCard`: Deal · Value · Date.
- `GhlView.tsx`: accept `opportunities: GhlOpportunitiesSection | null`; render a
  third `<section>` after Calls (icon `TrendingUp`, title "Revenue", subtitle
  "Opportunities — won by created date this window") only when `opportunities`.
- `AnalyticsOverviewView.tsx`: pass
  `opportunities={detailed.ghlOpportunities}` to `<GhlView>`.

Money formatting via existing `fmtMoney`. New dep: none.

## Decisions baked in

- Won attribution by `createdAt` in window (stable; GHL `updatedAt` churns on
  edits). Noted in the section subtitle.
- ROAS uses paid ad spend only (FB + Google Ads), not retainers.
- Breakdown by **status** (not pipeline stage) for v1 — avoids a second
  pipelines API call for stage names.

## Out of scope (v1)

- Portfolio aggregation; reconcile-into-magnet; pipeline-stage breakdown; deal
  trend chart; won-date (vs created-date) attribution.

## Verification

- `npx tsc --noEmit` clean.
- Single-client GHL view (client with a connected GHL location) shows Revenue
  with sensible won/open/ROAS; a client without GHL shows the not-connected note;
  portfolio view omits the section. Verify in browser (live API).
