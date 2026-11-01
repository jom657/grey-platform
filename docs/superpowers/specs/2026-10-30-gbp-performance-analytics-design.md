# GBP Performance in Analytics — design

Date: 2026-10-30. Status: draft for approval.

## Why

Clients rely on their Google Business Profile for calls and direction requests, but `/analytics` shows nothing from it. The team needs to spot clients whose profile visibility or calls are dropping. Clients (in their portal view of `/analytics`) want proof that their profile brings in calls, direction requests and website visits. GBP data should behave like every other platform in Analytics: an external Python loader writes it into the magnet database, and MagnetOS only reads it.

## Goals

1. **Standalone Python loader** (`gbp_ingest.py`) that the owner deploys on the same vendor as the Facebook / Google loaders. It runs nightly from cron and writes GBP Performance data into new magnet tables. MagnetOS runs no GBP sync of its own, so the nightly job never affects app performance.
2. **The GBP location id reaches the magnet `clients` row** so the loader knows which locations to fetch, the same way the LSA / GA / GHL ids already do.
3. **A GBP tab in Analytics** that works in portfolio and single-client view, for both team and CLIENT users (scoped as usual).
4. **GBP in the headline numbers**: a "Profile actions" KPI on the Overview, a GBP tile in the By-Source grid, and GBP metrics in the Client Health Score.

## Non-goals

