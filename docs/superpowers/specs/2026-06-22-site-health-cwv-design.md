# Site Health — Core Web Vitals (PageSpeed) — Design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation
**Roadmap item:** Tier 2 #12 of the Analytics SEO roadmap (`memory/project_analytics_seo_roadmap.md`)

## Goal

A new single-client **"Site Health"** tab that runs Google PageSpeed Insights
(mobile) on the client's website and surfaces real-user **Core Web Vitals** +
**Lighthouse performance score** — the technical signals that gate rankings.

## Fetch model

PageSpeed takes 5–20s, so this is a **client-side on-demand panel** (mirrors the
LSA panel): the view fetches via a server action on mount, with a loading state.
The server caches results 12h per (site, strategy). **Mobile + desktop** via an
in-panel toggle (mobile default — mobile-first indexing). Homepage URL only.

## Data layer

**`src/lib/pagespeed/types.ts`**
```ts
export type CwvCategory = "good" | "ni" | "poor" | "none";
export type CwvMetric = {
  key: string;            // LCP | INP | CLS | FCP | TBT
  label: string;
  display: string;        // "2.4 s" | "180 ms" | "0.08"
  category: CwvCategory;
  source: "field" | "lab";
};
export type SiteHealthData = {
  url: string;
  strategy: "mobile";
  performanceScore: number | null;   // 0–100 (Lighthouse)
  overallCwv: CwvCategory;           // CrUX overall assessment (pass/fail)
  hasFieldData: boolean;
  metrics: CwvMetric[];
};
export type SiteHealthResult =
  | { configured: false; reason: "env-missing" | "no-website" | "magnet-missing" }
  | ({ configured: true } & SiteHealthData);
```

**`src/lib/pagespeed/api.ts`**
- `isPageSpeedConfigured()` → `!!process.env.PAGESPEED_API_KEY` (graceful-off, like Bing).
- `fetchSiteHealth(url): Promise<SiteHealthData>` — GET
  `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=…&key=…&strategy=mobile&category=performance`,
  12h in-memory cache keyed `url|mobile`. Parse:
  - **Performance score:** `lighthouseResult.categories.performance.score × 100` (null if absent).
  - **Field CWV (CrUX):** `loadingExperience.metrics`:
    - LCP ← `LARGEST_CONTENTFUL_PAINT_MS` (percentile ms → `(p/1000).toFixed(1)+" s"`)
    - INP ← `INTERACTION_TO_NEXT_PAINT` (percentile ms → `"… ms"`)
    - CLS ← `CUMULATIVE_LAYOUT_SHIFT_SCORE` (percentile/100 → `.toFixed(2)`)
    - category from each metric's `category` (FAST→good, AVERAGE→ni, SLOW→poor).
    - `overallCwv` from `loadingExperience.overall_category`; `hasFieldData` =
      metrics object non-empty.
  - **Lab fallback** (when `!hasFieldData`): build LCP / CLS / TBT from
    `lighthouseResult.audits[*].numericValue` + `.displayValue`, category via
    thresholds (LCP ≤2500/≤4000; CLS ≤0.1/≤0.25; TBT ≤200/≤600), `source:"lab"`.
  - Defensive throughout (any missing node → skip that metric).

**Server action — `src/actions/analytics.ts` `getSiteHealth(magnetClientId)`**
- `requireAnalyticsAccess()` + scope check (CLIENT users limited to their ids),
  mirroring `getClientLocalPresence`.
- `!isMagnetConfigured()` → `{configured:false, reason:"magnet-missing"}`.
- `!isPageSpeedConfigured()` → `{configured:false, reason:"env-missing"}`.
- `SELECT website FROM clients WHERE id = $1`; no website →
  `{configured:false, reason:"no-website"}`.
- else `{ configured:true, ...(await fetchSiteHealth(website)) }`.

## View — `src/components/analytics/source-views/SiteHealthView.tsx`

`"use client"`, props `{ magnetClientId: number | null; meta; scopeLabel }`.
`useEffect` on `magnetClientId` → `useTransition` → `getSiteHealth`. States:
loading, error, not-configured (`env-missing`/`no-website`/`magnet-missing` with
a tailored note), and data:
- **Core Web Vitals assessment** badge — Pass (green) / Needs work (amber) / Fail
  (rose) from `overallCwv`; "Lab estimate" tag when `!hasFieldData`.
- **Performance score** tile (0–100, colored: ≥90 good, ≥50 ni, else poor).
- Three CWV tiles (LCP / INP / CLS) colored by `category`, with a field/lab tag.
- "View full report ↗" link to `https://pagespeed.web.dev/analysis?url=…`.

Uses existing primitives (`SourceHeader`, `SourceKpiCard` / tiles). Amber identity.

## Tab wiring

- **`source-registry.ts`** — add `"siteHealth"` to `SourceId`; add a `SOURCES`
  entry (label "Site Health", short "Health", subtitle "Core Web Vitals &
  PageSpeed", `Icon: Gauge`, amber color, **no `detailedKey`** → single-client
  only, like `local`). Verify `LINKED_KEY_BY_ID` is partial (no entry needed) so
  it stays always-visible when single-client.
- **`AnalyticsOverviewView.tsx`** — rework the `hiddenIds` set: build a `Set`
  where `local` is hidden unless single-client **and** has presence data, and
  `siteHealth` is hidden unless `filteringByClient`. Add the dispatch case in the
  body renderer: `<SiteHealthView magnetClientId={clientId} meta scopeLabel />`.

## Env

`PAGESPEED_API_KEY` (free, Google Cloud → enable PageSpeed Insights API). Absent
→ tab renders "not configured". Document in CLAUDE.md env section (at final docs
pass).

## Out of scope (v1)

Multi-page/crawl; indexation & broken-links; historical trend; portfolio
aggregation. (Desktop added via toggle alongside mobile.)

## Verification

- `npx tsc --noEmit` clean.
- Single-client → Site Health tab loads (spinner → metrics) for a client with a
  website; portfolio view hides the tab; no `PAGESPEED_API_KEY` → "not
  configured". Verify in browser (live API), light + dark.
