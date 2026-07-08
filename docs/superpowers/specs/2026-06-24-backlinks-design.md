# Backlinks / Domain Authority — Design

**Date:** 2026-06-24
**Status:** Built — response shape verified via live probe.
**Roadmap item:** Tier 2 #13 of the Analytics SEO roadmap.

## Goal

A single-client **"Backlinks"** tab showing off-page authority + referring-domain
profile via DataForSEO (reuses the shared client from #11). On-demand, cached 24h.

## Verified API (live probe 2026-06-24)

- `POST /v3/backlinks/summary/live` body `[{ target, internal_list_limit: 10,
  backlinks_status_type: "live" }]` → `tasks[0].result[0]`: `rank` (0–1000),
  `backlinks`, `referring_domains`, `referring_main_domains`,
  `referring_domains_nofollow`, `broken_backlinks`, `backlinks_spam_score`
  (0–100). Cost ≈ $0.024.
- `POST /v3/backlinks/referring_domains/live` body `[{ target, limit: 10,
  order_by: ["backlinks,desc"] }]` → `result[0].items[]`: `domain`, `rank`,
  `backlinks`, `backlinks_spam_score`. Cost ≈ $0.024.

## Data layer — `src/lib/dataforseo/backlinks.ts`

`buildBacklinks(website, { bypassCache, cacheKey })`: derive bare domain (strip
scheme/www/path), call summary + referring_domains, 24h cache. Types:
`ReferringDomainRow`, `BacklinksData` (`{ target, rank, backlinks,
referringDomains, referringMainDomains, dofollowDomains, nofollowDomains,
brokenBacklinks, spamScore, topReferring[] }`), `BacklinksResult` (configured
union). `dofollowDomains = referringDomains − referring_domains_nofollow`.
Referring-domains call is best-effort (summary survives if it fails).

## Server action — `getBacklinks(magnetClientId, { bypassCache })`

`requireAnalyticsAccess()` + scope; `magnet-missing` / `no-key` /
`no-website` gates; else `buildBacklinks(website, { cacheKey: magnetClientId })`.

## View — `src/components/analytics/source-views/BacklinksView.tsx`

On-demand panel (useEffect → useTransition), Refresh (bypassCache). Summary tiles
(**Domain rank** color-scaled, **Referring domains**, **Total backlinks** +
broken, **Spam score** color-scaled), a dofollow/nofollow `ProgressBar`, and a
**Top referring domains** table (domain · their rank · links · spam). Tailored
not-configured states.

## Tab wiring

`source-registry.ts` — `"backlinks"` source (label "Backlinks", short "Links",
`Icon: Link2`, blue, no `detailedKey` → single-client only).
`AnalyticsOverviewView.tsx` — `hiddenIds` when `!filteringByClient` + dispatch case.

## Cost / scope

2 calls per run (~$0.048), cached 24h. Out of scope v1: new/lost history & trend,
anchor-text breakdown, toxic-link drill-down, competitor backlink gap.

## Verification

- `npx tsc --noEmit` clean.
- Single-client → Backlinks tab renders rank + referring domains + top list;
  Refresh re-runs. No key → not-configured; portfolio hides the tab.
