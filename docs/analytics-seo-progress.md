# Analytics SEO Roadmap — Progress & Handoff

_Last updated: 2026-06-24. Continuation doc so work can resume on any machine._

## Goal

Evolve `/analytics` from lagging-outcome reporting into actionable SEO
intelligence. Two tiers of additions (see "Remaining" for what's left). Full
per-feature design specs live in `docs/superpowers/specs/2026-06-22-*.md`.

## Git state at last update

- Work committed on `staging`: `00813ef` — _feat(analytics): SEO reports, GHL
  revenue, site health, call quality_.
- Merged into **local** `main` (merge commit `59a5f54`). **Not pushed** — `main`
  is ahead of `origin/main`. Push from the machine you continue on once ready
  (push needs explicit go-ahead per the repo workflow).
- To continue on the laptop: pull/fetch, ensure you have `staging` + local
  `main` up to date.

## Shipped this session ✅

All read-only off the existing magnet DB / wired GHL OAuth / free PageSpeed API.
All `npx tsc --noEmit` clean. **Not yet browser-verified** (see Verification).

**Tier 1 — GSC/GA reports** (in the GSC & GA source views):
1. **Striking distance** — keywords at positions 4–20 by impressions + the page to optimize. (GSC, single-client)
2. **Branded vs non-branded** — organic split via brand terms from business name + domain. (GSC, single-client)
3. **Keyword movement** — gained / lost / improved / declined vs prior period. (GSC, single-client)
4. **CTR opportunities** — ranks well but under-clicked vs expected-CTR curve, with est. click upside. (GSC, single-client)
5. **Keyword cannibalization** — ≥2 pages competing for one query. (GSC, single-client)
6. **GA engagement by source/medium** — sessions, engaged sessions, engagement rate, events. (GA, portfolio + single-client)

**Tier 2:**
- **GHL Revenue / ROI** (#9) — won revenue, open pipeline, win rate, ROAS, recent deals. Live via `crmFetch`, single-client. `src/lib/crm/opportunities.ts`, GHL view 3rd section.
- **Site Health** (#12) — new tab. Core Web Vitals (CrUX) + Lighthouse score via PageSpeed, mobile/desktop toggle. `src/lib/pagespeed/*`, `SiteHealthView.tsx`. Needs `PAGESPEED_API_KEY`.
- **Call quality** (#15) — qualified-call rate, duration mix, new/returning callers. In the GHL Calls view, off `ghl_calls_all_subaccounts`.
- **AI Visibility** (#14) — new single-client tab. Auto-generates consumer prompts, queries cheap LLMs (Claude Haiku / GPT-4.1 mini / Gemini via existing agent keys), substring-checks brand mentions → prompt×model matrix. `src/lib/agents/llm-visibility/`, `LlmVisibilityView.tsx`. Measures training-knowledge visibility (not live ChatGPT/AI Overviews); prompts are category-level (no location field).

**This was the last self-contained item.** Every remaining task needs an external account/approval before it can be built (see below).

Plus: project header **Analytics deep-link button** (replaced the inline Analytics sub-tab).

## Verification TODO (do on next dev run)

- [ ] Set **`PAGESPEED_API_KEY`** (free; Google Cloud → enable "PageSpeed
      Insights API" → Credentials → API key) for the Site Health tab.
- [ ] **GHL Revenue**: parsing is coded against the documented `/opportunities/search`
      v2 API but **not verified on the live account** — confirm tiles populate for
      a client with known deals; if empty, check pagination param / `monetaryValue`
      / `status` field names in `src/lib/crm/opportunities.ts`.
- [ ] Spot-check each GSC report in single-client view (light + dark).
- [ ] Confirm portfolio view hides single-client-only sections/tabs.

## Remaining roadmap items ⏳ (each needs an external dependency)

- **#6 Google Ads Lost IS (budget vs rank)** — BLOCKED. Live `google_ads` table
  only has `search_impression_share`. Needs the external magnet pipeline to
  ingest `search_budget_lost_impression_share` + `search_rank_lost_impression_share`.
  Then mirror the existing IS plumbing.
- **#8 Google Business Profile API ⭐** — **Status (2026-10-30): BUILT** (views/calls/directions/
  website clicks + search keywords; loader `tools/gbp-ingest/`, `lib/magnet/gbp-queries.ts`,
  GBP source tab; see CLAUDE.md "GBP performance"). Reviews (#10) still open.
  Earlier status (2026-06-24):
  `GOOGLE_GBP_*` env vars added; token exchange + `business.manage` scope VERIFIED
  working (project `385245039610`). BLOCKED on **API quota** — Business Profile
  APIs return 429 `DefaultRequests` (quota 0) until Google approves the access
  request form (https://developers.google.com/my-business/content/prerequisites →
  "Request access"). Once quota lands, build end-to-end against real responses:
  Slice 1 plumbing (`lib/gbp/oauth.ts` + `gbp_location_id` column/admin field) →
  Slice 2 metrics → Slice 3 reviews (#10). Do NOT build blind before then.
- **#10 Reviews & reputation** — depends on GBP (or a reviews API).
- **#11 Keyword rank tracking + SERP features** — needs a rank-tracking provider/API.
- **#13 Backlinks / domain authority** — needs a paid Ahrefs/Moz/Semrush API key.
- **#16 Rework health score** — **PARTIAL (2026-10-30): GBP folded in** (gbpViews in Rank,
  gbpCallsDirections in Leads). Reviews, off-page, technical still open. Original scope: fold GBP, reviews, off-page, technical signals into
  `lib/magnet/health-score.ts`. Do AFTER the above land.

(#14 AI Visibility shipped — see above. A future upgrade would query the *real*
consumer products via Perplexity API / SERP scraping for live AI-Overview
citations, rather than model training knowledge.)

## Key patterns (for resuming)

- **Single-client-only report**: compute in the section builder only when
  `clientIds.length === 1` (else return `null`); the view omits the section when null.
- **Single-client-only source tab**: omit `detailedKey` in `source-registry.ts`;
  add the id to the `hiddenIds` set in `AnalyticsOverviewView` when `!filteringByClient`.
- **Slow/live external API**: client-side on-demand panel (useEffect → server
  action → useTransition), graceful "not configured" when env key missing.
  Templates: `LsaKpiPanel` (panel), `bing/api.ts` (key gating), `crm/client.ts`
  (`crmFetch` for GHL).
- **Magnet DB is read-only** except `/analytics/clients`. To introspect the live
  schema, a standalone script can use `@next/env` (default import) + `pg`.
- **Warehouse gaps (verified 2026-06-22):** `google_ads` lacks lost-IS columns;
  GA tables have no conversions column. Both need pipeline changes.

## Per-feature specs

`docs/superpowers/specs/2026-06-22-{striking-distance-keywords, branded-vs-nonbranded,
keyword-movement, ctr-outliers, keyword-cannibalization, ga-engagement-by-source,
ghl-revenue-roi, site-health-cwv, call-quality}-design.md`
