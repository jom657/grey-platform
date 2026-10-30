# Monthly Highlights Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Highlights section in Project → Analytics: the team-written plan (Goal / Strategy / Roadblocks / Notes), then one report per finished calendar month (numbers as sentences + an AI paragraph per block + shared Google news), which clients see only after the team approves it.

**Architecture:** Month facts are computed from the magnet DB (GA, GSC, keyword movement, GBP) by a pure-ish builder and stored as JSON on a `MonthlyHighlight` row. A sidecar `claude -p` run turns facts into paragraphs; a validator rejects any number not in the facts. The team edits and approves in the project tab; a monthly cron drafts every linked client. Brief and shared Google news are plain Prisma rows.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (main DB), magnet Postgres via `magnetQuery` (read-only), `runSidecarPrompt` (sidecar, Max subscription), node-cron in `src/lib/scheduler.ts`, Jest.

**Spec:** `docs/superpowers/specs/2026-10-30-monthly-highlights-design.md`

## Global Constraints

- Clients only ever receive `APPROVED` months; never `teamNote`, `error`, drafts or unapproved edits. Enforced server-side.
- Every number in an AI paragraph must appear in that month's facts (rounding allowed as listed in Task 4).
- Months are calendar months (`"YYYY-MM"`) compared with the previous calendar month; only finished months are listed.
- Facts are frozen on the row when drafted; approval freezes text + facts. Google news is not frozen.
- Copy: plain words, sentence case, no em/en dashes, US spelling, no `BANNED_WORDS` (`src/lib/blog/constants.ts`).
- Magnet DB is read-only. Migration SQL is written with the Write tool to a new file (never PowerShell Set-Content).
- Organic engaged sessions / engagement rate / events are **not** shown: `ga_source_medium_data` rows are split by `page_title`, so sums overcount (verified 2026-10-31: 2,271 vs 1,894 real organic sessions). Organic sessions come from `ga_sessions_by_channel` where `channel = 'Organic Search'`.
- Engagement time and Local Pack history are out (no data). Local Pack shows today's rank-tracker snapshot only, labeled "today".
- The sidecar `skillName` is only a label (timeouts/logging in `claude-sidecar/src/server.ts`); no skill folder is needed. Use `"monthly-highlights"`.
- Team roles = ADMIN, MANAGER, MEMBER. Google news edits = ADMIN, MANAGER.
- Commits: lowercase prefixes, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, stage files by path, never `.claude/settings.local.json`, never push.

## Review Focus

1. A CLIENT user requesting a READY / FAILED / DRAFTING month by id or month string gets nothing for it (Task 5 test: `getHighlights` as client returns only approved months and 404-equivalent for others).
2. A draft containing a number that isn't in the facts (e.g. "up 40%" when facts say 38) fails validation, retries once, then the row is FAILED, never READY (Task 4 tests).
3. A client with no GA, or no GBP, or no website: the block is omitted from facts, prompt and render; the draft is still produced for the other blocks (Task 3 test with nulls; Task 4 test where `website` is null).
4. Two "Draft" clicks (or cron + click) for the same client-month: one row, one sidecar run at a time; the second request while DRAFTING is a no-op (Task 4 test on `requestHighlightDraft`).
5. A DRAFTING row older than 10 minutes is shown as FAILED "Drafting timed out" and can be drafted again (Task 4 test on `expireStaleDrafts`).

---

### Task 1: Schema + migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261031000000_monthly_highlights/migration.sql`

**Interfaces:**
- Produces: Prisma models `ClientReportBrief`, `MonthlyHighlight`, `IndustryUpdate`, enum `HighlightStatus { DRAFTING READY FAILED APPROVED }`.

- [ ] **Step 1: Add the models**

