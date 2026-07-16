# Rankings compare table (GSC-first) — design

**Date:** 2026-07-09
**Status:** approved design, pending implementation plan
**Surface:** `/analytics` Overview tab, single-client only

## Goal

Add a keyword rankings table to the Analytics Overview showing, per keyword, the
current position and the change vs the prior period — split by device (desktop /
mobile). Modeled on a commercial rank-tracker layout (keyword rows, rank +
▲▼ change per surface).

## Why GSC, not DataForSEO

The reference screenshot came from a paid rank tracker with four surfaces
(Organic Desktop, Organic Mobile, Local Pack, Local Finder) and a two-date
compare. An initial design proposed replicating it via DataForSEO with a new
capture table and a weekly cron. That was rejected as over-built:

| Capability | GSC (free, already stored) | DataForSEO (paid) |
|---|---|---|
| Keyword × device × date position | ✅ | ✅ |
| Change vs prior period | ✅ **retroactive** (history exists) | ❌ forward-only (must accrue) |
| Local Pack / Local Finder rank | ❌ | ✅ |
| True pinned rank ("you are #4 in Mesa AZ") | ❌ (avg position) | ✅ |
| Competitors above you, SERP features | ❌ | ✅ |
| Keywords you don't yet rank for | ❌ (no impressions = no row) | ✅ |
| Cost | $0 | ~$1–17/mo scaling with clients |

Three of the four screenshot columns are free from GSC, with history we already
store — so Change works **today**, retroactively, with no cron and no spend.
Only Local Pack genuinely requires a paid API.

**Accepted tradeoff:** GSC `position` is an impression-weighted *average*
(`SUM(position * impressions) / SUM(impressions)`), not a live pinned rank. It
reads "6.2 average," not "#4 right now." For an Overview trend widget
("are we improving?"), the trend is the point and the average is honest.
This must be stated in the UI, not hidden.

## Data source

Table `google_search_console` in the read-only magnet Postgres. Relevant
columns: `id_client`, `date`, `query`, `device`, `clicks`, `impressions`,
`position`. Accessed via `magnetQuery` (never written to).

GSC data lags roughly 2–3 days. Device values are `DESKTOP` / `MOBILE` /
`TABLET`; v1 surfaces desktop + mobile and ignores tablet.

## Components

### 1. Query — `rankCompareSection(clientIds, win)`

New function in `src/lib/magnet/detailed-queries.ts`, following the existing
`keywordMovement` / cannibalization pattern.

- **Single-client only.** Gated like `movementEligible` (`clientIds.length === 1`);
  returns `null` in portfolio view.
- Groups by `(query, device)` over the current window and the prior window.
- `FULL OUTER JOIN cur/pri USING (query, device)` so keywords present in only one
  period (gained / lost) are captured.
- Impression-weighted position per group, matching the existing convention.
- Filters `query IS NOT NULL AND query <> ''`.
- Applies an impressions floor of **10** (combined across both windows) and caps
  to the top **25** keywords by current-window impressions. Both are module
  constants in the same style as `MIN_STRIKING_IMPRESSIONS`.
- Returns flat `(query, device, position, positionPrior, impressions)` rows;
  pivoting to one row per keyword happens in TypeScript.

### 2. Types

In `src/lib/magnet/detailed-types.ts`:

```ts
export type RankCompareCell = {
  position: number | null;      // impression-weighted avg, current window
  positionPrior: number | null; // prior window
  delta: number | null;         // positionPrior - position; + = moved up
};

export type RankCompareRow = {
  keyword: string;
  impressions: number;          // current window, all devices
  desktop: RankCompareCell;
  mobile: RankCompareCell;
};

export type RankCompareSection = {
  rows: RankCompareRow[];
  windowLabel: string;          // e.g. "Last 7 days"
};
```

Attached to `GscSection` as `rankCompare: RankCompareSection | null`
(null in portfolio view), consistent with `strikingKeywords` / `keywordMovement`.

### 3. Change semantics

- `delta = positionPrior - position`. **Positive = moved up** (green ▲), because
  a lower position number is better. This inversion is the single most
  error-prone part of the feature and must be unit-tested.
- No prior row → **New** chip, no delta.
- No current row → **Lost** chip, no delta.
- Both null → row excluded.

### 4. Window

Reuses the dashboard's existing window toggle (7d / 30d / mtd / custom) via
`resolveWindow()`. Current window vs prior equal-length window. **No new date
picker** — GSC is daily data, so "compare two dates" collapses naturally into
the period compare the dashboard already does.

Header reads: `Last 7 days vs previous 7 days`.

### 5. UI — `RankCompareCard`

New component in `src/components/analytics/`, rendered by
`AnalyticsOverviewView` only when `filteringByClient` (hidden in portfolio,
same pattern as the other single-client sections).

- Built from existing primitives: `TableCard`, `DataTable`, `Th`, `Td`.
- Columns: **Keyword | Desktop (Rank · Δ) | Mobile (Rank · Δ) | Impressions**.
- Position rendered to 1 decimal (it is an average, and showing `6.2` rather
  than `6` signals that honestly).
- Δ pill: green ▲ / red ▼ / muted `–`, with New / Lost chips.
- Subtitle states the caveat: *"Average position from Search Console
  (impression-weighted), not a live pinned rank. GSC data lags ~2–3 days."*
- Empty state when the client has no GSC queries in the window.

## Out of scope (v1)

- **Local Pack / Local Finder** — requires DataForSEO + per-client geo. Deferred
  as an optional paid add-on if map-pack tracking proves worth ~$1–5/mo.
- **True pinned rank, competitors, SERP features** — DataForSEO only.
- **Pinned per-client keyword list** — v1 auto-selects top-N GSC queries by
  impressions. The schema is presentation-only (no persistence), so a pinned
  list can be layered on later without migration.
- **Arbitrary two-date picker** — the existing window toggle covers it.
- Changes to the existing Rank tab (DataForSEO-backed) — it stays as-is.

## Overlap note

`keywordMovement` (already shipped) computes gained / lost / improved / declined
from the same GSC cur-vs-prior position pattern. This feature is not redundant:
movement buckets keywords into counts, while this presents per-keyword rank +
Δ split by device. The shared SQL shape should be reused where practical, but
they remain separate sections.

## Cost

**$0.** No new external API calls, no cron, no new database table. All data is
already in the magnet warehouse.

## Risks

- **Delta inversion** — getting the sign backwards would show declines as wins.
  Unit-test it.
- **Average-position misread** — users may read `6.2` as "we rank #6." Mitigated
  by the explicit subtitle caveat; accepted as a known fidelity limit.
- **Device coverage** — a client with only desktop impressions shows an empty
  mobile column. Render `–`, not `0`.
