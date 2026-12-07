# Client Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the client's report link (`/r/<token>`, `/my-report`) into a three-view dashboard (Overview, Analytics, Work and goals) with per-client goals the agency writes.

**Architecture:** `ClientReport` (built by `monthlyReport` in `src/lib/reports/report-core.ts` and `getLiveClientReport` in `src/lib/reports/live-report.ts`) gains `goals`, `analytics`, `headline`, `verdict` and `analyticsVerdict`. Pure mappers turn the store's GSC/GA/GBP sections into client-sized shapes. `ClientReportView` renders one view chosen by `?view=` (`overview` default, `analytics`, `work`, `all` for print). Goals live in a new tenant model `ClientGoals`, edited from a card on both client pages.

**Tech Stack:** Next.js 16 App Router (server components), React 19, TypeScript strict, Prisma 7, Jest, Tailwind 4, next-themes.

**Spec:** `docs/superpowers/specs/2026-12-05-client-dashboard-design.md` (mockup: `.superpowers/mockups/client-dashboard.html`)

## Global Constraints

- No platform brand on any client view: "Magnet", "MagnetOS", "Reporting CEO", "Agency SEO", `info@team.marketing`, brand red. Only the agency's brand and accent (`--report-accent`).
- A source that isn't connected or has no data is left out (number, row or section), never shown as 0.
- Declines use the muted text colour, never red; good news uses the agency accent.
- Client words: "Clicks from Google", "Times you showed up", "Average position", "Website visits", "Calls", "Leads", "Profile actions". Never "sessions", "impressions", "CTR", "Connected", "not connected".
- Reads only stored data: analytics through `storeAccessFor([store], { team: false })` + `withStore`, platform DB through `tenantDb(agencyId)`. Never a live fetch, never the magnet DB.
- Each part has its own try (`section()` from `report-core.ts`); a failed reader drops that part only.
- Semantic tokens only plus `--report-accent`; works in light and dark; responsive from 360px wide; 44px tap targets.
- Fonts: Instrument Serif via `var(--font-serif)` for the verdict and goal headlines only; Geist (`var(--font-geist-sans)`) for everything else; `tabular-nums` on numbers. Both are already loaded by `src/app/layout.tsx` from `src/app/fonts/`.
- Portal code reads through `tenantDb(agencyId)`; every new Prisma model goes in `TENANT_MODELS` or `PLATFORM_ONLY_MODELS` (`src/lib/tenant/model-paths.ts`).
- Run commands only with `.env` on `platform_dev` and `OUTBOUND_MODE=off`. Jest: `npx jest <paths> --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/`. Integration tests need `TENANT_TEST_DATABASE_URL` set to `.env`'s `DATABASE_URL`.
- `migration.sql` is written with the file tool, never PowerShell. Never stage `prisma/migrations/migration_lock.toml` or `.claude/rules/.impeccable/`. Stage specific files. Commits: lowercase prefix, end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `src/actions/agency-workspace.ts` is "use server": never `export type { X }` without `from`.

## Review Focus

1. A client with no goal written: Overview has no goal box, Work and goals shows only work done and coming up (Task 6, Task 8 tests).
2. A client with only Search Console connected: Overview shows one or two numbers (no empty tiles), Analytics shows only the search block (Task 3 mapper tests, Task 7 render test).
3. `?view=` junk (`?view=<script>`, arrays): falls back to Overview (Task 6 `pickView` test).
4. `startedOn` in the future or today: roadmap phase 0, month 1, fill 0 (Task 1 test).
5. The live fallback (first days of the month): Overview shows last month with the "starts showing" line, and the verdict uses past tense for last month (Task 4 test).

---

### Task 1: ClientGoals model, lib and save action

**Files:**
- Modify: `prisma/schema.prisma` (model `ClientGoals`, relation on `ClientAccount`)
- Create: `prisma/migrations/20261214000000_client_goals/migration.sql`
- Modify: `src/lib/tenant/model-paths.ts`
- Create: `src/lib/reports/goals.ts`
- Modify: `src/actions/agency-workspace.ts`
- Test: `src/lib/reports/__tests__/goals.test.ts`, `src/actions/__tests__/agency-workspace-goals.test.ts`

