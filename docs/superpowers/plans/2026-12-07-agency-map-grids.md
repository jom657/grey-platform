# Map rank grids for agency clients Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The platform runs Google Maps rank grids (DataForSEO) for clients of agencies that have `tool:map-grids` switched on, monthly and on demand, with a Before/After grid view in the project tab, portal, client report and monthly highlights.

**Architecture:** New tenant model `MapGrid` (per client location) owns platform-sourced `MapGridRun`/`MapGridKeyword` rows, which already hold SEO Utils runs (new `source` column). A pure engine in `src/lib/map-grids/` builds grid points, calls the DataForSEO Maps live endpoint per point, and summarises ranks into the SEO Utils shape. A runner records runs (Run now via `after()`, monthly via `scheduler.ts`); one read model feeds every surface.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (PostgreSQL), Jest (mocked Prisma / `dfsPost`), shadcn/ui + Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-07-agency-map-grids-design.md` (read it first; this plan argues from it).

## Global Constraints

- Feature key `tool:map-grids`, label "Map rank grids", description "Google Maps rank grid scans, monthly and on demand (paid per scan)". Not in `DEFAULT_AGENCY_FEATURES`; no backfill. The house agency is **not** exempt.
- Caps: grid size 3, 5 or 7 (default 7); radius 0.5–10 miles (default 3); 1–5 keywords; ≤ 3 grids per client; Run now ≤ 1 per grid per 24 h (a FAILED run doesn't count).
- DataForSEO: `POST /v3/serp/google/maps/live/advanced`, one task per call, `{ keyword, location_coordinate: "lat,lng,15z", language_code: "en", device: "mobile", depth: 20 }`; concurrency 8; each failed call retried once; any call still failing → run FAILED, nothing partial shown. Cost constant $0.002/call; estimate = size² × keywords × 0.002.
- Missing rank = `null` in `ranks`, counted as 21 in `avgRank`. Match order: `place_id` → `cid` → normalised title (only when neither id is stored). Rank = `rank_group`.
- Monthly scans only where schedulers run (`OUTBOUND_MODE=live`). Run now works in any mode when `isDataForSeoConfigured()`.
- Failure: monthly failure → `nextRunAt` = now + 3 days; 2 FAILED scans in a row → `active = false`, error shown. Stale `RUNNING` (> 30 min) = FAILED.
- Baseline: first DONE run per `geometryVersion` gets `baseline = true`; changing centre/size/radius bumps `geometryVersion`. Retention never nulls a baseline run's `points`/`competitors`.
- Competitors never reach CLIENT users or the client report. Nothing agency- or client-facing says "Magnet", "SEO Utils" or "DataForSEO".
- Portal code reaches the DB only via `tenantDb(agencyId)`; portal writes go through `requirePortalWrite()` (preview is read-only).
- UI: semantic tokens, works in light and dark, a 7×7 grid fits 375 px wide. Follow `docs/ui-patterns.md`.
- Credit `AgriciDaniel/claude-seo` `seo-maps` (MIT) in a header comment of `src/lib/map-grids/geometry.ts`.
- Before running `npm test` / `npx prisma` / `npx tsc`: the worktree needs `.env` pointing at `platform_dev` with `OUTBOUND_MODE=off` (copy the main checkout's `.env`, verify both values) and `node_modules` (a junction to the main checkout's; never delete it recursively).
- **Commits:** only if Jom has approved per-task commits on `claude/agency-map-grids-a7ef74`; otherwise leave changes uncommitted. Never push. Stage specific files. Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Magnet while off:** a HOUSE agency client without `tool:map-grids` must be refused everywhere (set-up, Run now, scheduler query, reads) even though HOUSE passes every other feature. Pinned in Tasks 1, 5, 6, 7.
2. **Business not found at any point:** every rank `null` → avgRank 21, top3 0, SoLV 0; the run is DONE (not FAILED) and the grid draws all cells as "20+". Pinned in Task 3.
3. **Keyword added after the baseline:** its Before is the first DONE run that has it (same geometry), not missing; a removed keyword disappears from the view. Pinned in Task 6.
4. **Double click on Run now / two staff at once:** a second start while one is RUNNING (not stale) is refused, no second run row. Pinned in Task 5.
5. **Switch turned off with grids set up:** reads return nothing and the scheduler skips, but rows stay; turning it on shows history again. Pinned in Tasks 5 and 6.

---

### Task 1: Feature switch `tool:map-grids` with no house exemption

**Files:**
- Modify: `src/lib/agencies/constants.ts` (TOOL_FEATURES, TOOL_FEATURE_LABELS, new exports)
- Modify: `src/lib/agencies/features.ts` (agencyHasFeature, featureClientWhere, scopedFeatures/scopeAllowsFeature)
- Modify: `src/actions/agencies.ts:198-215` (setAgencyFeatures)
- Modify: `src/components/admin/agencies/AgencyFeatures.tsx` (description; HOUSE shows only no-exemption switches)
- Test: `src/lib/agencies/__tests__/map-grid-feature.test.ts`, extend existing `setAgencyFeatures` tests if present (grep `setAgencyFeatures` in `src/actions/__tests__`)

**Interfaces:**
- Produces: `MAP_GRID_FEATURE = "tool:map-grids"` and `NO_HOUSE_EXEMPTION: readonly string[] = [MAP_GRID_FEATURE]` (constants.ts, client-safe); `agencyHasFeature(agency, feature)` unchanged signature; `featureClientWhere(feature)` returns `{ agency: { features: { has: feature } } }` for no-exemption features.

- [ ] **Step 1: Write failing tests** in `map-grid-feature.test.ts`:
  - `agencyHasFeature({kind:"HOUSE",features:[]}, "tool:map-grids")` → false; with `["tool:map-grids"]` → true; `agencyHasFeature({kind:"HOUSE",features:[]}, "tool:gbp")` → true (unchanged).
  - `featureClientWhere("tool:map-grids")` toEqual `{ agency: { features: { has: "tool:map-grids" } } }`; `featureClientWhere("tool:gbp")` unchanged OR shape.
  - `featureBlockFor` (mock prisma client → HOUSE agency, features []) returns a non-null message for `["tool:map-grids"]`.
  - `DEFAULT_AGENCY_FEATURES` does not contain `"tool:map-grids"`.
  - `setAgencyFeatures("agency_magnet", ["tool:map-grids","tool:lsa"])` on a HOUSE agency with stored features `["tool:analytics"]` saves `["tool:analytics","tool:map-grids"]` (only no-exemption keys change; others kept); saving `[]` removes `tool:map-grids` and keeps `tool:analytics`.
- [ ] **Step 2: Run** `npx jest src/lib/agencies/__tests__/map-grid-feature.test.ts` → FAIL.
- [ ] **Step 3: Implement.** In `agencyHasFeature`: `(agency.kind === "HOUSE" && !NO_HOUSE_EXEMPTION.includes(feature)) || agency.features.includes(feature)`. `scopedFeatures` returns null for HOUSE today; make `scopeAllowsFeature` check no-exemption features against the scoped agency's stored features even for HOUSE. `setAgencyFeatures` for HOUSE: new list = stored features minus NO_HOUSE_EXEMPTION, plus the requested no-exemption keys; skip the GBP push/pull branch. `AgencyFeatures.tsx`: for HOUSE render only the `NO_HOUSE_EXEMPTION` rows (the component currently isn't shown for HOUSE; check `AgencyDetail.tsx` where it's rendered and show it for HOUSE with that filter).
- [ ] **Step 4: Run** the new test plus `npx jest src/lib/agencies src/actions/__tests__ -t agenc` → PASS.
- [ ] **Step 5: Commit** (if approved): `feat(map-grids): tool:map-grids switch, house not exempt`.

### Task 2: Schema, migration, tenant lists, retention

**Files:**
- Modify: `prisma/schema.prisma` (new `MapGrid`, enums `MapGridSource`, `MapGridRunStatus`, `MapGridRun` columns, `ClientAccount.mapGrids` back-relation)
- Create: `prisma/migrations/20261213000000_map_grids/migration.sql` (Write tool, not PowerShell)
- Modify: `src/lib/tenant/model-paths.ts` (PARENTS: `MapGrid`, `MapGridRun`, `MapGridKeyword`; remove the last two from PLATFORM_ONLY_MODELS)
- Modify: `src/lib/retention/rules.ts:61` (add `extraWhere: '"baseline" = false'` to the MapGridRun rule); retention config map: add `MapGrid: CONFIG`
- Test: `src/lib/tenant/__tests__/map-grid-scope.test.ts`; existing `model-paths.test.ts`, retention tests

**Interfaces:**
- Produces (Prisma): `MapGrid { id, clientAccountId, label, businessName, address?, placeId?, cid?, centerLat, centerLng, gridSize Int, radiusMiles Float, keywords String[], active Boolean @default(true), nextRunAt DateTime?, geometryVersion Int @default(1), createdById String?, createdAt, updatedAt, runs MapGridRun[] }` with `@@index([clientAccountId])`, `@@index([active, nextRunAt])`. `MapGridRun` adds `source MapGridSource @default(SEO_UTILS)`, `gridId String?` (relation `grid`, onDelete Cascade), `status MapGridRunStatus @default(DONE)`, `error String?`, `costUsd Float?`, `geometryVersion Int?`, `radiusMiles Float?`, `centerLat Float?`, `centerLng Float?`, `baseline Boolean @default(false)`, `startedById String?`; `snapshotId Int? @unique`, `reportId Int?`; `@@index([gridId, ranAt])`. Enums: `MapGridSource { SEO_UTILS PLATFORM }`, `MapGridRunStatus { RUNNING DONE FAILED }`.

- [ ] **Step 1: Write failing test** `map-grid-scope.test.ts`: `scopeArgs("MapGridRun","findMany",{},"A")` (from `src/lib/tenant/scope.ts`) puts `{ grid: { clientAccount: { agencyId: "A" } } }` in `where`; same for `MapGridKeyword` via `run.grid.clientAccount`; `TENANT_MODELS.MapGrid.parent` = `{ relation:"clientAccount", fk:"clientAccountId", model:"ClientAccount" }`.
- [ ] **Step 2: Run** it → FAIL.
- [ ] **Step 3: Edit schema + model-paths + retention;** then `npx prisma migrate dev --create-only --name map_grids` against `platform_dev` (shadow `platform_shadow`), rename the folder to `20261213000000_map_grids` if Prisma dates it otherwise (check the last folder sorts before it), review the SQL (nullable `snapshotId`/`reportId`, new enums, defaults so existing rows are SEO_UTILS/DONE), then `npx prisma migrate dev` and `npx prisma generate`.
- [ ] **Step 4: Run** `npx jest src/lib/tenant src/lib/retention` → PASS (model-paths test proves every model is listed once). Fix existing SEO Utils code that now sees nullable `reportId`/`snapshotId` until `npx tsc --noEmit` is clean (`import.ts` still sets both; `grid-summary.ts`/`map-facts.ts` filter by `reportId` so add `source: "SEO_UTILS"` to their where).
- [ ] **Step 5: Commit** (if approved): `feat(map-grids): MapGrid model and run source`.

### Task 3: Pure engine — geometry, matching, summary

**Files:**
- Create: `src/lib/map-grids/constants.ts`, `src/lib/map-grids/geometry.ts`, `src/lib/map-grids/summary.ts`, `src/lib/map-grids/types.ts`
- Test: `src/lib/map-grids/__tests__/geometry.test.ts`, `src/lib/map-grids/__tests__/summary.test.ts`

**Interfaces:**
- Produces (constants.ts): `GRID_SIZES = [3,5,7] as const`, `DEFAULT_GRID_SIZE = 7`, `RADIUS_MIN_MILES = 0.5`, `RADIUS_MAX_MILES = 10`, `DEFAULT_RADIUS_MILES = 3`, `MAX_KEYWORDS = 5`, `MAX_GRIDS_PER_CLIENT = 3`, `MAPS_LIVE_COST_USD = 0.002`, `GRID_ZOOM = 15`, `SERP_DEPTH = 20`, `MISSING_RANK = 21`, `RUN_NOW_COOLDOWN_MS = 86_400_000`, `STALE_RUN_MS = 1_800_000`, `MONTHLY_INTERVAL_DAYS = 30`, `FAILURE_RETRY_DAYS = 3`, `estimateScanCostUsd(size: number, keywordCount: number): number`.
- Produces (types.ts): `MapsItem = { type?: string; rank_group?: number; place_id?: string; cid?: string; title?: string; rating?: { value?: number; votes_count?: number } }`; `GridTarget = { placeId: string | null; cid: string | null; businessName: string }`; `KeywordSummary = { keyword: string; avgRank: number; top3: number; top10: number; found: number; ranks: (number | null)[] }`; `StoredCompetitor = { placeId: string | null; title: string; rating: number | null; reviews: number | null; avgRank: number; beatsInTop3: number }` (same shape SEO Utils stores).
- Produces: `gridPoints(centerLat, centerLng, size, radiusMiles): [number, number][]` (row-major, row 0 north, west→east, 7-decimal rounding); `findRank(items: MapsItem[], target: GridTarget): number | null`; `summariseKeyword(keyword: string, ranks: (number|null)[]): KeywordSummary` (avgRank rounded to 1 decimal); `topCompetitors(results: { items: MapsItem[]; clientRank: number | null }[], target: GridTarget, limit = 5): StoredCompetitor[]`; `shareOfLocalVoice(top3: number, points: number): number` (%, 1 decimal).

- [ ] **Step 1: Write failing tests.**
  - `gridPoints(40, -75, 3, 1)`: length 9; index 4 = `[40, -75]`; index 1 lat = `40 + 1/69` (rounded 7dp), lng −75; index 3 lng = `-75 - 1/(69*cos(40°))`; index 0 is north-west (lat > 40, lng < −75). `gridPoints(..., 7, 3)` length 49, centre index 24.
  - `findRank`: place_id match wins over a different item with the same title; cid used when target.placeId null; title match (case/punctuation-insensitive) only when both ids null; returns `rank_group`; ignores items whose `type` isn't `maps_search`; null when absent.
  - `summariseKeyword("k", [1, 2, null, 12])` → `{ avgRank: 9 /* (1+2+21+12)/4 */, top3: 2, top10: 2, found: 3 }`; all-null of length 49 → avgRank 21, top3 0, found 0.
  - `topCompetitors`: counts only businesses in the top 3 at points where they rank ahead of the client (client null counts as behind everyone); sorted by `beatsInTop3` desc; max 5; excludes the target.
  - `shareOfLocalVoice(28, 49)` → 57.1; `estimateScanCostUsd(7, 3)` → 0.294.
- [ ] **Step 2: Run** `npx jest src/lib/map-grids` → FAIL.
- [ ] **Step 3: Implement.** Geometry per spec §3 (miles: 69.0 per degree latitude; lng step / (69.0·cos(lat·π/180))). Title normalisation: lowercase, strip non-alphanumerics, collapse spaces. `geometry.ts` header credits claude-seo seo-maps (MIT).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** (if approved): `feat(map-grids): grid geometry and rank summary`.

### Task 4: DataForSEO Maps client and grid scan

**Files:**
- Create: `src/lib/dataforseo/maps.ts`, `src/lib/map-grids/scan.ts`
- Test: `src/lib/map-grids/__tests__/scan.test.ts`, `src/lib/dataforseo/__tests__/maps.test.ts`

**Interfaces:**
- Consumes: `dfsPost` (`src/lib/dataforseo/client.ts`), Task 3 functions and constants.
- Produces: `fetchMapsPoint(keyword: string, lat: number, lng: number): Promise<MapsItem[]>` (throws on a task-level `status_code` ≥ 40000 too); `LocatedBusiness = { title: string; address: string | null; lat: number; lng: number; placeId: string | null; cid: string | null }`; `locateBusiness(input: { placeId?: string | null; query?: string | null }): Promise<LocatedBusiness | null>` (my_business_info live: `keyword: "place_id:<id>"` or the query with `location_code: 2840`, `language_code: "en"`; if that endpoint errors with "not available on your plan"-type status, fall back to one Maps SERP call for the query and take the first `maps_search` item).
- Produces: `ScanGrid = { centerLat; centerLng; gridSize; radiusMiles; keywords: string[]; placeId: string | null; cid: string | null; businessName: string }`; `ScanResult = { points: [number, number][]; keywords: KeywordSummary[]; competitors: StoredCompetitor[]; calls: number }`; `class ScanError extends Error { calls: number }`; `scanGrid(grid: ScanGrid, fetchPoint = fetchMapsPoint): Promise<ScanResult>`.

- [ ] **Step 1: Write failing tests** (inject a fake `fetchPoint`; mock `dfsPost` for maps.ts):
  - `fetchMapsPoint("plumber", 40.1234567, -75.1)` posts to `/v3/serp/google/maps/live/advanced` with exactly `[{ keyword:"plumber", location_coordinate:"40.1234567,-75.1,15z", language_code:"en", device:"mobile", depth:20 }]` and returns `tasks[0].result[0].items`.
  - `scanGrid` 3×3 with 2 keywords → `fetchPoint` called 18 times, `calls` 18, ranks length 9 in `points` order, never more than 8 calls in flight (counter in the fake).
  - One call fails once then succeeds → result OK, `calls` 19.
  - One call fails twice → rejects with `ScanError` whose `calls` counts every attempt made.
  - `locateBusiness({ placeId: "abc" })` posts `keyword: "place_id:abc"` and maps `latitude/longitude/place_id/cid/title/address`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** with a small in-file concurrency pool (no new dependency). Builder: confirm the my_business_info live path and response field names in DataForSEO docs before coding the mapping.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** (if approved): `feat(map-grids): DataForSEO Maps scan`.

### Task 5: Runner and monthly scheduler

**Files:**
- Create: `src/lib/map-grids/runner.ts`
- Modify: `src/lib/scheduler.ts` (daily `15 9 * * *`, `recordBeat("map-grids", ...)`)
- Test: `src/lib/map-grids/__tests__/runner.test.ts`

**Interfaces:**
- Consumes: `scanGrid`, `ScanError`, `featureClientWhere(MAP_GRID_FEATURE)`, `clientHasFeature`, `isDataForSeoConfigured`.
- Produces: `startMapGridRun(gridId: string, userId: string | null, opts?: { monthly?: boolean; now?: Date }): Promise<{ ok: true; runId: string } | { ok: false; error: string }>`; `executeMapGridRun(runId: string): Promise<void>`; `runDueMapGrids(now?: Date): Promise<{ scanned: number; failed: number }>`; `isStaleRun(run: { status: string; ranAt: Date }, now: Date): boolean`; `lastRunNowBlock(runs, now): string | null` (pure: the cooldown message or null).

- [ ] **Step 1: Write failing tests** (mock prisma + scan):
  - `startMapGridRun` refuses: DataForSEO not configured ("Map grid scans aren't set up on this server"); grid inactive; client not ACTIVE; agency without the feature (HOUSE with `features: []` included); a non-stale RUNNING run exists ("A scan is already running"); a DONE run started < 24 h ago ("You can run this again after <time>") — a FAILED run < 24 h ago doesn't block. Monthly (`opts.monthly`) skips the 24 h rule.
  - On success creates `MapGridRun { source:"PLATFORM", status:"RUNNING", gridId, ranAt: now, gridSize, pointCount, radiusMiles, centerLat, centerLng, geometryVersion, startedById, points: [], competitors: [] }`.
  - `executeMapGridRun`: success writes keywords, points, competitors, `costUsd = calls*0.002`, status DONE, `baseline: true` only when no DONE run exists for the grid's `geometryVersion`, and sets grid `nextRunAt` = ranAt + 30 days. `ScanError` → FAILED with `error`, `costUsd`, grid `nextRunAt` = now + 3 days; if the previous run was also FAILED, grid `active=false`.
  - `runDueMapGrids` queries `active: true`, `nextRunAt <= now OR (nextRunAt null)`, `clientAccount: { status: "ACTIVE", ...featureClientWhere("tool:map-grids") }`; scans sequentially; returns counts.
  - `isStaleRun` true for RUNNING older than 30 min.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Scheduler entry mirrors the SEO Utils one (try/catch, `recordBeat`); it only exists inside the scheduler (which runs only in `live`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** (if approved): `feat(map-grids): runner and monthly scan`.

### Task 6: Read model (platform + portal)

**Files:**
- Create: `src/lib/map-grids/read.ts`, `src/lib/portal/map-grids.ts`
- Modify: `src/lib/map-grids/types.ts` (view types)
- Test: `src/lib/map-grids/__tests__/read.test.ts`, `src/lib/portal/__tests__/map-grids.test.ts`

**Interfaces:**
- Produces (types.ts): `GridSnapshot = { ranAt: string; ranks: (number|null)[]; avgRank: number; top3: number; solv: number }`; `MapGridView = { gridId: string; label: string; businessName: string; address: string | null; gridSize: number; radiusMiles: number; keywords: string[]; active: boolean; nextRunAt: string | null; running: boolean; lastError: string | null; canRunNow: boolean; runNowBlockedReason: string | null; costPerScanUsd: number; points: [number, number][]; keywordsView: { keyword: string; latest: GridSnapshot | null; before: GridSnapshot | null }[]; competitors: MapCompetitor[] | null }` (`MapCompetitor` from `src/lib/seo-utils/grid-summary.ts`).
- Produces: `buildMapGridView(grid, runs, opts: { includeCompetitors: boolean; until?: Date; now: Date }): MapGridView` (pure; `runs` newest first, any status); `listClientMapGrids(clientAccountId: string, opts: { includeCompetitors: boolean; until?: Date }): Promise<MapGridView[]>` (prisma; `[]` when the client's agency lacks the feature); `getPortalMapGrids(agencyId: string, clientId: string): Promise<MapGridView[] | null>` (tenantDb only; null when the client isn't the agency's; `[]` when feature off; competitors included for agency staff).

- [ ] **Step 1: Write failing tests** for `buildMapGridView`:
  - latest = newest DONE run (≤ `until` when given) with the current `geometryVersion`; before = the baseline of that version if older than latest, else null; a keyword absent from the baseline gets the first DONE run of the same version that has it (Review Focus 3); keywords no longer on the grid are dropped.
  - `running` true for a non-stale RUNNING run; `lastError` from the newest run when FAILED (or the pause message when `active=false` after failures); `canRunNow` false with `runNowBlockedReason` while running or inside the 24 h window.
  - `competitors` null when `includeCompetitors` false.
  - `points` come from the latest run.
  - `listClientMapGrids`: HOUSE client with `features: []` → `[]` (Review Focus 1); feature turned back on → views return (Review Focus 5).
  - `getPortalMapGrids("B", clientOfA)` → null (cross-agency); uses the mocked `tenantDb` only (assert `@/lib/prisma` mock untouched).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The portal helper checks the feature via a small platform helper `agencyHasMapGrids(agencyId)` in `src/lib/map-grids/feature.ts` (prisma, like `getAgencyAnalytics`), then reads `mapGrid`/`mapGridRun` through `tenantDb(agencyId)` and calls `buildMapGridView`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** (if approved): `feat(map-grids): grid views`.

### Task 7: Actions — team and portal

**Files:**
- Create: `src/lib/map-grids/manage.ts` (shared write logic), `src/actions/map-grids.ts` (team), `src/actions/portal-map-grids.ts` (portal)
- Test: `src/actions/__tests__/map-grids.test.ts`, `src/actions/__tests__/portal-map-grids.test.ts`; existing `portal-write-guard.test.ts` must still pass

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces: `mapGridInputSchema` (zod) for `MapGridInput = { label: string; businessName: string; address: string | null; placeId: string | null; cid: string | null; centerLat: number; centerLng: number; gridSize: 3|5|7; radiusMiles: number; keywords: string[] }` (keywords trimmed, deduped case-insensitively, 1–5, each ≤ 80 chars; lat −90..90, lng −180..180).
- Produces (manage.ts, `db` = `prisma` or `tenantDb(agencyId)`): `saveMapGrid(db, clientAccountId, input, userId, gridId?): Promise<{ ok: true; gridId: string } | { ok: false; error: string }>` (≤ 3 grids per client; geometry change bumps `geometryVersion`; editing re-activates a paused grid); `setMapGridActive(db, clientAccountId, gridId, active)`; `deleteMapGrid(db, clientAccountId, gridId)`.
- Produces (team, all take `projectId`, check `requireProjectAnalyticsAccess` and refuse `isClient` for writes, then `clientHasFeature(clientId, MAP_GRID_FEATURE)`): `getProjectMapGrids(projectId): Promise<{ enabled: boolean; canEdit: boolean; grids: MapGridView[]; gbpLocations: { name: string; title: string; address: string | null; placeId: string | null }[] }>`, `locateProjectMapGridBusiness(projectId, input: { placeId?: string; query?: string })`, `saveProjectMapGrid(projectId, input, gridId?)`, `setProjectMapGridActive(projectId, gridId, active)`, `deleteProjectMapGrid(projectId, gridId)`, `runProjectMapGridNow(projectId, gridId)` (calls `startMapGridRun` then `after(() => executeMapGridRun(runId))`).
- Produces (portal, writes call `requirePortalWrite()`, reads `portalAuth()`; client ownership through `tenantDb`): `getPortalClientMapGrids(clientId)`, `locatePortalMapGridBusiness(clientId, input)`, `savePortalMapGrid(clientId, input, gridId?)`, `setPortalMapGridActive(clientId, gridId, active)`, `deletePortalMapGrid(clientId, gridId)`, `runPortalMapGridNow(clientId, gridId)`.

- [ ] **Step 1: Write failing tests:**
  - Team: CLIENT user → every write refused; agency without feature → refused ("Map rank grids aren't turned on for this agency"); HOUSE without the key → refused; 4th grid → "A client can have up to 3 map grids"; 6 keywords / gridSize 9 / radius 12 → zod errors; gridId belonging to another client → "Grid not found"; geometry edit bumps `geometryVersion`, keyword-only edit doesn't.
  - Portal: preview → `PREVIEW_READ_ONLY`; agency B acting on agency A's client id or grid id → not found, no `startMapGridRun` call; feature off → refused; happy path calls `saveMapGrid` with `tenantDb("B")`.
  - `runProjectMapGridNow` returns the `startMapGridRun` error unchanged and schedules `executeMapGridRun` only on success (mock `next/server` `after`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `revalidatePath` the project page / `/portal/clients/<id>` after writes. GBP locations for the picker: `GbpLocationLink` rows of the client, enriched with `placeId` from `getClientGbpLocations` when it succeeds (ignore errors).
- [ ] **Step 4: Run** the two test files + `npx jest src/actions/__tests__/portal-write-guard.test.ts` → PASS.
- [ ] **Step 5: Commit** (if approved): `feat(map-grids): set-up and Run now actions`.

### Task 8: UI — heatmap, set-up form, project card, portal section

**Files:**
- Create: `src/components/map-grids/MapGridHeatmap.tsx` (pure display: one `MapGridView`, keyword picker, Before/After switch, grid, stats, competitors when non-null), `src/components/map-grids/MapGridSetupForm.tsx`, `src/components/map-grids/MapGridPanel.tsx` (list + set-up/edit/pause/delete/Run now, takes an `actions` prop so project and portal pass their own server actions)
- Modify: `src/components/project/project-analytics/MapRankingsCard.tsx` (render platform grids via `MapGridPanel` above the SEO Utils locations; card still renders nothing when neither exists and the feature is off)
- Modify: `src/app/(portal)/portal/clients/[clientId]/page.tsx` ("Map rank grid" section when `getPortalMapGrids` ≠ null and feature on)
- Test: `src/components/map-grids/__tests__/heatmap-bands.test.ts` (pure helper)

**Interfaces:**
- Consumes: `MapGridView`, Task 7 actions, `estimateScanCostUsd`, constants.
- Produces: `rankBand(rank: number | null): "top3" | "top10" | "top20" | "none"` (exported from `MapGridHeatmap.tsx` or a sibling `bands.ts`).

- [ ] **Step 1: Write failing test:** `rankBand(1)`→top3, `3`→top3, `4`→top10, `10`→top10, `11`→top20, `20`→top20, `null`→none.
- [ ] **Step 2: Run** → FAIL; **Step 3:** implement `rankBand`, then the components. Heatmap: CSS grid `grid-cols-N`, square cells (`aspect-square`), cell text = rank or "20+", centre cell ringed, N/S/E/W labels, band colours with explicit light/dark pairs (emerald / amber / orange / rose, e.g. `bg-emerald-500/85 dark:bg-emerald-500/70`), legend; stats row: Avg rank, Top-3 points "x of N", Share of Local Voice %, change vs Before (lower rank = better, formatted like `formatGridChange`). Before/After switch disabled with a hint when `before` is null ("Before appears after the second scan"). Set-up form per spec §7 with the live estimate "≈ $0.29 per scan (49 points × 3 keywords)" and the geometry warning "This starts a new Before" when editing centre/size/radius. Running state: "Scanning… usually 2–4 minutes", poll the read action every 15 s while `running`. Copy says "Map rank grid"; no vendor names.
- [ ] **Step 4: Run** `npx jest src/components/map-grids` → PASS; `npx tsc --noEmit`; `npm run lint`.
- [ ] **Step 5: Browser check** (needs a seeded grid with 2 DONE runs on `platform_dev`: write `scripts/seed-map-grid-demo.ts` that inserts one grid + a baseline and a latest run with fake ranks for a demo client of a white-label agency and turns the feature on for it; it never calls DataForSEO): project Analytics tab and portal client page in light, dark and at 375 px; Before/After toggles; set-up form validation; Run now shows the "not set up on this server" error locally (no DataForSEO login). Screenshot each.
- [ ] **Step 6: Commit** (if approved): `feat(map-grids): grid heatmap and set-up UI`.

### Task 9: Client report, monthly highlights, agency spend line

**Files:**
- Modify: `src/lib/reports/sections.ts` (`MapGrid` type gains `grids: MapGridView[]`; `readMapGrid(clientAccountId, until: Date)`), `src/lib/reports/client-report.ts:128` (pass the selected month's end), `src/components/client-report/MapGridCard.tsx` (heatmaps first, read-only, then SEO Utils labels)
- Modify: `src/lib/highlights/map-facts.ts` (platform grids first, then SEO Utils links; max 3 in all)
- Modify: `src/actions/agencies.ts` (`getAgencyDetail` or equivalent adds `mapGridSpend: { usd: number; scans: number }` for the current UTC month) and `AgencyFeatures.tsx` (team-only line under the switch: "Map grid scans this month: $X.XX (N scans)")
- Test: extend `src/lib/highlights/__tests__/map-facts.test.ts`, add `src/lib/reports/__tests__/map-grid-section.test.ts`

**Interfaces:**
- Consumes: `listClientMapGrids(clientId, { includeCompetitors: false, until })`, existing `mapLocationsForClient`.

- [ ] **Step 1: Write failing tests:**
  - `readMapGrid(clientB, endOfOct)`: white-label client with feature on + 2 DONE runs (Sep baseline, Oct, Nov) → After = Oct run, Before = Sep; `competitors` null; feature off → `grids: []` and null overall when no SEO Utils links either.
  - `mapFacts(clientB, "2026-11")` with platform runs in Nov and Oct → one location with `avgRank.current/prior` from those runs; a HOUSE client with 2 SEO Utils links + 2 platform grids → platform grids first, 3 locations total.
  - The report payload for a client never contains "SEO Utils", "DataForSEO" or "Magnet" in grid labels added by this code (labels come from `MapGrid.label`).
- [ ] **Step 2: Run** → FAIL; **Step 3:** implement (map-facts reuses its `summarise` on platform runs fetched by `gridId` with `status: "DONE"`); **Step 4:** run → PASS.
- [ ] **Step 5: Browser check** `/r/[token]` for the demo client (light/dark/375 px).
- [ ] **Step 6: Commit** (if approved): `feat(map-grids): report, highlights and spend`.

### Task 10: Docs and final verification

**Files:**
- Modify: `.claude/rules/analytics.md` (new section "Platform map grids (added 2026-12)" after the SEO Utils section: feature key + no house exemption, models, engine, runner/scheduler, OUTBOUND rule, caps, where it shows, spec/plan paths, migration name), keeping the file < 40,000 chars
- Modify: `CLAUDE.md` feature index row for analytics (append "platform map grids") and the Main areas line if needed
- Modify: `docs/environment-variables.md` only if a new env var was added (none planned)

- [ ] **Step 1:** Write the rules section and index change.
- [ ] **Step 2:** `npx tsc --noEmit` → no errors; `npm run lint` → clean; `npx jest src/lib/map-grids src/lib/agencies src/lib/tenant src/lib/retention src/lib/highlights src/lib/reports src/lib/portal src/actions/__tests__` → all pass (paste the summary).
- [ ] **Step 3: Commit** (if approved): `docs(map-grids): rules and index`.