```prisma
enum HighlightStatus {
  DRAFTING
  READY
  FAILED
  APPROVED
}

model ClientReportBrief {
  id             String   @id @default(cuid())
  magnetClientId Int      @unique
  goal           String?  @db.Text
  strategy       String?  @db.Text
  roadblocks     String?  @db.Text
  notes          String?  @db.Text
  updatedById    String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
}

model MonthlyHighlight {
  id             String          @id @default(cuid())
  magnetClientId Int
  month          String          // "YYYY-MM"
  status         HighlightStatus @default(DRAFTING)
  facts          Json?
  paragraphs     Json?           // AI draft: { website, search, keywords, gbp } (string | null each)
  edited         Json?           // team edits, same shape; wins over paragraphs when set
  error          String?
  teamNote       String?         @db.Text
  draftedAt      DateTime?
  approvedAt     DateTime?
  approvedById   String?
  createdAt      DateTime        @default(now())
  updatedAt      DateTime        @updatedAt

  @@unique([magnetClientId, month])
  @@index([month, status])
}

model IndustryUpdate {
  id          String   @id @default(cuid())
  month       String   @unique // "YYYY-MM"
  body        String   @db.Text
  updatedById String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
}
```

- [ ] **Step 2: Write the migration** with the Write tool (new file, no BOM): `CREATE TYPE "HighlightStatus" AS ENUM (...)`, the three `CREATE TABLE`s, the unique indexes on `ClientReportBrief.magnetClientId`, `MonthlyHighlight(magnetClientId, month)`, `IndustryUpdate.month`, and the `(month, status)` index. Match the SQL style of `prisma/migrations/20261029000000_blog_local_posts/migration.sql`.

- [ ] **Step 3: Apply and generate**

Run: `npx prisma migrate deploy; npx prisma generate; npx tsc --noEmit`
Expected: migration applied, no type errors. (Shared dev/prod DB: deploy only this additive migration; do not run `migrate dev`.)

- [ ] **Step 4: Commit** `feat(highlights): schema for client brief, monthly highlights, industry updates`

---

### Task 2: Month windows + keyword position sums

**Files:**
- Create: `src/lib/highlights/month.ts`
- Modify: `src/lib/magnet/detailed-types.ts` (`KeywordMovement.counts`), `src/lib/magnet/detailed-queries.ts` (movement bucketing ~line 1677)
- Test: `src/lib/highlights/__tests__/month.test.ts`

**Interfaces:**
- Produces:
  - `monthWindow(month: string): WindowRange` — current = [1st of month, 1st of next), prior = [1st of previous month, 1st of month), `days` = days in month.
  - `finishedMonths(now: Date, count: number): string[]` — newest first, excludes the current month.
  - `previousMonth(month: string): string`, `monthLabel(month: string): string` ("September 2026").
  - `KeywordMovement.counts` gains `positionsGained: number` and `positionsLost: number` (sum of `priPos − curPos` over all improved, and of `curPos − priPos` over all declined, rounded to integers).

- [ ] **Step 1: Write the failing tests**

```ts
expect(monthWindow("2026-09")).toEqual({
  currentStart: "2026-09-01", currentEnd: "2026-10-01",
  priorStart: "2026-08-01", priorEnd: "2026-09-01", days: 30,
});
expect(monthWindow("2026-03").priorStart).toBe("2026-02-01");
expect(monthWindow("2027-01").priorStart).toBe("2026-12-01");
expect(finishedMonths(new Date("2026-10-31T12:00:00Z"), 3)).toEqual(["2026-09", "2026-08", "2026-07"]);
expect(previousMonth("2026-01")).toBe("2025-12");
expect(monthLabel("2026-09")).toBe("September 2026");
```

