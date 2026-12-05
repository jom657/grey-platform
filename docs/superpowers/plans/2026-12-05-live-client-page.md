# Live Client Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The client report link (`/r/<token>`, and `/my-report`) opens on "This month so far" with tiles, What improved, What we did and Coming up; past months keep the monthly report plus their own What we did.

**Architecture:** Pure helpers (window, improvements) + small tenant readers (work feed, loaded-through days) feed a live mode of the existing report loader; `ClientReportView` renders the new sections. The agency edits manual work items, the plan and hidden items on the existing client pages next to `ReportNotes`.

**Tech Stack:** Next.js 16 App Router (Server Components), Prisma 7 + PostgreSQL, Jest, Tailwind 4 tokens.

**Spec:** `docs/superpowers/specs/2026-12-05-live-client-page-design.md`

## Global Constraints

- No platform brand anywhere on the client page: no "Magnet", "MagnetOS", "Reporting CEO", `info@team.marketing` (existing no-brand tests must cover new components).
- The agency id comes from the link row (`resolveReportLink`) or the signed-in client's own client row, never from the URL. Reads only through `tenantDb(agencyId)` or the tenant store login (`storeAccessFor([store], { team: false })`).
- New Prisma models go in `TENANT_MODELS` (`src/lib/tenant/model-paths.ts` PARENTS map), linked through `clientAccount` like `ClientReportNote` (no `agencyId` column).
- Migrations only against `platform_*` databases (`.env` = `platform_dev`, `OUTBOUND_MODE=off`); write `migration.sql` with the Write tool, never PowerShell. Never stage `prisma/migrations/migration_lock.toml`.
- No LLM calls. Plain text only for agency-written text (render as text nodes).
- UI: semantic tokens, light and dark, sentence case, no eyebrows; the agency accent stays `--report-accent`.
- Only `http:`/`https:` URLs render as links, with `target="_blank" rel="noopener noreferrer"`.
- Dates: "today", month starts and the work feed use UTC; analytics days are the stored days.
- Jest: `npx jest <paths> --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/`.
- Commits: lowercase prefix, stage specific files, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- Data through the previous month (e.g. on Dec 2 everything is loaded through Nov 30): the live view must fall back to last month, not show a 0-day or negative window. → Task 2 test.
- The 31st against a 30-day month and March against February: the prior window is clamped to last month's length, never spills into the current month. → Task 2 test.
- A source with no stored days at all: not "connected" for the window, its tile is hidden, it doesn't drag "Updated through" to nothing. → Task 2 test.
- An agency URL stored as `javascript:` or a bare domain: rendered as text, never a link. → Task 1 (validation on save) and Task 6 (render) tests.
- Agency B's token or action can't read or change agency A's work items, plan or hidden flags. → Task 1 and Task 7 tests.

---

### Task 1: Models and tenant store for work items, the plan and hidden items

**Files:**
- Modify: `prisma/schema.prisma` (three models + `ClientAccount` back-relations), `src/lib/tenant/model-paths.ts` (PARENTS, next to `ClientReportNote`)
- Create: `prisma/migrations/20261213000000_client_work_items/migration.sql`, `src/lib/reports/work-items.ts`
- Test: `src/lib/reports/__tests__/work-items.integration.test.ts` (pattern: `notes.integration.test.ts`)

