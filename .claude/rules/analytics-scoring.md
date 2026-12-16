---
paths:
  - "src/lib/magnet/**"
  - "src/lib/analytics/**"
  - "src/lib/analytics-store/read.ts"
  - "src/components/analytics/**"
---

# Analytics KPIs, Health Score, Overall Analysis

### KPIs (`readKpis` in `src/lib/analytics-store/read.ts`; platform, read from the analytics store)
Six headline metrics, each carrying `{ current, prior, deltaPct }`:
- **Paid spend** (FB Ads + Google Ads, with per-channel breakdown). Google Ads = every Ads account's `ads_day` minus the LSA account's `LOCAL_SERVICES` campaigns, whose money is `lsa_day`'s (`googleAdsTotals`, also used by readClientRows and readChannelTotals; readCampaigns drops only those campaigns). Before the 2026-12-12 parity review the LSA account's whole `ads_day` was dropped, losing its Search spend.
- **Leads** (GHL forms + LSA, with per-source breakdown; LSA = the client's Ads accounts listed as LSA customers, `isLsaSource`)
- **Calls** (HighLevel call log only, never CallRail; "not available" (`calls.available: false`) until HighLevel is fetched, i.e. `OUTBOUND_MODE=live`)
- **GA sessions** (all channels)
- **GSC clicks** (organic)
- **GSC impressions** (organic surface)

Plus `leadsByDay`: one row per day in the current window for the floating sparkline.

### Health Score system (`src/lib/analytics/health-score.ts`, pure; totals from `readHealthInputs`)
A **0–100 SEO-weighted composite score** per client, where **50 = no change** vs the equal-length prior period.

**Group weights** (sum to 1.0):
- Rank — `0.35` (GSC avg position 45% + GSC impressions 30% + GBP views 25%)
- Traffic — `0.30` (GSC clicks 50% + GA total users 50%)
- Leads — `0.25` (LSA leads 32% + Ads conversions 28% + Ads phone calls 20% + GBP calls + directions 20%)
- Ads — `0.10` (conv rate 50% + interactions 30% + clicks 20%)

**Absent sources**: a source the client hasn't connected (`sourcePresence`: GSC, GA, Ads, LSA, GBP) is masked before scoring (`maskAbsentSources`), so it is skipped and the weights renormalize, never scored as a zero.

**Uncovered sources** (`healthFor`, so Overall analysis and `getClientHealth`, and the all-clients board `getOverviewBoard`): a source whose earliest stored day is after the prior window's start, less `coverageSlackDays` (a tenth of the window, at most 3, for Search Console's delay with 60 days of history) (`readCoverage`, `min(day)` from the `analytics_api.*_day` views) is masked the same way before scoring (`coveredPresence`), so a newly linked source can't score as huge growth. A client with no covered source is `no-data` and shows as "New". The maths is unchanged. Coverage also decides every "change vs previous period" on the board: shown only when every contributing source is covered, else "—" ("No earlier data yet").

HighLevel forms count for coverage only once HighLevel is fetched (`OUTBOUND_MODE=live`); before that forms are 0 in both windows. `ghl` isn't in `BACKFILL_DAYS`, so after switch-over Leads changes read "—" until 60 days of HighLevel history exist.

The Overall analysis narrative (Key findings) uses masked totals, so it can describe a change while the KPI row shows "—" when any client's prior period isn't covered.

**Who sees it**: the team everywhere; agencies see their own clients' Health Score and tier on the all-clients board (Trend column, Improving / Needs attention), with no project ids or names in the payload. CLIENT users never get the board.

**Math**: each sub-metric becomes a `deltaPctOrNew(current, prior, smoothing)` (capped ±100), grouped into a `-100..+100` per-group score via weighted average, then composited and mapped to `0..100` via `50 + raw / 2`. Missing groups are excluded and remaining weights renormalized — so a client without Google Ads isn't penalized.

**Bayesian smoothing**: each call site passes a per-metric `smoothing` constant (≈ the volume floor for that metric — `0.05` for ad conv rate). The delta divides by `prior + smoothing` instead of bare `prior`, so a small-volume site can't snap to ±100 just because it crossed a zero boundary. Real big movers still saturate; e.g. GSC clicks 0→3 now scores ~+11 (was +100), 0→250 scores +91 (still strong), 500→0 scores ~−95 (genuine drop preserved). This kills the bimodal "everyone is either Star/100 or Critical/0" artifact that low-data clients used to exhibit.

**Volume floors** (current + prior combined must clear these or the metric is excluded entirely):
- GSC impressions ≥ 100, GSC clicks ≥ 25, GA users ≥ 50
- LSA leads ≥ 3, Ads conversions ≥ 3, Ads phone calls ≥ 3
- Ads interactions ≥ 100, Ads clicks ≥ 100

**Tier classification** (in priority order):
1. **Tracking issue** — paid traffic flowing (≥100 interactions current) but 0 conversions logged both periods → likely broken Google Ads conversion tag. Hint: "audit Google Ads conversion tag."
2. **No data** — all four sub-scores null. Excluded from portfolio score.
3. **Critical override** — rank drop ≤ −50 OR traffic drop ≤ −50 AND composite < 50 → forced Critical regardless of score.
4. **Standard thresholds** — `≥70 Star` / `≥58 Growing` / `≥42 Stable` / `≥30 At-risk` / `< 30 Critical`.

**Portfolio score** = mean of rated rows (excludes `no-data` and `tracking-issue`). No longer shown on the all-clients page (the Client health section was replaced by the board); `getClientHealth` still returns it.

### Overall Analysis (`src/lib/analytics/analysis.ts`, `buildOverallAnalysis`)
Narrative summary card. `pickDriver()` (exported, also used by the overview board) picks each client's biggest-absolute sub-score movement (e.g. "Traffic +100" vs "Rank -64") so the winners/losers list answers *what's driving each client this period*. Bullets describe portfolio-level moves in organic surface, clicks, rank, conversions. Driven entirely off the same SEO-weighted sub-scores as the board's Trend column, so the two always agree.