**Interfaces:**
- Produces:
  - `type GoalFields = { goal: string | null; strategy: string | null; roadmap90: string | null; roadmap3to6: string | null; roadmap7to9: string | null; roadmap12: string | null; startedOn: string | null }` (`startedOn` is `YYYY-MM-DD`).
  - `getGoals(agencyId: string, clientAccountId: string): Promise<(GoalFields & { updatedAt: string }) | null>`
  - `setGoals(agencyId: string, clientAccountId: string, fields: GoalFields, userId: string | null): Promise<void>` (upsert; P2002 on create falls back to update, as `setPlan` does)
  - `normalizeGoalFields(input: unknown): GoalFields` (trim, empty → null, goal max 200, others max 4,000, `startedOn` must be a real `YYYY-MM-DD` date or null; throws `Error` with a sentence on a bad value)
  - `type RoadmapProgress = { phase: 0 | 1 | 2 | 3; month: number; monthOfPhase: number; fill: number }`
  - `roadmapProgress(startedOn: string, today: string): RoadmapProgress`
  - Action `saveClientGoals(clientAccountId: string, fields: unknown, scope: Scope = "portal"): Promise<{ ok: true } | { ok: false; error: string }>`

- [ ] **Step 1: Write the failing tests**

`goals.test.ts` (pure parts):
```ts
expect(roadmapProgress("2026-10-20", "2026-12-05")).toEqual({ phase: 0, month: 2, monthOfPhase: 2, fill: 0.5 });
expect(roadmapProgress("2026-10-20", "2026-10-20")).toEqual({ phase: 0, month: 1, monthOfPhase: 1, fill: 0 });
expect(roadmapProgress("2026-12-20", "2026-12-05")).toEqual({ phase: 0, month: 1, monthOfPhase: 1, fill: 0 });
expect(roadmapProgress("2026-06-05", "2026-10-05")).toEqual({ phase: 1, month: 5, monthOfPhase: 2, fill: expect.closeTo(1 / 3, 2) });
expect(roadmapProgress("2026-01-15", "2026-12-05")).toEqual({ phase: 3, month: 11, monthOfPhase: 3, fill: 1 });
expect(normalizeGoalFields({ goal: "  Rank first  ", strategy: "", startedOn: "2026-10-20" })).toEqual({ goal: "Rank first", strategy: null, roadmap90: null, roadmap3to6: null, roadmap7to9: null, roadmap12: null, startedOn: "2026-10-20" });
expect(() => normalizeGoalFields({ goal: "x".repeat(201) })).toThrow("The goal can be at most 200 characters");
expect(() => normalizeGoalFields({ strategy: "x".repeat(4001) })).toThrow("can be at most 4,000 characters");
expect(() => normalizeGoalFields({ startedOn: "2026-02-30" })).toThrow("Pick a real start date");
```
Rules for `roadmapProgress`: whole months elapsed = calendar months from `startedOn` to `today`, minus one when today's day-of-month is before the start's; fractional months = whole + (days since the last monthly anniversary) / 30, capped below whole+1. Phase by whole months: 0–2 → 0, 3–5 → 1, 6–8 → 2, 9+ → 3. `month` = whole + 1. `monthOfPhase` = whole − 3·phase + 1 for phases 0–2, and 3 for phase 3 (not shown). `fill` = min(1, (fractional − 3·phase) / 3) for phases 0–2, 1 for phase 3. `today` before `startedOn` → `{ phase: 0, month: 1, monthOfPhase: 1, fill: 0 }`. Round `fill` to 2 decimals.

`agency-workspace-goals.test.ts` (mock `tenantDb` and auth as `agency-workspace-work.test.ts` does): saving for own client succeeds and calls the upsert with normalized fields; another agency's client id returns `{ ok: false, error: "Forbidden" }` and writes nothing; portal preview returns the read-only error; a 201-character goal returns that sentence as the error.

- [ ] **Step 2: Run them and see them fail** (module not found).

