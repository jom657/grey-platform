# Map rank grids for agency clients (design)

Date: 2026-12-07. Owner: Jom. Build list item 3 ("Map grids for agency clients").

## Why

The new landing page sells a Google Maps rank grid with a Before/After switch as a
headline feature, but today grids exist only for Magnet clients, imported from SEO
Utils (a desktop app on our server). Agencies' clients have none. This feature lets
the platform run the grids itself, for any agency the platform team switches on.

## Goals

- Agency clients get a map rank grid: an N×N grid of points around the business; at
  each point we search Google Maps for a keyword and record where the business ranks.
- Per-agency on/off switch, **off by default for new and existing agencies, Magnet
  included**. The platform team turns it on from the agency page.
- Scans run monthly per set-up grid, plus **Run now**.
- **Before/After**: the first scan vs the latest scan, shown as two grids with a switch.
- Results show where map results already show: the project Analytics tab card,
  monthly highlights, the client report, and (new) the agency portal client page.

## Non-goals

- Replacing SEO Utils. Magnet's SEO Utils grids keep working exactly as now (house
  only, no feature switch), side by side with platform grids.
- Map tiles under the grid (needs a map tile provider/key). V1 draws the grid itself.
- Billing agencies for scans. Scans are paid from the platform DataForSEO account.
- New REST or MCP endpoints. None exist for grids today and v1 adds none. Any later
  one must call `featureBlockFor(clientId, [MAP_GRID_FEATURE], "Map rank grids")`.
- Organic (non-Maps) rank tracking: that's the existing Rank Tracker.

## Anti-goals (a failure even if it works)

- A client, or another agency, sees competitor names, or another agency's grid.
- Magnet (or any agency) gets scans without the switch being on: costs money silently.
- A scan bill grows unseen: every set-up shows the cost per scan, and caps hold.
- "Before" quietly changes: once a baseline exists it is never replaced except when
  the grid's geometry changes (stated in the UI).

## Approaches considered

| Option | Cost for a 7×7, 1 keyword | Trade-off |
|---|---|---|
| **DataForSEO Maps SERP, Live (chosen)** | 49 × $0.002 = **$0.098** | Already our vendor (`src/lib/dataforseo/`, Rank Tracker). One call per point, ~6 s, no queue to poll. |
| DataForSEO Standard queue | 49 × $0.0006 = $0.029 | 3× cheaper but needs task_post + polling state; savings ~$0.35 per client-month at 5 keywords. Not worth the moving parts now; can switch later behind the same function. |
| Local Falcon API | 49 credits × $0.05 = $2.45 (+ $199/mo for on-demand API) | 25× the cost, second vendor. |
| Open-source geo-grid projects | n/a | No maintained, licensed project found (GitHub, Apify actors are hosted paid wrappers). |
| SEO Utils for agencies | n/a | Desktop app, manual set-up per report, Magnet-only by decision. |

