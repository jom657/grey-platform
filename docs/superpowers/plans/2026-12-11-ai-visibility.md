# AI Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A monthly, search-backed check of whether ChatGPT, Gemini and Google AI Mode name or link each client, kept as history, shown on the Analytics AI Visibility tab and frozen into the client report.

**Architecture:** New `src/lib/ai-visibility/` (questions, matching, runner, view, report reader) on top of new DataForSEO engine calls (`src/lib/dataforseo/ai-answers.ts`). Runs are stored in a new tenant model `AiVisibilityRun`. The runner copies `src/lib/map-grids/runner.ts`: a detached run after a locked start, a daily beat only under `live`. Actions `getAiVisibility` / `refreshAiVisibility` replace `getLlmVisibility`; the old `src/lib/agents/llm-visibility/` is deleted.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (Postgres `platform_dev`), zod, Jest, React 19 + Tailwind 4 tokens.

**Spec:** `docs/superpowers/specs/2026-12-11-ai-visibility-design.md`

## Global Constraints

- Engines: `chatgpt` (label "ChatGPT"), `gemini` ("Gemini"), `ai_mode` ("Google AI Mode"); `location_code: 2840`, `language_code: "en"`.
- At most 10 questions (`AI_VISIBILITY_MAX_QUESTIONS = 10`); concurrency 6; one retry per failed call; DONE when answered cells ≥ half.
- Feature key `tool:ai-visibility`, label "AI visibility", not in `DEFAULT_AGENCY_FEATURES`.
- Cadence: one check per UTC calendar month; FAILED blocks 3 days; two FAILED scheduled runs in a month pause; RUNNING stale after 20 min; Refresh once per 24 h (DONE only counts).
- Beat cron `45 9 * * *` UTC, `recordBeat("ai-visibility")`, only inside the schedulers block (OUTBOUND_MODE=live).
- Report: newest DONE run ≤ `until`, left out when more than 45 days before `until`; `foundFor` ≤ 3; `shown` default true; published reports keep their frozen block.
- Never on agency or client surfaces: "DataForSEO", model names from responses, cost. Never on client surfaces: snippets, named businesses, sources, errors, schedule.
- No LLM text calls in this feature. Migrations only via the Write tool. Portal paths use `tenantDb(agencyId)`. Semantic colour tokens only; light and dark.

## Review Focus

1. A client whose name is one common word ("Elite", "Pro Plumbing" → "pro plumbing" is fine, "Precision" alone) must not be "found" from that word inside an answer; test in Task 3.
2. Websites written as `https://www.acme.com/contact`, `acme.com`, or `ACME.COM/` all give domain `acme.com`; a link to `blog.acme.com` counts and `notacme.com` doesn't; test in Task 3.
3. A DataForSEO response with a task error, no `result`, or no `ai_overview` item must not throw past the cell (error cell vs ok-not-found); test in Task 4.
4. Two agencies: agency B can't read or refresh agency A's client by id, and a feature-off agency gets `state: "off"` with no paid call; test in Task 7.
5. A Brain with services but no cities, and one with neither, give the no-city templates and the "no services" state respectively; test in Task 2.

---

### Task 1: Data model, feature key, types

**Files:**
- Modify: `prisma/schema.prisma` (new enums + model; `aiVisibilityRuns AiVisibilityRun[]` on ClientAccount)
- Create: `prisma/migrations/20261225000000_ai_visibility/migration.sql` (Write tool)
- Modify: `src/lib/tenant/model-paths.ts` (`AiVisibilityRun: ["clientAccount", "clientAccountId", "ClientAccount"]`)
- Modify: `src/lib/agencies/constants.ts` (add `"tool:ai-visibility"` to `TOOL_FEATURES`, label, `AI_VISIBILITY_FEATURE` const)
- Create: `src/lib/ai-visibility/types.ts`, `src/lib/ai-visibility/constants.ts`, `src/lib/ai-visibility/feature.ts`
- Modify: `src/lib/analytics-snapshots.ts` (drop `"llm-visibility"`)