- [ ] **Step 3: Implement**
  - Model `ClientGoals { id cuid; clientAccountId String @unique; clientAccount relation onDelete: Cascade; goal String? @db.Text; strategy String? @db.Text; roadmap90 String? @db.Text; roadmap3to6 String? @db.Text; roadmap7to9 String? @db.Text; roadmap12 String? @db.Text; startedOn DateTime? @db.Date; updatedById String?; createdAt; updatedAt }`, same style as `ClientPlan`. Migration SQL written by hand (file tool), applied with `npx prisma migrate deploy`, then `npx prisma generate`.
  - `TENANT_MODELS` entry through `clientAccount` (same as `ClientPlan`).
  - `getGoals`/`setGoals` through `tenantDb(agencyId)`; `getGoals` returns null when no row.
  - `saveClientGoals`: same auth path as `saveClientPlan` (`requirePortalWrite` + own agency for portal; `teamMayConnectReportingLogin` for team), `normalizeGoalFields`, `setGoals`, `revalidatePath` of both client pages (same paths `saveClientPlan` revalidates).

- [ ] **Step 4: Run tests, `npx tsc --noEmit`, `npx eslint` on changed files: all pass.**

- [ ] **Step 5: Commit** `feat(agency-workspace): client goals model and save action`

---

### Task 2: Goals and strategy card on both client pages

**Files:**
- Create: `src/components/agency-workspace/ClientGoalsCard.tsx`
- Modify: `src/app/(portal)/portal/clients/[clientId]/page.tsx`, `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/page.tsx`
- Test: `src/components/agency-workspace/__tests__/ClientGoalsCard.test.ts`

**Interfaces:**
- Consumes: `getGoals`, `GoalFields`, `saveClientGoals` (Task 1).
- Produces: `<ClientGoalsCard clientAccountId: string; goals: GoalFields | null; defaultStartedOn: string; readOnly: boolean; scope?: "portal" | "team" />`

- [ ] **Step 1: Write the failing test** (render to static markup, as `ClientWorkPanel.test.ts` does): fields render with labels "Goal", "How we'll get there", "First 90 days", "Months 3 to 6", "Months 7 to 9", "Month 12 and on", "Plan started on"; the start date input shows `goals.startedOn ?? defaultStartedOn`; `readOnly` disables every input and the "Save goals" button.
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement** a client component styled like `ClientWorkPanel` (`rounded-2xl border border-border bg-card p-5`, `Target` icon, title "Goals and strategy", one-line help "Your client sees this on their report."). Goal is a single-line `Input` (max 200), the others `Textarea` with a short placeholder each, start date `type="date"`. One "Save goals" button calls `saveClientGoals`, toasts "Goals saved" or the error. Place it on both pages directly above `ClientWorkPanel`; pages load `getGoals(agencyId, client.id)` in their existing `Promise.all`, and pass `defaultStartedOn` = the client's `createdAt` as `YYYY-MM-DD` (select `createdAt` where the page already loads the client).
- [ ] **Step 4: Tests, tsc, eslint pass.**
- [ ] **Step 5: Commit** `feat(agency-workspace): goals and strategy card on client pages`

---

### Task 3: Dashboard analytics data

**Files:**
- Modify: `src/lib/analytics-store/read.ts` (export `readDashboardSources`)
- Create: `src/lib/reports/dashboard-data.ts`
- Modify: `src/lib/reports/report-core.ts` (types + `readMonth` + `monthlyReport`), `src/lib/reports/live-report.ts`
- Test: `src/lib/reports/__tests__/dashboard-data.test.ts`

**Interfaces:**
- Produces (in `report-core.ts`, re-exported by `client-report.ts`):
```ts
export type Fig = { value: number; prev: number | null };
export type ChannelName = "Google search" | "Typed it in" | "Google Maps" | "Ads" | "Social media" | "Email" | "Other websites";
export type ReportAnalytics = {
  search: { clicks: Fig; impressions: Fig; position: Fig; daily: { day: string; n: number; prev: number | null }[] } | null;
  channels: { name: ChannelName; sessions: number; share: number }[] | null;
  profile: { directions: number; calls: number; website: number; views: { search: number; maps: number; phone: number; computer: number } } | null;
  history: { metric: "clicks" | "actions"; months: { month: string; n: number }[] } | null;
};
```
  `ClientReport` gains `analytics: ReportAnalytics` (every part null when missing).
