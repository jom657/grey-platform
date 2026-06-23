# Branded vs Non-Branded Organic Split — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 1 #2 of the Analytics SEO roadmap (`memory/project_analytics_seo_roadmap.md`)

## Goal

Split a client's GSC organic clicks/impressions into **branded** (queries
containing the client's name/domain — existing awareness) vs **non-branded**
(service/problem queries from people who didn't know the business — *new demand
captured*). Non-branded growth is the honest signal that SEO is working; total
organic clicks alone hide whether growth is just brand awareness. Built from
`google_search_console` data already in the magnet DB. Single-client only.

## Brand detection (heuristic, v1)

No brand field exists on the magnet `clients` table, so terms are derived in TS
from the single client's identity:

- **Significant name tokens:** lowercase `business_name` (fall back to
  `client_name`), split on non-alphanumeric, keep tokens length ≥ 3 that are not
  in a small generic stoplist (`the, and, of, for, llc, inc, co, corp, ltd,
  group, company, services, service, solutions, agency, …`).
- **Brand phrase:** the significant tokens joined by space (e.g. `acme plumbing`)
  — distinctive, avoids matching a lone generic word.
- **Lead token:** the first significant token (e.g. `acme`) — catches the brand
  typed alone.
- **Domain label:** from `website` via `normalizeBingSiteUrl` → host → strip
  `www.` → first label (e.g. `acmeplumbing`).

Match patterns = unique set of {brand phrase, lead token, domain label}. A query
is **branded** if its lowercased text contains any pattern (`LIKE '%pattern%'`).
Using the phrase + domain label (rather than every individual token) keeps
generic service words (`plumbing`) from over-tagging non-branded queries.

**Known limitation (documented, v2 fix):** a business whose name *is* its
service ("Plumbing Co.") can still mis-tag. Mitigated by surfacing the detected
terms in the UI so the split is auditable; an admin-editable brand-terms field is
the planned v2 refinement.

If no terms can be derived (no name and no website) → `brandedSplit = null`
(section omitted).

## Data layer — `src/lib/magnet/detailed-queries.ts`

- New helper `deriveBrandTerms(client: MagnetClient): string[]` (logic above).
- `gscSection(clientIds, win, brandClient)` gains a third param
  `brandClient: MagnetClient | null` (the single client when scope is one,
  else null). Caller `detailedAnalytics` passes
  `clients.length === 1 ? clients[0] : null`.
- When `brandClient` is set and yields ≥1 term, run one query covering both
  windows and bucket by branded/period with `FILTER`:

```sql
SELECT
  SUM(clicks)      FILTER (WHERE cur AND br)     AS b_clicks_cur,
  SUM(impressions) FILTER (WHERE cur AND br)     AS b_impr_cur,
  SUM(clicks)      FILTER (WHERE cur AND NOT br) AS n_clicks_cur,
  SUM(impressions) FILTER (WHERE cur AND NOT br) AS n_impr_cur,
  SUM(clicks)      FILTER (WHERE pri AND br)     AS b_clicks_pri,
  SUM(impressions) FILTER (WHERE pri AND br)     AS b_impr_pri,
  SUM(clicks)      FILTER (WHERE pri AND NOT br) AS n_clicks_pri,
  SUM(impressions) FILTER (WHERE pri AND NOT br) AS n_impr_pri
FROM (
  SELECT clicks, impressions,
         (date >= $2::date AND date < $3::date) AS cur,
         (date >= $4::date AND date < $5::date) AS pri,
         EXISTS (SELECT 1 FROM unnest($6::text[]) t
                  WHERE lower(query) LIKE '%' || t || '%') AS br
    FROM google_search_console
   WHERE id_client = ANY($1::int[])
     AND ((date >= $2::date AND date < $3::date)
       OR (date >= $4::date AND date < $5::date))
     AND query IS NOT NULL AND query <> ''
) s;
```

(Terms passed pre-lowercased.) Map to `BrandedSplit` or `null`.

## Type — `src/lib/magnet/detailed-types.ts`

```ts
export type BrandedSplit = {
  branded:         { clicks: number; impressions: number };
  nonBranded:      { clicks: number; impressions: number };
  priorBranded:    { clicks: number; impressions: number };
  priorNonBranded: { clicks: number; impressions: number };
  /** Detection patterns used — shown in the UI for transparency/audit. */
  brandTerms: string[];
};
```

Add `brandedSplit: BrandedSplit | null;` to `GscSection`. `emptyGsc()` →
`brandedSplit: null`.

## View — `src/components/analytics/source-views/GscView.tsx`

New section placed **after Headline metrics, before the Daily chart** (it's a
framing/big-picture metric). Rendered only when `data.brandedSplit !== null`:

- `SectionTitle` "Branded vs non-branded".
- A short explainer line: "Branded = searches for the business by name (existing
  awareness). Non-branded = service/problem searches from people who didn't know
  the business — the new demand your SEO captures."
- 2-col grid of `SourceKpiCard`:
  - **Non-branded clicks** (emphasis): value, context `"<share>% of organic ·
    vs <prior> prior"`, delta from prior non-branded clicks.
  - **Branded clicks**: value, context `"<share>% of organic"`, delta from prior
    branded clicks.
- A muted footnote: `"Detected via: <brandTerms joined>"` so the classification
  is transparent.

Reuses existing primitives (`SectionTitle`, `SourceKpiCard`, `fmtNum`/`fmtPct`).
No new dependency, no schema migration, read-only.

## Out of scope (v1)

- Admin-editable brand terms (v2).
- Branded/non-branded per-query table or daily chart.
- Portfolio aggregation.
- Impressions/CTR cards (clicks split is the headline; impressions kept in the
  type for future use).

## Verification

- `npx tsc --noEmit` clean.
- Single-client GSC view shows the section with sensible split + visible brand
  terms; portfolio view omits it.
- Spot-check: branded total + non-branded total = overall GSC clicks for the
  window (within the query-row population).
