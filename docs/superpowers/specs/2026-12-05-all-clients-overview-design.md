# All clients Overview: performance, growth, campaigns, AI search

Date: 2026-12-05. Status: approved by Jom, 2026-12-05.

## Why

Jom on the current All clients Overview (`/analytics` and `/portal/analytics` with no client picked): the data isn't helpful enough. Today it shows six portfolio totals, a search-clicks chart, top clients by clicks, an ad spend donut and a plain clients table. It doesn't answer the questions a team member or agency owner opens it with:

1. **Which client is performing?** (results, and whether each is getting better or worse)
2. **Which clients are improving, which need attention?**
3. **How are the ad campaigns doing across clients?** (Google Ads, Facebook Ads)
4. **How do clients show up in AI search?**

Success: someone opening the page can name, in under a minute, the clients that need work this week and the campaigns wasting money, and see which clients are growing.

## Goals, non-goals, anti-goals

- **Goals:** a client table that ranks by results *and* by trend; Improving / Needs attention lists; a cross-client campaign table with flags; an AI search traffic card; the same page for agencies (their own clients) and the team.
- **Non-goals:** AI mention tracking (DataForSEO LLM Mentions; later, see "Later"); changes to the one-client Overview or source tabs; new fetchers; changes to the Health Score maths.
- **Anti-goals:** fake growth (any +2000% from an empty previous period); an agency seeing another agency's client, campaign or a team project link; a score shown for a client with too little data to score.

## Decisions (Jom, 2026-12-05)

- "Performing" = **both**: results (leads, cost per lead, spend) and trend (Health Score), side by side, sortable either way.
- AI Visibility on this page = **A, AI search traffic only** (GA4 visits from ChatGPT, Perplexity, Gemini and similar), for now.
- Build approach = **one new board read** (Approach 1 below).
- Page layout and campaign card as proposed (Jom: "proceed"). That proposal included **agencies seeing Trend scores and tiers for their own clients**. This is new: `getClientHealth` returns nothing for agencies today.

## Calls made after review (check these)

1. **An uncovered source is masked from the Trend score**, the same way an unconnected source already is. Without this, `deltaPctOrNew` turns prior = 0 into a large positive sub-score, so a client linked 30 days ago would score Growing or Star and show up under "Improving": the fake growth this page must not show. Implementation: before `buildClientHealth`, a source with no prior coverage gets its presence flag cleared (the input to `maskAbsentSources`), so its metrics are skipped and the weights renormalise. A client with no covered source becomes `no-data`, shown as "New". The Health Score maths is unchanged. This also applies to the team's existing Client health and Overall analysis, since they share `healthFor`, which is the correct behaviour there too.
2. **Google Ads "results" = `conversions` only**, not plus `phone_calls`. Calls tracked as conversions already sit inside Google Ads conversions, so adding `phone_calls` could count them twice. The "Spending, no results" flag can therefore show a call-only campaign whose calls aren't set up as conversions. That's a true tracking gap and worth seeing.
3. **The Facebook campaign read uses `analytics_api.fb_campaign_day`**, which already carries `campaign_name` and `campaign_external_id` (migration 0008). There's no direct dim join, so it stays on the tenant-safe read surface.
4. **LSA spend is counted once everywhere.** If LSA customers' spend appears in `ads_day`, then the Ad spend KPI, the clients table spend, the Google Ads channel line and the campaign table all exclude `isLsaSource` sources from Google Ads. LSA spend then shows only on the Local Services Ads line, and the Ad spend KPI becomes Google Ads + Facebook Ads + LSA. If it doesn't appear in `ads_day`, nothing changes except that the KPI adds `lsa_day.cost_micros`. Either way the KPI equals the sum of the three channel lines. The builder checks with one query against `platform_dev` before choosing.

## Approaches considered