- [ ] **Step 2: Run** `npx jest src/lib/highlights/__tests__/month.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `month.ts` (UTC date math only) and add the two sums to the movement `counts` in `gscSection`, computed over the full `improved` / `declined` arrays before slicing. Update `KeywordMovement` type.
- [ ] **Step 4: Run** the test + `npx tsc --noEmit` — expect PASS / clean.
- [ ] **Step 5: Commit** `feat(highlights): calendar month windows; keyword position sums`

---

### Task 3: Month facts + sentence lines

**Files:**
- Create: `src/lib/highlights/facts.ts`, `src/lib/highlights/lines.ts`
- Test: `src/lib/highlights/__tests__/lines.test.ts`

**Interfaces:**
- Consumes: `monthWindow` (Task 2); `gscSection` from `detailed-queries.ts` — add `export` to it (it is module-private today; `computeSearchAndProfile` also runs `gbpSection`, which is lag-aligned and rolling, so don't use that here). GBP facts are computed in this task per calendar month; `gbpLocationIdsOf`, `gbpLatestDates`, `gbpGlobalLatestDate`, `findStaleLocations`, `gbpTotalsByLocation` from `gbp-queries.ts`; `readSnapshot<RankTrackerData>(magnetClientId, "rank-tracker")` from `src/lib/analytics-snapshots.ts`.
- Produces:

```ts
type Pair = { current: number; prior: number };
export type MonthFacts = {
  month: string; businessName: string;
  website: { organicSessions: Pair; allSessions: Pair; users: Pair; newUsers: Pair; returningUsers: Pair; organicShare: number | null } | null;
  search: { clicks: Pair; impressions: Pair; ctr: { current: number | null; prior: number | null }; position: { current: number | null; prior: number | null } } | null;
  keywords: { improved: number; declined: number; started: number; stopped: number; positionsGained: number; positionsLost: number; localPackToday: { inPack: number; tracked: number } | null } | null;
  gbp: { calls: Pair; directions: Pair; websiteClicks: Pair; views: Pair; dataThrough: string | null } | null;
};
export async function buildMonthFacts(client: MagnetClient, month: string): Promise<MonthFacts>;
// lines.ts (pure)
export type Block = "website" | "search" | "keywords" | "gbp";
export function factsToLines(f: MonthFacts): Record<Block, string[]>;
export function pctChange(current: number, prior: number): number | null; // one decimal, null when prior 0
```

Rules for `buildMonthFacts`: `website` null when the client has no `ga_id` or no GA rows in either month; `users` / `newUsers` from `ga_key_metrics` (`total_users`, `new_users`), `returningUsers = max(0, users − newUsers)`; `organicShare` = organic ÷ all sessions (current month) or null. `search` null without `website` or GSC rows. `keywords` from `gsc.keywordMovement` (null when it is null) + Local Pack from the snapshot (`rows.filter(r => r.inLocalPack).length` of `rows.length`; null when no snapshot). `gbp` null without GBP ids or with no non-stale location; totals over the calendar month for non-stale locations; `dataThrough` = newest date among those locations when it is before the month's last day, else null.

Line wording (`factsToLines`), one line per pair, omitted when both values are 0:
- increase: `"Organic search sessions increased by 10.1%, from 148 to 163."`
- decrease: `"Clicks from Google decreased by 5.9%, from 136 to 128."`
- prior 0: `"Calls from the Business Profile: 4 this month, none the month before."`
- flat (|change| < 0.5%): `"Website users held steady at 128."`
- position: `"Average position improved from 42.7 to 38.6, a gain of 4.1 places."` / `"... slipped from 20.1 to 20.2."` (lower = better)
- keywords: `"3 keywords moved up and 1 moved down, a net gain of 24 positions. 8 new keywords started showing and 2 stopped."` (parts with 0 omitted)
- organic share: `"Organic search brought 90.1% of all sessions."`
- local pack: `"Today the business shows in the Local Pack for 2 of 15 tracked keywords."`
- GBP partial month: append `"Business Profile data runs through Sep 27."`
Labels: website = "Organic search sessions", "Website sessions", "Website users", "New users", "Returning users"; search = "Clicks from Google", "Times shown in Google", "Click rate" (percent, one decimal, wording "improved from 0.2% to 0.3%"); gbp = "Calls", "Direction requests", "Website clicks", "Profile views".

- [ ] **Step 1: Write failing tests for `factsToLines` / `pctChange`** covering: increase, decrease, prior 0, flat, both 0 omitted, position up and down, keywords sentence with zero parts omitted, null blocks → `[]`, GBP `dataThrough` line. Example assertion: `expect(factsToLines(f).website[0]).toBe("Organic search sessions increased by 10.1%, from 148 to 163.")`.
- [ ] **Step 2: Run** `npx jest src/lib/highlights/__tests__/lines.test.ts` — FAIL.
- [ ] **Step 3: Implement** `lines.ts`, then `facts.ts`.
- [ ] **Step 4: Run** tests (PASS), `npx tsc --noEmit`, and a temporary read-only script (`scripts/tmp-facts.ts`, deleted after) printing `buildMonthFacts` + `factsToLines` for two live clients for `"2026-09"`. Expected: numbers plausible, null blocks for unlinked sources, run under ~20 s per client.
- [ ] **Step 5: Commit** `feat(highlights): month facts from magnet and sentence lines`

---

### Task 4: AI draft, validation, lifecycle

**Files:**
- Create: `src/lib/highlights/prompt.ts`, `src/lib/highlights/validate.ts`, `src/lib/highlights/draft.ts`
- Test: `src/lib/highlights/__tests__/validate.test.ts`, `src/lib/highlights/__tests__/draft.test.ts`

**Interfaces:**
- Consumes: `buildMonthFacts`, `factsToLines` (Task 3); `runSidecarPrompt` (`src/lib/agents/skills/sidecar.ts`); `BANNED_WORDS` (`src/lib/blog/constants.ts`); `usEnglishHits` (`src/lib/blog/us-english.ts`); `getMagnetClient` (`src/lib/magnet/queries.ts`); `ClientReportBrief` for goal/strategy.
- Produces:

```ts
export type Paragraphs = Record<Block, string | null>;
// prompt.ts
export function buildHighlightPrompt(input: { facts: MonthFacts; lines: Record<Block, string[]>; goal: string | null; strategy: string | null; teamNote: string | null; errors?: string[] }): string;
export function parseParagraphs(out: string): Paragraphs | null; // first {...} JSON object in the text
// validate.ts
export function allowedNumbers(f: MonthFacts): Set<string>;
export function validateParagraphs(p: Paragraphs, f: MonthFacts): string[]; // [] = ok
// draft.ts
export const HIGHLIGHT_SKILL = "monthly-highlights";
export async function requestHighlightDraft(magnetClientId: number, month: string, opts: { note?: string | null }): Promise<{ id: string; started: boolean }>;
export async function runHighlightDraft(id: string): Promise<void>;
export async function expireStaleDrafts(now?: Date): Promise<number>;
```

Prompt: role = agency SEO account manager writing to a local-service business owner; give the facts JSON, the lines, goal/strategy, team note; ask for JSON `{"website": "...", "search": "...", "keywords": "...", "gbp": "..."}` with `null` for a block whose facts are null; 2–3 sentences, ≤ 60 words each, explain what the numbers mean for the business, honest about drops, no hype, only numbers that appear in the facts, no em/en dashes, US spelling. On retry append "Your last answer had these problems:" + errors.

Validation (`validateParagraphs`): for each non-null paragraph: a block whose facts are null must be null; ≤ 60 words; no `—` or `–`; no `BANNED_WORDS` (whole word, case-insensitive); no `usEnglishHits`; every number token (`/\d[\d,]*(\.\d+)?%?/`, commas stripped, `%` stripped) must be in `allowedNumbers(facts)`. `allowedNumbers` holds every fact value and every `pctChange` / position-difference value, each as integer, 1-decimal and 2-decimal strings, plus the month's day/year tokens (e.g. "2026", "30") and small counting words written as digits 1–10.

Lifecycle:
- `requestHighlightDraft`: upsert on `(magnetClientId, month)`. If the row is DRAFTING (and not stale) → return `{ started: false }`. If APPROVED → throw "Unapprove this month before drafting again". Else set `status: DRAFTING, error: null, teamNote: opts.note ?? null, edited: null`, compute nothing yet, and start `runHighlightDraft(id)` without awaiting (`void ...catch(()=>{})`). Return `{ started: true }`.
- `runHighlightDraft`: load row (must be DRAFTING), client, brief; `facts = await buildMonthFacts`; if every block is null → FAILED "No data for this month". Else run sidecar (runId `highlight-${id}-${attempt}`), parse, validate; on errors retry once with the errors; still bad → FAILED "Couldn't draft yet, try again." (append the first error for the team). Success → `updateMany where { id, status: "DRAFTING" }` to READY with `facts`, `paragraphs`, `draftedAt`.
- `expireStaleDrafts`: DRAFTING rows with `updatedAt` older than 10 min → FAILED "Drafting timed out, try again."

- [ ] **Step 1: Failing tests** — `validate.test.ts`: a number not in facts → error mentioning it; "38.0%" accepted when facts give 38; em dash rejected; "leverage" rejected; "optimise" rejected; non-null paragraph for a null block rejected; 61 words rejected; clean paragraph → `[]`. `draft.test.ts` (mock `@/lib/prisma`, `runSidecarPrompt`, `buildMonthFacts`, `getMagnetClient`): second request while DRAFTING returns `{ started: false }` and does not call the sidecar twice; invalid then valid answer → READY after 2 sidecar calls; invalid twice → FAILED; APPROVED row → throws; `expireStaleDrafts` flips an 11-minute-old DRAFTING row.
- [ ] **Step 2: Run** `npx jest src/lib/highlights` — FAIL.
- [ ] **Step 3: Implement** prompt, validate, draft.
- [ ] **Step 4: Run** tests (PASS) + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(highlights): AI draft with number check and draft lifecycle`

