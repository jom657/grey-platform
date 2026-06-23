# GA Engagement by Source/Medium — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 1 #7 of the Analytics SEO roadmap (`memory/project_analytics_seo_roadmap.md`)

## Goal

Surface which traffic sources actually *engage* (vs land and bounce) by rendering
the GA `sourceMedium` engagement data that `gaSection` already fetches but the GA
view never displays. View-only — no data-layer or type changes.

## Scope note (conversions dropped)

The original item also wanted "conversions by channel." GA has **no conversions
column** in any magnet table (`ga_source_medium_data`, `ga_key_metrics`, etc.) —
verified during exploration. Conversions only exist for paid (`google_ads`) and
leads (GHL/LSA). So conversions are dropped from #7 and noted as a future
pipeline item (alongside #6's Lost-IS columns): the magnet pipeline would need to
ingest GA4 conversions / key-events.

## Data (already available — no changes)

`GaSection.sourceMedium` (from `ga_source_medium_data`) already carries, per
source/medium pair: `source_medium`, `sessions`, `total_users`,
`engaged_sessions`, `event_count`, plus prior-period `sessionsPrior`,
`totalUsersPrior`, `engagedSessionsPrior`, `eventCountPrior`. Sorted by sessions
desc, top 25. Fetched for whatever clients are in scope (works portfolio AND
single-client — no gating).

## View — `src/components/analytics/source-views/GaView.tsx`

Add `fmtPct` to the existing `source-primitives` import. New section placed after
the Channels / Device row (line ~190), before Top pages, rendered only when
`data.sourceMedium.length > 0`:

- `SectionTitle` "Engagement by source / medium" / "Which channels send traffic
  that sticks".
- `TableCard` "Source / medium" with `DataTable` columns:
  - **Source / medium** — `source_medium`.
  - **Sessions** (mono) + `DeltaPill` (current vs `sessionsPrior`, higher better).
  - **Engaged** (mono) — `engaged_sessions`.
  - **Engagement rate** (mono) — `engaged_sessions / sessions` as `fmtPct(_, 1)`,
    plus `DeltaPill` of current-rate vs prior-rate (`engagedSessionsPrior /
    sessionsPrior` when `sessionsPrior > 0`, else null → neutral pill). Higher is
    better (no invert).
  - **Events** (mono) — `event_count`.
  - Top 12 rows.

Reuses existing primitives only. No new dependency, query, type, or migration.

## Out of scope (v1)

- Conversions by channel (not in GA data — future pipeline item).
- Engagement by landing page (`page_title` grouping) — deferred; user chose
  source/medium only.
- Channel-level (vs source/medium) engagement — `ga_sessions_by_channel` has no
  engagement columns.

## Verification

- `npx tsc --noEmit` clean.
- GA view shows the new table with sensible engagement rates (0–100%) and deltas,
  in both portfolio and single-client scope, light + dark.
