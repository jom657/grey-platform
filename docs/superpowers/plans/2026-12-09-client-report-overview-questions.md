# Client report Overview questions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The client report's Overview answers "more customers?", "worth it?", "found on Google?" and "what did you do / what's next?" for live, built and published months, replacing the four headline boxes.

**Architecture:** One shared builder, `readReportQuestions` in `src/lib/reports/questions.ts`, reads stored data on the agency's tenant login and `tenantDb`, and fills a new optional `ClientReport.questions`. The live report, the built month and the publish snapshot all call it; published content freezes it in an optional `questions` field. `OverviewView` renders three new sections in place of `HeadlineStrip`.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Prisma 7 (`tenantDb`), Postgres `analytics_api` views, zod, Jest.

**Spec:** `docs/superpowers/specs/2026-12-09-client-report-overview-questions-design.md`

## Global Constraints

- Every read: `tenantDb(agencyId)` and `storeAccessFor([store], { team: false })`; agency id from the link row or the signed-in client.
- No HighLevel data at all: no forms, HighLevel calls or deals; read through `liveReadable(store)` / `withoutHighLevel(store)`.
- Never a 0 for a source that isn't linked, has no stored rows in the window, or is stale: the part is null and not rendered.
- Names: first name + last initial ("Sam W."), "New customer" when empty, capped at 40 chars; never phone or email in the payload or the page.
- Calls = Business Profile calls, label "Calls from your Google profile". Leads = Local Services leads + Google Ads conversions + Facebook leads (`readChannelTotals` results).
- Cost per lead per channel = that channel's spend / its results, only when both > 0. Ad spend itself never shown.
- `prev` = equal-length window just before; `lastYear` = same window a year earlier, only when covered (`readCoverage`).
- Each part fails on its own through `section(...)`.
- Report tokens only, light and dark, works at 375px, prints (PDF `view=all`). Nothing names the platform, Magnet or MagnetOS.
- Commits: lowercase prefix, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, stage specific files.
- Jest inside the worktree: `npx jest --testPathIgnorePatterns '\\node_modules\\' '[.]integration[.]test[.]ts$' --testPathPatterns <pattern>`.

## Review Focus

- A client with only Local Services (no Ads, no Facebook): the breakdown lists one channel and cost per lead one entry; nothing reads "$0" or "0 leads". Test in Task 2.
- Leads where every channel has results but no spend (organic Google Ads conversions after a paused budget): no cost-per-lead entry for that channel. Test in Task 2.
- An older published report without `questions` still renders its Overview (no crash, no empty section headings). Test in Task 3.
- A published report where the agency unticked Leads: the leads line and breakdown are gone, calls still show. Test in Task 3.
- An LSA consumer name of one word, extra spaces, or emoji ("  sam ", "Ana", "🔧 Joe Smith"): shortened sensibly ("Sam", "Ana", "Joe S."), first letter upper-cased. Test in Task 1.

---

### Task 1: Store reader for Local Services lead names and the name shortener

The spec says to change `readRecentLeads`; a separate reader is used instead so the project Analytics tab, which relies on `readRecentLeads` nulling LSA names, is unchanged.

**Files:**
- Modify: `src/lib/analytics-store/read.ts` (append after `readLsaAwaitingReply`)
- Create: `src/lib/reports/questions.ts` (only `shortName` in this task)
- Test: `src/lib/reports/__tests__/questions.test.ts`

**Interfaces:**
- Produces: `readLsaLeadNames(q: Queryable, client: StoreClient, win: WindowRange, limit?: number): Promise<{ name: string | null; at: string }[]>` (newest first, default limit 8, `at` = `created_at` ISO). `shortName(raw: string | null): string` in `questions.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
import { shortName } from "@/lib/reports/questions";
it("shortens names to first name and last initial", () => {
  expect(shortName("Sam Whitfield")).toBe("Sam W.");
  expect(shortName("  sam  whitfield ")).toBe("Sam W.");
  expect(shortName("Ana")).toBe("Ana");
  expect(shortName("🔧 Joe Smith")).toBe("Joe S.");
  expect(shortName("Mary Ann van der Berg")).toBe("Mary B.");
  expect(shortName(null)).toBe("New customer");
  expect(shortName("   ")).toBe("New customer");
  expect(shortName("A".repeat(60)).length).toBeLessThanOrEqual(40);
});
```

