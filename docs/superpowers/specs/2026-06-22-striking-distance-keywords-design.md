# Striking-Distance Keywords — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 1 #1 of the Analytics SEO roadmap (see `memory/project_analytics_seo_roadmap.md`)

## Goal

Surface the keywords a client ranks for on **positions 4–20** — the near-miss
queries where a small ranking improvement yields the largest click gains. This
converts the GSC view from "what happened" into "what to optimize next," the #1
actionable organic-growth lever. Built from data already in the magnet DB
(`google_search_console`), no external integration, no schema migration,
read-only.

## Scope

- **Position band:** 4–20 (page-1-bottom through page 2).
- **Placement:** a new "Striking distance" section inside the existing GSC source
  view (`GscView.tsx`), below Top Queries/Pages. No new source tab.
- **Scope:** single-client only. The report is computed only when exactly one
  client is in scope; the portfolio ("All clients") view does not show it.

## Data layer — `src/lib/magnet/detailed-queries.ts` (`gscSection`)

Add one query to the existing `Promise.all` in `gscSection`, **conditionally run
only when `clientIds.length === 1`** (otherwise resolve to `null`). This enforces
the single-client scope at the source rather than in the UI.

One row per query, using the same impressions-weighted position math as the other
GSC queries:

```sql
WITH cur AS (
  SELECT query,
         SUM(clicks)                                            AS clicks,
         SUM(impressions)                                       AS impressions,
         SUM(clicks)::float    / NULLIF(SUM(impressions), 0)    AS ctr,
         SUM(position * impressions)::float
                               / NULLIF(SUM(impressions), 0)    AS position
    FROM google_search_console
   WHERE id_client = ANY($1::int[])
     AND date >= $2::date AND date < $3::date
     AND query IS NOT NULL AND query <> ''
   GROUP BY query
),
pri AS (
  SELECT query,
         SUM(position * impressions)::float
                               / NULLIF(SUM(impressions), 0)    AS position
    FROM google_search_console
   WHERE id_client = ANY($1::int[])
     AND date >= $4::date AND date < $5::date
     AND query IS NOT NULL AND query <> ''
   GROUP BY query
)
SELECT cur.query,
       cur.clicks::bigint        AS clicks,
       cur.impressions::bigint   AS impressions,
       cur.ctr,
       cur.position,
       pri.position              AS position_prior,
       -- dominant ranking page: the page with the most impressions for this
       -- query in the current window.
       (SELECT g.page
          FROM google_search_console g
         WHERE g.id_client = ANY($1::int[])
           AND g.date >= $2::date AND g.date < $3::date
           AND g.query = cur.query
           AND g.page IS NOT NULL AND g.page <> ''
         GROUP BY g.page
         ORDER BY SUM(g.impressions) DESC
         LIMIT 1)               AS page
  FROM cur
  LEFT JOIN pri USING (query)
 WHERE cur.position >= 4 AND cur.position <= 20
   AND cur.impressions >= 10          -- MIN_STRIKING_IMPRESSIONS noise floor
 ORDER BY cur.impressions DESC
 LIMIT 30;
```

- `MIN_STRIKING_IMPRESSIONS` is a module-level constant (default `10`) so the
  noise floor is tunable in one place.
- The position band (`4`, `20`) and `LIMIT 30` are likewise constants/literals
  kept together for easy adjustment.
- Prior-period position is joined in (by query) to show movement; `null` = the
  keyword had no impressions in the prior window (new this period).

## Type — `src/lib/magnet/detailed-types.ts`

```ts
export type StrikingKeywordRow = {
  query: string;
  page: string;                 // dominant (max-impressions) ranking page
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  positionPrior: number | null; // null = new keyword this period
};
```

Extend `GscSection`:

```ts
strikingKeywords: StrikingKeywordRow[] | null;
//   null  = portfolio scope, report not applicable
//   []    = single client, no keywords currently in the 4–20 band
//   [...] = single client, ranked opportunity rows
```

The `null` vs `[]` distinction lets the view distinguish "not applicable"
(portfolio) from "no opportunities right now" (single client, empty band →
empty state). `emptyGsc()` returns `strikingKeywords: null`.

## View — `src/components/analytics/source-views/GscView.tsx`

New section rendered only when `data.strikingKeywords !== null`, placed below the
Top Queries/Pages grid:

- `SectionTitle` — title "Striking distance", subtitle "Keywords on positions
  4–20 — your fastest ranking wins."
- When the array is non-empty: a `TableCard` with `DataTable` columns:
  **Keyword · Page · Position · Impr. · Clicks · CTR**.
  - Position cell shows the value plus a prior-period delta chip using the
    existing `invertDelta` convention (lower position is better), matching the
    "Avg position" KPI card already in this view.
  - Page renders in the same mono/clamped style as the Top Pages table.
- When the array is empty (`[]`): a short empty state — "No keywords in the
  4–20 band this period."

Reuses existing primitives only (`SectionTitle`, `TableCard`, `DataTable`,
`Th`/`Td`, `fmtNum`/`fmtPct`). No new components, dependencies, or styles.

## Out of scope (v1)

- Opportunity scoring / CTR-gap modeling.
- CSV export.
- Portfolio (cross-client) aggregation.
- UI-configurable band or floor (constants only).
- Charting the band over time.

## Verification

- `npx tsc --noEmit` clean.
- Single-client GSC view shows the section; portfolio view does not.
- Empty-band single client shows the empty state (not a blank/missing section).
- Spot-check the SQL against a known client: rows are all position 4–20, ordered
  by impressions, each with a sensible dominant page.