- `readDashboardSources(q, client, win): Promise<{ gsc: GscSection | null; ga: GaSection | null; gbp: GbpSection | null }>` — `readClientSources` without Ads and LSA.
- Pure mappers in `dashboard-data.ts`: `toSearch(gsc: GscSection | null, priorCovered: boolean): ReportAnalytics["search"]`, `toChannels(ga: GaSection | null): ReportAnalytics["channels"]`, `toProfile(gbp: GbpSection | null): ReportAnalytics["profile"]`, `toHistory(gscDaily, gbpDaily, lastMonth: string): ReportAnalytics["history"]`, `channelName(gaChannel: string): ChannelName`.

- [ ] **Step 1: Write the failing tests** (`dashboard-data.test.ts`, plain fixtures):
```ts
expect(channelName("Organic Search")).toBe("Google search");
expect(channelName("Direct")).toBe("Typed it in");
expect(channelName("Organic Maps")).toBe("Google Maps");
expect(channelName("Paid Search")).toBe("Ads");
expect(channelName("Organic Social")).toBe("Social media");
expect(channelName("Email")).toBe("Email");
expect(channelName("Referral")).toBe("Other websites");
expect(channelName("Unassigned")).toBe("Other websites");
// merged, sorted, shares rounded to whole percent and zero rows dropped
expect(toChannels(ga([["Organic Search", 280], ["Referral", 40], ["Unassigned", 20], ["Direct", 160], ["Paid Social", 0]]))).toEqual([
  { name: "Google search", sessions: 280, share: 56 }, { name: "Typed it in", sessions: 160, share: 32 }, { name: "Other websites", sessions: 60, share: 12 } ]);
expect(toChannels(null)).toBeNull();
expect(toChannels(ga([]))).toBeNull();
// search: prior summary only when the earlier period is covered
expect(toSearch(gsc({ clicks: 142, impressions: 9840, position: 18.4 }, { clicks: 103, impressions: 8790, position: 21.5 }), true)!.clicks).toEqual({ value: 142, prev: 103 });
expect(toSearch(gsc({ clicks: 142, impressions: 9840, position: 18.4 }, { clicks: 103, impressions: 8790, position: 21.5 }), false)!.clicks).toEqual({ value: 142, prev: null });
expect(toSearch(gsc({ clicks: 0, impressions: 0, position: 0 }), true)).toBeNull();
// daily: prev aligned by index from dailyPriorClicks, null past its end
// profile: views split two ways from summary.current; null when gbp null or !hasData
expect(toProfile(gbp({ viewsSearch: 1660, viewsMaps: 650, viewsMobile: 1590, viewsDesktop: 720, directions: 61, calls: 22, websiteClicks: 13 }))).toEqual({ directions: 61, calls: 22, website: 13, views: { search: 1660, maps: 650, phone: 1590, computer: 720 } });
// history: last 6 calendar months ending lastMonth, clicks from gsc daily; months before the first stored day are dropped; null with < 2 months
expect(toHistory(days("2026-07-01", "2026-11-30", 3), [], "2026-11")).toEqual({ metric: "clicks", months: [
  { month: "2026-07", n: 93 }, { month: "2026-08", n: 93 }, { month: "2026-09", n: 90 }, { month: "2026-10", n: 93 }, { month: "2026-11", n: 90 } ] });
expect(toHistory([], gbpDays("2026-09-01", "2026-11-30", 2), "2026-11")!.metric).toBe("actions");
```
(`ga`, `gsc`, `gbp`, `days`, `gbpDays` are small fixture builders in the test file.) The history for the live view includes the current month so far as its last bar: `toHistory(..., lastMonth = current month)`.
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement** the mappers and `readDashboardSources`. Wire them:
  - `readMonth` reads `readDashboardSources(q, readable, win)` instead of `readSearchAndProfile(q, readable, win)` (keep its `gsc`/`gbp` outputs for the existing hero and top searches) and also returns `ga`; `monthlyReport` sets `analytics` from the mappers with `priorCovered = gscCell.prev !== null`. History uses the existing 13-month history read: extend it to include GBP when `links.gbp` (`readSearchAndProfile` already returns `gbp.daily`).
  - `getLiveClientReport` reads `readDashboardSources` in the "live tiles" section instead of `readSearchAndProfile`, `priorCovered = coverage.gsc === true`; history from the "before and after" read (extended to `historyWindow(shiftMonth(month, -MAX_LOOKBACK_MONTHS), month)` so the current month is the last bar; `beforeAfter` keeps using `lastFull`).
  - The live fallback returns the monthly report's `analytics`.