**Interfaces:**
- Produces (Prisma): `ClientWorkItem { id cuid, clientAccountId, doneOn @db.Date, title String, url String?, authorId, createdAt; @@index([clientAccountId, doneOn]) }`; `ClientPlan { id cuid, clientAccountId @unique, body @db.Text, updatedById, updatedAt @updatedAt }`; `ClientWorkHidden { id cuid, clientAccountId, kind WorkKind, refId, hiddenById, createdAt; @@unique([kind, refId]); @@index([clientAccountId]) }`; `enum WorkKind { BLOG_POST SOCIAL_POST GBP_POST REVIEW_REPLY SEO_FIX PHOTO }`. All `onDelete: Cascade` from ClientAccount.
- Produces (`src/lib/reports/work-items.ts`, all through `tenantDb(agencyId)`):
  - `listWorkItems(agencyId, clientAccountId, month: string /* YYYY-MM */): Promise<{ id: string; doneOn: string; title: string; url: string | null }[]>` (newest first)
  - `addWorkItem(agencyId, clientAccountId, input: { doneOn: string; title: string; url?: string | null }, authorId: string): Promise<{ id: string }>`
  - `deleteWorkItemFor(agencyId, id): Promise<boolean>`
  - `getPlan(agencyId, clientAccountId): Promise<{ body: string; updatedAt: string } | null>`
  - `setPlan(agencyId, clientAccountId, body: string, userId: string): Promise<void>` (empty/whitespace body deletes the plan)
  - `listHidden(agencyId, clientAccountId): Promise<Set<string>>` (keys `${kind}:${refId}`)
  - `setHidden(agencyId, clientAccountId, kind: WorkKind, refId: string, hidden: boolean, userId: string): Promise<void>`
  - `normalizeWorkUrl(raw: string | null | undefined): string | null` (trimmed; `http:`/`https:` only, else throws `"Links must start with http:// or https://"`; empty → null)
  - Limits: title 1–200 chars (trimmed), plan ≤ 2000 chars, `doneOn` a valid `YYYY-MM-DD` not after today (UTC).

- [ ] **Step 1: Write the failing tests** — two agencies, each with a client:
  - `addWorkItem` then `listWorkItems(A, a1, "2026-12")` returns it; an item dated 2026-11-30 is not in December.
  - `listWorkItems(B, a1, …)` returns `[]` and `deleteWorkItemFor(B, itemOfA)` returns `false` (item still there).
  - `normalizeWorkUrl("javascript:alert(1)")` and `("example.com")` throw; `(" https://x.test/a ")` → `"https://x.test/a"`; `("")` → `null`.
  - Title of 201 chars, plan of 2001 chars and `doneOn` tomorrow are refused.
  - `setPlan` twice keeps one row; `setPlan(…, "  ")` → `getPlan` returns `null`; `getPlan(B, a1)` returns `null`.
  - `setHidden(A, a1, "BLOG_POST", "p1", true)` → `listHidden(A, a1)` has `"BLOG_POST:p1"`; `false` removes it; `setHidden(B, a1, …)` throws `"Forbidden"`.
- [ ] **Step 2: Run, verify they fail.** `npx jest src/lib/reports/__tests__/work-items.integration.test.ts --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/` → FAIL (module missing).
- [ ] **Step 3: Add the models, the migration (`npx prisma migrate dev --name client_work_items --create-only` against `platform_dev`, or hand-written SQL via the Write tool), PARENTS entries, then `npx prisma generate` and `npx prisma migrate dev`.**
- [ ] **Step 4: Implement `work-items.ts`.** Writes check the client belongs to the agency via `tenantDb(agencyId).clientAccount.findFirst` first (throw `"Forbidden"` otherwise).
- [ ] **Step 5: Run the tests → PASS;** also `npx jest src/lib/tenant` → PASS (model registry tests).
- [ ] **Step 6: Commit** `feat(reports): work items, plan and hidden items for the client page` (schema, migration folder, model-paths, work-items.ts, test).

### Task 2: This-month window and loaded-through days

**Files:**
- Modify: `src/lib/reports/months.ts`, `src/lib/analytics-store/read.ts` (next to `readCoverage`)
- Test: `src/lib/reports/__tests__/live-window.test.ts`, add a `readLoadedThrough` case to `src/lib/analytics-store/__tests__/read.test.ts` (uses its `fakeQ`)

**Interfaces:**
- Produces (`months.ts`):
  - `monthToDateWindow(month: string, through: string): WindowRange` — current `${month}-01` → day after `through`; `days` = that count; prior `${prev}-01` → `${prev}-01 + days`, capped at `${month}-01`.
  - `LIVE_MIN_DAYS = 3`, `STALE_BEHIND_DAYS = 5`
  - `liveWindow(now: Date, loaded: { kind: CoverageKind; through: string }[]): { win: WindowRange; through: string; stale: { kind: CoverageKind; through: string }[] } | { fallback: true; startsOn: string }` — freshest = max `through`; `stale` = entries more than 5 days behind it; `through` = min of the rest; current month from `now` (UTC). Fallback when `loaded` is empty or the window has fewer than 3 days; `startsOn` = the 3rd day of the current month plus the source lag implied by today − `through` (simple rule: `startsOn` = `${month}-03` shifted by `(today − through)` days, never before tomorrow).
