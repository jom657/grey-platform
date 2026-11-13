# SEO Utils import, part 1: map grids — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read SEO Utils' Google Maps grid results through a read-only bridge, link each grid report to a house client, and show map rankings on the project Analytics tab and in Monthly highlights.

**Architecture:** A small Fastify + `better-sqlite3` service (`seo-utils-bridge/` in the claude-sidecar repo) opens SEO Utils' live SQLite file read-only and serves fixed, summarised grid endpoints. A nightly MagnetOS job pulls new grid runs into Postgres (`MapGridRun` / `MapGridKeyword`) and suggests report → client links (`SeoUtilsLink`), which the team confirms on Tools → SEO Utils. Only confirmed links for house clients show data.

**Tech Stack:** Bridge: Node 22, TypeScript, Fastify 5, better-sqlite3, vitest (same layout as `vault-bridge/`). MagnetOS: Next.js 16 server actions, Prisma 7, Jest.

**Spec:** `docs/superpowers/specs/2026-11-13-seo-utils-import-design.md` (part 1 of its "Order of work"; indexing and AI answers get their own plans).

**Repos:** bridge tasks (1–2) run in `D:\Magnet Marketing\magnetos\claude-sidecar` (remote `jom657/magnetos-claude-sidecar`); all other tasks in `D:\Magnet Marketing\magnetos\mm-tracker`.

## Global Constraints

- The bridge opens `/home/rdpuser/.seo-utils/seo-utils.db` **read-only**; it never writes, never holds a transaction open, never runs `VACUUM` or write PRAGMAs; busy → retry briefly, then HTTP 503 "try later".
- The bridge only queries `google_business_rank_tracker_*` tables. No endpoint accepts SQL, table or column names. Secrets tables (`google_oauth_tokens`, `google_service_accounts`, `proxies`, `smtp_credentials`, `site_integrations`, `storage_connections`, `index_now_sites`, `log_sources`) are never touched.
- Snapshots with `is_pending = 1` are skipped.
- A grid point where the client is missing counts as rank **21** in averages.
- Only **confirmed** links show data; only **house** clients (`agencyId = HOUSE_AGENCY_ID`) can be linked; only **active** clients (`ClientAccount.status` ACTIVE) are suggested. Enforced server-side.
- Every team role (ADMIN / MANAGER / MEMBER) can confirm / change / ignore links; every change is logged (who, when, old → new). CLIENT never.
- CLIENT users see the Map rankings card **without competitor names** (enforced in the action).
- Bridge unset (`SEO_UTILS_BRIDGE_URL` or `SEO_UTILS_BRIDGE_TOKEN` missing) → import is a silent no-op, the card doesn't render.
- Migration is additive only, written with the Write tool (no BOM); the same DB serves dev and prod.
- UI works in light and dark mode, follows `docs/ui-patterns.md`.
- Commits: lowercase prefixes, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, stage files by path.

## Review Focus

1. A client with **several confirmed grids** (Premium Garage Door ×4): the card shows a location picker; highlights use at most 3 locations (most keywords first). Tested in Tasks 6 and 7.
2. A **keyword added or removed** between runs: comparisons only use keywords present in both runs; new keywords show without a change. Tested in Task 6.
3. A report **re-linked to another client**: data moves with the link at once (runs are stored per report, not per client), and the change is logged. Tested in Task 5.
4. The bridge **down or slow** during the nightly import: nothing deleted, cursor not advanced, error recorded, the card keeps its data and shows its date. Tested in Task 4.
5. A **white-label client**: can't be linked, suggested or shown, even with a crafted request. Tested in Tasks 5 and 6.

---

### Task 1: Bridge — snapshot summary (pure logic)