**Interfaces — Produces:**
- `type AiEngine = "chatgpt" | "gemini" | "ai_mode"`; `ENGINES: AiEngine[]`; `ENGINE_LABELS: Record<AiEngine,string>`
- `type AiCell`, `type AiQuestionResult`, `type AiVisibilityResults` exactly as the spec's `results` block; `parseResults(json: unknown): AiVisibilityResults | null` (zod, null on bad data)
- `agencyHasAiVisibility(agencyId: string): Promise<boolean>` (same shape as `agencyHasMapGrids`)
- constants: `AI_VISIBILITY_MAX_QUESTIONS=10`, `CONCURRENCY=6`, `STALE_RUN_MS=20*60_000`, `REFRESH_COOLDOWN_MS=86_400_000`, `FAILED_RETRY_MS=3*86_400_000`, `MAX_FAILED_PER_MONTH=2`, `REPORT_STALE_DAYS=45`, `FOUND_FOR_MAX=3`

- [ ] Add model per spec (`AiVisibilityTrigger` SCHEDULED/MANUAL, `AiVisibilityStatus` RUNNING/DONE/FAILED, index `(clientAccountId, startedAt)`), write the migration SQL by hand, `npx prisma migrate deploy` against platform_dev, `npx prisma generate`.
- [ ] Test: existing `src/lib/tenant/__tests__` model-coverage test passes with the new model (every model classified); `tool-tasks-feature.test.ts` still passes; add `expect(TOOL_FEATURES).toContain("tool:ai-visibility")` and `expect(DEFAULT_AGENCY_FEATURES).not.toContain("tool:ai-visibility")`.
- [ ] Commit `feat(ai-visibility): run model, feature key and types`.

### Task 2: Questions from the Client Brain

**Files:** Create `src/lib/ai-visibility/questions.ts`; Test `src/lib/ai-visibility/__tests__/questions.test.ts`

**Interfaces — Produces:** `buildQuestions(input: { brain: unknown; serviceArea: string | null; address: string | null }): { text: string; service: string; city: string | null }[]` (empty = no services); `cityFromAddress(address: string): string | null`.

- [ ] Tests:
  - services `["Roof repair","Gutters"]`, areas `["Austin, TX","Round Rock, TX"]` → 4 questions, order roof×Austin, gutters×Austin, roof×Round Rock, gutters×Round Rock; texts alternate `What's the best roof repair company in Austin, TX?` / `Can you recommend a gutters near Austin, TX?` (lowercase the service in text).
  - 6 services × 3 areas → exactly 10, deduped case-insensitively.
  - no areas, `serviceArea: "Austin; Round Rock"` → cities from it; neither, address `"12 Main St, Austin, TX 78701"` → city `"Austin, TX"`.
  - no cities at all → `What's the best roof repair company near me?` / `Can you recommend a good gutters provider?`, `city: null`.
  - no `serviceList` (or brain null) → `[]`.
- [ ] Implement; read `brain.serviceList` / `brain.serviceAreas` defensively (brain is JSON).
- [ ] Commit `feat(ai-visibility): questions from services x service areas`.

### Task 3: Strict matching

**Files:** Create `src/lib/ai-visibility/match.ts`; Test `__tests__/match.test.ts`

**Interfaces — Consumes:** `EngineAnswer` from Task 4's types (define `EngineAnswer` in `types.ts` in this task: `{ text: string; links: { url: string; domain: string; title: string | null }[]; entities: { title: string; domains: string[] }[] }`).
**Produces:** `siteDomain(website: string | null): string | null`; `brandNames(businessName: string, gbpTitles: (string|null)[]): string[]` (normalised, deduped, weak one-word names removed); `matchAnswer(answer: EngineAnswer, brand: { names: string[]; domain: string | null }, ctx: { question: string; competitors: string[] }): Pick<AiCell,"found"|"how"|"snippet"|"named"|"sources">`.