- Produces (`read.ts`): `readLoadedThrough(q: Queryable, client: StoreClient): Promise<{ kind: CoverageKind; through: string }[]>` — `max(day)` per kind from the same views and picks as `COVERAGE_VIEWS` (one entry per kind that has rows; a kind with several sources takes the min of their maxes). Export `CoverageKind` if not already.

- [ ] **Step 1: Write the failing tests:**
  - `monthToDateWindow("2026-12", "2026-12-02")` → `{ currentStart: "2026-12-01", currentEnd: "2026-12-03", priorStart: "2026-11-01", priorEnd: "2026-11-03", days: 2 }`.
  - `monthToDateWindow("2026-12", "2026-12-31")` → prior `2026-11-01`…`2026-12-01` (capped), `days: 31`.
  - `monthToDateWindow("2026-03", "2026-03-30")` → `priorEnd: "2026-03-01"`.
  - `liveWindow(Dec 10, [{gsc,"2026-12-07"},{ga,"2026-12-09"}])` → `through: "2026-12-07"`, `stale: []`, `win.days: 7`.
  - `liveWindow(Dec 20, [{gsc,"2026-12-17"},{ga,"2026-12-19"},{gbp,"2026-12-03"}])` → `through: "2026-12-17"`, `stale: [{kind:"gbp", through:"2026-12-03"}]`.
  - `liveWindow(Dec 2, [{ga,"2026-11-30"}])` → `{ fallback: true }`; `liveWindow(Dec 4, [{ga,"2026-12-02"}])` → fallback (2 days); `liveWindow(Dec 10, [])` → fallback.
  - `readLoadedThrough`: rows `{source_id:1, last:"2026-12-07"}` for gsc_day → `[{ kind: "gsc", through: "2026-12-07" }]`; SQL reads `analytics_api.` only, never `analytics_meta`.
- [ ] **Step 2: Run → FAIL.** `npx jest src/lib/reports/__tests__/live-window.test.ts src/lib/analytics-store/__tests__/read.test.ts …`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(reports): this-month window and loaded-through days`.

### Task 3: What we did feed

**Files:**
- Create: `src/lib/reports/work-done.ts`
- Test: `src/lib/reports/__tests__/work-done.test.ts` (mock `@/lib/tenant/db` like `client-report.test.ts` does)

**Interfaces:**
- Consumes: Task 1 `listWorkItems`, `listHidden`, `WorkKind`.
- Produces:
  ```ts
  export type WorkDoneItem = {
    day: string;                       // YYYY-MM-DD (UTC)
    kind: WorkKind | "MANUAL";
    text: string;
    url: string | null;
    shares?: { channel: string; url: string | null }[]; // BLOG_POST only
    ref: { kind: WorkKind; refId: string } | null;      // null for MANUAL and grouped review days
    refs?: string[];                   // REVIEW_REPLY group: the reply record ids
    hidden?: boolean;                  // only with includeHidden
  };
  export const WORK_DONE_LIMIT = 50;
  export async function readWorkDone(agencyId: string, clientAccountId: string, month: string,
    opts?: { now?: Date; includeHidden?: boolean; groupReviews?: boolean }): Promise<{ items: WorkDoneItem[]; more: number }>;
  ```
- Rules (spec part 4 table, verbatim texts): `"Blog post: <title>"` (url `wpUrl` else `https://docs.google.com/document/d/<driveDocId>`, PUBLISHED or PARTIAL by `publishedAt`; shares from `SocialPost` PUBLISHED/MANUAL folded into their post, not separate rows); `"Google post: <first line of body, ≤ 80 chars, … when cut>"`; review replies grouped per day `"Replied to N reviews"` / `"Replied to 1 review"` (auto-posted included; no reviewer names); SEO fixes by type: TITLE_META `"Improved the title and description of <path>"`, SCHEMA `"Added search-result details to <path>"`, REFRESH `"Refreshed the content of <path>"`, CHECK_INDEXING `"Asked Google to index <path>"` (`<path>` = pathname of `pageUrl`, url = `pageUrl`); photos `"Added a photo: <caption>"` only when `isModuleEnabled("photos")` (check the module key in `src/lib/platform/modules.ts`); manual items as written. Window: the month's 1st through the end of the month, capped at `now`. Newest first; `more` = count beyond 50. Hidden items dropped unless `includeHidden` (then flagged). `groupReviews` defaults true; the agency panel passes false (one row per reply, each with its own `ref`).