- [ ] **Step 4: Tests (this file + `src/lib/reports/__tests__`), tsc, eslint pass.**
- [ ] **Step 5: Commit** `feat(client-report): dashboard analytics data`

---

### Task 4: Headline numbers, verdicts and goals on the report

**Files:**
- Create: `src/lib/reports/verdict.ts`
- Modify: `src/lib/reports/report-core.ts`, `src/lib/reports/live-report.ts`, `src/components/client-report/format.ts`
- Test: `src/lib/reports/__tests__/verdict.test.ts`, `src/components/client-report/__tests__/format.test.ts` (create or extend)

**Interfaces:**
- Consumes: `Fig`, `ReportAnalytics` (Task 3); `getGoals`, `roadmapProgress` (Task 1).
- Produces (types in `report-core.ts`):
```ts
export type HeadlineKey = "calls" | "leads" | "gscClicks" | "sessions" | "gbpActions";
export type Headline = { key: HeadlineKey; label: string; value: number; prev: number | null };
export type ReportGoals = { goal: string | null; strategy: string | null; roadmap: { d90: string | null; m3to6: string | null; m7to9: string | null; m12: string | null }; progress: RoadmapProgress };
// ClientReport gains:
headline: Headline[];          // at most 4, never a null value
verdict: string;
analyticsVerdict: string;
goals: ReportGoals | null;     // null when goal, strategy and all roadmap fields are empty
```
- `buildHeadline(report: Pick<ClientReport, "live" | "kpis" | "hero">): Headline[]`
- `buildVerdict(input: { live: boolean; month: string; headline: Headline[] }): string`
- `buildAnalyticsVerdict(input: { headline: Headline[] }): string`
- `changeText(value: number, prev: number | null, kind: "count" | "percent" | "position"): { text: string; good: boolean | null }` in `format.ts`

- [ ] **Step 1: Write the failing tests** with these exact strings:
```ts
const h = (key, value, prev) => ({ key, label: "", value, prev });
// live
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("calls", 31, 25), h("gscClicks", 142, 103)] })).toBe("More people found you on Google this month, and 6 more of them called.");
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("calls", 31, 30)] })).toBe("1 more person called you this month.");
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("calls", 31, 25)] })).toBe("6 more people called you this month.");
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("calls", 20, 25), h("leads", 18, 14)] })).toBe("You got 4 more leads this month.");
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("leads", 9, 8)] })).toBe("You got 1 more lead this month.");
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("gscClicks", 142, 103)] })).toBe("More people found you on Google this month.");
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("gbpActions", 96, 86)] })).toBe("More people took action on your Google profile this month.");
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("sessions", 610, 640)] })).toBe("Here's how December is going.");
// finished month (and the live fallback, which is last month)
expect(buildVerdict({ live: false, month: "2026-11", headline: [h("calls", 31, 25), h("gscClicks", 142, 103)] })).toBe("More people found you on Google in November, and 6 more of them called.");
expect(buildVerdict({ live: false, month: "2026-11", headline: [] })).toBe("Here's how November went.");
expect(buildVerdict({ live: true, month: "2026-12", headline: [h("calls", 31, null)] })).toBe("Here's how December is going.");
// analytics
expect(buildAnalyticsVerdict({ headline: [h("gscClicks", 142, 103)] })).toBe("Google is sending you more customers.");
expect(buildAnalyticsVerdict({ headline: [h("sessions", 640, 610)] })).toBe("More people visited your website.");
expect(buildAnalyticsVerdict({ headline: [] })).toBe("Here's where your customers came from.");
// changeText
expect(changeText(31, 25, "count")).toEqual({ text: "6 more", good: true });
expect(changeText(20, 25, "count")).toEqual({ text: "5 fewer", good: false });
expect(changeText(142, 103, "percent")).toEqual({ text: "Up 38%", good: true });
expect(changeText(610, 640, "percent")).toEqual({ text: "Down 5%", good: false });
expect(changeText(100, 100, "percent")).toEqual({ text: "No change", good: null });
expect(changeText(18.4, 21.5, "position")).toEqual({ text: "Up 3.1 places", good: true });
expect(changeText(5, null, "count")).toEqual({ text: "", good: null });
// headline
expect(buildHeadline({ live: { tiles: [tile("calls", 31, 25), tile("leads", null, null), tile("gscClicks", 142, 103), tile("sessions", 610, 640), tile("gbpActions", 96, 86), tile("spend", 900, 800)] } as never, kpis: [], hero: {} as never }).map((x) => x.key)).toEqual(["calls", "gscClicks", "sessions", "gbpActions"]);
```
Headline order: calls, leads, gscClicks, sessions, gbpActions; skip null values; at most 4. Labels: "Calls", "Leads", "Clicks from Google", "Website visits", "Profile actions". Monthly reports take calls from `hero.calls` and the rest from `kpis`. "Up" in the verdict means `prev !== null && value > prev`. A 1-count difference uses the singular ("1 more person", "1 more lead", "and 1 more of them called"). Month names in English (`December`).
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement** and set the new fields in `monthlyReport` and `getLiveClientReport` (fallback: `live: false` with the fallback month). Goals: read `getGoals` in a `section("goals", …)` alongside the existing parts; `progress = roadmapProgress(goals.startedOn ?? clientCreatedOn, today)` where `clientCreatedOn` comes from `loadReportContext` (add `createdOn: string` to `ReportContext`, read `createdAt` in its existing query) and `today` is `now` as `YYYY-MM-DD` (UTC).
- [ ] **Step 4: Tests (these + `src/lib/reports/__tests__`), tsc, eslint pass.**
- [ ] **Step 5: Commit** `feat(client-report): headline numbers, verdicts and goals`

