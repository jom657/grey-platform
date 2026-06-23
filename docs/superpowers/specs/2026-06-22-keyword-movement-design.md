# Keyword Movement (new / lost / improved / declined) — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 1 #3 of the Analytics SEO roadmap (`memory/project_analytics_seo_roadmap.md`)

## Goal

Show how a client's organic keyword set shifted vs the equal-length prior period
— the "what changed" narrative: keywords newly **gained**, **lost**, **improved**
in rank, or **declined**. Built from `google_search_console` already in the
magnet DB. Single-client only.

## Definitions (per query; current vs prior window; floor = 10 impressions)

- **Gained (new):** current impressions ≥ 10 AND prior impressions = 0.
- **Lost:** prior impressions ≥ 10 AND current impressions = 0.
- **Improved:** present both periods (impressions ≥ 10 each) AND
  `priorPosition - currentPosition ≥ 3` (position improved by ≥ 3; lower is
  better).
- **Declined:** present both periods AND `currentPosition - priorPosition ≥ 3`.

`MIN_MOVEMENT_IMPRESSIONS = 10` and `MOVEMENT_POS_DELTA = 3` are module constants.
Sub-3-place wobble and <10-impression flukes are excluded.

## Data layer — `src/lib/magnet/detailed-queries.ts` (`gscSection`)

Single-client only (reuses the existing single-client gate). One query returns
per-query current + prior aggregates for queries with ≥ 10 impressions in either
period, ordered by peak impressions, capped at 3000 rows (safety bound for very
large accounts; documented in a comment — counts are accurate within the cap,
which local clients won't realistically exceed in a window):

```sql
WITH cur AS (
  SELECT query,
         SUM(impressions) AS impressions,
         CASE WHEN SUM(impressions) > 0
              THEN SUM(position * impressions)::float / SUM(impressions)
              ELSE 0 END AS position
    FROM google_search_console
   WHERE id_client = ANY($1::int[])
     AND date >= $2::date AND date < $3::date
     AND query IS NOT NULL AND query <> ''
   GROUP BY query
),
pri AS (
  SELECT query,
         SUM(impressions) AS impressions,
         CASE WHEN SUM(impressions) > 0
              THEN SUM(position * impressions)::float / SUM(impressions)
              ELSE 0 END AS position
    FROM google_search_console
   WHERE id_client = ANY($1::int[])
     AND date >= $4::date AND date < $5::date
     AND query IS NOT NULL AND query <> ''
   GROUP BY query
)
SELECT COALESCE(cur.query, pri.query) AS query,
       COALESCE(cur.impressions, 0)::bigint AS cur_impr,
       cur.position AS cur_pos,
       COALESCE(pri.impressions, 0)::bigint AS pri_impr,
       pri.position AS pri_pos
  FROM cur
  FULL OUTER JOIN pri USING (query)
 WHERE COALESCE(cur.impressions, 0) >= $6::int
    OR COALESCE(pri.impressions, 0) >= $6::int
 ORDER BY GREATEST(COALESCE(cur.impressions,0), COALESCE(pri.impressions,0)) DESC
 LIMIT 3000;
```

(`FULL OUTER JOIN` so gained and lost keywords — present in only one side — are
both captured.) Bucketing, counts, sorting, and top-10 slicing happen in TS:

- **gained:** `pri_impr = 0 AND cur_impr >= 10` → sort by `cur_impr` desc.
- **lost:** `cur_impr = 0 AND pri_impr >= 10` → sort by `pri_impr` desc.
- **improved:** both `>= 10` AND `pri_pos - cur_pos >= 3` → sort by that delta desc.
- **declined:** both `>= 10` AND `cur_pos - pri_pos >= 3` → sort by that delta desc.

`counts` = full bucket sizes; the four item arrays are the top 10 of each.

## Type — `src/lib/magnet/detailed-types.ts`

```ts
export type KeywordMovementItem = {
  query: string;
  /** Current impressions (gained/improved/declined) or prior impressions (lost). */
  impressions: number;
  /** Current weighted position; 0 when the keyword is absent this period (lost). */
  position: number;
  /** Prior weighted position; null when newly gained. */
  positionPrior: number | null;
};

export type KeywordMovement = {
  counts: { gained: number; lost: number; improved: number; declined: number };
  improved: KeywordMovementItem[];
  declined: KeywordMovementItem[];
  gained: KeywordMovementItem[];
  lost: KeywordMovementItem[];
};
```

Add `keywordMovement: KeywordMovement | null` to `GscSection`; `emptyGsc()` → `null`.

## View — `src/components/analytics/source-views/GscView.tsx`

New section **after Striking distance, before Top queries & pages**, rendered
only when `data.keywordMovement !== null`:

- `SectionTitle` "Keyword movement" / "vs prior period — what entered, dropped,
  rose, or fell".
- 4 count tiles (`SourceKpiCard`, value only): New · Lost · Improved · Declined.
- 2-col grid of `TableCard`: **Biggest improvements** and **Biggest declines** —
  columns *Keyword · From → To · Impr.* The From→To cell renders
  `pri.toFixed(1) → cur.toFixed(1)` colored by direction (improved green,
  declined red via existing pos/neg pill classes or text color).
- 2-col grid of compact lists: **New keywords** and **Lost keywords** — each a
  small list of `query` + impressions (and current/prior position), top 10, with
  a muted `+N more` line when the count exceeds 10.

Existing primitives only. No new dependency, no migration, read-only.

## Out of scope (v1)

- Portfolio aggregation.
- Per-keyword click/CTR movement (position + impressions only).
- CSV export, drill-through.

## Verification

- `npx tsc --noEmit` clean.
- Single-client GSC view shows the section; portfolio omits it.
- Spot-check: a keyword in "improved" really moved ≥3 places better; "gained"
  rows have no prior impressions; counts ≥ shown row counts.