- [ ] **Step 1: Write the failing tests** with fixture rows for each model: texts above exactly; a DRAFT blog post and a FAILED GBP post are excluded; a November item is excluded from December; Drive link built from `driveDocId` when `wpUrl` is null; two shares fold into one blog row; three replies on Dec 1 → one row "Replied to 3 reviews", and with one hidden → "Replied to 2 reviews"; hidden blog post is dropped, and present with `hidden: true` under `includeHidden`; 60 items → 50 + `more: 10`; photos absent while the module is disabled; every query goes through `tenantDb("A")`.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** (one `findMany` per model, `select` only the needed fields, then merge and sort in memory).
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(reports): what we did feed`.

### Task 4: What improved

**Files:**
- Create: `src/lib/reports/improvements.ts`
- Test: `src/lib/reports/__tests__/improvements.test.ts`

**Interfaces:**
- Consumes: `Rankings` type (`src/lib/reports/sections.ts`), the live tiles from Task 5's shape below (pass plain numbers).
- Produces: `buildImprovements(input: { movers: { query: string; from: number | null; to: number }[]; tiles: { label: string; current: number; prior: number | null; floor: number; lowerIsBetter?: boolean }[]; beforeAfter: { fromMonth: string; from: number; to: number } | null }): string[]` — at most 5, order: top-3 entries, top-10 entries, tile rises, before/after. Sentences:
  - `"\"<query>\" moved from <from> to <to> on Google"` (`from` null → `"\"<query>\" reached position <to> on Google"`), only when `to ≤ 3` and (`from` null or > 3), or `to ≤ 10` and (`from` null or > 10).
  - Tile rise: `"<Label> up <n>%"` when `current + prior ≥ floor`, `prior > 0` and change ≥ 10% in the good direction (`lowerIsBetter` → fall); `n` > 999 → `"<Label> more than 10×"`.
  - Before/after: `"Search clicks went from <from> in <Month> to <to> last month"` when `to > from`.
  - Never a decline; `[]` when nothing qualifies.
- Floors (spec): clicks 25, website visits 50, leads 3, calls 5, profile actions 10 (my call), cost per lead uses leads ≥ 3.

- [ ] **Step 1: Write the failing tests:** each sentence form exactly; a query 5 → 4 gives nothing; a 9% rise gives nothing; a 20% fall gives nothing; cost per lead falling 15% gives `"Cost per lead down 15%"` (lower is better: write that sentence form as `"<Label> down <n>%"`); 1,200% → "more than 10×"; seven qualifiers → 5 in the stated order.
- [ ] **Step 2: Run → FAIL.** **Step 3: Implement.** **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(reports): what improved sentences`.

### Task 5: Live report loader

**Files:**
- Modify: `src/lib/reports/client-report.ts`
- Test: `src/lib/reports/__tests__/client-report.test.ts` (extend; it already mocks the store readers)