1. **One new read for the whole board (picked).** A server action `getOverviewBoard(window, range)` returns everything under the KPI row; a pure builder makes flags, sorting and "new client" handling. One round trip, one tenant fence, nothing existing changes. Cost: overlaps `getClientHealth` (both call `readHealthInputs` + `buildClientHealth`, so scores can't disagree).
2. **Stretch existing actions** (open `getClientHealth` to agencies, add campaigns to `getDetailedOverview`, columns to `readClientRows`). Rejected: `getClientHealth` carries team project ids/names (leak risk for agencies), `getDetailedOverview` is already the heavy all-sources read, and the page would juggle four loading states.
3. **Nightly precompute into an `analytics_agg` table.** Rejected for now: new migration, up to a day stale, custom ranges break; unnecessary at ~75 clients.

## The page

```
Band: All clients · client picker · period
[ KPI row: Leads · Cost per lead · Ad spend · Search clicks · Sessions · AI visits ]
[ Improving (5) ]   [ Needs attention (5) ]   [ AI search traffic ]
[ Campaigns: channel lines, then top 10 campaigns with flags, "Show all" ]
[ Clients table: Client · Trend · Driver · Leads · CPL · Ad spend · Search clicks ]
team only: [ AI insight ] [ Overall analysis (Re-run) ]
```

Removed from the all-clients view: the Search clicks trend chart, Top clients by clicks, the Ad spend donut (its split moves into the channel lines), Impressions and Profile actions KPI cards (still on each client's pages). `HealthCountTrio`, `PerformanceScoresCard` and `TopMoversTable` are replaced by Improving / Needs attention and the Trend column; delete them once nothing renders them (builder's call after a grep).

### Comparison rule (applies to every card)

A change against the previous period is shown only when the previous period is **covered** for that source. Otherwise the change reads "—" with the tooltip "No earlier data yet" (`DeltaPill`'s "no prior" state). Displayed change is also capped at ±999% (shown as "+999%+").

**Covered** (my call, after review): a source is covered for a window when its earliest stored day in the analytics store is on or before the prior window's start. This is computed by one new read, `readCoverage(q, clients, win)`: `SELECT source_id, min(day)` per relevant `analytics_api.*_day` view (gsc_day, ga_day, ads_day, fb_day, lsa_day, forms_day, gbp_day), scoped like every other read. Why this and not `analytics_meta.source_day_status` or the watermark: those tables are granted only to `analytics_reader` and `analytics_writer`. The agency role (`analytics_tenant`) can't read them, and there's no `analytics_api` view over them. Reading `min(day)` from the API views works for both roles with no migration. Known limitation: a source whose early days really had no rows (no traffic) looks uncovered. That errs towards "—", which is the safe side. `windowTotals` is not changed. Totals combine with coverage in the builder: a client's or the portfolio's change is shown only when every source contributing to that figure is covered.

Windows: the picker offers 7 days, 30 days, month to date and custom. With 60 days of history (see "Ships first"; Jom chose 60 over 90, 2026-12-05) and a coverage slack of up to 3 days (`coverageSlackDays`) for Search Console's delay, every preset is covered. A custom range longer than 45 days falls back to "—" through the same rule.

### 1. KPI row

Answers: how is the whole book doing, at a glance. Six `SourceKpiCard`s via `kpiCards(..., "all")`, reordered and changed:

| Card | Source | Notes |
|---|---|---|
| Leads | `kpis.leads` (HighLevel forms + LSA leads, as today) | |
| Cost per lead | `kpis.spend.current / kpis.leads.current` | lower is better (`invert`); "—" when no leads or no spend |
| Ad spend | `kpis.spend` (Google Ads + Facebook Ads, as today) | |
| Search clicks | `kpis.gscClicks` | |
| Sessions | `kpis.sessions` | |
| AI visits | board `aiTraffic.total` | sessions from `LLM_SOURCE_PATTERNS` |

Prior / change per the comparison rule.

### 2. Improving and Needs attention

Answers: who is getting better, who needs work.

- Input: board `clients[]` (below), rated rows only.
- **Improving:** top 5 by trend score, score ≥ 58 (Growing or Star). Each line: initials tile, name, score, driver ("Traffic +34"). Empty: "No client is clearly improving this period."
- **Needs attention:** first all `tracking-issue` rows (label "Ads spending, no conversions tracked"), then bottom rated rows by score with score < 42 (At-risk or Critical), up to 5 total. Each line: name, score or the issue label, driver. Empty: "Nothing needs attention."
- A line opens that client (same as a table row).

### 3. AI search traffic

Answers: are AI assistants sending clients visitors.

- Source: GA4 `ga_source_medium_day` rows matching `LLM_SOURCE_PATTERNS` (the existing `llmSection` filter), across all clients in view.
- Shows: total AI visits with change; top AI sources (`BarList`, up to 5, source name from `split_part(source_medium,'/',1)`); top 5 clients by AI visits.
- Footnote when some clients have no GA4 linked: "N clients have no Google Analytics linked."
- Empty (no AI visits): "No visits from AI assistants this period."
- Plain wording: "Visits from ChatGPT, Perplexity, Gemini and other AI assistants."

### 4. Campaigns

Answers: which campaigns are working and which are wasting money.

**Channel lines** (top of the card): one line each for Google Ads, Facebook Ads, Local Services Ads, showing spend, results, cost per result, each with change. A channel with no linked source in view is omitted.

| Channel | Spend | Results |
|---|---|---|
| Google Ads | `ads_day.cost_micros` | `conversions` |
| Facebook Ads | `fb_day.cost_micros` | `leads`, or `conversions` when the campaign/channel has 0 leads |
| Local Services Ads | `lsa_day.cost_micros` | `leads` |

LSA spend is counted once; see "Calls made after review" item 4. The Ad spend KPI equals the sum of the channel lines.

**Campaign table:** one row per campaign across all clients in view.

- Columns: Campaign (name; "Unnamed campaign" when null), Client, Channel (Google Ads / Facebook Ads), Spend, Results, Cost per result, Change (cost per result vs previous period, inverted colours).
- Default: top 10 by spend in the window; "Show all" expands (cap 200, sorted by spend).
- Flags (a `StatusPill` in the row, and the rows float to the top of the default 10):
  - **Spending, no results:** spend ≥ $100 and results = 0 in the window.
  - **Cost per result up:** cost per result up ≥ 50% and previous period had ≥ 3 results.
- Row click opens that client with its channel tab (`?clientId=…&source=google-ads|facebook-ads`; agencies follow `resolveSource`).
- Data: Google Ads from `ads_campaign_day` (extend the existing `dimTotals` campaign read in `googleAdsSection` to return client id and run across all clients in view; raise its `limit`). Facebook from the `analytics_api.fb_campaign_day` view, which already has `campaign_name`. This is a **new read** using the same `dimTotals` pattern (`source_id::text || ':' || campaign_external_id`), with columns `cost_micros, clicks, impressions, leads, conversions`. A campaign's cost-per-result change uses `dimTotals`' `hasPrior` and coverage.
- No campaigns at all: the card shows "No ad campaigns in this period."

### 5. Clients table

Answers: which client is performing, by results and by trend.

| Column | Source | Display |
|---|---|---|
| Client | name, initials | as today |
| Trend | `ClientHealthRow.score` | number + tier pill (Star/Growing/Stable/At-risk/Critical); `no-data` → "New" (tooltip "Not enough history yet"); `tracking-issue` → "Check tracking" |
| Driver | biggest absolute sub-score (`pickHeadline` logic from `analysis.ts`) | "Traffic +34"; "—" when unrated |
| Leads | `readClientRows.leads` | with change |
| Cost per lead | spend / leads | "—" without both |
| Ad spend | `readClientRows.spend` | |
| Search clicks | `readClientRows.gscClicks` | with change |

- Sort: clickable headers; default by Leads descending; Trend sorts unrated rows last.
- Zeros as "—", row opens the client (as today).
- Per-client change: extend `readClientRows` to return `{ current, prior }` for leads, spend and clicks. Its `windowTotals` already sum the prior window, and `byClient` keeps `pri`. Whether to show the change comes from `readCoverage`, not from `windowTotals`. (`priorRows` is always 0 there, because `p__n` isn't selected; don't rely on it.)

## Data: `getOverviewBoard`

New server action in `src/actions/analytics.ts`:

```ts
getOverviewBoard(window, customRange?): Promise<OverviewBoardResult>
// { configured, windowLabel, board: OverviewBoard | null }
```

- Access: `requireAnalyticsAccess()`; `client` users get `board: null` (they never see All clients); team and agency use `clientsInView(access, null)` and `withStore(store, …)`, so tenant access (`storeAccessFor`) limits rows to the agency's clients.
- Reads (in `src/lib/analytics-store/read.ts`, in parallel): `readCoverage` (new, see the comparison rule), `readHealthInputs`, `readClientRows` (extended), new `readCampaigns(q, clients, win)` (Google + Facebook, with client id), new `readChannelTotals(q, clients, win)` (three lines), new `readAiTraffic(q, clients, win)` (total, by source, by client).
- Builder: pure `buildOverviewBoard(inputs)` in `src/lib/analytics/overview-board.ts` → `{ clients, improving, attention, campaigns, channels, aiTraffic }`. Scores via the existing `buildClientHealth`; **no project ids or names in the board** (team links aren't needed; rows open the analytics client).
- The page calls it from `AnalyticsOverviewView` when no client is picked, keyed like the other loaders; one skeleton for the board while loading.

## White label

1. **Whose accounts?** N/A: reads stored analytics only, no connection is used at request time.
2. **Sender:** N/A, nothing is sent.
3. **Reaches the client?** No. End clients (CLIENT users) never see All clients; the board returns null for them. Nothing on the page says Magnet or MagnetOS.
4. **Roles and isolation:** agencies get the board through `agencyAuth` → `requireAnalyticsAccess` → `clientsInView` → tenant `withStore`, so only their clients' rows, campaigns and AI traffic. No team project ids/names in the payload. Team-only stays team-only: AI insight, Overall analysis, per-client AI Visibility test, Site Health, Rank Tracker, Backlinks.
5. **Per-agency feature?** Uses the existing analytics feature key (`ANALYTICS_FEATURE`); no new key.
6. **Data:** `analytics_*` schemas only; nothing from MagnetOS or the magnet DB.
7. **Agents/intake:** N/A.
8. **Tests:** two agencies (A, B, one may be Magnet): A's board contains only A's clients, campaigns and AI sources; B can't get A's campaign by any parameter; team sees both. No send, so no `OUTBOUND_MODE` test.

## Tests (builder)

- `overview-board.test.ts`: Improving/Needs attention thresholds and order (tracking issues first); flags (≥ $100 no results; CPR +50% with ≥ 3 prior results; no flag without prior); "New" for `no-data`; ±999% cap; FB results fall back to conversions.
- Comparison rule: no change shown when the prior period isn't covered. A client linked 30 days ago (prior = 0) is "New" and never appears under "Improving". `readCoverage` works under the tenant role.
- Store integration (where `read.ts` integration tests live): `readCampaigns` returns client ids and FB names; tenant access returns only that agency's rows; LSA spend not double counted.
- UI: clients table sorting; no "Magnet" text; light and dark checked in the browser.

## Ships first (separate small change)

**Raise history to 60 days** (Jom, 2026-12-05; this spec first said 90) so 30-day comparisons exist as soon as a client is linked: `BACKFILL_DAYS` in `src/lib/analytics-store/jobs.ts` → 60 for gsc, ga4, ads, fb-ads, lsa, gbp, plus a one-off `npm run analytics:backfill` for already linked sources. All six APIs keep at least 90 days of history. Without this the page still works. Trends read "New" and changes read "—" until 60 days have accumulated, because of the coverage masking under "Calls made after review" item 1.

## Later (not in this build)

- **AI mentions:** monthly DataForSEO LLM Mentions check per client (how often ChatGPT / AI Overviews name the client for its own service + city searches), stored in the platform database; adds a "Mentioned in AI answers" figure to the AI card. Rough cost ~$0.10–0.20 per client per run; confirm on DataForSEO's pricing page before building.

## Left to the builder

Card component names and file split; skeleton design; exact flag pill wording within the spirit above; how "prior period covered" is computed (see comparison rule); whether `PerformanceScoresCard` / `HealthCountTrio` / `TopMoversTable` get deleted (yes if unused); updating `.claude/rules/analytics-ui.md` and `analytics-scoring.md` to describe the new page.
