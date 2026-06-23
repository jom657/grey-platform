# Keyword Cannibalization (query → page mapping) — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 1 #5 of the Analytics SEO roadmap (`memory/project_analytics_seo_roadmap.md`)

## Goal

Flag queries where **multiple pages compete for the same search** — splitting
clicks and diluting ranking authority. Each row shows which pages overlap so the
team can consolidate or redirect the weaker ones. Built from
`google_search_console` already in the magnet DB. Single-client only.

## Definition (current window)

- Aggregate per (query, page): impressions, clicks, impressions-weighted position.
- A page **competes** if impressions ≥ `MIN_CANNIBAL_PAGE_IMPRESSIONS` (10) AND
  position ≤ `CANNIBAL_MAX_POSITION` (20).
- A query is **cannibalized** if it has ≥ 2 competing pages whose combined
  impressions ≥ `MIN_CANNIBAL_QUERY_IMPRESSIONS` (30).
- Cannibalized queries ordered by total (competing-page) impressions desc, top
  `CANNIBAL_QUERY_LIMIT` (15); competing pages within each ordered by impressions
  desc, top `CANNIBAL_PAGE_LIMIT` (5).

## Data layer — `src/lib/magnet/detailed-queries.ts` (`gscSection`)

Single-client only (reuse the existing gate). One query returns per-(query,page)
aggregates already filtered to the competing-page thresholds, capped at 5000 rows;
grouping + cannibalization test + ordering happen in TS.

```sql
SELECT query, page,
       SUM(clicks)::bigint AS clicks,
       SUM(impressions)::bigint AS impressions,
       CASE WHEN SUM(impressions) > 0
            THEN SUM(position * impressions)::float / SUM(impressions)
            ELSE 0 END AS position
  FROM google_search_console
 WHERE id_client = ANY($1::int[])
   AND date >= $2::date AND date < $3::date
   AND query IS NOT NULL AND query <> ''
   AND page  IS NOT NULL AND page  <> ''
 GROUP BY query, page
HAVING SUM(impressions) >= $4::int
   AND (CASE WHEN SUM(impressions) > 0
             THEN SUM(position * impressions)::float / SUM(impressions)
             ELSE 0 END) <= $5::int
 ORDER BY query ASC, SUM(impressions) DESC
 LIMIT 5000;
```

Params: `[clientIds, currentStart, currentEnd, MIN_CANNIBAL_PAGE_IMPRESSIONS,
CANNIBAL_MAX_POSITION]`.

**TS post-processing:** group rows by query; keep groups with ≥ 2 pages and
combined impressions ≥ 30; sort groups by total impressions desc, slice 15; slice
each group's pages to 5.

## Type — `src/lib/magnet/detailed-types.ts`

```ts
export type CannibalPage = {
  page: string;
  impressions: number;
  clicks: number;
  position: number;
};

export type CannibalQuery = {
  query: string;
  totalImpressions: number;
  totalClicks: number;
  pageCount: number;       // number of competing pages
  pages: CannibalPage[];   // top competing pages (≤ 5)
};
```

Add `cannibalization: CannibalQuery[] | null` to `GscSection`; `emptyGsc()` → `null`.

## View — `src/components/analytics/source-views/GscView.tsx`

New section **after CTR opportunities, before Top queries & pages**, rendered only
when `data.cannibalization !== null`:

- `SectionTitle` "Keyword cannibalization" / "Multiple pages competing for the
  same search".
- `TableCard` with subtitle explainer: "When several pages rank for the same
  query they split clicks and dilute authority. Consolidate or redirect the
  weaker pages into the strongest one."
- **Grouped table** (single `DataTable`): for each cannibalized query, a header
  row — query (left) + `N pages` + total impressions (right, `colSpan`) with a
  subtle tinted background — followed by one indented sub-row per competing page:
  **Page · Pos. · Impr. · Clicks**.
- Empty state when `[]`: "No cannibalization detected — each query is owned by a
  single page."

Existing primitives only. No new dependency, no migration, read-only.

## Out of scope (v1)

- Portfolio aggregation.
- Auto-suggesting the canonical winner page.
- Prior-period comparison / trend.
- CSV export.

## Verification

- `npx tsc --noEmit` clean.
- Single-client GSC view shows the section; portfolio omits it.
- Spot-check: each flagged query lists ≥ 2 distinct pages, each with impressions
  ≥ 10 and position ≤ 20; the strongest page sits first.
