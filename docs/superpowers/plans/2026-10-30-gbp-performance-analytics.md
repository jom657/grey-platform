# GBP Performance in Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A standalone Python loader writes Google Business Profile performance data into the magnet DB nightly, and `/analytics` reads it: a GBP tab, a "Profile actions" Overview KPI, a By-Source tile, and GBP sub-metrics in the Health Score.

**Architecture:**
- `tools/gbp-ingest/` is a self-contained Python 3 script. It reads `clients.gbp_location_ids`, calls the Business Profile Performance API and upserts into three new magnet tables. It never touches MagnetOS.
- MagnetOS pushes `ClientAccount.gbpLocationIds` to the new magnet column through the existing hub → magnet write-through.
- MagnetOS reads the GBP tables with `magnetQuery` in a new `src/lib/magnet/gbp-queries.ts`, plugged into the existing detailed-analytics, KPI and health-score paths.

**Tech Stack:** Python 3.11+ (`requests`, `psycopg[binary]` 3, `pytest`); Next.js 16 / TypeScript / Jest (`src/**/__tests__/**/*.test.ts`); Postgres (magnet DB).

**Spec:** `docs/superpowers/specs/2026-10-30-gbp-performance-analytics-design.md`

## Global Constraints

- **Rollout order:** `tools/gbp-ingest/schema.sql` must run on the magnet DB **before** MagnetOS deploys Task 3+. `CLIENT_COLUMNS` and the Clients page `SELECT` will reference `gbp_location_ids`, and every analytics query fails without it.
- **Loader:** reads only from Google and never writes back. One failing location never stops the others. It exits non-zero only when setup fails (token or DB) or every location fails.
- **Loader env:** `MAGNET_DATABASE_URL`, `GOOGLE_GBP_CLIENT_ID`, `GOOGLE_GBP_CLIENT_SECRET`, `GOOGLE_GBP_REFRESH_TOKEN`.
- **Loader fetch rules:**
  - Re-fetch the last 10 days of daily metrics. On a location's first run, backfill about 18 months (548 days).
  - Re-fetch the last 2 complete months of search terms.
  - Back off on 429 and 5xx, at most 5 tries. A 403 or 404 for a location is recorded as that location's error and not retried.
- **Active clients only:** `client_status IS DISTINCT FROM false`.
- **API location form:** the Performance API takes `locations/{id}` with the bare id. Normalize any stored token: take the segment after `locations/`, else the trimmed token.
- **No double counting:** GBP calls are **never** added to the existing `calls` KPI.
- **"Profile actions"** = `call_clicks + website_clicks + direction_requests`.
- **"Profile views"** = the sum of the four `impressions_*` columns.
- **Health Score weights:**
  - Rank: `{ position: 0.45, impressions: 0.30, gbpViews: 0.25 }`.
  - Leads: `{ lsa: 0.32, adsConversions: 0.28, phoneCalls: 0.20, gbpCallsDirections: 0.20 }`.
  - Floors: `gbpViews: 200`, `gbpCallsDirections: 5`. Smoothing equals the floor.
- **Stale location:** its latest `date` is more than 7 days older than the newest `date` across all GBP rows in scope. Stale locations are excluded from totals and the Health Score, and the tab shows a warning.
- **Lag alignment:** the GBP current window ends at the most common latest date across non-stale in-scope locations + 1 day, capped at `win.currentEnd`. The prior window is shifted to the same length.
- **Out of scope:** no alerting, and no Clients page location dropdown.
- **UI:** use the existing `source-primitives.tsx`. Use tokens, never raw `rgba(255,255,255,…)`. The owner checks light and dark on `npm run dev`; per their preference, don't auto-start a preview.
- **Commits:** lowercase prefixes (`feat(gbp):` …). Use the trailer from `CLAUDE.md`. Commit only after the owner OKs committing at execution start, and stage files by path.

## Review Focus