---

### Task 5: Dashboard shell: header, tabs, thumb bar, theme, print

**Files:**
- Modify: `src/components/client-report/ClientReportView.tsx`, `src/components/client-report/ReportHeader.tsx`, `src/app/globals.css` (`.client-report` block)
- Create: `src/components/client-report/ReportTabs.tsx`, `src/components/client-report/ReportThemeToggle.tsx`, `src/components/client-report/PrintOnLoad.tsx`, `src/components/client-report/views.ts`
- Modify: `src/app/r/[token]/page.tsx`, `src/app/(client)/my-report/page.tsx`
- Test: `src/components/client-report/__tests__/views.test.ts`

**Interfaces:**
- Produces:
  - `type ReportView = "overview" | "analytics" | "work" | "all"`; `pickView(v: unknown): ReportView` (anything else → `"overview"`).
  - `type LinkFor = (p: { month?: string; view?: ReportView }) => string` — pages build it so both params survive (`/r/`: `?month=&view=`; `/my-report`: keeps `client=`). Overview and `month=now` are omitted from the URL.
  - `ClientReportView` props become `{ report: ClientReport; view: ReportView; linkFor: LinkFor; footer?: ReactNode; print?: boolean }` (`monthHref` is replaced by `linkFor`).
- Overview/Analytics/Work view components come in Tasks 6–8; this task renders placeholders `OverviewView`, `AnalyticsView`, `WorkView` that Tasks 6–8 fill (create the three files with the current sections moved in, so nothing is lost meanwhile: Overview = today's live/fallback content, Analytics = `Sections`, Work = `WorkDone` + `ComingUp` + `UpdateNotes`).

- [ ] **Step 1: Write the failing test**:
```ts
expect(pickView("analytics")).toBe("analytics");
expect(pickView("work")).toBe("work");
expect(pickView("all")).toBe("all");
expect(pickView("<script>")).toBe("overview");
expect(pickView(["work"])).toBe("overview");
expect(pickView(undefined)).toBe("overview");
// linkFor for /r/ (export the builder from views.ts as reportLink(base, p))
expect(reportLink({ month: "2026-11", view: "analytics" })).toBe("?month=2026-11&view=analytics");
expect(reportLink({ month: "now", view: "overview" })).toBe("?");
// tabs markup: three links, aria-current on the active one, hrefs keep the month
```
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement** to the mockup:
  - Header: agency logo (or a rounded square in the accent with the brand's initials), client name, "Your report from {brandName}", month `select` (existing picker logic, now links through `linkFor`), `ReportThemeToggle` (next-themes `useTheme`, 40px icon button, `aria-label="Switch light or dark"`), and a "Save as PDF" link to `linkFor({ month, view: "all" })` + `&print=1` handled by `PrintOnLoad` (calls `window.print()` once after mount).
  - `ReportTabs`: desktop row under the header (Overview, Analytics, Work and goals; active = foreground text + 2px accent underline); below 760px a fixed bottom bar with icons (`Home`, `BarChart3`, `ListChecks` from lucide), 58px tall, `padding-bottom: env(safe-area-inset-bottom)`; tabs are `<Link>`s with `aria-current="page"`; content gets bottom padding so the bar never covers it. Hidden when `view === "all"` and in print.
  - CSS in the `.client-report` block: `font-family: var(--font-geist-sans)`; `.report-serif { font-family: var(--font-serif); font-weight: 400; line-height: 1.06; letter-spacing: -0.01em; text-wrap: balance }`; one entrance (`.report-rise`, 0.5s, off under `prefers-reduced-motion`); `@media print` hides header tools, tabs and the thumb bar, and breaks pages between views.
  - Pages pass `view = pickView(searchParams.view)`, `print = searchParams.print === "1" && view === "all"`, and `linkFor`. `"Prepared by {brandName}"` stays at the bottom of every view.
- [ ] **Step 4: Tests (this + `src/components/client-report/__tests__` + `src/app/r/__tests__`), tsc, eslint pass.**
- [ ] **Step 5: Commit** `feat(client-report): dashboard shell with three views`

---

### Task 6: Overview view

**Files:**
- Modify: `src/components/client-report/OverviewView.tsx` (from Task 5)
- Create: `src/components/client-report/HeadlineStrip.tsx`, `src/components/client-report/GoalProgress.tsx`
- Modify: `src/components/client-report/WorkDone.tsx` (add a `limit` prop and a "See all work" link)
- Test: `src/components/client-report/__tests__/overview.test.ts`

**Interfaces:**
- Consumes: `report.headline`, `report.verdict`, `report.live`, `report.liveFallback`, `report.workDone`, `report.plan`, `report.notes`, `report.goals`, `changeText` (Task 4), `LinkFor` (Task 5).

- [ ] **Step 1: Write the failing render tests** (static markup):
  - The verdict renders in an `h1` with class `report-serif`.
  - Period line: live → `"{currentLabel}, compared with the same days in {prior month name}"`; finished month → `"{Month} {year}, compared with {prior month name}"`; fallback → the existing "starts showing" sentence above.
  - `HeadlineStrip` renders exactly `report.headline.length` stats (0 → not rendered); counts (calls, leads) use `changeText(...,"count")`, the rest `"percent"`; a `good: false` change has class `text-muted-foreground`, `good: true` has the accent class.
  - What improved shows up to 3 (live only); What we did shows at most 4 with the total ("12 things so far" live / "12 things in November") and a "See all work" link to `linkFor({ month, view: "work" })`.
  - `GoalProgress` not rendered when `report.goals` is null or `goals.goal` is null; otherwise the goal in `report-serif`, four phase labels "First 90 days", "Months 3 to 6", "Months 7 to 9", "Month 12 and on", the current one with `"First 90 days: month 2"` style text and a bar `width: {fill*100}%`, earlier phases full; a "See the plan" link to the work view.
  - Coming up (live and fallback only) and the latest note ("A note from your team", body, "{author or brand}, {date}") when present.
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement** to the mockup's Overview: one left edge, `max-w-[980px]`; the number strip as one `bg-card` box divided by `border-border` (4 → 2×2 grid below 760px); What improved and What we did as two columns (stacked below 760px); goal box on `bg-card`; open sections separated by `border-t border-border`.
- [ ] **Step 4: Tests, tsc, eslint pass.**
- [ ] **Step 5: Commit** `feat(client-report): overview view`

---

### Task 7: Analytics view

**Files:**
- Modify: `src/components/client-report/AnalyticsView.tsx` (from Task 5)
- Create: `src/components/client-report/SearchChart.tsx`, `src/components/client-report/HistoryBars.tsx`, `src/components/client-report/ShareBars.tsx`
- Test: `src/components/client-report/__tests__/analytics-view.test.ts`

**Interfaces:**
- Consumes: `report.analytics` (Task 3), `report.analyticsVerdict`, `report.topSearches`, `report.rankings`, `report.mapGrid`, `report.aiVisibility`, `changeText` (Task 4).

- [ ] **Step 1: Write the failing render tests**:
  - Analytics verdict in `h1.report-serif`.
  - Search block only when `analytics.search`: figures "Clicks", "Times you showed up", "Average position" (position uses `changeText(..., "position")`, lower is better), `SearchChart` renders an `svg` with `role="img"` and an `aria-label`, one solid path and one dashed path (`stroke-dasharray`) only when any `prev` is non-null; legend "This month" / "Same days last month" (finished month: "{Month}" / "{prior Month}").
  - `HistoryBars` only with `analytics.history`: title "Clicks from Google, last 6 months" or "Google profile actions, last 6 months"; one bar per month, the last one highlighted (accent), labels as short month names.
  - "Searches you show up for" table from `topSearches` (top 5) with Position and Change ("Up 5", "Down 1", "Same"; null change → empty cell).
  - "How people reach your website" only with `analytics.channels` (sub "{sum} visits"), bars width = share of the largest.
  - "Your Google profile" only with `analytics.profile`: figures Directions, Calls, Website clicks; then two bar groups "Where people saw you" (Google search, Google Maps) and "On what" (Phone, Computer).
  - `RankingsCard`, `MapGridCard`, `AiVisibilityCard` render after, unchanged, when present.
  - A report whose `analytics` parts are all null and no top searches → "Your numbers will show here once your accounts are linked." in a muted line (no zeros).
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement.** `SearchChart` is a server component: an `svg` with `viewBox="0 0 600 240"`, `preserveAspectRatio="none"`, paths with `vector-effect="non-scaling-stroke"`, an accent area fill at low opacity under the current line, three horizontal grid lines (0, mid, max) with labels in HTML beside the chart (not inside the scaled svg), day labels below in HTML (first, middle, last). Bars are HTML rows with `%` widths.
- [ ] **Step 4: Tests, tsc, eslint pass.**
- [ ] **Step 5: Commit** `feat(client-report): analytics view`

---

### Task 8: Work and goals view, print-all, brand test and docs

**Files:**
- Modify: `src/components/client-report/WorkView.tsx` (from Task 5), `src/components/client-report/WorkDone.tsx`
- Create: `src/components/client-report/Roadmap.tsx`
- Modify: `src/app/r/__tests__/no-platform-brand.test.ts`, `.claude/rules/agency-workspace.md`, `.claude/rules/database.md`
- Test: `src/components/client-report/__tests__/work-view.test.ts`

**Interfaces:**
- Consumes: `report.goals` (Task 4), `report.workDone`, `report.plan`, `report.notes`, `report.month`, `ReportView` (Task 5).

- [ ] **Step 1: Write the failing tests**:
  - With goals: `h1.report-serif` = the goal; "The plan" with "Started {Month d, yyyy}" (from `progress` start date); `Roadmap` as an `ol` of 4 steps with the labels above, step texts from `roadmap` (a step with null text still shows its label), earlier steps marked done, the current one with "You're here: month 2 of 3" (phase 0) or "You're here: month 5" (later phases); "How we'll get there" with the strategy when set.
  - Without goals: no `h1` goal, no plan section; the period line becomes the heading ("Work done in November" / "Work done so far this month").
  - Work done grouped by week, newest first: week headings "This week" for the current ISO week of a live report, otherwise "{Mon d} to {Mon d}"; every item (no 4-item cap); `more > 0` → "And {more} more" line.
  - Coming up (live and fallback) and every note for the month.
  - `view="all"` renders Overview, Analytics and Work in that order with print page breaks between them (in `ClientReportView`).
  - Brand test: render each of the three views with a full fixture (goals, analytics, work, notes) and assert none of the banned strings appear (extend the existing test's list and fixture).
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement** to the mockup's Work and goals view (two columns ≥ 760px: plan left, work right; stacked below). Update `.claude/rules/agency-workspace.md` (Client report section: three views, `?view=`, goals card and `ClientGoals`, verdict rules pointer to `verdict.ts`) and `.claude/rules/database.md` (`ClientGoals`).
- [ ] **Step 4: Run every client-report and reports test, tsc, eslint.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(client-report): work and goals view and print`
