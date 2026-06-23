# CTR Outliers (high impressions, low CTR) — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 1 #4 of the Analytics SEO roadmap (`memory/project_analytics_seo_roadmap.md`)

## Goal

Flag keywords that **rank well but earn fewer clicks than typical for their
position** — the classic signal of a weak title tag / meta description. Each row
estimates the clicks recoverable by fixing the snippet, turning the GSC view into
a prioritized title-optimization worklist. Built from `google_search_console`
already in the magnet DB. Single-client only.

## Method — expected-CTR curve

Per query (current window): impressions-weighted position, total impressions,
total clicks, actual CTR = clicks / impressions.

**Expected CTR** from a benchmark curve keyed by position (rounded, clamped
1–10). Approximate organic CTR-by-position (module constant, tunable):

| pos | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|-----|----|----|----|----|----|----|----|----|----|----|
| CTR | .30 | .15 | .10 | .07 | .05 | .04 | .03 | .025 | .02 | .015 |

**Outlier criteria:**
- position ≤ 10 (ranks well — below this, low CTR is normal, not a title problem),
- impressions ≥ `MIN_CTR_IMPRESSIONS` (50 — enough to judge CTR),
- actual CTR ≤ `CTR_OUTLIER_RATIO` × expected (0.5 → under half of expected).

**Estimated click upside** = `round(impressions × (expectedCtr − actualCtr))`
(only positive). Rows ordered by upside desc (biggest opportunity first), top 20.

## Data layer — `src/lib/magnet/detailed-queries.ts` (`gscSection`)

Single-client only (reuse the existing gate). One query returns per-query
aggregates + dominant page for queries with position ≤ 10 and impressions ≥ 50,
capped at 1000 rows. Curve lookup, outlier filter, upside, sort, and top-20 slice
happen in TS.

```sql
WITH cur AS (
  SELECT query,
         SUM(clicks) AS clicks,
         SUM(impressions) AS impressions,
         CASE WHEN SUM(impressions) > 0
              THEN SUM(clicks)::float / SUM(impressions) ELSE 0 END AS ctr,
         CASE WHEN SUM(impressions) > 0
              THEN SUM(position * impressions)::float / SUM(impressions)
              ELSE 0 END AS position
    FROM google_search_console
   WHERE id_client = ANY($1::int[])
     AND date >= $2::date AND date < $3::date
     AND query IS NOT NULL AND query <> ''
   GROUP BY query
)
SELECT cur.query,
       cur.clicks::bigint AS clicks,
       cur.impressions::bigint AS impressions,
       cur.ctr,
       cur.position,
       (SELECT g.page
          FROM google_search_console g
         WHERE g.id_client = ANY($1::int[])
           AND g.date >= $2::date AND g.date < $3::date
           AND g.query = cur.query AND g.page IS NOT NULL AND g.page <> ''
         GROUP BY g.page ORDER BY SUM(g.impressions) DESC LIMIT 1) AS page
  FROM cur
 WHERE cur.position > 0 AND cur.position <= 10
   AND cur.impressions >= $4::int
 ORDER BY cur.impressions DESC
 LIMIT 1000;
```

Params: `[clientIds, currentStart, currentEnd, MIN_CTR_IMPRESSIONS]`.

Constants: `MIN_CTR_IMPRESSIONS = 50`, `CTR_OUTLIER_RATIO = 0.5`,
`CTR_BY_POSITION = [.30,.15,.10,.07,.05,.04,.03,.025,.02,.015]` (index 0 = pos 1),
`CTR_OUTLIER_LIMIT = 20`.

Helper `expectedCtrForPosition(pos): number` — `CTR_BY_POSITION[clamp(round(pos),1,10)-1]`.

## Type — `src/lib/magnet/detailed-types.ts`

```ts
export type CtrOutlierRow = {
  query: string;
  page: string;
  impressions: number;
  clicks: number;
  ctr: number;          // actual
  expectedCtr: number;  // from benchmark curve
  position: number;
  /** Estimated extra clicks if CTR reached expected (impressions × gap). */
  clickUpside: number;
};
```

Add `ctrOutliers: CtrOutlierRow[] | null` to `GscSection`; `emptyGsc()` → `null`.

## View — `src/components/analytics/source-views/GscView.tsx`

New section **after Keyword movement, before Top queries & pages**, rendered only
when `data.ctrOutliers !== null`:

- `SectionTitle` "CTR opportunities" / "Ranking well but under-clicked — title &
  meta fixes".
- A short explainer: "These keywords rank well but get fewer clicks than normal
  for their position — usually a weak title tag or meta description. Rewriting the
  snippet could recover the estimated clicks."
- `TableCard` columns: **Keyword · Page · Pos. · Impr. · CTR · Expected ·
  Est. clicks**. Actual CTR shown in a warning/amber tone when below expected;
  Est. clicks emphasized as `+N`.
- Empty state when `[]`: "No CTR outliers — snippets are performing in line with
  position."

Existing primitives only. No new dependency, no migration, read-only.

## Out of scope (v1)

- Page-level aggregation (query-level + dominant page chosen).
- Per-client adaptive CTR curve.
- Prior-period CTR comparison.
- CSV export.

## Verification

- `npx tsc --noEmit` clean.
- Single-client GSC view shows the section; portfolio omits it.
- Spot-check: flagged rows all have position ≤ 10, impressions ≥ 50, and actual
  CTR visibly below the expected for their position; upside = impressions × gap.