We **adapt** the `seo-maps` Claude Code skill from `AgriciDaniel/claude-seo` (MIT,
~35k stars; prompt-only, no code to vendor): its grid formula, the
`location_coordinate` request shape and the Share of Local Voice metric. Credit it in
a header comment of `src/lib/map-grids/geometry.ts` ("adapted from claude-seo
seo-maps, MIT").

## Decisions (Jom, 2026-12-07)

- DataForSEO, platform account; Maps SERP with `location_coordinate`; missing = 21.
- Per-agency switch, off by default everywhere, Magnet included; enforced server-side.
- **Both the platform team and the agency's own staff (portal) can set up and run a
  client's grid, within caps** (Jom: "proceed with the reco").
- Monthly schedule + Run now. Before/After = first vs latest.
- Competitor names stay off client-facing views.

## Design

### 1. Feature switch: `tool:map-grids`

- Add `"tool:map-grids"` to `TOOL_FEATURES` (label "Map rank grids", description
  "Google Maps rank grid scans, monthly and on demand (paid per scan)"). **Not** in
  `DEFAULT_AGENCY_FEATURES`. No backfill migration: existing agencies stay off.
- Today the house agency passes every feature check (`agencyHasFeature`,
  `featureClientWhere`). Add `NO_HOUSE_EXEMPTION = ["tool:map-grids"]` in
  `src/lib/agencies/features.ts`; for those features `agencyHasFeature`,
  `featureClientWhere`, `clientHasFeature`, `featureBlockFor` and `scopedFeatures`
  consumers require the key in `Agency.features` even for HOUSE. Existing features
  unchanged (tests prove both).
- `setAgencyFeatures` refuses HOUSE today. Allow HOUSE to save **only** the
  no-exemption keys (it adds/removes `tool:map-grids` and leaves other entries
  alone). The agency page's Features card shows just the Map rank grids switch for
  Magnet.
- Turning the switch off: monthly scans stop, Run now and set-up are refused, and
  grids/runs are **hidden** (not deleted) everywhere; turning it back on shows them.

### 2. Data model (migration `20261213000000_map_grids`)

New tenant model **`MapGrid`** (one per client location; `PARENTS` →
`["clientAccount","clientAccountId","ClientAccount"]`):

| Field | Notes |
|---|---|
| `clientAccountId` | FK, cascade |
| `label` | e.g. the GBP location title |
| `businessName`, `address` | as found when set up (shown for confirmation) |
| `placeId`, `cid` | target business identity from DataForSEO (`place_id`, `cid`) |
| `centerLat`, `centerLng` | Float; business coordinates |
| `gridSize` | 3, 5 or 7 |
| `radiusMiles` | Float, 0.5 to 10 (centre to edge) |
| `keywords` | String[], 1 to 5 |
| `active` | Boolean, default true (pause without deleting) |
| `nextRunAt` | DateTime?; set to +30 days after each successful scan |
| `geometryVersion` | Int, +1 when centre/size/radius changes (new baseline) |
| `createdById`, `createdAt`, `updatedAt` | createdById = User id (team or agency staff) |

`@@index([clientAccountId])`, `@@index([active, nextRunAt])`. At most **3 grids per
client** (checked in the action).

**`MapGridRun`** gains (all nullable / defaulted so SEO Utils rows are untouched):
`source` enum `MapGridSource` (`SEO_UTILS` default | `PLATFORM`), `gridId` (FK →
MapGrid, cascade), `status` enum (`RUNNING` | `DONE` | `FAILED`, default `DONE`),
`error` String?, `costUsd` Float?, `geometryVersion` Int?, `radiusMiles` Float?,
`centerLat`/`centerLng` Float?, `baseline` Boolean default false, `startedById`
String?. `snapshotId` and `reportId` become nullable (SEO Utils still sets both;
`snapshotId` stays unique). Add `@@index([gridId, ranAt])`.

Tenant lists: `MapGridRun` and `MapGridKeyword` move from `PLATFORM_ONLY_MODELS` to
`PARENTS` (`MapGridRun: ["grid","gridId","MapGrid"]`, `MapGridKeyword:
["run","runId","MapGridRun"]`). SEO Utils rows have no `gridId`, so the tenant
filter never matches them through `tenantDb`; SEO Utils code keeps using `prisma`
directly (platform-only code). `tenantDb` scopes by a nested relation filter
(`{ grid: { clientAccount: { agencyId } } }`); in Prisma a filter through an
optional relation excludes rows where it is null, so SEO Utils runs are never
visible. If that turns out not to hold, the fallback is a nullable
`clientAccountId` on `MapGridRun` as the parent instead (builder's call). Add a test that `tenantDb(...).mapGridRun.findMany()` never returns an SEO
Utils run.

`points` keeps `[[lat,lng], ...]`; `MapGridKeyword.ranks` keeps `(number|null)[]`
in the same order (row-major, north-west to south-east); `competitors` keeps the
SEO Utils shape (`{ placeId, title, rating, reviews, avgRank, beatsInTop3 }`, top 5
that beat the client in the top 3), so `grid-summary.ts` and `map-facts.ts` read
both sources unchanged.

**Retention** (`src/lib/retention/rules.ts`): the 180-day `points/competitors`
nulling skips rows with `baseline = true` (otherwise "Before" loses its grid).

### 3. Scan engine (`src/lib/map-grids/`)

- `geometry.ts`: `gridPoints(centerLat, centerLng, size, radiusMiles)`; step =
  2·radius/(size−1); lat += dy/69.0 (miles per degree), lng += dx/(69.0·cos lat);
  coordinates rounded to 7 decimals; row 0 = north. Pure, unit-tested.
- `scan.ts`: per keyword per point, `dfsPost("/v3/serp/google/maps/live/advanced",
  [{ keyword, location_coordinate: "lat,lng,<zoom>z", language_code: "en", device:
  "mobile", depth: 20 }])`. Zoom: constant `GRID_ZOOM = 15` (builder may tune).
  Concurrency 8 (well under DataForSEO's 2,000 calls/min). Each failed call retried
  once; if any call still fails the run is `FAILED` with the error and nothing
  partial is shown. A run's `costUsd` = calls × $0.002 (constant
  `MAPS_LIVE_COST_USD`; the estimate formula is size² × keywords × that).
- Matching the business in `items` (type `maps_search`): `place_id` equal →
  else `cid` equal → else (only when neither id is stored) normalised title equal.
  Rank = the item's `rank_group`. Not found within 20 = `null` in `ranks`, counted
  as 21 in `avgRank` (SEO Utils convention).
- Per keyword: `avgRank`, `top3`, `top10`, `found` (same as SEO Utils). Share of
  Local Voice (`top3 / points`, %) is derived for display, not stored.
- Competitors: across all points and keywords, businesses ranking in the top 3
  ahead of the client; top 5 by count, with their avg rank, rating and reviews.
- `locate.ts` (set-up): find the business with DataForSEO
  `/v3/business_data/google/my_business_info/live` using `keyword:
  "place_id:<id>"` when the chosen GBP location has a place id, else the typed
  "business name, city" text with `location_code` 2840. Returns title, address,
  lat/lng, place_id, cid; the form shows it for confirmation before saving.
  Builder: confirm the exact endpoint/cost in DataForSEO docs; fall back to a Maps
  SERP search for the name if that endpoint isn't on our plan.

### 4. Running scans

- **Run now** (action): checks access + feature + DataForSEO configured + grid
  active + no RUNNING run for the grid + last run started ≥ 24 h ago (cost guard,
  same for everyone). Creates a `RUNNING` run, then performs the scan in-process
  after the response (`after()` from `next/server`), writing `DONE`/`FAILED`.
  Single Railway instance, so no queue is needed; a `RUNNING` row older than 30 min
  is treated as `FAILED` (stale) by readers and the scheduler.
- **Monthly** (`src/lib/scheduler.ts`, daily `15 9 * * *`): grids that are
  `active`, `nextRunAt <= now` (or null with no DONE run), client `ACTIVE`, agency
  has the feature (`featureClientWhere`), scanned one grid at a time. Recorded with
  `recordBeat("map-grids", ...)`.
- **OUTBOUND_MODE**: scans are reads from a paid API and reach no client, so they
  are not "outbound". The monthly scan runs only where schedulers run (`live`).
  **Run now works in any mode** when DataForSEO is configured (needed for set-up
  and demos before switch-over). No `ANALYTICS_FETCH`-style exception is added.
- **Failures** (my call): a `FAILED` run still records `costUsd` for the calls
  that went through. A failed monthly scan sets `nextRunAt` = now + 3 days; after
  **2 failed scans in a row** the grid is paused (`active = false`) with the error
  shown on the card ("Paused after two failed scans: …"); Resume or Edit
  re-activates it. A `FAILED` run doesn't count toward the 24 h Run now limit.
- The first `DONE` run of each `geometryVersion` is marked `baseline = true`.
  Editing keywords keeps the baseline (a new keyword's "Before" is the first run
  that has it). Changing centre, size or radius bumps `geometryVersion`; the form
  warns "This starts a new Before".

### 5. Reads

`src/lib/map-grids/read.ts` (platform side, `prisma`) and
`src/lib/portal/map-grids.ts` (portal side, `tenantDb(agencyId)` only), both
returning one shape:

```
MapGridView = {
  gridId, label, gridSize, radiusMiles, keywords, active, nextRunAt,
  running: boolean, lastError: string | null, canRunNow: boolean, costPerScanUsd,
  keywordsView: [{ keyword,
     latest: { ranAt, ranks, avgRank, top3, solv } | null,
     before: { ranAt, ranks, avgRank, top3, solv } | null }],
  points, competitors: MapCompetitor[] | null   // null for clients
}
```

Both check the feature (no-exemption rule) and return nothing when it is off.

### 6. Where it shows

- **Project → Analytics tab (team; project's CLIENT users view-only):**
  `MapRankingsCard` keeps the SEO Utils locations and adds platform grids. New
  `MapGridHeatmap` component: keyword picker, **Before / After** switch, the N×N
  grid (cells coloured by rank band: 1–3, 4–10, 11–20, not in top 20; number in the
  cell; centre marked; compass N/S/E/W), avg rank, top-3 points, Share of Local
  Voice, and the change vs Before. Team sees "Who beats you most". Set-up / Edit /
  Run now / Pause for team roles only, behind the feature (hidden when off; the
  action refuses anyway).
- **Portal client page** (`/portal/clients/[clientId]`): a "Map rank grid" section
  with the same component; OWNER and STAFF can set up, edit, pause and Run now.
  Competitors shown to agency staff (they're the agency, not the client).
- **Client report** (`/r/[token]`, `/my-report`): `readMapGrid` includes platform
  grids: per keyword, After = the newest `DONE` scan **up to the end of the month
  the report shows** (so an old month shows that month's grid), Before = the
  baseline (shown only if older than that After), no competitors. House clients'
  SEO Utils entries stay as they are today (labels), listed after the heatmaps.
- **Monthly highlights**: `map-facts.ts` reads platform runs (DONE) of the client's
  grids alongside SEO Utils links, same month rules; platform grids first, then
  SEO Utils links, max 3 locations in all.
- **Agency page Features card**: the switch, and under it (team only) "Map grid
  scans this month: $X.XX (N scans)" from `MapGridRun.costUsd` of that agency's
  clients. No hard per-agency spend cap in v1 (my call: per-client caps bound it;
  add one if the total ever surprises us). Nothing shows "Magnet", "SEO Utils" or
  "DataForSEO" in agency-facing or client-facing views.

### 7. Set-up form

Location: pick one of the client's linked GBP locations (`GbpLocationLink`; place
id fetched through `getClientGbpLocations` when available) or type "business name,
city". → "Find business" (one locate call) → confirm card (name, address). Grid
size (3×3 / 5×5 / **7×7** default), radius (default **3 mi**, 0.5–10), keywords (1–5,
one per line). Shows "≈ $X.XX per scan (49 points × N keywords)" and "Runs monthly".
Save, then optional Run now.

## Caps (cost guard)

Grid ≤ 7×7, ≤ 5 keywords, ≤ 3 grids per client, Run now ≤ 1 per grid per 24 h,
monthly otherwise. Worst case per client per month: 3 grids × 49 × 5 × $0.002 =
$1.47 (plus any Run now). Typical (1 grid, 7×7, 3 keywords): $0.29/scan.

## White label

1. **Whose accounts?** The platform's DataForSEO account (a paid public-data API,
   like Rank Tracker); no agency login is involved, so the resolver order doesn't
   apply.
2. **Sender:** no email sent.
3. **Reaches the client?** Only as read-only data in the client report /
   `/my-report` in the agency's name. Nothing says Magnet, SEO Utils or DataForSEO.
4. **Roles / tenant isolation:** portal reads and writes go through
   `tenantDb(agencyId)`; `MapGrid`, `MapGridRun`, `MapGridKeyword` are tenant
   models; team actions check `requireProjectAnalyticsAccess` + not CLIENT; client
   views never get competitors.
5. **Per-agency feature:** `tool:map-grids`, off by default, house not exempt;
   enforced in actions, the scheduler, Run now and reads.
6. **Data/analytics:** stored in the platform DB only; nothing to/from the magnet DB.
7. **Agents/intake:** not involved.
8. **Tests:** two agencies (Magnet + one white-label): switch on/off refusals for
   set-up, Run now, the scheduler query and reads (Magnet refused while off despite
   HOUSE); agency B can't read/run/edit agency A's grid by id; clients get no
   competitors; geometry/matching/summary unit tests; DataForSEO mocked (no real
   calls in tests).

## Left to the builder

Exact component split and styling (follow `docs/ui-patterns.md`, light/dark, 375 px:
the 7×7 grid must fit a phone width), zoom constant tuning, copy, file names inside
`src/lib/map-grids/`, the rules-file section and CLAUDE.md index row.