- [ ] Tests (Review Focus 1, 2):
  - `siteDomain` of `https://www.acme.com/contact`, `acme.com`, `ACME.COM/` → `acme.com`; null/garbage → null.
  - link host `blog.acme.com` → found, how "link"; `notacme.com` → not found.
  - bare `acme.com` in text → link.
  - name "Acme Roofing LLC" normalises to `acme roofing`; text "Call Acme Roofing today." → name, snippet "Call Acme Roofing today."; text "acme roofers" → not found.
  - "The Smith & Sons Co." matches "smith and sons".
  - one-word "Precision" never matches; one-word "Zentrix" (≥5, not generic) matches as whole word, not inside "Zentrixx".
  - entity title "ACME ROOFING, LLC" → name match.
  - both link and name → how "link".
  - named: entity titles + competitor names found in text, client excluded, ≤10; sources: link domains excluding client, distinct, ≤10.
- [ ] Implement; generic word list includes trade words (roofing, plumbing, hvac, pro, elite, best, precision, quality, premier, services…) plus the question's words.
- [ ] Commit `feat(ai-visibility): strict domain and name matching`.

### Task 4: DataForSEO engines

**Files:** Create `src/lib/dataforseo/ai-answers.ts`; Test `src/lib/dataforseo/__tests__/ai-answers.test.ts`

**Interfaces — Consumes:** `dfsPost`, `dfsCost` from `src/lib/dataforseo/client.ts`. **Produces:** `askEngine(engine: AiEngine, question: string, opts?: { signal?: AbortSignal }): Promise<EngineAnswer & { cost: number | null }>` (throws on transport/task error); pure parsers `parseChatGpt(result)`, `parseGemini(result)`, `parseAiMode(result)` exported for tests.

- [ ] Tests (mock `fetch` via `jest.spyOn(global, "fetch")`):
  - ChatGPT body posts `[{ keyword, location_code: 2840, language_code: "en", force_web_search: true }]` to `/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced`; parses `markdown`, `sources`, `search_results`, `brand_entities` (title + urls[].domain), `chat_gpt_local_businesses` items.
  - Gemini path `/v3/ai_optimization/gemini/llm_scraper/live/advanced`, parses markdown + sources.
  - AI Mode path `/v3/serp/google/ai_mode/live/advanced` with `device: "desktop"`; text from `ai_overview` markdown; links from nested `references`; no ai_overview → `{text:"",links:[],entities:[]}` (no throw).
  - task `status_code: 40501` → throws; missing `result` → throws.
  - returned object has no `model` key.
- [ ] Implement.
- [ ] Commit `feat(dataforseo): ChatGPT, Gemini and AI Mode answers`.

### Task 5: Runner and monthly beat

**Files:** Create `src/lib/ai-visibility/runner.ts`, `src/lib/ai-visibility/client-input.ts`; Modify `src/lib/scheduler.ts`; Test `__tests__/runner.test.ts`

**Interfaces — Consumes:** Tasks 1–4. **Produces:**
- `loadCheckInput(clientAccountId: string): Promise<{ status, agency, website, businessName, questions, brand, competitors } | null>` (prisma; includes brain, serviceArea, address, gbpLocationLinks titles, agency features)
- `startAiVisibilityRun(clientAccountId: string, userId: string | null, opts?: { scheduled?: boolean; now?: Date }): Promise<{ ok: true; runId: string } | { ok: false; error: string }>`
- `executeAiVisibilityRun(runId: string, deps?: { ask?: typeof askEngine }): Promise<void>`
- `runDueAiVisibility(now?: Date): Promise<{ checked: number; failed: number }>`
- `isDue(runs: { status; trigger; startedAt }[], now: Date): boolean` (pure, exported)