- [ ] **Step 2: Run it, expect FAIL** (module not found).
- [ ] **Step 3: Implement `shortName`** (strip characters that aren't letters, apostrophes or hyphens from each word, drop empty words, first word capitalised + initial of the last word, cap 40) and `readLsaLeadNames` (`SELECT consumer_name, created_at FROM analytics_api.lsa_lead WHERE ${SCOPE_WHERE} AND day >= $3::date AND day < $4::date ORDER BY created_at DESC LIMIT $5`, scope `lsaScope([client])`, `[]` when empty). Select only `consumer_name` and `created_at`: never phone or email.
- [ ] **Step 4: Run the tests, expect PASS.** Also check the SQL once against platform_dev with a throwaway `.cjs` script (`require("@next/env").loadEnvConfig(cwd)`, `pg` Client on `ANALYTICS_READER_URL`), then delete the script.
- [ ] **Step 5: Commit** `feat(reports): read local services lead names for the client report`.

### Task 2: `readReportQuestions`, the shared builder

**Files:**
- Modify: `src/lib/reports/questions.ts`, `src/lib/reports/report-core.ts` (add `questions?: ReportQuestions` to `ClientReport`), `src/lib/project-analytics/activity.ts` (`clientReviews` gains `until?: Date`: `reviewCreateTime: { lt: until }` in the where; extend the `ActivityDb.gbpReviewRecord.findMany` where type)
- Test: `src/lib/reports/__tests__/questions.test.ts`

**Interfaces:**
- Consumes: `shortName`, `readLsaLeadNames` (Task 1); `readChannelTotals`, `readKpis`, `readDashboardSources`, `readCoverage`, `readLoadedThrough`, `readWeeklyQueryPositions` (`read.ts`); `buildRankings` (`sections.ts`); `clientReviews` (`activity.ts`); `ReportContext`, `section` (`report-core.ts`).
- Produces:

```ts
export type Channel = "lsa" | "google-ads" | "facebook-ads";
export type Compared = { value: number; prev: number | null; lastYear: number | null };
export type ReportQuestions = {
  customers: { leads: Compared | null; byChannel: { channel: Channel; n: number }[]; calls: Compared | null; latest: { name: string; at: string }[] } | null;
  value: { byChannel: { channel: Channel; costPerLead: number; prev: number | null }[] } | null;
  found: {
    pageOne: { value: number; prev: number } | null;
    rating: { average: number; total: number; newInPeriod: number } | null;
    traffic: { searchClicks: { value: number; prev: number | null } | null; visits: { value: number; prev: number | null } | null } | null;
  } | null;
};
export type QuestionInputs = { /* raw reads below */ };
export function buildQuestions(input: QuestionInputs): ReportQuestions | null;          // pure
export async function readReportQuestions(ctx: ReportContext, win: WindowRange): Promise<ReportQuestions | null>;
export function applyShown(q: ReportQuestions | null | undefined, shown: Set<HeadlineKey>): ReportQuestions | null;
```

`QuestionInputs`: `channels: ChannelTotals[]`, `channelsLastYear: ChannelTotals[] | null`, `gbpCalls: { current: number; prior: number; lastYear: number | null } | null`, `clicks` / `visits`: `{ current: number; prior: number } | null`, `covered: Partial<Record<CoverageKind, boolean>>`, `coveredLastYear: Partial<Record<CoverageKind, boolean>>`, `rows: Partial<Record<CoverageKind, boolean>>` (true = stored and up to date for this window), `names: { name: string | null; at: string }[]`, `rankings: Rankings | null`, `reviews: ClientReviews | null`.

- [ ] **Step 1: Write failing tests for `buildQuestions`**
  - LSA 6 / Ads 9 / Facebook 4 results → `leads.value` 19, `byChannel` in that order; LSA spend 228 → `costPerLead` 38.
  - Only LSA linked → one channel in both lists; no Ads/Facebook entries.
  - Ads results 9, spend 0 → Ads in `byChannel` leads, absent from `value.byChannel`.
  - Prior window not covered (`covered.lsa` false) → `leads.prev` null; prior-year not covered → `lastYear` null.
  - `rows.lsa` false (stale or nothing stored) → LSA left out entirely; no channel left → `customers.leads` null.
  - GBP calls 11/9 → `calls` `{ value: 11, prev: 9, lastYear: null }`; no GBP → `calls` null.
  - `names` passed through `shortName`, at most 8.
  - `rankings` top10 18, before.top10 14 → `pageOne` `{ value: 18, prev: 14 }`.
  - Nothing at all → `null`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement `buildQuestions`** (pure, per the tests) **and `readReportQuestions`**: inside one `withStore(storeAccessFor([store], { team: false }), ...)` on `liveReadable(store)` read, in parallel, `readLoadedThrough`, `readChannelTotals(win)`, `readChannelTotals(lastYearWin)`, `readKpis(win)` (clicks, sessions), `readDashboardSources(win)` for GBP calls (as `snapshot.ts` `readNumbers`), `readCoverage(win)`, `readCoverage(lastYearWin)`, `readLsaLeadNames(win)`, and when GSC is linked `readWeeklyQueryPositions(win)` → `buildRankings(tracked, rows, Math.floor(win.days / 7))`; separately `clientReviews(tenantDb(ctx.agencyId), ctx.clientAccountId, { start, end }, end)` where `end` is `win.currentEnd`. `lastYearWin` = every date of `win` shifted back 365 days (add `shiftYear(win)` next to `periodWindow` if no helper exists). `rows[kind]` = a `readLoadedThrough` entry with `through >= win.currentStart`. Each read wrapped so one failure nulls only its part. `ctx.store` null → `null`.
- [ ] **Step 4: Write failing tests for `applyShown`**: unticked `leads` → `customers.leads` null and `byChannel` []; unticked `calls` → `calls` null; unticked `gscClicks` / `sessions` → that traffic part null; all customers parts gone → `customers` null; `undefined` input → `null`.
- [ ] **Step 5: Implement `applyShown`; run all questions tests, expect PASS.**
- [ ] **Step 6: Commit** `feat(reports): build the client report's four questions from stored data`.

### Task 3: Fill it on all three report paths and freeze it at publish

**Files:**
- Modify: `src/lib/reports/live-report.ts` (`getLiveClientReport`: `questions: await section("questions", () => readReportQuestions(ctx, win))`), `src/lib/reports/report-core.ts` (`monthlyReport`: same with `monthWindow(selected)`), `src/lib/reports/monthly/snapshot.ts` (`buildSnapshot` returns `questions` read with `periodWindow(start, end)`), `src/lib/reports/monthly/draft.ts` and `src/actions/agency-workspace.ts:321` (pass `snap.questions` into the stored content wherever `headline` is), `src/lib/reports/monthly/content.ts` (`ReportContentV1.questions?: ReportQuestions`; zod `questionsSchema.optional()` with names `.max(40)`, `latest` `.max(8)`, numbers `z.number()`), `src/lib/reports/monthly/to-report.ts` (`questions: applyShown(content.questions, new Set(content.headline.filter((h) => h.shown).map((h) => h.key)))`)
- Test: `src/lib/reports/monthly/__tests__/` (existing content and to-report tests), `src/lib/reports/__tests__/client-report.test.ts`

**Interfaces:**
- Consumes: `readReportQuestions`, `applyShown`, `ReportQuestions` (Task 2).
- Produces: `ClientReport.questions` set on live, built and published reports (undefined/null when nothing).

- [ ] **Step 1: Write failing tests**
  - `contentSchema` accepts content without `questions` (older reports) and with it; rejects a `latest` name over 40 chars and more than 8 rows.
  - `publishedToReport` copies `questions`, and with `leads` unticked in `headline` the result has `customers.leads` null.
  - `publishedToReport` with content lacking `questions` → `report.questions` null.
  - `loadClientLinkReport` for agency B's client never calls the store or `tenantDb` with agency A's id (extend the existing two-agency test in `client-report.test.ts` to assert the `readReportQuestions` mock receives B's context).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the wiring listed under Files.** Re-snapshot ("Refresh numbers") refreshes `questions` with the headline.
- [ ] **Step 4: Run the reports suites, expect PASS:** `--testPathPatterns 'reports|client-report|agency-workspace'`.
- [ ] **Step 5: Commit** `feat(reports): live, monthly and published reports carry the four questions`.

### Task 4: The Overview sections

**Files:**
- Create: `src/components/client-report/OverviewQuestions.tsx` (`CustomersSection`, `ValueSection`, `FoundSection`)
- Modify: `src/components/client-report/OverviewView.tsx` (remove both `HeadlineStrip` uses; render the three sections after the verdict/summary, before What improved / What we did), `src/components/client-report/ClientReportView.tsx` (on screen, pass the `MapGridSummary` into `FoundSection` instead of rendering it after `OverviewView`; the PDF keeps `MapGridCard` where it is)
- Test: `src/components/client-report/__tests__/overview-questions.test.ts`

**Interfaces:**
- Consumes: `ReportQuestions`, `Channel` (Task 2).
- Produces: `CustomersSection({ q }: { q: NonNullable<ReportQuestions["customers"]> })`, `ValueSection({ q }: { q: NonNullable<ReportQuestions["value"]> })`, `FoundSection({ q, map }: { q: ReportQuestions["found"]; map?: React.ReactNode })`.

Copy (exact): section titles "Your customers", "Worth it", "Found on Google"; "{n} leads", "{n} calls from your Google profile", channel labels "Local Services", "Google Ads", "Facebook"; "Same month last year: {n}"; "Cost per lead"; "{n} searches on page 1"; "{avg} · {total} reviews" with "+{n} this month" when > 0; "{n} clicks from Google · {n} website visits". Change shown as "+9" / "−2" (true minus) with "vs {previous month}" on live and built months and "vs the period before" on published ones. Latest list: "{name} · {Mon D, h:mm am}" from `at`.

- [ ] **Step 1: Write failing render tests** (`renderToStaticMarkup`):
  - full `customers` → contains "19 leads", "Local Services 6", "Sam W.", "Same month last year: 14"; `lastYear` null → no "Same month last year".
  - `value.byChannel` LSA 38 prev 45 → contains "$38"; empty list → section not rendered.
  - `found` with rating 4.82 → "4.8"; `traffic.visits` null → only the clicks part.
  - `OverviewView` with `questions` null → no "Your customers" heading and no `HeadlineStrip` markup; existing What improved / What we did still render.
  - no phone/email-like text: render a report whose names came through `shortName` and assert no "@" and no 7+ digit run.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the components** with report tokens (`text-foreground`, `text-muted-foreground`, `border-border`, `--report-accent`), the `SECTION` divider style `OverviewView` uses, stacked on phones and two columns from 760px where it helps.
- [ ] **Step 4: Run the client-report suites, expect PASS**, including `src/app/r/__tests__/no-platform-brand.test.ts`.
- [ ] **Step 5: Browser check** with the `analytics-motion-dev` launch config (copy the main `.env` in, confirm `platform_dev` and `OUTBOUND_MODE=off`, delete it after): a temporary page feeding `OverviewView` sample `questions`, light and dark, 375px with no sideways scroll, and `?view=all&print=1` print preview. Delete the temporary page.
- [ ] **Step 6: Commit** `feat(client-report): overview answers customers, value and visibility`.

### Task 5: Rules doc and final checks

**Files:**
- Modify: `.claude/rules/agency-workspace.md` (Three views → Overview: the four headline boxes are replaced by Your customers / Worth it / Found on Google, sources and rules as in the spec; "Spend and cost per lead are no longer on the client page" → cost per lead per channel is back, spend still isn't)

- [ ] **Step 1: Update the rules text** (keep the file under 40,000 characters).
- [ ] **Step 2: Run** `npx tsc --noEmit` (only `.next` noise allowed), `npx eslint` on every changed file (no new findings), and the suites `--testPathPatterns 'reports|client-report|analytics|agency-workspace|no-platform-brand|no-magnet'`. Expect all green.
- [ ] **Step 3: Commit** `docs(rules): client report overview questions`.