1. **Location id pasted in a different form.** For example `accounts/1/locations/2`, `locations/2` or ` 2 `, or two clients listing the same location. Each location should be fetched once and counted once per client.
2. **Google omits a metric or a day,** or returns `datedValues` entries with no `value`. That should store NULL or 0, not crash or drop the row.
3. **The magnet column or tables are missing on a dev DB.** The loader should exit with a clear "run schema.sql" message. MagnetOS GBP queries are only reached after rollout (see Global Constraints).
4. **A client has GBP ids but no rows yet** (the loader hasn't run). The tab should show an empty state, not "0 views, -100%". The Health Score should leave GBP out, not score a drop.
5. **The window is entirely inside the 3-day lag** (for example 7d with only 4 days of data). Deltas should compare equal lengths, and "Data through" should show the real last date.

---

### Task 1: Loader parsing core (pure Python)

**Files:**
- Create: `tools/gbp-ingest/gbp_core.py`
- Create: `tools/gbp-ingest/tests/test_core.py`
- Create: `tools/gbp-ingest/requirements.txt` with pinned `requests==2.32.3`, `psycopg[binary]==3.2.3`, `pytest==8.3.3`

**Interfaces:**
- Produces:
  - `normalize_location_id(token: str) -> str | None`
  - `location_ids_from_clients(rows: list[tuple[int, str | None]]) -> list[str]`: deduped and sorted.
  - `METRIC_COLUMNS: dict[str, str]`: API enum → table column. It maps `BUSINESS_IMPRESSIONS_DESKTOP_MAPS`→`impressions_desktop_maps`, `…_DESKTOP_SEARCH`, `…_MOBILE_MAPS`, `…_MOBILE_SEARCH`, `CALL_CLICKS`→`call_clicks`, `WEBSITE_CLICKS`→`website_clicks`, `BUSINESS_DIRECTION_REQUESTS`→`direction_requests`, `BUSINESS_CONVERSATIONS`→`conversations`, `BUSINESS_BOOKINGS`→`bookings`.
  - `parse_daily(resp: dict) -> dict[date, dict[str, int | None]]`
  - `parse_keywords(resp: dict) -> list[tuple[str, int | None, int | None]]`: `(keyword, impressions, threshold)`.
  - `daily_range(today: date, backfill: bool) -> tuple[date, date]`: `(today-10d, today)` or `(today-548d, today)`.
  - `keyword_months(today: date, backfill: bool) -> list[date]`: first-of-month dates for complete months only. That is the last 2, or the last 18 on backfill. Oldest first.

- [ ] **Step 1: Write the failing tests** in `tests/test_core.py`:
  - `test_normalize_forms`:
    - `normalize_location_id("accounts/9/locations/123") == "123"`
    - `normalize_location_id("locations/123") == "123"`
    - `normalize_location_id(" 123 ") == "123"`
    - `normalize_location_id("  ") is None`
  - `test_ids_dedupe_across_clients`: `location_ids_from_clients([(1, "123, locations/456"), (2, "accounts/1/locations/123"), (3, None)]) == ["123", "456"]`
  - `test_parse_daily_values_strings_and_missing`. Input:

    ```json
    {"multiDailyMetricTimeSeries": [{"dailyMetricTimeSeries": [
      {"dailyMetric": "CALL_CLICKS", "timeSeries": {"datedValues": [
        {"date": {"year": 2026, "month": 10, "day": 1}, "value": "5"},
        {"date": {"year": 2026, "month": 10, "day": 2}}]}},
      {"dailyMetric": "WEBSITE_CLICKS", "timeSeries": {"datedValues": [
        {"date": {"year": 2026, "month": 10, "day": 1}, "value": "3"}]}}]}]}
    ```

    Expected:
    - `out[date(2026,10,1)] == {"call_clicks": 5, "website_clicks": 3}`
    - `out[date(2026,10,2)] == {"call_clicks": 0}`. A dated entry with no value means 0.
  - `test_parse_daily_ignores_unknown_metric`: a `BUSINESS_FOOD_ORDERS` series produces no key.
  - `test_parse_daily_empty`: `parse_daily({}) == {}`
  - `test_parse_keywords_value_and_threshold`:
    - `[{"searchKeyword":"plumber","insightsValue":{"value":"120"}},{"searchKeyword":"drain","insightsValue":{"threshold":"15"}}]`
    - → `[("plumber",120,None),("drain",None,15)]`
  - `test_daily_range`: `daily_range(date(2026,10,30), False) == (date(2026,10,20), date(2026,10,30))`. With `backfill=True` the start is `date(2025,4,30)`.
  - `test_keyword_months`: `keyword_months(date(2026,10,30), False) == [date(2026,8,1), date(2026,9,1)]`. With `backfill=True` the result has length 18 and ends at `date(2026,9,1)`.

- [ ] **Step 2:** Run `cd tools/gbp-ingest && python -m pytest -q`. Expected: FAIL (ImportError).
- [ ] **Step 3:** Implement `gbp_core.py`. Standard library only.
- [ ] **Step 4:** Run `python -m pytest -q`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(gbp-ingest): parsing core`.

### Task 2: Loader runner, schema, CLI, README

**Files:**
- Create: `tools/gbp-ingest/schema.sql` (verbatim from the spec, §1)
- Create: `tools/gbp-ingest/gbp_ingest.py`
- Create: `tools/gbp-ingest/tests/test_runner.py`
- Create: `tools/gbp-ingest/README.md`

**Interfaces:**
- Consumes: everything from Task 1.
- Produces:
  - `class GbpApi` with:
    - `__init__(client_id, client_secret, refresh_token, session=None)`
    - `fetch_daily(location_id: str, start: date, end: date) -> dict`: calls `GET https://businessprofileperformance.googleapis.com/v1/locations/{id}:fetchMultiDailyMetricsTimeSeries`, with `dailyMetrics` repeated for every key of `METRIC_COLUMNS` and the `dailyRange.start_date.year/month/day` and `end_date` params.
    - `fetch_keywords(location_id: str, month: date) -> list[dict]`: calls `GET …/v1/locations/{id}/searchkeywords/impressions/monthly` with `monthlyRange.start_month` = `end_month` = that month (**one month per request**, because the range is aggregated). It follows `nextPageToken`.
    - Token refresh: `POST https://oauth2.googleapis.com/token`.
    - Retry and backoff live inside `GbpApi`. A 403/404 raises `LocationError`.
  - `class MagnetStore` (psycopg), one transaction per location, with:
    - `active_client_location_rows() -> list[tuple[int, str | None]]`
    - `ensure_schema()`: raises `SystemExit("run schema.sql first")` if any table or the column is missing. Checked via `information_schema`.
    - `state(location_id) -> dict | None`
    - `upsert_daily(location_id, parsed)`
    - `upsert_keywords(location_id, month, rows)`
    - `mark_success(location_id, backfilled: bool)`
    - `mark_error(location_id, msg)`
  - `run(api, store, today: date, *, force_backfill=False, only_location: str | None=None, dry_run=False) -> RunSummary`, where `RunSummary` is a dataclass `(ok: int, failed: int, rows: int, elapsed_s: float)`.
  - `main()`: argparse `--backfill`, `--location ID`, `--dry-run`. Prints the summary line `gbp-ingest: ok=N failed=N rows=N elapsed=Ns`. Exit code 1 when setup fails or `ok == 0 and failed > 0`.
  - SQL: `ON CONFLICT (location_id, date) DO UPDATE SET <metric cols> = EXCLUDED.…, updated_at = now()`. Same pattern for keywords on `(location_id, month, keyword)`.

- [ ] **Step 1: Write the failing tests** in `tests/test_runner.py`, using a `FakeApi` and a `FakeStore` (in-memory dicts; no network or DB):
  - `test_one_location_failure_does_not_stop_others`:
    - The fake API raises `LocationError` for `"111"` and returns data for `"222"`.
    - `run(...)` returns `ok=1, failed=1`.
    - The store has `mark_error("111", …)` and `mark_success("222", backfilled=True)`.
  - `test_backfill_only_when_state_missing`:
    - Location `"222"` with `state={"backfilled_at": <ts>}` → `fetch_daily` is called with start `today-10d`.
    - Location `"333"` with no state → start `today-548d`.
  - `test_dry_run_writes_nothing`: the store's upsert and mark methods are never called.
  - `test_only_location_filter`: `only_location="222"` → only `"222"` is fetched.
- [ ] **Step 2:** Run `python -m pytest -q`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement `gbp_ingest.py` per the Interfaces above.
- [ ] **Step 4:** Run `python -m pytest -q`. Expected: all pass.
- [ ] **Step 5:** Write `README.md`:
  - venv install
  - the 4 env vars
  - `psql "$MAGNET_DATABASE_URL" -f schema.sql` (once, needs ALTER on `clients`)
  - first run with `--backfill`
  - cron line `0 19 * * * cd /path/gbp-ingest && .venv/bin/python gbp_ingest.py >> gbp-ingest.log 2>&1`
  - `--location` / `--dry-run` for debugging
- [ ] **Step 6:** Commit `feat(gbp-ingest): runner, schema and deploy readme`.

### Task 3: `gbp_location_ids` reaches magnet

**Files:**
- Modify: `src/lib/magnet/clients-admin-schema.ts`. Add `"gbp_location_ids"` to `EDITABLE_COLUMNS` and `TEXT_COLUMNS`, and `gbp_location_ids: optStr(2048)` to `magnetClientPatchSchema`.
- Modify: `src/lib/clients/sync-magnet.ts`. Add `gbp_location_ids: account.gbpLocationIds` to `clientAccountToMagnetPatch`.
- Modify: `src/lib/magnet/types.ts`. Add `gbp_location_ids: string | null` to `MagnetClient`.
- Modify: `src/lib/magnet/queries.ts:102`. Append `gbp_location_ids` to `CLIENT_COLUMNS`.
- Modify: `src/actions/gbp.ts` `applyGbpBackfill` (~L389–415). After each `prisma.clientAccount.update`, when the account has a `magnetClientId` and `isMagnetConfigured()`, call `updateMagnetClient(magnetClientId, { gbp_location_ids: merged.join(",") })`. This is a narrow patch: never create a row, never send other columns. Wrap it in try/catch and log, so the hub write still succeeds.
- Modify: `src/components/analytics/clients/ClientEditSheet.tsx:341-345`. Change the help text to say the id also powers GBP analytics.
- Create: `scripts/backfill-magnet-gbp-ids.ts`. For every `ClientAccount` with `magnetClientId` and `gbpLocationIds` not null, call `updateMagnetClient(id, { gbp_location_ids })`. Print a count. Idempotent. Load env the same way existing `scripts/*.ts` do.
- Test: `src/lib/clients/__tests__/sync-magnet-gbp.test.ts`

**Interfaces:**
- Produces:
  - `MagnetClient.gbp_location_ids`, used by Tasks 4–7.
  - `MagnetClientPatch.gbp_location_ids`.

- [ ] **Step 0:** Confirm with the owner that `tools/gbp-ingest/schema.sql` has been run on the magnet DB. Dev and prod share it, so adding `gbp_location_ids` to `CLIENT_COLUMNS` breaks local analytics until the column exists. Stop here until it's confirmed.
- [ ] **Step 1: Write the failing tests:**
  - `clientAccountToMagnetPatch({...minimalAccount, gbpLocationIds: "123,456"} as ClientAccount).gbp_location_ids === "123,456"`
  - `magnetClientPatchSchema.parse({ gbp_location_ids: "  " }).gbp_location_ids === null`
- [ ] **Step 2:** Run `npx jest src/lib/clients/__tests__/sync-magnet-gbp.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Make the modifications listed above.
- [ ] **Step 4:** Run the test plus `npx tsc --noEmit`. Expected: both pass.
- [ ] **Step 5:** Commit `feat(gbp): sync gbp location ids to magnet clients`.

### Task 4: GBP query layer

**Files:**
- Create: `src/lib/magnet/gbp-queries.ts`
- Modify: `src/lib/magnet/detailed-types.ts`. Add `GbpSection` and `gbp: GbpSection` to `DetailedAnalytics`.
- Modify: `src/lib/magnet/detailed-queries.ts`. Call `gbpSection(clients, win)` inside `computeDetailedAnalytics`'s fan-out and set an empty section in `emptyDetailedAnalytics`.
- Test: `src/lib/magnet/__tests__/gbp-queries.test.ts`

**Interfaces:**
- Produces (pure, exported):
  - `gbpLocationIdsOf(c: Pick<MagnetClient,"gbp_location_ids">): string[]`: same normalization as the Python `normalize_location_id`, deduped.
  - `findStaleLocations(latestByLocation: Map<string, string>): Set<string>`: dates are `YYYY-MM-DD`. A location is stale when it is more than 7 days older than the max date.
  - `alignGbpWindow(win: WindowRange, latestByLocation: Map<string,string>, stale: Set<string>): { win: WindowRange; dataThrough: string | null }`. It uses the most common latest date among non-stale locations, takes `+1 day` as the exclusive end, caps it at `win.currentEnd`, and keeps the length. `dataThrough` is null when there are no rows.
- Produces (DB):
  - `gbpLatestDates(locationIds: string[]): Promise<Map<string,string>>`
  - `gbpTotalsByLocation(locationIds, start, end): Promise<Map<string, GbpTotals>>`
  - `gbpSection(clients: MagnetClient[], win: WindowRange): Promise<GbpSection>`
- Types:
  - `GbpTotals = { views: number; viewsSearch: number; viewsMaps: number; viewsMobile: number; viewsDesktop: number; calls: number; websiteClicks: number; directions: number; conversations: number; bookings: number }`
  - `GbpSection` fields:
    - `connected: boolean`: some in-scope client has ids.
    - `hasData: boolean`
    - `dataThrough: string | null`
    - `summary: { current: GbpTotals; prior: GbpTotals }`
    - `daily: { date: string; views: number; actions: number }[]`
    - `byClient: { magnetClientId: number; businessName: string; current: GbpTotals; prior: GbpTotals }[]`: portfolio table; computed for any scope.
    - `keywords: { keyword: string; impressions: number | null; threshold: number | null; priorImpressions: number | null; priorThreshold: number | null }[] | null`: single-client only (`clients.length === 1`). Latest complete month that has rows vs the month before, top 50 by impressions (threshold rows sort last).
    - `stale: { locationId: string; businessName: string; lastDate: string }[]`
  - Sums treat NULL as 0 (`COALESCE`). A location shared by two clients counts once in portfolio totals and once per client in `byClient`.

- [ ] **Step 1: Write the failing tests** for the pure helpers:
  - `gbpLocationIdsOf({gbp_location_ids:"accounts/1/locations/9, 9 ,locations/7"})` → `["9","7"]`
  - `findStaleLocations(new Map([["a","2026-10-27"],["b","2026-10-19"],["c","2026-10-20"]]))` → `Set{"b"}`. That is 8 days stale; `c` at exactly 7 days is not stale.
  - `alignGbpWindow` with a 7d window `currentStart 2026-10-24`, `currentEnd 2026-10-31` and locations latest `2026-10-27`:
    - `win.currentEnd === "2026-10-28"`
    - `win.currentStart === "2026-10-21"`
    - `win.priorEnd === "2026-10-21"`
    - `win.priorStart === "2026-10-14"`
    - `dataThrough === "2026-10-27"`
  - `alignGbpWindow` where the latest date is after `currentEnd` → the window is unchanged.
  - `alignGbpWindow` with an empty map → `dataThrough === null` and the window is unchanged.
- [ ] **Step 2:** Run `npx jest src/lib/magnet/__tests__/gbp-queries.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the pure helpers, then the DB functions and `gbpSection`. The section excludes stale locations before summing and computes its own aligned window via `alignGbpWindow`.
- [ ] **Step 4:** Run jest + `npx tsc --noEmit`. Expected: pass.
- [ ] **Step 5:** Commit `feat(gbp): magnet query layer for gbp performance`.

### Task 5: GBP tab, links and By-Source tile

**Files:**
- Modify: `src/components/analytics/source-registry.ts`. Add `"gbp"` to `SourceId`, plus a `SOURCES` entry: id `gbp`, label "Google Business Profile", short "GBP", subtitle "Views, calls & directions from your Google profile", `detailedKey: "gbp"`, a distinct identity color, and `openInUrl: "https://business.google.com"`.
- Create: `src/components/analytics/source-views/GbpView.tsx`. Props: `{ data: GbpSection; meta: SourceMeta; scopeLabel: string }`, the same shape as `LsaView`.
  - `SourceHeader` with a "Data through <date>" line.
  - A stale warning listing `data.stale` ("GBP data stopped updating on <date> for <business>").
  - 4 `SourceKpiCard`s: Profile views, Calls, Website clicks, Direction requests, with deltas. Messages and Bookings cards render only when the current value is non-zero.
  - A daily trend chart (views + actions) using the existing `charts.tsx`.
  - A Search vs Maps / mobile vs desktop breakdown.
  - A `byClient` table when `byClient.length > 1`.
  - A Search terms table when `keywords` is non-null, showing threshold values as `< N`.
  - An empty state when `connected && !hasData` ("Waiting for the first GBP sync").
- Modify: `src/components/analytics/AnalyticsOverviewView.tsx` (`SourceSectionRenderer` ~L626). Add `case "gbp"`, and add a `hiddenIds` rule hiding `gbp` when filtering to a single client whose `links.gbp` is false.
- Modify: `src/components/analytics/ProjectAnalyticsTab.tsx` (~L210). Add a `case "gbp"` only if TypeScript requires an exhaustive switch.
- Modify: `src/actions/analytics.ts`. Add `gbp: boolean` to `PlatformLinks` and `NO_LINKS`, add `gbp_location_ids` to the `getClientLocalPresence` SELECT (L706) and set `gbp: hasId(row.gbp_location_ids)`.
- Modify: `src/components/analytics/BySourceGrid.tsx`. Add `headlineFor` case `"gbp"`: `{ label: "Profile actions", value: fmtCompact(calls+websiteClicks+directions), spark: daily.map(d => ({ value: d.actions })) }`. Add `linkedKeyById.gbp = "gbp"`.

**Interfaces:**
- Consumes: `GbpSection` from Task 4, `PlatformLinks.gbp`.

- [ ] **Step 1:** Make the changes above.
- [ ] **Step 2:** Run `npx tsc --noEmit && npm run lint`. Expected: clean.
- [ ] **Step 3:** Ask the owner to open `/analytics?source=gbp`: portfolio view, a single client with data, and a client with no GBP id (tab hidden, tile "Not connected"). Check light and dark mode. Fix anything they report.
- [ ] **Step 4:** Commit `feat(gbp): analytics tab, link flag and by-source tile`.

### Task 6: "Profile actions" Overview KPI

**Files:**
- Modify: `src/lib/magnet/types.ts`. Add `gbpActions: KpiNumbers` to `OverviewKpis`.
- Modify: `src/lib/magnet/queries.ts` `computeKpis` (L325). Use `gbpLocationIdsOf`, `gbpLatestDates`, `findStaleLocations`, `alignGbpWindow` and `gbpTotalsByLocation` from Task 4 to fill `gbpActions` with the current, prior and delta values. **Leave `calls` untouched.**
- Modify: `src/components/analytics/AnalyticsKpiGrid.tsx` (and `FeatureKpi.tsx` if needed). Render a "Profile actions" tile with a subline "GBP calls, website clicks, directions". Fit it into the grid without breaking the layout (this is the builder's call).
- Modify: any other code that builds an `OverviewKpis` literal (find it with `tsc`) to add a zero `gbpActions`.

- [ ] **Step 1:** Make the changes above.
- [ ] **Step 2:** Run `npx tsc --noEmit && npm run lint`. Expected: clean.
- [ ] **Step 3:** Ask the owner to check that the Overview shows the tile in both themes, and that the Calls number is unchanged compared with before this branch for the same window.
- [ ] **Step 4:** Commit `feat(gbp): profile actions overview kpi`.

### Task 7: Health Score GBP sub-metrics

**Files:**
- Modify: `src/lib/magnet/analysis-types.ts`. Add `gbpViewsCurrent`, `gbpViewsPrior`, `gbpCallsDirectionsCurrent` and `gbpCallsDirectionsPrior` (all `number`) to `ClientHealthTotals`.
- Modify: `src/lib/magnet/health-score.ts`:
  - `RANK_W = { position: 0.45, impressions: 0.30, gbpViews: 0.25 }`
  - `LEADS_W = { lsa: 0.32, adsConversions: 0.28, phoneCalls: 0.20, gbpCallsDirections: 0.20 }`
  - `FLOOR.gbpViews = 200`, `FLOOR.gbpCallsDirections = 5`, with `SMOOTH` entries equal to the floors.
  - New `Part`s in `computeSubScores`, gated by the floors.
  - Export `computeSubScores` for tests.
  - In `computeClientHealth`, fetch GBP per client using Task 4's aligned window, excluding stale locations. A client with no non-stale GBP rows gets 0/0, so the floor excludes it.
- Test: `src/lib/magnet/__tests__/health-score-gbp.test.ts`

- [ ] **Step 1: Write the failing tests:**
  - `test no-GBP client keeps today's ratios`. Totals: GSC position 10→8 and impressions 1000→1200, LSA 10→12, Ads conversions 10→8, phone calls 5→6, all GBP fields 0. Compute the expected rank and leads with the **old** weights (`0.60/0.40` and `0.40/0.35/0.25`) inline in the test. Expect `computeSubScores(t).rank` and `.leads` to equal them within `1e-9`.
  - `GBP below floors is ignored`: `gbpViews 50→60`, `gbpCallsDirections 1→2` → same result as all-zero GBP.
  - `GBP views drop pulls rank down`: identical GSC totals; `gbpViews 1000→500` gives a lower `rank` than `gbpViews 1000→1000`.
  - `GBP calls+directions counts in leads`: no LSA or Ads data; `gbpCallsDirections 20→40` → `leads > 0`.
- [ ] **Step 2:** Run `npx jest src/lib/magnet/__tests__/health-score-gbp.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the changes above.
- [ ] **Step 4:** Run jest + `npx tsc --noEmit`. Expected: pass.
- [ ] **Step 5:** Commit `feat(gbp): gbp views and calls in client health score`.

### Task 8: Docs and full verification

**Files:**
- Modify: `CLAUDE.md`, Analytics Module section. Add:
  - a GBP bullet covering the magnet tables `gbp_daily_metrics` / `gbp_search_keywords` / `gbp_ingest_state` and `clients.gbp_location_ids`
  - that the loader lives in `tools/gbp-ingest/` and is deployed on the external loader vendor
  - the rollout order
  - the Profile actions definition, and that GBP calls are never in Calls
  - the Health Score weights
- Also update the `docs/analytics-seo-progress.md` items #8 and #16 status.

- [ ] **Step 1:** Write the docs above.
- [ ] **Step 2:** Run `npx jest && npx tsc --noEmit && npm run lint && (cd tools/gbp-ingest && python -m pytest -q)`. Expected: all green, with any pre-existing failures reported verbatim.
- [ ] **Step 3:** Give the owner the rollout steps:
  1. `schema.sql` on magnet.
  2. `npx tsx scripts/backfill-magnet-gbp-ids.ts`.
  3. Deploy the loader with `--backfill` once, then cron.
  4. Deploy MagnetOS.
- [ ] **Step 4:** Commit `docs(gbp): analytics gbp performance`.