- [ ] Tests (mock prisma like `src/lib/map-grids/__tests__/runner*.test.ts`):
  - start refuses: DataForSEO unset ("AI visibility checks aren't set up on this server"), client not ACTIVE, feature off ("AI visibility is turned off for this agency"), no services ("Add the client's services in the Client Brain first"), a fresh RUNNING run ("A check is already running"), a DONE MANUAL-or-SCHEDULED run < 24 h for a manual start; a FAILED run < 24 h doesn't block.
  - execute: 2 questions × 3 engines, one engine always throws → 4/6 answered → DONE, `answers=4`, score over 4, error cells status "error"; all throw → FAILED with first error; one call failing once then succeeding is retried (ask called twice for it). Writes `costUsd` sum; DONE/FAILED update uses `where: { id, status: "RUNNING" }`.
  - `isDue`: no runs → true; DONE this month → false; DONE last month → true; FAILED 2 days ago → false; two FAILED SCHEDULED this month → false.
  - `runDueAiVisibility` only considers ACTIVE clients of agencies with the feature, runs them one at a time, one throwing doesn't stop the next.
- [ ] Scheduler: add the beat next to map grids inside the same schedulers block.
- [ ] Commit `feat(ai-visibility): runner and monthly check`.

### Task 6: Views per viewer

**Files:** Create `src/lib/ai-visibility/view.ts`; Test `__tests__/view.test.ts`

**Interfaces — Produces:**
```ts
type AiVisibilityLevel = "team" | "staff" | "client";
type AiVisibilityView = {
  state: "ok" | "none" | "no-services" | "off" | "not-configured";
  latest: { checkedAt: string; found: number; answers: number; score: number;
            engines: { engine: AiEngine; label: string; found: number; answers: number }[];
            questions: { text: string; cells: { engine: AiEngine; status: "ok"|"error"; found: boolean; how: "link"|"name"|null; snippet?: string|null }[] }[];
            named?: { name: string; count: number }[]; sources?: { domain: string; count: number }[] } | null;
  prevScore: number | null;           // newest DONE run in an earlier calendar month
  trend: { month: string; score: number }[];   // latest DONE per month, oldest first, ≤12
  running: boolean;                   // staff/team only, else false
  nextCheck: string | null;           // staff/team only
  refreshAfter: string | null;        // staff/team only
  paused: boolean;                    // two failures this month; staff/team only
  error: string | null;               // team raw, staff neutral, client null
  costUsd?: number | null;            // team only
};
buildAiVisibilityView(runs: RunRow[], level: AiVisibilityLevel, opts: { now: Date; state?: AiVisibilityView["state"] }): AiVisibilityView
```
- [ ] Tests: client level has no `snippet`, `named`, `sources`, `costUsd`, error null, running false; `JSON.stringify(view)` for client and staff never matches `/dataforseo|gpt-4|gemini-2|claude/i` and staff never has `costUsd`; staff error is "The last check failed. Try Refresh later."; trend keeps latest DONE per month; prevScore from earlier month only.
- [ ] Commit `feat(ai-visibility): team, staff and client views`.

### Task 7: Actions, access and removal of the old tab code

**Files:** Modify `src/actions/analytics.ts`; Delete `src/lib/agents/llm-visibility/`; Modify `src/actions/__tests__/analytics-agency-access.test.ts`; Create `src/actions/__tests__/analytics-ai-visibility.test.ts`

**Interfaces — Produces:** `getAiVisibility(clientId: string): Promise<AiVisibilityView>`, `refreshAiVisibility(clientId: string): Promise<{ ok: true } | { ok: false; error: string }>`.
- level: `admin` → team; `teamAgency` → team; `agency` → staff; `client` → client. Reads: agencies via `tenantDb(agencyId).aiVisibilityRun`, others prisma. Feature off → `state: "off"` (client/agency views then hide the tab). Never calls a provider.
- refresh: `client` kind → Forbidden; `assertMayRunLive`; feature off → error; then `startAiVisibilityRun(client.id, userId)` and `void executeAiVisibilityRun(runId)`.
- [ ] Tests: agency B reads own client (tenantDb used); B asking for A's client → "Forbidden" for both actions, no run created; CLIENT user refresh → Forbidden; feature-off agency → `state: "off"`, `startAiVisibilityRun` not called; team MEMBER viewer in portal (canWrite false) refresh → read-only error.
- [ ] Commit `feat(ai-visibility): read and refresh actions, remove the old LLM tab code`.