---

### Task 5: Access helper + server actions

**Files:**
- Create: `src/lib/project-analytics/access.ts` (move `requireProjectAnalyticsAccess` out of `src/actions/project-analytics-summary.ts`, export it, import it back there; also return `role`)
- Create: `src/actions/highlights.ts`
- Test: `src/actions/__tests__/highlights.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4; `requireProjectAnalyticsAccess(projectId): Promise<{ isClient: boolean; role: string; magnetClientId: number | null; clientAccountId: string | null }>`.
- Produces (all `"use server"`):

```ts
export type HighlightMonth = { month: string; label: string; status: HighlightStatus | "NONE" };
export type HighlightReport = {
  month: string; label: string; status: HighlightStatus; businessName: string;
  lines: Record<Block, string[]>; paragraphs: Paragraphs; // edited ?? paragraphs
  aiParagraphs: Paragraphs | null;  // team only (null for clients)
  error: string | null; teamNote: string | null; // team only
  approvedAt: string | null; industryUpdate: string | null;
};
export type HighlightsView = {
  canEdit: boolean; canEditNews: boolean;
  brief: { goal: string | null; strategy: string | null; roadblocks: string | null; notes: string | null };
  months: HighlightMonth[];       // team: last 12 finished months; client: APPROVED only
  report: HighlightReport | null; // selected month (default newest listed)
};
export async function getHighlights(projectId: string, month?: string): Promise<HighlightsView | { state: "unlinked" }>;
export async function saveReportBrief(projectId: string, brief: HighlightsView["brief"]): Promise<{ ok: true } | { ok: false; error: string }>;
export async function draftHighlights(projectId: string, month: string, note?: string): Promise<{ ok: true; started: boolean } | { ok: false; error: string }>;
export async function saveHighlightEdits(projectId: string, month: string, edited: Paragraphs): Promise<...>;
export async function approveHighlights(projectId: string, month: string): Promise<...>;   // READY only
export async function unapproveHighlights(projectId: string, month: string): Promise<...>; // APPROVED → READY
export async function saveIndustryUpdate(month: string, body: string): Promise<...>;       // ADMIN/MANAGER
```

Rules: every write rejects CLIENT (`isClient` → `{ ok: false, error: "Not allowed" }`); `saveIndustryUpdate` checks role ADMIN/MANAGER; `getHighlights` runs `expireStaleDrafts()` first; for a client, a requested month that isn't APPROVED yields `report: null`; `lines` come from the stored `facts` (never recomputed on read); empty brief fields are returned as null; `saveHighlightEdits` validates with `validateParagraphs` against stored facts and refuses on APPROVED; approval sets `approvedAt`, `approvedById`; `revalidatePath` not needed (client fetches).

- [ ] **Step 1: Failing tests** (mock prisma + access helper + draft module): client sees only approved months and `report: null` for a READY month; client cannot call any write; MEMBER cannot `saveIndustryUpdate`; `approveHighlights` on a non-READY row errors; `saveHighlightEdits` with a made-up number errors.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS) + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(highlights): server actions with client-safe reads`