**Interfaces:**
- Consumes: Tasks 1–4; `readKpis`, `readCoverage`, `readWeeklyQueryPositions`, `buildRankings`, `platformLinks`, `sourcePresence`.
- Produces (types in `client-report.ts`):
  ```ts
  export type LiveTile = { key: "calls" | "leads" | "gscClicks" | "sessions" | "gbpActions" | "spend" | "cpl";
    label: string; value: number | null; prev: number | null; lowerIsBetter?: boolean; reason?: string };
  export type LiveSection = { through: string; currentLabel: string; priorLabel: string; tiles: LiveTile[]; improved: string[] };
  // ClientReport gains:
  //   workDone: { items: WorkDoneItem[]; more: number };   // every report (monthly and live)
  //   live: LiveSection | null;                           // set only by getLiveClientReport
  //   plan: { body: string; updatedAt: string } | null;   // live only
  //   liveFallback: { startsOn: string } | null;          // live requested but too early → monthly report of last month
  export async function getLiveClientReport(agencyId: string, clientAccountId: string, now?: Date): Promise<ClientReport>;
  ```
- Rules: tiles in order Calls (`gbp` calls: `read.gbp.summary.current.calls`), Leads (`kpis.leads`, hidden when the client has neither an LSA source nor a GHL source), Search clicks, Website visits (label "Website visits", `kpis.sessions`), Profile actions, then Ad spend and Cost per lead (only with Google Ads or Facebook Ads; CPL = spend ÷ leads, only with leads ≥ 3, `lowerIsBetter`). Tiles of unconnected sources are omitted. A tile whose kind is in `stale` gets `value` as stored, `prev: null`, `reason: "Not updated since <Mon D>"`. A tile whose kinds aren't covered (`readCoverage` on the live window) gets `prev: null`, `reason: "No earlier data yet"`. Labels: `currentLabel` "Dec 1–2", `priorLabel` "Nov 1–2". `improved` from `buildImprovements` (movers from the last full week vs 4 weeks earlier via `readWeeklyQueryPositions` over the 5 weeks ending `through`). Fallback → returns `getClientReport(agencyId, clientAccountId, lastMonth)` plus `liveFallback`, `plan`, and this month's `workDone`. `getClientReport` now also fills `workDone` for its month, `live: null`, `plan: null`, `liveFallback: null`. Each part keeps the `section()` failure pattern: a failed part is null/empty, never a thrown page.

- [ ] **Step 1: Write the failing tests:** live with GSC+GA+GBP connected on Dec 10 → tiles `[calls, gscClicks, sessions, gbpActions]` in that order, no leads/spend; with Ads + 4 leads → spend and cpl tiles, CPL = spend/4; 2 leads → no cpl tile; a stale GBP → its tiles carry "Not updated since Dec 3"; uncovered GA → "No earlier data yet"; fallback on Dec 2 → `month` = "2026-11", `liveFallback.startsOn` set, `workDone` for December; readers called with the tenant store (`team: false`); a failing work-feed read leaves `workDone` empty and the rest intact; monthly report includes `workDone` for that month.
- [ ] **Step 2: Run → FAIL.** **Step 3: Implement.** **Step 4: Run → PASS** (whole `src/lib/reports/__tests__`).
- [ ] **Step 5: Commit** `feat(reports): live client report loader`.

### Task 6: Client page

**Files:**
- Create: `src/components/client-report/LiveTiles.tsx`, `WhatImproved.tsx`, `WorkDone.tsx`, `ComingUp.tsx`
- Modify: `src/components/client-report/ClientReportView.tsx`, `ReportHeader.tsx` (month picker gets "This month" first; `monthHref("now")`), `src/app/r/[token]/page.tsx`, `src/app/(client)/my-report/page.tsx`
- Test: `src/components/client-report/__tests__/live-sections.test.tsx` (render with `@testing-library/react` if present in the repo, else `react-dom/server` `renderToStaticMarkup`), plus the repo's existing no-brand test list

**Interfaces:**
- Consumes: Task 5 `ClientReport` (`live`, `workDone`, `plan`, `liveFallback`).
- Routing: no `month` param, or `month=now` → `getLiveClientReport`; `month=YYYY-MM` → `getClientReport` as today. `monthHref("now")` → `?` without month (r) / `?client=…` (my-report).
- Layout (spec sketch): header shows "Updated through <Mon D>" when `live`; then LiveTiles ("This month so far (Dec 1–2) vs the same days last month (Nov 1–2)"), WhatImproved (hidden when empty), WorkDone (hidden when no items; "and N more" when `more`), ComingUp ("Updated <Mon D>", hidden when no plan), then the existing notes and sections. Fallback: a line "This month starts showing on <Mon D>" above last month's report, header label "Last month". WorkDone also renders on monthly reports. Blog shares render as "Shared on Facebook, LinkedIn" with links.