### Task 8: Analytics tab UI

**Files:** Create `src/components/analytics/source-views/AiVisibilityView.tsx`; Delete `LlmVisibilityView.tsx`; Modify `AnalyticsOverviewView.tsx` (render + hide when `state` is "off" for non-team, or when no clientId), `source-registry.ts` (subtitle "Do AI assistants recommend this client?").

- [ ] Layout per spec sketch: score card with trend bars and change in points, three engine tiles, question grid (Linked filled dot / Named filled dot / hollow / dash), staff-only "Also recommended" + "Most cited sites", Refresh with "next after" text, polling every 5 s while `running`.
- [ ] Empty states with the spec's exact copy.
- [ ] `npx tsc --noEmit` clean.
- [ ] Commit `feat(ai-visibility): analytics tab`.

### Task 9: Client report block

**Files:** Create `src/lib/ai-visibility/report.ts`; Modify `src/lib/reports/monthly/content.ts` (type, zod, `cleanEdits` accepts `aiVisibility: { shown }`, `refreshContent` keeps `shown`, initial content builder), `snapshot.ts`, `to-report.ts`, `report-core.ts` (`aiVisibility?: ReportAiVisibility | null`), `client-report.ts`, `src/components/client-report/OverviewQuestions.tsx` (`FoundSection` sub-block), `ClientReportView.tsx`/`OverviewView` pass-through, the monthly report editor checkbox; Tests `src/lib/ai-visibility/__tests__/report.test.ts`, extend `src/lib/reports/monthly/__tests__/content.test.ts`, extend `src/app/r/__tests__/no-platform-brand.test.ts` if it scans components.

**Interfaces — Produces:** `type ReportAiVisibility` (spec); `readReportAiVisibility(agencyId: string, clientAccountId: string, until?: Date, now?: Date): Promise<ReportAiVisibility | null>`; `toReportAiVisibility(run, prevScore): ReportAiVisibility` (pure).

- [ ] Tests: feature off → null; newest DONE ≤ until; run 50 days before until → null; prevScore from an earlier month; foundFor ≤3 question texts with any found cell; content schema accepts and round-trips `aiVisibility`; `cleanEdits({ aiVisibility: { shown: false } })` sets it and ignores numbers; `refreshContent` keeps `shown:false`; `publishedToReport` drops it when `shown` false.
- [ ] Sub-block copy: heading "In AI answers", big "Recommended in {found} of {answers} AI answers", change "{+n} pts since last month", engine counts "ChatGPT 4/10", "Found for:" list, footnote "Checked {Mon D}".
- [ ] Commit `feat(ai-visibility): client report block, frozen at publish`.

### Task 10: Demo data, UI check, docs

**Files:** Create `scripts/seed-ai-visibility-demo.ts`; Modify `.claude/rules/analytics.md`, `docs/guide/index.html` (+ screenshot under its images folder), `docs/environment-variables.md`, `CLAUDE.md` feature index row text if needed.

- [ ] Seed script: refuses unless DB name starts `platform_` and isn't `platform_prod`; writes 4 monthly DONE runs with realistic results; no provider calls.
- [ ] Run dev server (env = platform_dev, OUTBOUND_MODE=off), seed a client, turn the feature on for its agency, check the tab and report in light and dark, 375 px.
- [ ] Full `npx tsc --noEmit`, `npm run lint` on changed files, `npm test`.
- [ ] Rules section, guide section with screenshot, env doc note.
- [ ] Commit `docs(ai-visibility): rules, guide and demo seed`.
