# All clients Overview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the All clients Overview on `/analytics` and `/portal/analytics` with a board that answers who's performing (results and trend), who's improving or needs attention, how campaigns are doing across clients, and how much traffic AI assistants send.

**Architecture:**
- New store reads in `src/lib/analytics-store/read.ts`: coverage, campaigns, channel totals and AI traffic, plus prior values on client rows.
- A pure builder `buildOverviewBoard` in `src/lib/analytics/overview-board.ts` turns them into the board: flags, lists, "New" handling.
- One server action, `getOverviewBoard`, goes through the existing `clientsInView` / `withStore` tenant fence.
- `OverviewAllClients` renders the board. Sources with no earlier data are masked out of the Health Score, so new clients read "New" rather than showing fake growth.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Postgres `analytics_api` views via `Queryable`, Jest (`renderToStaticMarkup` for UI tests).

**Spec:** `docs/superpowers/specs/2026-12-05-all-clients-overview-design.md` (read it with this plan).

## Global Constraints

- Analytics only from the platform database's `analytics_api.*` views, never MagnetOS or the magnet DB, never `analytics_meta` from request code (the tenant role can't read it).
- Agencies see only their own clients: every read runs inside `withStore(store, …)` with `store` from `clientsInView`. The board payload carries **no** `projectId` / `projectName`.
- CLIENT users get `board: null`.
- Team-only stays team-only: AI insight, Overall analysis (Headline read, Key findings, Re-run), the per-client AI Visibility test, Site Health, Rank Tracker, Backlinks.
- Change against the previous period is shown only when the prior window is **covered** (each contributing source's earliest stored day ≤ `win.priorStart`); otherwise "—" with tooltip "No earlier data yet". Displayed change is capped at ±999% ("+999%+").
- UI: `--an-series` is the only data colour, comparisons grey, change green `--an-up` / red `--an-down`; semantic tokens only; light and dark; labels in sentence case; nothing says "Magnet" or "MagnetOS".
- Don't run `npm test`, `npm run dev` or any DB command unless `.env` points at a `platform_*` database (`platform_dev`) and sets `OUTBOUND_MODE=off`. If you can't confirm that, stop and ask.
- Commits: lowercase prefix (`feat(analytics): …`), stage files by path, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Review Focus

1. **Client linked today** (sources exist, no rows yet, or only current-window rows): Trend "New", no change shown, never in Improving or Needs attention. Test in Task 2 and Task 6.
2. **Agency with no active clients, or store not configured:** board is null or empty, and every card shows its empty state with no crash. Test in Task 7 and Task 8.
3. **Campaign with null name, or a Facebook campaign with spend but zero leads and zero conversions:** reads "Unnamed campaign" and is flagged "Spending, no results". Test in Task 6.
4. **Custom range longer than 45 days:** every change reads "—" (coverage false). Test in Task 2.
5. **Client that is both tracking-issue and low score:** appears once in Needs attention, as the tracking label. Test in Task 6.

---

### Task 1: Keep 90 days of history

**Files:**
- Modify: `src/lib/analytics-store/jobs.ts` (`BACKFILL_DAYS`, and the comment above it)
- Modify: `scripts/analytics-backfill.ts` (header comment: "30 days" → "90 days")
- Modify: `.claude/rules/analytics.md` (any line saying history is 30 days)
- Test: `src/lib/analytics-store/__tests__/jobs.test.ts:194`

**Interfaces:**
- Produces: `BACKFILL_DAYS = { gsc: 90, ga4: 90, ads: 90, "fb-ads": 90, lsa: 90, gbp: 90 }`.

- [ ] **Step 1:** Change the expectation at `jobs.test.ts:194` to `{ gsc: 90, ga4: 90, ads: 90, "fb-ads": 90, lsa: 90, gbp: 90 }`.
- [ ] **Step 2:** Run `npx jest src/lib/analytics-store/__tests__/jobs.test.ts`. Expected: FAIL on that expectation.
- [ ] **Step 3:** Set `BACKFILL_DAYS` to 90 for all six. Update the comment to: "Jom, 2026-12-05: 90 days, so 30-day windows have a previous period (All clients Overview spec)". Update the script header and the rules line.
- [ ] **Step 4:** Run the same command. Expected: PASS. Also run `npx jest src/lib/analytics-store/__tests__/backfill-now.test.ts`. Expected: PASS; fix any test that hard-codes 30 days.
- [ ] **Step 5:** Commit: `feat(analytics): keep 90 days of history so 30-day windows compare`.

Already linked sources extend on the next `npm run analytics:backfill`, because `oldestLoaded > backfillTarget`. Running it in the container is Jom's step after deploy; note it in the PR body.

### Task 2: Coverage read, and masking new sources out of the Trend score

**Files:**
- Modify: `src/lib/analytics-store/read.ts` (add `readCoverage`)
- Modify: `src/lib/analytics/health-score.ts` (add `coveredPresence`)
- Modify: `src/actions/analytics.ts` (`healthFor` applies coverage)
- Test: `src/lib/analytics-store/__tests__/read.test.ts`, `src/lib/analytics/__tests__/coverage.test.ts` (new)

**Interfaces:**
- Produces, in `read.ts`:
  ```ts
  export type CoverageKind = "gsc" | "ga" | "ads" | "fb" | "lsa" | "gbp" | "forms";
  /** Only kinds the client has a source for; true = every such source's earliest day ≤ win.priorStart. */
  export type ClientCoverage = Partial<Record<CoverageKind, boolean>>;
  export async function readCoverage(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<Map<string, ClientCoverage>>;
  ```
  Kind → view and scope: gsc → `gsc_day` (GOOGLE_GSC), ga → `ga_day` (GOOGLE_GA), ads → `ads_day` (GOOGLE_ADS, not `isLsaSource`), fb → `fb_day` (FACEBOOK_ADS), lsa → `lsa_day` (`lsaScope`), gbp → `gbp_day` (GOOGLE_GBP), forms → `forms_day` (GHL). One `SELECT source_id, min(day)::text AS first FROM analytics_api.<view> WHERE ${SCOPE_WHERE} GROUP BY source_id` per kind, run in parallel. A source with no rows counts as not covered.
- Produces, in `health-score.ts`:
  ```ts
  /** A present source whose prior window isn't covered is treated as absent (its metrics skipped, weights renormalise). */
  export function coveredPresence(present: SourcePresence, cov: ClientCoverage): SourcePresence;
  ```
  Each flag becomes `present[k] && cov[k] === true` for gsc, ga, ads, lsa, gbp.
- `healthFor` in `src/actions/analytics.ts` reads `readCoverage` inside the same `withStore` call and passes `present: coveredPresence(i.present, cov.get(i.clientId) ?? {})` to `buildClientHealth`. It also gets exported as `healthFor` for Task 7 (no other change to its signature).

- [ ] **Step 1: Write the failing tests.**
  - `read.test.ts`, test "readCoverage marks a kind covered only when every source starts on or before the prior window": `fakeQ` returns `first` = `"2026-10-20"` for source A and `"2026-10-30"` for source B (with `WIN.priorStart` `"2026-10-25"`). Expect the client with A → `{ gsc: true }`, with B → `{ gsc: false }`, with A+B of the same kind → `{ gsc: false }`, and a source with no row → `false`.
  - Test "a custom range longer than history reads uncovered": `priorStart` `"2026-06-01"` and `first` `"2026-09-01"` → `false`.
  - `read.integration.test.ts`, inside the existing two-agency describe, test "readCoverage runs on the tenant login and sees only the agency's sources": under B's tenant access, A's client gets `{}` and nothing throws.
  - `coverage.test.ts`, test "coveredPresence drops uncovered sources": `coveredPresence({ gsc:true, ga:true, ads:false, lsa:false, gbp:true }, { gsc:true, ga:false })` → `{ gsc:true, ga:false, ads:false, lsa:false, gbp:false }`.
  - Test "a client linked 30 days ago is no-data, not Star": `buildClientHealth` with GSC clicks current 400, prior 0, impressions 9000 / 0, `present` from `coveredPresence({...gsc:true}, { gsc:false })` → row tier `"no-data"`.
- [ ] **Step 2:** Run `npx jest src/lib/analytics-store/__tests__/read.test.ts src/lib/analytics/__tests__/coverage.test.ts`. Expected: FAIL (`readCoverage` / `coveredPresence` not defined).
- [ ] **Step 3:** Implement `readCoverage` and `coveredPresence` per the interfaces, and wire `healthFor`.
- [ ] **Step 4:** Run the same command plus `npx jest src/actions/__tests__/analytics-agency-access.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(analytics): coverage read; new sources don't score as growth`.

### Task 3: Client rows with prior values, and ad spend counted once

**Files:**
- Modify: `src/lib/analytics-store/read.ts` (`readClientRows`, `readKpis`, new `readChannelTotals`)
- Modify: `src/lib/analytics/types.ts` (`ClientRow.prior?`, `OverviewKpis.spend.lsa`)
- Test: `src/lib/analytics-store/__tests__/read.test.ts`

**Interfaces:**
- `ClientRow` gains `prior?: { spend: number; leads: number; sessions: number; gscClicks: number }`. `readClientRows` fills it from the `pri` side its `windowTotals` already return.
- `OverviewKpis.spend` becomes `KpiNumbers & { fb: number; google: number; lsa: number }`, where `current` / `prior` = google + fb + lsa.
- Produces:
  ```ts
  export type AdChannel = "google-ads" | "facebook-ads" | "lsa";
  export type ChannelTotals = { channel: AdChannel; spend: number; spendPrior: number; results: number; resultsPrior: number };
  /** One entry per channel that has a source in view. Results: Google Ads conversions; Facebook leads, or conversions when leads are 0 in both windows; LSA leads. */
  export async function readChannelTotals(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<ChannelTotals[]>;
  ```

- [ ] **Step 1: Check where LSA spend lands** (decides the Google Ads scope). Against `platform_dev`, run this, with `<ids>` = source ids of GOOGLE_ADS sources whose external id is in some client's `lsaCustomerIds`:
  `SELECT 'ads', sum(cost_micros) FROM analytics_api.ads_day WHERE source_id = ANY('{<ids>}') UNION ALL SELECT 'lsa', sum(cost_micros) FROM analytics_api.lsa_day WHERE source_id = ANY('{<ids>}');`
  - If the `ads` sum is > 0 and matches `lsa` (it's the same money), Google Ads scope everywhere spend is summed (`readKpis`, `readClientRows`, `readChannelTotals`, `readCampaigns` in Task 4) is `GOOGLE_ADS && !isLsaSource`.
  - Otherwise the scopes stay as they are.
  - If no LSA source has data on `platform_dev`, use the exclusion (safe either way: an LSA account carries no regular campaigns).
  - Record the result in the commit body.
- [ ] **Step 2: Write the failing tests** in `read.test.ts`:
  - "client rows carry prior values": `fakeQ` returns current/prior sums for one client's GSC and forms sources. Expect `row.prior` to equal `{ spend: …, leads: …, sessions: 0, gscClicks: … }` from the `p_` columns.
  - "ad spend KPI is the sum of the three channel lines": Google 1000, FB 500, LSA 200 (LSA source per Step 1's rule) → `kpis.spend.current === 1700`, `kpis.spend.lsa === 200`, and `readChannelTotals` spends sum to 1700.
  - "facebook results fall back to conversions": FB leads 0/0 and conversions 7/3 → `results 7, resultsPrior 3`.
- [ ] **Step 3:** Run `npx jest src/lib/analytics-store/__tests__/read.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement it. `readKpis` adds `lsa_day.cost_micros` over `lsaScope`. Fix compile errors where `spend` is built literally (`emptyKpis` in `src/actions/analytics.ts`, test fixtures such as `overview-all.test.ts` `KPIS`: add `lsa: 0`).
- [ ] **Step 5:** Run `npx jest src/lib/analytics-store src/components/analytics src/actions/__tests__/analytics-*` and `npx tsc --noEmit`. Expected: PASS, no type errors.
- [ ] **Step 6:** Commit: `feat(analytics): client rows with prior values; ad spend counts LSA once`.

### Task 4: Campaigns across clients

**Files:**
- Modify: `src/lib/analytics-store/read.ts` (new `readCampaigns`)
- Test: `src/lib/analytics-store/__tests__/read.test.ts`, `src/lib/analytics-store/__tests__/read.integration.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type CampaignRow = {
    key: string;               // `${channel}:${sourceId}:${campaignExternalId}`
    clientId: string;
    businessName: string;
    channel: "google-ads" | "facebook-ads";
    name: string | null;
    spend: number; results: number;
    spendPrior: number | null; resultsPrior: number | null; // null when dimTotals' hasPrior is false
  };
  /** Top `limit` campaigns by spend in the current window, both channels merged and sorted by spend desc. */
  export async function readCampaigns(q: Queryable, clients: StoreClient[], win: WindowRange, limit = 200): Promise<CampaignRow[]>;
  ```
- Google: `dimTotals(q, "ads_campaign_day", "source_id::text || ':' || campaign_external_id", { spend: "cost_micros / 1000000.0", conversions: "conversions" }, scope, win, { order: "spend", limit, texts: { name: "max(campaign_name)", source: "max(source_id)" } })`. Scope per Task 3 Step 1. Results = conversions.
- Facebook: the same on `"fb_campaign_day"`, with cols `{ spend: "cost_micros / 1000000.0", leads: "leads", conversions: "conversions" }`. Results = leads, or conversions when the campaign's current and prior leads are both 0.
- The client comes from `scope.bySource.get(source)`. Drop rows whose source isn't in scope.

- [ ] **Step 1: Write the failing tests.**
  - `read.test.ts`, "campaigns from both channels, merged by spend, with their client": `fakeQ` answers the `ads_campaign_day` query with one row (spend 900) and the `fb_campaign_day` query with one row (spend 1200, leads 0, conversions 4). Expect order `[facebook-ads, google-ads]`, the FB results to be 4, `clientId` set, and a null `name` kept as null.
  - "no prior rows → null prior": `p__n` 0 → `spendPrior === null`.
  - `read.integration.test.ts`, inside the existing two-agency describe: "agency B's tenant login reads none of agency A's campaigns": seed one `ads_campaign_day` / `fb_campaign_day` row for A's client (use the file's existing seeding helpers). `readCampaigns` under B's tenant access → `[]`, and under A's → 1+ rows.
- [ ] **Step 2:** Run `npx jest src/lib/analytics-store/__tests__/read.test.ts`. Expected: FAIL. (Run the integration file only with the test DB env the file documents; it skips otherwise.)
- [ ] **Step 3:** Implement `readCampaigns`.
- [ ] **Step 4:** Run both files. Expected: PASS (integration: PASS or skipped with its documented reason).
- [ ] **Step 5:** Commit: `feat(analytics): read campaigns across clients (Google Ads + Facebook)`.

### Task 5: AI search traffic across clients

**Files:**
- Modify: `src/lib/analytics-store/read.ts` (new `readAiTraffic`)
- Test: `src/lib/analytics-store/__tests__/read.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type AiTraffic = {
    current: number; prior: number;
    bySource: { source: string; sessions: number }[];   // top 5
    byClient: { clientId: string; businessName: string; sessions: number }[]; // top 5, sessions > 0
    clientsWithoutGa: number;                            // clients in view with no GOOGLE_GA source
  };
  export async function readAiTraffic(q: Queryable, clients: StoreClient[], win: WindowRange): Promise<AiTraffic>;
  ```
  Reuse `llmSection`'s filter (`source_medium ILIKE ANY ($E1::text[])` with `LLM_SOURCE_PATTERNS`): `windowTotals` on `ga_source_medium_day` → `byClient` for totals and the client list, and `dimTotals` keyed `trim(split_part(source_medium, '/', 1))` with limit 5 for sources.

- [ ] **Step 1: Write the failing test** "AI traffic totals, top sources and top clients": two clients, one with GA (AI sessions 40 / prior 10, sources chatgpt.com 30 and perplexity 10), one without GA. Expect `current 40, prior 10`, `bySource[0].source === "chatgpt.com"`, `byClient` with one entry, `clientsWithoutGa === 1`.
- [ ] **Step 2:** Run `npx jest src/lib/analytics-store/__tests__/read.test.ts -t "AI traffic"`. Expected: FAIL.
- [ ] **Step 3:** Implement it.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(analytics): AI search traffic across clients`.

### Task 6: The board builder

**Files:**
- Create: `src/lib/analytics/overview-board.ts`
- Test: `src/lib/analytics/__tests__/overview-board.test.ts`

**Interfaces:**
- Consumes: `ClientHealth` (from `buildClientHealth`), `ClientRow` with `prior`, `ClientCoverage`, `CampaignRow`, `ChannelTotals`, `AiTraffic`.
- Produces:
  ```ts
  export type TrendCell =
    | { kind: "rated"; score: number; tier: Exclude<ClientTier, "no-data" | "tracking-issue">; driver: { group: HealthGroup; value: number } | null }
    | { kind: "new" }
    | { kind: "tracking" };
  export type BoardClient = {
    clientId: string; businessName: string; trend: TrendCell;
    leads: number; leadsPrior: number | null;        // null = uncovered
    spend: number; cpl: number | null;               // null without leads and spend
    gscClicks: number; gscClicksPrior: number | null;
  };
  export type BoardListItem = { clientId: string; businessName: string; score: number | null; label: string | null; driver: { group: HealthGroup; value: number } | null };
  export type CampaignFlag = "no-results" | "cpr-up";
  export type BoardCampaign = CampaignRow & { cpr: number | null; cprPrior: number | null; flag: CampaignFlag | null };
  export type BoardChannel = ChannelTotals & { covered: boolean; cpr: number | null; cprPrior: number | null };
  export type KpiCoverage = { leads: boolean; spend: boolean; gscClicks: boolean; sessions: boolean; aiVisits: boolean };
  export type OverviewBoard = {
    clients: BoardClient[]; improving: BoardListItem[]; attention: BoardListItem[];
    campaigns: BoardCampaign[]; channels: BoardChannel[];
    aiTraffic: AiTraffic & { covered: boolean };
    kpiCovered: KpiCoverage;
  };
  export function buildOverviewBoard(input: {
    health: ClientHealth; rows: ClientRow[]; coverage: Map<string, ClientCoverage>;
    campaigns: CampaignRow[]; channels: ChannelTotals[]; aiTraffic: AiTraffic;
  }): OverviewBoard;
  export const ATTENTION_TRACKING_LABEL = "Ads spending, no conversions tracked";
  ```
- Rules (values from the spec):
  - **A figure is covered** when every coverage kind that feeds it and is present for the client is true. Leads ← forms, lsa. Spend ← ads, fb, lsa. Clicks ← gsc. Sessions and AI ← ga. Portfolio `kpiCovered` = covered for every client that has any feeding kind.
  - **Trend:** `no-data` → new, `tracking-issue` → tracking, else rated. The driver is the sub-score with the largest absolute value, rounded. Move `pickHeadline` out of `analysis.ts` as an exported `pickDriver(row)` and use it in both places.
  - **Improving:** rated with score ≥ 58, sorted by score desc, max 5.
  - **Needs attention:** all tracking rows first (label `ATTENTION_TRACKING_LABEL`, score null), then rated rows with score < 42 sorted by score asc. Max 5 total, each client once.
  - **Campaigns:** `cpr = results > 0 ? spend / results : null` (same for prior).
    - Flag `"no-results"` when spend ≥ 100 and results = 0.
    - Else `"cpr-up"` when `resultsPrior ≥ 3`, both cprs non-null, and `cpr ≥ cprPrior * 1.5`.
    - Order: flagged first (no-results before cpr-up, each by spend desc), then the rest by spend desc. A campaign's prior counts only when its source's kind is covered for its client.
  - **Clients:** sorted by leads desc (the UI re-sorts).

- [ ] **Step 1: Write the failing tests:**
  - "improving: rated ≥ 58 by score, max 5": 7 rated clients, scores 90, 80, 70, 65, 60, 58, 57 → 5 items, 90 first, no 57.
  - "needs attention: tracking first, then lowest scores, each once": one client tracking-issue, scores 20, 35, 41, 42 → `[tracking, 20, 35, 41]`, with the tracking item's label `"Ads spending, no conversions tracked"`.
  - "a new client is never in either list" (Review Focus 1): a `no-data` row → trend `{ kind: "new" }`, absent from both lists.
  - "uncovered figures have null prior": coverage `{ forms: false }` → `leadsPrior === null`, and `kpiCovered.leads === false`.
  - "spending, no results": spend 100, results 0 → flag `"no-results"`; spend 99.99 → null.
  - "cost per result up 50% with ≥ 3 prior results": spend 300 / results 3 vs prior 200 / 4 → `"cpr-up"`; with prior results 2 → null.
  - "flagged campaigns first": order as in the rules.
  - "unnamed FB campaign with spend and no results is flagged" (Review Focus 3): name null, spend 150, results 0 → flag `"no-results"`, name stays null (the UI shows "Unnamed campaign").
- [ ] **Step 2:** Run `npx jest src/lib/analytics/__tests__/overview-board.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `buildOverviewBoard` and move `pickHeadline` → `pickDriver`.
- [ ] **Step 4:** Run the same command plus `npx jest src/lib/analytics`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(analytics): overview board builder (lists, flags, coverage)`.

### Task 7: `getOverviewBoard` action

**Files:**
- Modify: `src/actions/analytics.ts`
- Test: `src/actions/__tests__/analytics-overview-board.test.ts` (new; same mocks as `analytics-agency-access.test.ts`)

**Interfaces:**
- Produces:
  ```ts
  export type OverviewBoardResult = { configured: boolean; windowLabel: string; board: OverviewBoard | null };
  export async function getOverviewBoard(windowKey?: AnalyticsWindow, customRange?: CustomRange): Promise<OverviewBoardResult>;
  ```
  - `requireAnalyticsAccess()`. `client` → `board: null`. Store not configured → `configured: false, board: null`.
  - `clientsInView(access, null)`. `agencyEmpty || !store` → `board: null`.
  - One `withStore(store, q => Promise.all([readCoverage, readHealthInputs, readClientRows, readCampaigns, readChannelTotals, readAiTraffic]))`, then `buildClientHealth` with `coveredPresence` and project fields set to null, then `buildOverviewBoard`.

- [ ] **Step 1: Write the failing tests:**
  - "CLIENT users get no board".
  - "an agency with no active clients gets no board" (Review Focus 2).
  - "an agency's board holds only its own clients and no project ids": the mocked `loadPortalStoreClients` returns agency A's two clients. Expect board client ids ⊆ A's, and `JSON.stringify(result)` not to contain `"projectId"`.
  - "team sees every agency's clients": the mocked `loadStoreClients` returns A's and B's clients, so both appear.
- [ ] **Step 2:** Run `npx jest src/actions/__tests__/analytics-overview-board.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it.
- [ ] **Step 4:** Run the same command plus `npx jest src/actions/__tests__/analytics-`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(analytics): getOverviewBoard for team and agencies`.

### Task 8: KPI row, Improving / Needs attention, AI search traffic card

**Files:**
- Modify: `src/components/analytics/overview/kpi-cards.ts`
- Modify: `src/components/analytics/source-primitives.tsx` (`DeltaPill` cap)
- Create: `src/components/analytics/overview/ClientListsCards.tsx` (`ImprovingCard`, `NeedsAttentionCard`)
- Create: `src/components/analytics/overview/AiTrafficCard.tsx`
- Test: `src/components/analytics/__tests__/overview-all.test.ts`, `src/components/analytics/__tests__/primitives.test.ts`

**Interfaces:**
- `kpiCards(kpis, sparks, mode, links = null, board: { aiVisits: { current: number; prior: number } ; kpiCovered: KpiCoverage } | null = null)`.
  - `"all"` order and labels: `Leads`, `Cost per lead` (invert; "—" without leads or spend), `Ad spend`, `Search clicks`, `Website sessions`, `AI visits`.
  - `prior` is `null` when `board?.kpiCovered[key]` is false. AI visits reads "—" while `board` is null.
  - `"one"` is unchanged.
- `DeltaPill`: a change ≥ 999 renders "+999%+", ≤ −999 renders "−999%+".
- `ImprovingCard({ items, onOpenClient })` and `NeedsAttentionCard({ items, onOpenClient })`.
  - Empty copy: "No client is clearly improving this period." / "Nothing needs attention."
  - Each line: initials tile, name, score or label, driver as `"Traffic +34"` (group labels Rank / Traffic / Leads / Ads).
- `AiTrafficCard({ ai, windowLabel, onOpenClient })`.
  - Subtitle: "Visits from ChatGPT, Perplexity, Gemini and other AI assistants".
  - Shows total + change (prior null when `!ai.covered`), `BarList` of top sources, top clients.
  - Footnote when `clientsWithoutGa > 0`: "N clients have no Google Analytics linked" (singular "1 client has").
  - Empty: "No visits from AI assistants this period."

- [ ] **Step 1: Write the failing tests:**
  - Replace "six cards in the agreed order" with the new `"all"` labels.
  - "uncovered KPI has no change": `kpiCovered.leads=false` → Leads card `prior === null`.
  - "AI visits reads — before the board loads".
  - `primitives.test.ts`, "change caps at 999%": current 500, prior 1 → markup contains "+999%+".
  - "lists render their empty copy", "needs attention shows the tracking label", and "AI card footnote counts clients without Google Analytics", all via `renderToStaticMarkup`.
- [ ] **Step 2:** Run `npx jest src/components/analytics/__tests__/overview-all.test.ts src/components/analytics/__tests__/primitives.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it with existing primitives (`AnalyticsCard`/`ChartCard`, `BarList`, `SourceKpiCard`, `StatusPill`) and analytics tokens only.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(analytics): overview KPI row, improving / needs attention, AI search card`.

### Task 9: Campaigns card, clients table, page wiring, docs

**Files:**
- Create: `src/components/analytics/overview/CampaignsCard.tsx`
- Create: `src/components/analytics/overview/ClientsBoardTable.tsx`
- Modify: `src/components/analytics/overview/OverviewAllClients.tsx`
- Modify: `src/components/analytics/AnalyticsOverviewView.tsx`
- Delete if no other importer (grep first): `HealthCountTrio.tsx`, `TopMoversTable.tsx`, `PerformanceScoresCard.tsx`
- Modify: `.claude/rules/analytics-ui.md`, `.claude/rules/analytics-scoring.md`
- Test: `src/components/analytics/__tests__/overview-all.test.ts`

**Interfaces:**
- `CampaignsCard({ channels, campaigns, onOpenCampaign })`.
  - Channel lines (Google Ads, Facebook Ads, Local Services Ads; only those present), each with spend, results, cost per result and change.
  - Table: Campaign ("Unnamed campaign" for null), Client, Channel, Spend, Results, Cost per result, Change (cost per result, `invertDelta`).
  - Top 10 rows by default, plus a "Show all" button that toggles to all.
  - Flag pills: "Spending, no results" and "Cost per result up".
  - Empty: "No ad campaigns in this period."
  - `onOpenCampaign(clientId, channel)` opens `?clientId=…&source=google-ads|facebook-ads`; agencies go through `resolveSource`.
- `ClientsBoardTable({ clients, windowLabel, onOpenClient })`.
  - Columns: Client, Trend, Driver, Leads, Cost per lead, Ad spend, Search clicks.
  - Trend: a score plus a tier pill (Star / Growing / Stable / At-risk / Critical), "New" (title "Not enough history yet"), or "Check tracking".
  - Leads and Search clicks show change (prior null → "—"). Zeros render as "—".
  - Clickable headers sort; default Leads desc; sorting by Trend puts new and tracking rows last.
  - Rows open the client (keyboard: Enter / Space), as today.
- `OverviewAllClients({ kpis, detailed, board, windowLabel, onOpenClient, onOpenCampaign })`, laid out per the spec:
  - KPI row.
  - Grid of Improving | Needs attention | AI search traffic.
  - Campaigns.
  - Clients table.
  - `board === null` while loading → a skeleton for everything under the KPI row.
  - The Search clicks chart, Top clients and Ad spend donut are removed. Keep `KpiRow` and `AdSpendDonut` exports only if `OverviewOneClient` uses them.
- `AnalyticsOverviewView`:
  - Loads `getOverviewBoard(data.window, customRange)` when `clientId == null` (team and agency), keyed by `dataKey` like `detailed`.
  - Stops rendering `PerformanceScoresCard`, `HealthCountTrio` and `TopMoversTable`, and drops the `getClientHealth` effect if nothing else reads `healthResult`.
  - Keeps `AiInsightBanner`, `HeadlineReadCard`, `KeyFindingsCard` and Re-run for `portfolio` (team only). Re-run also refetches the board.

- [ ] **Step 1: Write the failing tests** in `overview-all.test.ts`:
  - "clients table sorts by leads and shows New for unrated".
  - "campaigns card shows 10 rows, flags first, and Unnamed campaign".
  - "loading board renders skeleton, not empty states".
  - "empty board renders every empty state" (Review Focus 2: `clients: []`, `campaigns: []`, AI zeros).
  - "no Magnet text": the markup of a full board does not match `/magnet/i`.
- [ ] **Step 2:** Run `npx jest src/components/analytics/__tests__/overview-all.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the components and the wiring, and delete the unused team cards. Update the two rules files:
  - `analytics-ui.md`: the "Overview, all clients" bullet, the team sections list, and the Files list.
  - `analytics-scoring.md`: coverage masking, and Health Score shown to agencies on the board.
- [ ] **Step 4:** Run `npx jest src/components/analytics src/lib/analytics src/lib/analytics-store src/actions/__tests__/analytics-`, then `npx tsc --noEmit` and `npm run lint`. Expected: all PASS, with no new lint errors.
- [ ] **Step 5: Browser check.** Start the dev server with `.env` on `platform_dev` and `OUTBOUND_MODE=off`. Open `/analytics` as the team and `/portal/analytics` as an agency user, in light and dark mode. Confirm:
  - every card renders;
  - a row opens its client, and a campaign row opens the right tab;
  - a client with no earlier data shows "New" and "—";
  - the agency view lists only its own clients and has no AI insight or Overall analysis.

  Take screenshots for the PR.
- [ ] **Step 6:** Commit: `feat(analytics): all clients board (campaigns, clients by trend and results)`.