- [ ] **Step 1: Write the failing tests:** live report renders the three tile labels and "Updated through Dec 7"; an item with url `"javascript:alert(1)"` renders as text with no `<a>`; an https item renders `<a target="_blank" rel="noopener noreferrer">`; empty `improved` renders no "What improved" heading; plan text containing `<b>x</b>` renders escaped; fallback renders "This month starts showing on"; no "Magnet", "MagnetOS", "Reporting CEO" or "team.marketing" in any markup.
- [ ] **Step 2: Run → FAIL.** **Step 3: Implement.** **Step 4: Run → PASS.**
- [ ] **Step 5: Type check and lint:** `npx tsc --noEmit`; `npx eslint src/components/client-report src/app/r src/app/(client)` → clean.
- [ ] **Step 6: Commit** `feat(client-report): this month view with what improved, what we did and coming up`.

### Task 7: Agency side: work items, plan, hide toggles

**Files:**
- Modify: `src/actions/agency-workspace.ts` (next to `addReportNote`/`deleteReportNote`), `src/app/(portal)/portal/clients/[clientId]/page.tsx`, `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/page.tsx`, `.claude/rules/agency-workspace.md` (client report section), `.claude/rules/database.md` (three models)
- Create: `src/components/agency-workspace/ClientWorkPanel.tsx`
- Test: `src/actions/__tests__/agency-workspace-work.test.ts` (pattern: the report-notes action tests / `report-links-actions.test.ts`)

**Interfaces:**
- Consumes: Task 1 lib, Task 3 `readWorkDone(…, { includeHidden: true, groupReviews: false })`.
- Produces (actions, each `(…, scope: Scope = "portal")`, same auth path as `addReportNote`: `requirePortalWrite()` for portal, `authorizeAddClients(agencyId, portal)`, agency from the client row, `revalidateClientPages`):
  - `addWorkItem(clientAccountId, input: { doneOn: string; title: string; url?: string }, scope?)` → `{ id }`
  - `deleteWorkItem(itemId, scope?)`
  - `saveClientPlan(clientAccountId, body: string, scope?)`
  - `setWorkItemHidden(clientAccountId, kind: WorkKind, refId: string, hidden: boolean, scope?)` — first checks `refId` is a row of that kind belonging to the client (via `tenantDb`), else `"Forbidden"`.
- Panel (`ClientWorkPanel`, client component, props `{ clientAccountId; month: string; items: WorkDoneItem[]; manual: {id, doneOn, title, url}[]; plan: {body, updatedAt} | null; readOnly: boolean; readOnlyNote?: string; scope?: "portal" | "team" }`): "Coming up" textarea (≤ 2000) with Save; "Add work" form (date default today, title, optional link) and list with Delete; "This month's automatic items" list with a Hide / Show button per row. Placed directly under `ReportNotes` on both pages; read-only in the admin's agency preview (`me.preview`) and where `ReportNotes` is read-only on the team page.

- [ ] **Step 1: Write the failing tests:** agency B staff calling `addWorkItem(a1…)`, `deleteWorkItem(itemOfA)`, `saveClientPlan(a1…)`, `setWorkItemHidden(a1, "BLOG_POST", postOfA, true)` → throw, nothing written; agency A with a `refId` from another client → "Forbidden"; preview session → refused (`requirePortalWrite`); team scope ADMIN succeeds; a `javascript:` link is refused with the Task 1 message.
- [ ] **Step 2: Run → FAIL.** **Step 3: Implement actions, panel, page wiring and the two rules-file lines.** **Step 4: Run → PASS;** `npx tsc --noEmit`; `npx eslint` on changed files.
- [ ] **Step 5: Commit** `feat(agency-workspace): work items, coming up plan and hide toggles for the client page`.