---

### Task 6: Monthly cron

**Files:**
- Create: `src/lib/highlights/scheduler.ts`
- Modify: `src/lib/scheduler.ts`
- Test: `src/lib/highlights/__tests__/scheduler.test.ts`

**Interfaces:**
- Produces: `draftPreviousMonthForAll(now?: Date): Promise<{ drafted: number; skipped: number; failed: number }>`.

Behavior: month = previous month of `now`; clients = active magnet clients (`client_status IS DISTINCT FROM false`) whose id is some `Project.magnetClientId`; skip when a row exists in READY / APPROVED / DRAFTING; for each remaining client in sequence: `requestHighlightDraft` then await `runHighlightDraft` directly (sequential, not fire-and-forget). Register `cron.schedule("0 18 4 * *", …)` (4th of each month 18:00 UTC = 2 AM PHT on the 5th) with a log line `[scheduler] highlights: N drafted, N skipped, N failed`, errors caught.

- [ ] **Step 1: Failing test**: given 3 clients where one already has APPROVED, two are drafted sequentially and the result is `{ drafted: 2, skipped: 1, failed: 0 }`; month passed is `"2026-09"` for `now = 2026-10-04`.
- [ ] **Step 2–4:** FAIL → implement → PASS + `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(highlights): draft last month for every linked client on the 4th`