**Files:**
- Create: `seo-utils-bridge/src/summary.ts`
- Test: `seo-utils-bridge/test/summary.test.ts`
- Create: `seo-utils-bridge/{package.json,tsconfig.json,vitest.config.ts,.dockerignore}` (copy `vault-bridge`'s, name `seo-utils-bridge`, add `better-sqlite3` + `@types/better-sqlite3`)

**Interfaces:**
- Produces:
  ```ts
  export type GridItem = { keyword: string; lat: number; lng: number; rank: number; placeId: string; title: string | null; rating: unknown /* Buffer|string JSON {value, votes_count} */ };
  export type GridPoint = { lat: number; lng: number };
  export type KeywordSummary = { keyword: string; ranks: (number | null)[]; avgRank: number; top3: number; top10: number; found: number };
  export type Competitor = { placeId: string; title: string; rating: number | null; reviews: number | null; avgRank: number; beatsInTop3: number };
  export type SnapshotSummary = { points: [number, number][]; keywords: KeywordSummary[]; competitors: Competitor[] };
  export function summariseSnapshot(clientPlaceId: string, points: GridPoint[], keywords: string[], items: GridItem[]): SnapshotSummary;
  ```

- [ ] **Step 1: Write the failing tests** in `test/summary.test.ts`, with a 2×2 grid (4 points), 2 keywords, client `C`:
  - `ranks follow points order (lat desc, then lng asc) and null where client missing`: client at ranks 1, 4, missing, 2 for keyword "a" → `ranks` equals `[1, 4, null, 2]` in that point order.
  - `avgRank counts missing as 21, rounded to 1 decimal`: `(1+4+21+2)/4` → `7`.
  - `top3, top10, found count points`: `top3 = 2`, `top10 = 3`, `found = 3`.
  - `keywords with no items still appear` with `ranks` all null, `avgRank 21`, counts 0.
  - `competitors: top 5 by cells where they rank 1–3 and beat the client`: competitor `X` at rank 1 on 3 cells where client is 4/missing/2 → `beatsInTop3 = 3`; one beaten cell for `Y`; ties broken by lower `avgRank`; client itself never listed; at most 5.
  - `rating blob parsed`: `Buffer.from('{"value":4.9,"votes_count":124}')` → `rating 4.9`, `reviews 124`; malformed → both null.
  - `points matched by coordinates rounded to 6 decimals` (items' lat/lng may differ in float noise).
- [ ] **Step 2: Run** `npm test -- summary` in `seo-utils-bridge` → FAIL (module not found).
- [ ] **Step 3: Implement `summariseSnapshot`** in `src/summary.ts`. Competitor `avgRank` is over all point × keyword cells, missing = 21. Only `keywords` passed in (the report's enabled keywords) are summarised; items for other keywords are ignored.
- [ ] **Step 4: Run** `npm test -- summary` → PASS.
- [ ] **Step 5: Commit** (claude-sidecar repo): `git add seo-utils-bridge && git commit -m "feat(seo-utils-bridge): summarise a grid snapshot"`

### Task 2: Bridge — read-only server, endpoints, Docker, runbook

**Files:**
- Create: `seo-utils-bridge/src/{config.ts,db.ts,server.ts,index.ts}`, `seo-utils-bridge/{Dockerfile,docker-compose.yml,.env.example,README.md}`
- Test: `seo-utils-bridge/test/server.test.ts`, `seo-utils-bridge/test/db.test.ts`
- Create (mm-tracker): `docs/seo-utils-bridge-runbook.md`

**Interfaces:**
- Consumes: `summariseSnapshot` (Task 1).
- Produces (HTTP, all need `Authorization: Bearer <SEO_UTILS_BRIDGE_TOKEN>`, JSON):
  - `GET /health` → `{ ok: true, dbModifiedAt: string }`
  - `GET /grid/reports` → `{ reports: { id: number; name: string; placeId: string | null; centerLat: number; centerLng: number; gridSize: number; spacing: number; unit: string; schedule: string; keywords: string[] /* disabled = 0 */; latestSnapshotAt: string | null }[] }`
  - `GET /grid/snapshots?after=<id>&limit=<1..20, default 10>` → `{ snapshots: { id: number; reportId: number; createdAt: string; totalGridPoints: number; summary: SnapshotSummary }[]; nextAfter: number | null }` — completed snapshots (`is_pending = 0`) with `id > after`, ascending; summary uses the report's `place_id` and the snapshot's `google_business_rank_tracker_grid_points`; a report with no `place_id` returns `summary.keywords` with all-null ranks.
  - Errors: 401 wrong/missing token; 400 bad query; 503 `{ error: "busy" }` when SQLite stays busy past ~2 s.
- `db.ts`: `openReadOnly(path: string): Database` with `new Database(path, { readonly: true, fileMustExist: true })` and `busy_timeout = 2000`.

- [ ] **Step 1: Write failing tests.** `db.test.ts`: create a temp SQLite file with the grid tables (columns as in the spec's "Facts about the source"), open it with `openReadOnly`, assert a `INSERT` throws `attempt to write a readonly database`. `server.test.ts` (Fastify `inject`, temp DB fixture with 2 reports, 3 snapshots of which 1 pending): 401 without token; `/grid/reports` returns enabled keywords only; `/grid/snapshots?after=0&limit=10` skips the pending one and returns `nextAfter` null when done; `after` = last id returns empty; `limit=50` → 400.
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement** config (env `SEO_UTILS_DB_PATH`, `SEO_UTILS_BRIDGE_TOKEN`, `PORT` default 8091; refuse to start without token), `db.ts`, `server.ts` (constant-time token compare as in `vault-bridge/src/server.ts`), `index.ts`. Each request opens its statements on one shared read-only connection; no request runs more than one snapshot's item query at a time.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` → PASS.
- [ ] **Step 5: Docker + runbook.** `docker-compose.yml` mirrors `vault-bridge`'s: service `seo-utils-bridge`, `env_file: /etc/seo-utils-bridge/bridge.env`, Traefik host `seo-utils-bridge.srv1176248.hstgr.cloud`, port 8091, volume `/home/rdpuser/.seo-utils:/data` (not `:ro`, because SQLite readers of a WAL database need the `-shm` file; the connection itself is read-only). Runbook in mm-tracker `docs/seo-utils-bridge-runbook.md`: worktree under `/root/magnetos/seo-utils-bridge-src` pinned to `origin/main`, create `bridge.env` (chmod 600), `docker compose up -d --build`, check `curl -H "Authorization: Bearer …" https://seo-utils-bridge.srv1176248.hstgr.cloud/health`, and before first use run `EXPLAIN QUERY PLAN` for the snapshot-items query on the server and confirm it uses an index on `google_business_rank_tracker_snapshot_id` (if not: stop and report; never create an index in SEO Utils' file).
- [ ] **Step 6: Commit** both repos: `feat(seo-utils-bridge): read-only grid endpoints` (sidecar) and `docs: seo utils bridge runbook` (mm-tracker).

### Task 3: MagnetOS — schema + bridge client

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261113000000_seo_utils_grids/migration.sql` (Write tool)
- Create: `src/lib/seo-utils/bridge.ts`, `src/lib/seo-utils/types.ts`
- Test: `src/lib/seo-utils/__tests__/bridge.test.ts`

**Interfaces:**
- Produces (Prisma):
  ```prisma
  enum SeoUtilsKind { GRID AI INDEXING }
  enum SeoUtilsLinkStatus { SUGGESTED CONFIRMED IGNORED }
  model SeoUtilsLink { id String @id @default(cuid()); kind SeoUtilsKind; sourceKey String; label String; clientAccountId String?; status SeoUtilsLinkStatus @default(SUGGESTED); suggestedReason String?; keywordCount Int @default(0); updatedById String?; createdAt DateTime @default(now()); updatedAt DateTime @updatedAt; changes SeoUtilsLinkChange[]; @@unique([kind, sourceKey]); @@index([clientAccountId, kind, status]) }
  model SeoUtilsLinkChange { id String @id @default(cuid()); linkId String; link SeoUtilsLink @relation(fields: [linkId], references: [id], onDelete: Cascade); userId String; fromClientId String?; toClientId String?; fromStatus SeoUtilsLinkStatus; toStatus SeoUtilsLinkStatus; createdAt DateTime @default(now()) }
  model MapGridRun { id String @id @default(cuid()); snapshotId Int @unique; reportId Int; ranAt DateTime; gridSize Int; pointCount Int; points Json; competitors Json; importedAt DateTime @default(now()); keywords MapGridKeyword[]; @@index([reportId, ranAt]) }
  model MapGridKeyword { id String @id @default(cuid()); runId String; run MapGridRun @relation(fields: [runId], references: [id], onDelete: Cascade); keyword String; avgRank Float; top3 Int; top10 Int; found Int; ranks Json; @@unique([runId, keyword]) }
  model SeoUtilsSync { kind String @id; cursor String?; lastSuccessAt DateTime?; lastError String?; lastErrorAt DateTime? }
  ```
  `sourceKey` for GRID = the SEO Utils report id as a string. `clientAccountId` is a plain string (no FK), matching how other loose links are kept; the action validates it.
- Produces (TS): `seoUtilsConfigured(): boolean`; `fetchGridReports(): Promise<BridgeGridReport[]>`; `fetchGridSnapshots(after: number, limit?: number): Promise<{ snapshots: BridgeGridSnapshot[]; nextAfter: number | null }>`; `class SeoUtilsBridgeError extends Error { status: number }` — types in `types.ts` mirror Task 2's JSON exactly.

- [ ] **Step 1: Write failing tests** (`fetch` mocked): `seoUtilsConfigured` false when either env var is missing; `fetchGridSnapshots(5, 10)` calls `${URL}/grid/snapshots?after=5&limit=10` with the bearer header and `cache: "no-store"`; non-2xx throws `SeoUtilsBridgeError` with the status; times out after 60 s (`AbortSignal.timeout(60_000)`).
- [ ] **Step 2: Run** `npx jest src/lib/seo-utils/__tests__/bridge.test.ts` → FAIL.
- [ ] **Step 3: Implement** `bridge.ts` following `src/lib/vault/bridge.ts`'s `call` helper; add the models; write `migration.sql` with the Write tool from `npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script` output (review it: only `CREATE TYPE` / `CREATE TABLE` / `CREATE INDEX` / FK adds).
- [ ] **Step 4: Run** the test → PASS; `npx prisma generate`; `npx tsc --noEmit` → clean. Do **not** apply the migration yet (applied in Task 8 after review).
- [ ] **Step 5: Commit** `feat(seo-utils): grid tables and bridge client`.

### Task 4: MagnetOS — matching suggestions + nightly import

**Files:**
- Create: `src/lib/seo-utils/normalize.ts`, `src/lib/seo-utils/match.ts`, `src/lib/seo-utils/import.ts`
- Modify: `src/lib/scheduler.ts`
- Test: `src/lib/seo-utils/__tests__/{normalize,match,import}.test.ts`

**Interfaces:**
- Consumes: Task 3's client + models.
- Produces:
  - `normalizeDomain(url: string | null | undefined): string | null` (lowercase, no scheme, no `www.`, no path/trailing slash)
  - `normalizeBusinessName(name: string | null | undefined): string` (lowercase, `&`→`and`, drop punctuation and the words `llc`, `inc`, `co`, `corp`, `ltd`, `company`, collapse spaces)
  - `type MatchClient = { id: string; name: string; placeIds: string[] }`
  - `suggestGridLink(report: BridgeGridReport, clients: MatchClient[]): { clientAccountId: string; reason: "place_id" | "name" } | null` — place id match first; else business name = the report name up to its first comma, normalised, equal to a client's normalised name; returns null unless exactly one client matches.
  - `importSeoUtilsGrids(): Promise<{ reports: number; newLinks: number; runs: number; skipped: "not-configured" | null }>`

- [ ] **Step 1: Write failing tests.**
  - normalize: `"https://www.CallBelieve.com/"` → `"callbelieve.com"`; `"Founders Roofing & Construction, LLC"` → `"founders roofing and construction"`.
  - match: place id wins over name; two clients with the same normalised name → null; report `"Believe Plumbing, West Prairie Avenue, Hayden, ID, USA"` matches client "Believe Plumbing".
  - import (prisma + bridge mocked): new report → `SeoUtilsLink` created `SUGGESTED` with `keywordCount` and the suggestion; existing link → label/keywordCount updated, status and client untouched; snapshots pulled from cursor `SeoUtilsSync(kind "grid").cursor` page by page until `nextAfter` null, each upserted by `snapshotId` with its keywords; cursor saved after each page; **bridge error mid-way → earlier pages kept, cursor stays at the last saved page, `lastError` set, nothing deleted, function resolves (doesn't throw)**; not configured → returns `skipped: "not-configured"` and touches nothing; suggestions only consider active house clients (`status: "ACTIVE", agencyId: HOUSE_AGENCY_ID`) — a white-label client with the same place id is never suggested.
- [ ] **Step 2: Run** `npx jest src/lib/seo-utils` → FAIL.
- [ ] **Step 3: Implement.** Place ids come from `getClientGbpLocations(clientAccountId)` (`src/lib/gbp/linkage.ts`), called only when the run has at least one new report, only for active house clients with `gbpLocationIds`, one failure skipped. Runs are stored for every report (linked or not), so confirming a link later shows its history at once.
- [ ] **Step 4: Register the cron** in `src/lib/scheduler.ts`: `cron.schedule("30 20 * * *", …)` (20:30 UTC, after the GBP loader) calling `importSeoUtilsGrids()`, logging `[scheduler] seo utils grids: reports=… newLinks=… runs=…` and `recordBeat("seo-utils-grids", …)` like the LSA ticks.
- [ ] **Step 5: Run** the tests → PASS; `npx tsc --noEmit` clean.
- [ ] **Step 6: Commit** `feat(seo-utils): nightly grid import with link suggestions`.

### Task 5: Tools → SEO Utils matching page

**Files:**
- Create: `src/actions/seo-utils.ts`, `src/app/(dashboard)/tools/seo-utils/page.tsx`, `src/components/tools/seo-utils/SeoUtilsLinksView.tsx`
- Modify: `src/components/shared/sidebar.tsx` (Tools group: "SEO Utils", icon `MapPin`, hidden in white-label views the same way the sidebar hides other company-only items)
- Test: `src/actions/__tests__/seo-utils-links.test.ts`

**Interfaces:**
- Consumes: Tasks 3–4.
- Produces:
  - `listSeoUtilsLinks(kind: "GRID"): Promise<{ links: { id: string; sourceKey: string; label: string; keywordCount: number; status: SeoUtilsLinkStatus; suggestedReason: string | null; client: { id: string; name: string } | null; lastRunAt: string | null }[]; clients: { id: string; name: string }[]; lastImportAt: string | null; lastError: string | null }>` — clients = active house clients only.
  - `setSeoUtilsLink(linkId: string, input: { clientAccountId: string | null; status: "CONFIRMED" | "IGNORED" | "SUGGESTED" }): Promise<{ ok: true } | { ok: false; error: string }>`
  - `syncSeoUtilsNow(): Promise<{ ok: true; runs: number; newLinks: number } | { ok: false; error: string }>`

- [ ] **Step 1: Write failing tests:** CLIENT role → `rejectIfClient` error for all three; MEMBER can confirm; confirming requires a client (`CONFIRMED` with null client → error "Pick a client first"); a white-label client id → error "Only Magnet clients can be linked"; an inactive client → error; every successful change writes one `SeoUtilsLinkChange` with from/to client and status, and sets `updatedById`; re-linking a confirmed report to another client keeps its runs (no run rows touched).
- [ ] **Step 2: Run** `npx jest src/actions/__tests__/seo-utils-links.test.ts` → FAIL.
- [ ] **Step 3: Implement** the actions (`rejectIfClient` from `src/lib/role-guards.ts`; `revalidatePath("/tools/seo-utils")`).
- [ ] **Step 4: Implement the page + view.** Page mirrors `tools/seo-fixes/page.tsx` header pattern ("Tools · SEO Utils", title "SEO Utils", subtitle "Link each SEO Utils report to its client. Only linked reports show on a client's Analytics tab."), guarded by `requireAdminOrManager()` (any team role) and `CompanyOnlyPage` when `scopeIsWhiteLabel`. View: a table of grid reports (name, keywords, last run, suggested/linked client, status chip) with a client combobox, Confirm / Ignore / Undo, filters "Needs review / Linked / Ignored", the last import time and error, and a **Sync now** button.
- [ ] **Step 5: Run** tests → PASS; `npx tsc --noEmit`; `npm run lint` on the new files.
- [ ] **Step 6: Commit** `feat(seo-utils): tools page to link grid reports to clients`.

### Task 6: Project Analytics — Map rankings card

**Files:**
- Create: `src/lib/seo-utils/grid-summary.ts`, `src/components/project/project-analytics/MapRankingsCard.tsx`
- Modify: `src/actions/seo-utils.ts` (add action), `src/components/project/project-analytics/ProjectAnalyticsSummaryTab.tsx` (mount the card in the ready state, after the metrics ledger)
- Test: `src/lib/seo-utils/__tests__/grid-summary.test.ts`, `src/actions/__tests__/seo-utils-project.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type KeywordRow = { keyword: string; avgRank: number; top3: number; points: number; vsPrevious: { avgRank: number; top3: number } | null; vsMonthAgo: { avgRank: number; top3: number } | null };
  export type MapLocation = { linkId: string; label: string; ranAt: string; previousAt: string | null; monthAgoAt: string | null; gridSize: number; keywords: KeywordRow[]; competitors: { title: string; rating: number | null; reviews: number | null; avgRank: number; beatsInTop3: number }[] | null };
  export type RunWithKeywords = { ranAt: Date; pointCount: number; keywords: { keyword: string; avgRank: number; top3: number }[] };
  export function compareRuns(latest: RunWithKeywords, previous: RunWithKeywords | null, monthAgo: RunWithKeywords | null): KeywordRow[];
  export function pickMonthAgo(runs: { ranAt: Date }[], latest: Date): number | null; // index of the run closest to latest − 30 days, at least 20 days older; null if none
  export async function mapLocationsForClient(clientAccountId: string, opts: { includeCompetitors: boolean }): Promise<MapLocation[]>; // confirmed GRID links, most keywords first
  // action:
  export async function getProjectMapRankings(projectId: string): Promise<{ state: "none" } | { state: "ready"; locations: MapLocation[]; lastImportAt: string | null }>;
  ```
  `vsPrevious.avgRank` = previous − latest (positive = better); `top3` delta = latest − previous.

- [ ] **Step 1: Write failing tests.** grid-summary: a keyword only in the latest run → `vsPrevious` null; a keyword dropped from the latest run isn't listed; `pickMonthAgo` with runs 7/14/28/35 days back → the 28-day one; runs only 7 and 14 days back → null. Action: CLIENT user → `competitors` null on every location; team → competitors present; project whose client is white-label → `{ state: "none" }`; project with no `clientAccountId` → none; a SUGGESTED or IGNORED link shows nothing; access goes through `requireProjectAnalyticsAccess`.
- [ ] **Step 2: Run** `npx jest src/lib/seo-utils src/actions/__tests__/seo-utils-project.test.ts` → FAIL.
- [ ] **Step 3: Implement** `grid-summary.ts` + `getProjectMapRankings`.
- [ ] **Step 4: Implement `MapRankingsCard`**, loaded client-side after the summary like `ActivityCards` (useEffect → action → useTransition). Title "Map rankings", subtitle "Google Maps rank across a grid around the business · last run {date}". Location select when there are several. Table: keyword, average rank, top 3 (as "{top3} of {points} points"), change vs last run and vs about a month ago (green = better, using the analytics delta colours; lower rank = better). Competitors list "Who beats you most" (team only, because the action returns null for clients). Renders nothing when `state: "none"`. Check in the browser in light and dark mode on a project with a confirmed link.
- [ ] **Step 5: Run** tests → PASS; `npx tsc --noEmit`; `npm run lint`.
- [ ] **Step 6: Commit** `feat(analytics): map rankings card on the project analytics tab`.

### Task 7: Monthly highlights — map facts

**Files:**
- Modify: `src/lib/highlights/{types.ts,facts.ts,lines.ts,validate.ts}`
- Test: `src/lib/highlights/__tests__/{lines,validate}.test.ts` (extend), `src/lib/highlights/__tests__/map-facts.test.ts`

**Interfaces:**
- Consumes: `MapGridRun` / `MapGridKeyword` / `SeoUtilsLink`.
- Produces: `MonthFacts.maps`:
  ```ts
  maps: { locations: { label: string; avgRank: { current: number; prior: number | null }; top3Share: { current: number; prior: number | null }; movers: { keyword: string; current: number; prior: number }[] }[] } | null;
  ```
  and `mapFacts(clientAccountId: string | null, month: string): Promise<MonthFacts["maps"]>` in `facts.ts`; `buildMonthFacts` looks up the `ClientAccount` by `magnetClientId = client.id` (house only).
- Rules (from the spec): current = the last run inside the month, prior = the last run inside the previous month; at most 3 locations (most keywords first) with a run in the month; `avgRank` = mean of keyword averages, 1 decimal; `top3Share` = Σ top3 ÷ (points × keywords) × 100, 1 decimal; `movers` = up to 3 keywords present in both runs with the largest |change| ≥ 1.0. When `maps` is non-null, `keywords.localPackToday` is set to null.

- [ ] **Step 1: Write failing tests.** map-facts: two locations with runs in Oct and Sep → both reported with priors; a location with no Oct run is skipped; no Sep run → `prior` null; 4 locations → the 3 with most keywords; white-label client → null. lines: the `gbp` block gains, per location, `"Google Maps grid ({label}): average rank {current}, from {prior} the month before."` (or `"…: average rank {current}."` when prior is null), `"Top 3 on {share}% of the grid, from {prior}%."`, and `"Biggest moves: {keyword} {prior} to {current}; …"`; map lines appear even when `gbp` facts are null; `localPackToday` line is gone when `maps` is set. validate: every map number and each difference (prior − current, current − prior for share) is allowed in the `gbp` block; a made-up rank is rejected.
- [ ] **Step 2: Run** `npx jest src/lib/highlights` → FAIL.
- [ ] **Step 3: Implement** in the four files. Already drafted or approved months are untouched (facts are frozen on the row today; no change needed).
- [ ] **Step 4: Run** `npx jest src/lib/highlights` → PASS; `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(highlights): map grid numbers in monthly highlights`.

### Task 8: Docs, env, migration, end-to-end check

**Files:**
- Modify: `.claude/rules/analytics.md` (new "SEO Utils import (map grids)" section with `paths:` already covering analytics; mention bridge, tables, matching page, card, highlights), `CLAUDE.md` feature index row if a new rules file is used instead, `docs/environment-variables.md` (`SEO_UTILS_BRIDGE_URL`, `SEO_UTILS_BRIDGE_TOKEN`), `.env.example` if present.

- [ ] **Step 1: Write the docs** above (one paragraph per piece; follow the style of the "GBP performance" section).
- [ ] **Step 2: Full checks:** `npm test` (whole suite), `npx tsc --noEmit`, `npm run lint` → all pass; list any failure by name.
- [ ] **Step 3: Stop for the owner** before touching shared systems: ask to (a) apply the migration to the shared DB with `npx prisma migrate deploy` and (b) deploy the bridge on `srv1176248` per the runbook. Both need explicit approval.
- [ ] **Step 4 (after approval): End-to-end.** Set the two env vars locally, run Sync now on `/tools/seo-utils`, confirm Believe Plumbing's grid report, open its project's Analytics tab and check the card in light and dark mode; run Monthly highlights "Draft again" for October on one test client only if the owner agrees.
- [ ] **Step 5: Commit** `docs(seo-utils): rules, env vars`.