- Writing anything back to Google. The loader only reads.
- Changing how Reviews, Posts or Photos find their locations.
- A location-picker dropdown on the Clients page (possible later; the free-text "GBP Location ID" field stays).
- Food orders / menu metrics (not relevant to local-service clients).
- Alerting on loader failures (owner's decision). The loader logs and sets its exit code. In MagnetOS the only visible sign of trouble is the GBP tab's stale-data warning.

## Anti-goals

- **No double-counted calls.** Some clients (not all) use a GHL call-tracking number on their GBP profile, so their GBP call clicks already appear in GHL calls. **GBP calls must never be added into the existing "Calls" KPI.** They are shown as their own number.
- The loader must not hold up or fail because of one bad location. One client failing never stops the others.

## Constraints and facts

- **Google access**: one agency-wide OAuth client + refresh token with the `business.manage` scope already exists (`GOOGLE_GBP_CLIENT_ID` / `GOOGLE_GBP_CLIENT_SECRET` / `GOOGLE_GBP_REFRESH_TOKEN`, see `src/lib/gbp/oauth.ts`). A read-only probe of `businessprofileperformance.googleapis.com/v1` returned 200 with it (`docs/superpowers/specs/2026-09-26-gbp-local-posts-photos-design.md`). The loader uses the same three values from its own env.
- **Performance API**:
  - Daily metrics: `GET https://businessprofileperformance.googleapis.com/v1/locations/{locationId}:fetchMultiDailyMetricsTimeSeries` with repeated `dailyMetrics=` and `dailyRange.start_date.{year,month,day}` / `dailyRange.end_date.{…}`. One call returns every requested metric for one location over the range.
  - Search terms: `GET …/v1/locations/{locationId}/searchkeywords/impressions/monthly` with `monthlyRange.start_month.{year,month}` / `end_month`. Paginated (`pageToken`). Each item has `searchKeyword` and `insightsValue` that is either `value` (exact) or `threshold` (a "fewer than N" value for small counts).
  - Google keeps roughly 18 months of history. Data lags 2–3 days and the last few days can still change.
  - The API takes `locations/{id}`, **not** the `accounts/{a}/locations/{id}` name.
- **Where the GBP id lives today**: `ClientAccount.gbpLocationIds` (Prisma), a comma-separated list edited on the Clients page (`ClientEditSheet.tsx`) and filled by Tools → GBP auto-match (`applyGbpBackfill` in `src/actions/gbp.ts`). Tokens can be a bare id, `locations/{id}` or `accounts/{a}/locations/{id}` (`parseGbpIds` / `idMatchesLocation` in `src/lib/gbp/linkage.ts`).
- **Hub → magnet sync**: ClientAccount is the source of truth. `clientAccountToMagnetPatch` / `syncClientAccountToMagnet` (`src/lib/clients/sync-magnet.ts`) push platform ids to the magnet `clients` row, and only whitelisted columns in `src/lib/magnet/clients-admin-schema.ts` are writable.
- **Magnet conventions**: platform tables are keyed by the platform's own id (e.g. `lsa_leads.customer_id`), and Analytics joins them through the id column on `clients`. All MagnetOS reads go through `magnetQuery`.
- **Active clients only**: `client_status IS DISTINCT FROM false`.

## Decided design

### 1. Magnet schema (`schema.sql`, shipped with the loader, run once by hand)

```sql
ALTER TABLE clients ADD COLUMN IF NOT EXISTS gbp_location_ids text;

CREATE TABLE IF NOT EXISTS gbp_daily_metrics (
  location_id                    text NOT NULL,   -- bare numeric id
  date                           date NOT NULL,
  impressions_desktop_maps       int,
  impressions_desktop_search     int,
  impressions_mobile_maps        int,
  impressions_mobile_search      int,
  call_clicks                    int,
  website_clicks                 int,
  direction_requests             int,
  conversations                  int,
  bookings                       int,
  updated_at                     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, date)
);

CREATE TABLE IF NOT EXISTS gbp_search_keywords (
  location_id  text NOT NULL,
  month        date NOT NULL,          -- first day of the month
  keyword      text NOT NULL,
  impressions  int,                    -- exact value when Google gives one
  threshold    int,                    -- "fewer than N" when Google hides the exact count
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, month, keyword)
);

CREATE TABLE IF NOT EXISTS gbp_ingest_state (
  location_id      text PRIMARY KEY,
  backfilled_at    timestamptz,        -- null = needs the ~18-month backfill
  last_success_at  timestamptz,
  last_error       text,
  last_error_at    timestamptz
);
```

Wide rows (one per location per day) match `ga_key_metrics`-style tables and keep MagnetOS queries simple. A metric Google doesn't return for a day is stored as `NULL`, which queries treat as 0.

### 2. The loader (`tools/gbp-ingest/` in this repo; the owner copies it to the vendor)

Files: `gbp_ingest.py`, `requirements.txt` (`requests`, `psycopg[binary]`, pinned), `schema.sql`, `README.md` (setup, env vars, cron line, how to run a backfill).

Env: `MAGNET_DATABASE_URL` (needs INSERT/UPDATE on the three gbp tables and SELECT on `clients`), `GOOGLE_GBP_CLIENT_ID`, `GOOGLE_GBP_CLIENT_SECRET`, `GOOGLE_GBP_REFRESH_TOKEN`.

Each run:
1. Exchange the refresh token for an access token.
2. Read active clients with a non-empty `gbp_location_ids`. Split on commas, normalize each token to the bare location id (the segment after `locations/`, else the trimmed token), and dedupe across clients.
3. For each location, one at a time:
   - **Daily metrics**: if `gbp_ingest_state.backfilled_at` is null, fetch from about 18 months ago to today and set `backfilled_at` on success. Otherwise fetch the last **10 days**. Upsert into `gbp_daily_metrics` (`ON CONFLICT (location_id, date) DO UPDATE`).
   - **Search terms**: on backfill, fetch every month Google offers. Otherwise fetch the last **2 complete months** (cheap, and covers Google publishing late). Upsert into `gbp_search_keywords`.
   - Record `last_success_at`, or `last_error` + `last_error_at`, in `gbp_ingest_state`, and move on.
4. Handle 429 and 5xx with exponential backoff (max 5 tries). A 403/404 for a location is logged as that location's error and not retried.
5. Log one summary line (locations OK / failed / rows written / elapsed). Exit non-zero only if every location failed or the setup (token, DB) failed.

CLI flags: `--backfill` (force full history for all locations), `--location <id>` (one location only, for debugging), `--dry-run` (fetch and print counts, write nothing).

Suggested cron: `0 19 * * *` UTC (3 AM PHT). The loader has no dependency on MagnetOS being up.

### 3. Getting the id to magnet (MagnetOS)

- Add `gbp_location_ids` to the magnet whitelist (`clients-admin-schema.ts`) and to `clientAccountToMagnetPatch`. The Clients page field keeps editing `ClientAccount.gbpLocationIds`, and the existing write-through now carries it to magnet.
- `applyGbpBackfill` (Tools → GBP auto-match) writes `ClientAccount.gbpLocationIds` directly. It must also push the new value to magnet (through `syncClientAccountToMagnet` or an equivalent narrow update).
- A one-time script `scripts/backfill-magnet-gbp-ids.ts` pushes every existing `ClientAccount.gbpLocationIds` to its magnet row. It is idempotent.
- Reviews, Posts and Photos keep reading `ClientAccount.gbpLocationIds`. Nothing changes for them.

### 4. Analytics (MagnetOS, read-only via `magnetQuery`)

- **Linking**: add a `gbp` flag to `PlatformLinks`, true when the magnet row's `gbp_location_ids` is non-empty. Unlinked clients get the usual "Not connected" tile, and the tab is hidden for them in single-client view.
- **Source tab** `gbp` (label "Google Business Profile", short "GBP") with a `detailedKey`, so it works in portfolio and single-client view like the other platform tabs. It is built from `gbp_daily_metrics` joined through `clients.gbp_location_ids`:
  - KPI cards with deltas vs prior period: **Profile views** (sum of the four impression columns), **Calls**, **Website clicks**, **Direction requests**. Messages and bookings appear only when non-zero.
  - Daily trend chart: views, plus actions (calls + website + directions).
  - Views breakdown: Search vs Maps, mobile vs desktop.
  - **Search terms** table (single-client only), latest complete month vs the month before, with "< N" shown for thresholded values.
  - Portfolio view: a per-client table (views, calls, website clicks, directions, with deltas).
  - A visible "Data through <latest date>" note.
- **Data lag**: GBP's current window ends at its latest available date (capped at the window end) and the prior window is shifted to match its length, so a 3-day lag doesn't show up as a false drop. The "latest available date" is the most common latest date across the locations in scope, not per location.
- **Stale locations**: a location is stale when its latest `gbp_daily_metrics.date` is more than 7 days older than the newest date across all GBP data (for example, access was revoked).
  - Stale locations are excluded from GBP totals and from the Health Score, so a stalled feed never looks like a collapse.
  - The GBP tab shows a warning for them: "GBP data stopped updating on <date> for <location / client>".
  - A client whose GBP locations are all stale gets no GBP sub-scores, which renormalizes them out.
- **Overview**: a **"Profile actions"** KPI (calls + website clicks + directions) and a GBP tile in `BySourceGrid`. The existing **Calls KPI is unchanged**.
- **Health Score** (`health-score.ts`):
  - Rank group: add **GBP views** as a sub-metric.
  - Leads group: add **GBP calls + direction requests** as a sub-metric.
  - Clients without GBP are not penalized; missing sub-metrics are renormalized the same way as existing ones.
  - No double counting: the Leads group uses LSA leads and Google Ads conversions and calls, not GHL calls.
- **Access**: no new rules. CLIENT users are already scoped to their magnet client ids, and GBP queries take the same client-id list.

### 5. Docs

- Add GBP to the Analytics Module section of `CLAUDE.md`: magnet tables, `clients.gbp_location_ids`, and the loader living in `tools/gbp-ingest/`.
- The `tools/gbp-ingest/README.md` is the deploy runbook.

## Calls I made (owner, please check)

- The loader's folder lives in this repo (`tools/gbp-ingest/`) for version control, and is copied to the vendor.
- Wide table (one row per location per day) rather than one row per metric.
- 10-day re-fetch window, 2-month search-term re-fetch, 18-month first backfill per location (new locations backfill on their first night).
- Health Score weights (within group, renormalized as today):
  - Rank: GSC position 0.45 / GSC impressions 0.30 / GBP views 0.25.
  - Leads: LSA 0.32 / Ads conversions 0.28 / Ads phone calls 0.20 / GBP calls + directions 0.20.
  - These keep today's ratios (Rank 0.60 / 0.40, Leads 0.40 / 0.35 / 0.25), so **a client without GBP keeps exactly the score it has today**. Only clients with GBP data move.
  - Volume floors: GBP views ≥ 200 and GBP calls + directions ≥ 5 (current + prior combined). Smoothing similar to GSC impressions / LSA leads.
- "Profile actions" = calls + website clicks + direction requests (messages and bookings are excluded because they are rare for these clients).
- The `schema.sql` is run by hand once (it needs ALTER on `clients`); the loader checks the tables exist at start and exits with a clear message if not.

## Left to the builder

- Exact component layout of the GBP view, following the existing source-view primitives (`source-primitives.tsx`) and both themes.
- Where the "Profile actions" KPI fits in the Overview KPI grid without breaking its layout.
- Source identity colour for GBP (must be distinct from existing source colours).
- Splitting the 18-month backfill into smaller date ranges if Google limits the range per request.
- Counting a location only once when two clients list the same location id.
- Making `applyGbpBackfill`'s magnet push a narrow update of `gbp_location_ids` only: it must never create a magnet row or overwrite other columns.
- Python code structure, logging format, and tests (at least: id normalization, response parsing incl. `threshold`, upsert SQL).