---

### Task 7: Highlights UI in the project Analytics tab

**Files:**
- Create: `src/components/project/project-analytics/HighlightsSection.tsx`
- Modify: `src/components/project/project-analytics/ProjectAnalyticsSummaryTab.tsx` (mount below `SearchHighlights`, above `Footnotes`; pass `projectId`, `isClientUser`)

**Interfaces:**
- Consumes: Task 5 actions/types.

Layout (same visual language as the existing cards: shadcn `Card`, `TONE_TEXT` colors, plain copy):
- Section heading "Monthly highlights".
- **Our plan** card: Goal, Strategy, Roadblocks, Notes. Client: show non-empty fields only; hide the card when all empty. Team: each field shows its text or "Add …" and edits inline (textarea + Save / Cancel) via `saveReportBrief`.
- **Month picker**: a select of `months` (label + status chip for the team: Not drafted / Drafting / Ready to review / Approved / Failed).
- **Report** for the selected month: title "{Month YYYY}", opening line "Here's how {Month YYYY} went for {businessName}."; per block (Website, Google search, Keywords, Business Profile) with a non-empty `lines` list: heading, the lines as a list, then the paragraph; then "Google news this month" (industry update text, URLs auto-linked, `target="_blank" rel="noopener noreferrer"`) when present; then the sign-off "If you have questions or want a call, reply to your account manager or send a request from this project."
- **Team controls** on a non-approved month: status line; NONE / FAILED → **Draft highlights** (optional note textarea); READY → paragraph textareas + **Save edits**, **Approve**, **Draft again** (with note); APPROVED → "Approved {date}" + **Unapprove**; DRAFTING → "Drafting… this takes a minute or two" and poll `getHighlights` every 5 s until not DRAFTING. Show `error` on FAILED. ADMIN/MANAGER also get **Edit Google news for {Month}** (dialog with textarea → `saveIndustryUpdate`).
- Empty states: client with no approved months: "Your first monthly highlights will appear here after {previous month label} is reviewed." Team with an unlinked project: nothing (the tab's own empty state covers it).

- [ ] **Step 1:** Implement the component and mount it.
- [ ] **Step 2: Run** `npx tsc --noEmit` and `npx eslint src/components/project/project-analytics` — clean.
- [ ] **Step 3: Commit** `feat(highlights): monthly highlights section in project analytics`

(Visual light/dark check is the owner's, per CLAUDE.md; the dev server is not auto-started.)

---

### Task 8: Docs

**Files:**
- Modify: `CLAUDE.md` (Analytics Module → Project-level bullet: add Monthly Highlights; Database/Analytics notes: the three models), `docs/superpowers/specs/2026-10-30-monthly-highlights-design.md` (status line: "Approved 2026-10-31"; note the dropped GA engagement lines and the verification numbers).

- [ ] **Step 1:** Edit both files.
- [ ] **Step 2: Commit** `docs: monthly highlights`
