# Call Quality / Qualification (GHL Calls) — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 2 #15 of the Analytics SEO roadmap (`memory/project_analytics_seo_roadmap.md`)

## Goal

Move the Calls view beyond volume to **lead quality**: how many calls are real,
qualified conversations (not hangups/voicemail) and how many come from *new*
callers (fresh leads). Built from `ghl_calls_all_subaccounts` already in the
magnet DB. Works portfolio + single-client.

## Definitions

- **Qualified call:** `duration ≥ QUALIFIED_CALL_SECONDS` (60). Proxy for a real
  conversation. `qualifiedRate = qualified / total`.
- **Connected rate:** (Answered + Booked) ÷ total — computed in TS from the
  existing `byStatus` rows.
- **Duration buckets:** <30s / 30–120s / 2–5m / 5m+.
- **New vs returning callers:** distinct `contact_phone` with a call in the
  window, split by whether that number has **any** call before the window start
  (none → new lead; else returning).

## Data layer — `src/lib/magnet/detailed-queries.ts` (`ghlCallsSection`)

Two new queries added to the existing `Promise.all`:

1. **Quality aggregation** — `FILTER` on seconds:
```sql
SELECT
  COUNT(*)::int AS total,
  COUNT(*) FILTER (WHERE secs >= $4)::int AS qualified,
  COUNT(*) FILTER (WHERE secs < 30)::int AS b_under30,
  COUNT(*) FILTER (WHERE secs >= 30 AND secs < 120)::int AS b_30_120,
  COUNT(*) FILTER (WHERE secs >= 120 AND secs < 300)::int AS b_120_300,
  COUNT(*) FILTER (WHERE secs >= 300)::int AS b_300plus
FROM (
  SELECT COALESCE(EXTRACT(EPOCH FROM duration), 0) AS secs
    FROM ghl_calls_all_subaccounts
   WHERE location_id = ANY($1::text[])
     AND event_time >= $2::timestamp AND event_time < $3::timestamp
) s;
```
Params `[locationIds, currentStart, currentEnd, QUALIFIED_CALL_SECONDS]`.

2. **New vs returning callers:**
```sql
WITH in_window AS (
  SELECT DISTINCT contact_phone
    FROM ghl_calls_all_subaccounts
   WHERE location_id = ANY($1::text[])
     AND event_time >= $2::timestamp AND event_time < $3::timestamp
     AND contact_phone IS NOT NULL AND contact_phone <> ''
)
SELECT
  COUNT(*) FILTER (WHERE NOT EXISTS (
    SELECT 1 FROM ghl_calls_all_subaccounts p
     WHERE p.location_id = ANY($1::text[])
       AND p.contact_phone = in_window.contact_phone
       AND p.event_time < $2::timestamp
  ))::int AS new_callers,
  COUNT(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM ghl_calls_all_subaccounts p
     WHERE p.location_id = ANY($1::text[])
       AND p.contact_phone = in_window.contact_phone
       AND p.event_time < $2::timestamp
  ))::int AS returning_callers
FROM in_window;
```

`connectedRate` derived in TS: sum of `byStatus` counts where status is
`Answered` or `Booked`, ÷ total.

Constants: `QUALIFIED_CALL_SECONDS = 60`.

## Type — `src/lib/magnet/detailed-types.ts`

Add to `GhlCallsSection`:
```ts
quality: {
  qualifiedCount: number;
  qualifiedRate: number;     // 0..1
  connectedRate: number;     // 0..1
  newCallers: number;
  returningCallers: number;
  durationBuckets: { label: string; count: number }[];
};
```
`emptyCalls()` returns a zeroed `quality` (empty buckets).

## View — `src/components/analytics/source-views/CallsView.tsx`

New "Call quality" section after the existing KPI/heatmap row, before Recent
calls:
- `SectionTitle` "Call quality" / "Qualified conversations & fresh leads".
- 4 `SourceKpiCard` tiles: **Qualified calls** (count, `fmtPct(qualifiedRate)` sub),
  **Connected rate**, **New callers**, **Returning callers**.
- **Duration distribution** — a `TableCard`/bar list of the four buckets with
  count + share `ProgressBar` (max = largest bucket).

Reuses existing primitives. No new dependency, no migration, read-only.

## Out of scope (v1)

Call recordings/transcripts; per-agent attribution; true CallRail-style
dispositions (not in the magnet schema); prior-period delta on quality metrics.

## Verification

- `npx tsc --noEmit` clean.
- GHL view (Calls section) shows Call quality in both portfolio + single-client;
  qualified ≤ total; new + returning = distinct callers with valid phones;
  buckets sum to total.
