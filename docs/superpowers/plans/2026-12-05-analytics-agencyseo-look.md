# Analytics in the agencyseo.ai look: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/analytics` (team, one agency picked) and `/portal/analytics` look and read like the approved v2 mockup (agencyseo.ai style) in light and dark, with the data unchanged.

**Architecture:** The shared analytics pieces are restyled in place (`.analytics-stage` CSS, `source-primitives.tsx`, `charts.tsx`, `SourceTabsBar`, `source-registry.ts`), so every source view and the portal client page follow. The page shell (panel and dark band) and both Overview bodies are rebuilt as small, prop-driven components. One new read, `getClientHighlights`, reuses the client report's month history and weekly ranking readers.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4, lucide-react, Jest (node env, `renderToStaticMarkup` for component tests).

**Spec:** `docs/superpowers/specs/2026-12-05-analytics-agencyseo-look-design.md`. Mockup: `D:\Magnet Marketing\magnetos\grey-platform\.superpowers\brainstorm\analytics-redesign\analytics-v2.html` (main checkout, not in git). Open it next to every UI task.

## Global Constraints

- Work in the worktree `.claude/worktrees/analytics-look`, branch `feat/analytics-agencyseo-look` (from local `staging` at 44f1b05c).
- `.env` points at `platform_dev` with `OUTBOUND_MODE=off` (checked). `npm test`, `npx tsc --noEmit`, `npm run lint` and `npm run dev` are allowed. No `npx prisma` (no schema change).
- **Commits:** only once Jom has said to commit on this branch. Stage named files only. Message prefixes `design(analytics):` / `feat(analytics):` / `refactor(reports):`, with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- **Light and dark:** use semantic tokens. The only raw colours allowed are the series red `#E5383B`, its fill, and the existing `--chart-rank-1..4` greens.
- **Font:** Outfit (inherited `--font-sans`). Remove the Geist override inside `.analytics-stage`. No uppercase tracked labels anywhere in the analytics surface.
- **Copy:** sentence case, full source names (Search Console, Google Analytics, Business Profile, Google Ads, Local Services Ads, Facebook Ads). Never "Magnet", "MagnetOS", "GADS", "GSC", "GHL" on screen. Missing data shows "—", never 0.
- **Agency viewer:** keep `AGENCY_HIDDEN_SOURCES` and every refusal in `src/actions/analytics.ts` exactly as they are.
- `<main className="app-canvas">` stays the only scroll container: no `overflow-auto` on page wrappers.
- Don't touch `AgencySummaryView`, `src/components/client-report/**` or `/r/`.

## Review Focus

1. **Client with no data, or a source not connected:** KPI cards show "—" plus the reason (not 0), and charts and tables with no rows show their empty line. Owned by Task 7 and Task 8.
2. **Switching clients quickly:** the highlight cards must never show client A's numbers under client B. Responses are keyed by client id, and a stale response is dropped. Owned by Task 8.
3. **7-day window or a single-day series:** sparklines with fewer than 2 points render nothing (no NaN path). Owned by Task 4.
4. **Long client names and URLs** in the band, tables and bar lists truncate with an ellipsis and don't widen the panel. Owned by Task 6 and Task 7.
5. **An agency opening a foreign `clientId`, or `getClientHighlights` throwing "Forbidden":** the page falls back to the Overview or hides the highlight cards, with no error box and no crash. Owned by Task 2 and Task 8.

---

### Task 1: Report month helpers and `readClientHighlights`

**Files:**
- Create: `src/lib/reports/months.ts`, `src/lib/reports/highlights.ts`
- Modify: `src/lib/reports/client-report.ts` (import the moved helpers; no behaviour change)
- Test: `src/lib/reports/__tests__/highlights.test.ts` (existing `client-report.test.ts` must still pass)

**Interfaces:**
- Produces from `months.ts`, moved verbatim from `client-report.ts` and exported:
  - `ym`, `monthStart`, `shiftMonth`, `lastMonths`, `pickMonth`
  - `monthWindow(month): WindowRange`, `historyWindow(start, end): WindowRange`
  - `firstFullMonth(daily): { month; clicks } | null`
  - `MAX_LOOKBACK_MONTHS = 18`

  `client-report.ts` re-exports `lastMonths` and `pickMonth` so existing imports keep working.
- Produces from `highlights.ts`:
  ```ts
  export type ClientHighlights = {
    beforeAfter: { fromMonth: string; from: number; toMonth: string; to: number } | null;
    rankings: Rankings | null; // from @/lib/reports/sections
  };
  export async function readClientHighlights(store: StoreClient, access: ReadAccess, now?: Date): Promise<ClientHighlights>
  ```

- [ ] **Step 1: Write the failing tests.** Mock `@/lib/analytics-store/read` the way `client-report.test.ts` does (`withStore` runs the callback, `readSearchAndProfile`, `readWeeklyQueryPositions` as jest fns).
  - `it("before/after runs from the first full month to the last full month")`: with `now = 2026-12-05` and gsc.daily covering 2026-06-01..2026-11-30 at 10 clicks/day for June and 40/day for November → `{ fromMonth: "2026-06", from: 300, toMonth: "2026-11", to: 1200 }`.
  - `it("no before/after with fewer than two full months")`: data only in November → `beforeAfter: null`.
  - `it("no before/after when Search Console isn't connected")`: client without `GOOGLE_GSC` → `beforeAfter: null`, and `readSearchAndProfile` is not called.
  - `it("rankings cover the last 4 full weeks ending 3 days ago")`: `readWeeklyQueryPositions` is called with `currentStart "2026-11-04"`, `currentEnd "2026-12-02"` and `buildRankings(…, 4)` is used, so 4 weeks come back.
  - `it("one failing part leaves the other")`: `readWeeklyQueryPositions` rejects → `rankings: null`, `beforeAfter` still set. Same the other way round.
- [ ] **Step 2: Run** `npx jest src/lib/reports/__tests__/highlights.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Move the helpers into `months.ts` and implement `readClientHighlights`.**
  - **Before vs after:** `historyWindow(shiftMonth(latest, -MAX_LOOKBACK_MONTHS), latest)` with `latest = lastMonths(now)[0]`, then `readSearchAndProfile(q, withoutHighLevel(store), win)`. Set `from` from `firstFullMonth(daily)`, and `to` = the sum of `latest`'s daily clicks. Null unless `from.month < latest` and `to > 0`.
  - **Rankings:** the window ends at UTC today minus 3 days (exclusive), starts 28 days earlier, and `prior*` mirrors it. Then `buildRankings(tracked, rows, 4)`.
  - Run both parts through `withStore(access, …)`, each in its own try/catch that logs `[highlights] <part> failed` and returns null.
- [ ] **Step 4: Run** `npx jest src/lib/reports`. Expected: PASS, including `client-report.test.ts`.
- [ ] **Step 5: Commit** (once allowed): `refactor(reports): share month helpers; add client highlights reader`.

### Task 2: `getClientHighlights` server action

**Files:**
- Modify: `src/actions/analytics.ts`
- Test: `src/actions/__tests__/analytics-highlights.test.ts` (copy the mock setup from `analytics-agency-access.test.ts`, plus mock `@/lib/reports/highlights`)

**Interfaces:**
- Consumes: `readClientHighlights` and `ClientHighlights` (Task 1); `requireOneClientWithAccess` and `storeAccessFor` (existing).
- Produces: `export async function getClientHighlights(clientId: string): Promise<ClientHighlights>`. Export the type too: `export type { ClientHighlights } from "@/lib/reports/highlights"`. The `use-server-exports` guard needs the `from`.

- [ ] **Step 1: Write the failing tests:**
  - `it("agency B reads its own client on the tenant login")`: portalAuth agency B, `getClientHighlights("b1")` → `readClientHighlights` called with the client `b1` without its GHL source, and `storeAccessFor` called with `{ team: false }`.
  - `it("agency B can't read agency A's client")`: `getClientHighlights("a1")` rejects with /Forbidden/, and `readClientHighlights` is not called.
  - `it("an admin reads any client on the team login")`: auth ADMIN, no portal → `storeAccessFor` with `{ team: true }`.
  - `it("signed-out users are refused")`: both auths null → rejects.
- [ ] **Step 2: Run** `npx jest src/actions/__tests__/analytics-highlights.test.ts`. Expected: FAIL (not exported).
- [ ] **Step 3: Implement.** `const { client, access } = await requireOneClientWithAccess(clientId)`, then `readClientHighlights(client, storeAccessFor([client], { team: access.kind === "admin" }))`, the same pattern as the existing call at line ~499.
- [ ] **Step 4: Run** `npx jest src/actions`. Expected: PASS, including `use-server-exports.test.ts`.
- [ ] **Step 5: Commit:** `feat(analytics): client highlights action`.

### Task 3: Look tokens and shared primitives

**Files:**
- Modify: `src/app/globals.css` (the `.analytics-stage` block, roughly lines 1220–1580, plus the analytics tokens at roughly 830–850)
- Modify: `src/components/analytics/source-primitives.tsx`, `src/components/analytics/AnalyticsCard.tsx`
- Test: `src/components/analytics/__tests__/primitives.test.ts`

**Interfaces:**
- Produces:
  - CSS tokens, light in `:root` and dark in `.dark`, from the mockup's `:root` / `.dark` values:
    - `--an-panel`, `--an-sunk`, `--an-line`
    - `--an-series: #E5383B`, `--an-series-fill` (light `rgba(229,56,59,.14)`, dark `.22`)
    - `--an-up` (light `#16A34A`, dark `#34D27A`), `--an-down` (light `#DC2626`, dark `#F87171`)
    - `--an-grey`, `--an-shadow-panel`, `--an-shadow-card`
  - Classes `.an-panel` (24 px radius, panel shadow, 14 px padding), `.an-card` (18 px radius, hairline, card shadow, 16/18 px padding), `.an-trend.up|.down`.
  - `DeltaPill` keeps its signature, so all call sites stay as they are. It renders `<span class="an-trend up|down">` with a lucide `TrendingUp` / `TrendingDown` icon and `12.3%`, using one decimal under 100 % and a whole number from 100 % up. Neutral cases render `<span class="an-trend">—</span>`.
  - `SourceKpiCard` gains `spark?: number[]`, rendered with `<MiniArea values={spark} />` (Task 4). The label is 14 px `text-muted-foreground` in sentence case, and the value is 26 px bold, with the delta inline after it.
  - `ChartCard`, `TableCard`: 16 px semibold title, muted 13.5 px subtitle, no header border, `.an-card`.
  - `SectionTitle`: `<h2>`, 17 px semibold, no icon eyebrow or gradient rule. It keeps the `right` slot.
  - `Th`: sentence-case 13 px muted, no `uppercase` / `tracking-*`.
  - `BarList` / `ProgressBar` fill `var(--an-series)` on `var(--an-sunk)`.
  - `AnalyticsCard` variants map to `.an-card`.
- CSS removals inside `.analytics-stage`: the Geist `--font-sans` / `font-family` override, the `.pill` mono rule and the `.dark`-only flat-card overrides (now `.an-card` for both modes).

- [ ] **Step 1: Write the failing tests** (`renderToStaticMarkup`):
  - `it("DeltaPill shows an up trend with one decimal")`: `current 114, prior 100` → markup contains `an-trend up` and `14.0%`.
  - `it("DeltaPill inverts for cost metrics")`: `current 90, prior 100, invertDelta` → `an-trend up`.
  - `it("DeltaPill shows a dash with no prior")` → `an-trend` and `—`.
  - `it("SourceKpiCard has no uppercase label and draws a sparkline")`: markup doesn't match `/uppercase|tracking-\[/`, and contains `<path` when `spark=[1,3,2]`.
- [ ] **Step 2: Run** `npx jest src/components/analytics/__tests__/primitives.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the CSS and the primitive changes above. (`MiniArea` comes in Task 4. Do Task 4's Step 3 first if you're working sequentially, or stub the import.)
- [ ] **Step 4: Run** the same test, then `npx tsc --noEmit`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit:** `design(analytics): agencyseo.ai look tokens and shared cards`.

### Task 4: Charts in the new look

**Files:**
- Modify: `src/components/analytics/charts.tsx`
- Test: `src/components/analytics/__tests__/charts.test.ts`

**Interfaces:**
- Produces:
  - `export function MiniArea({ values, height = 40 }: { values: number[]; height?: number }): JSX.Element | null`. It draws a smooth red line (`smoothPath`, already in the file) over a vertical gradient from `--an-series` at 28 % to 0, with `preserveAspectRatio="none"` and `vector-effect="non-scaling-stroke"`. It returns null when `values.length < 2` or every value is 0.
  - `AreaSparkline` / `DualLineChart`: the main series stroke is `var(--an-series)` (2.4 px), with the gradient fill under it and the comparison series grey dashed (`stroke-dasharray 5 5`, `var(--muted-foreground)`). Gridlines are solid `var(--an-line)`, and the glow filter goes. `accent` / `aAccent` / `bAccent` stay, but the defaults change: `aAccent` red, `bAccent` grey.
  - `ShareDonut` uses the red shades `#E5383B`, `#F28B8C`, `#F9C7C8`, then `var(--an-grey)` for the rest.

- [ ] **Step 1: Write the failing tests:**
  - `it("MiniArea draws nothing for fewer than two points")`: `values=[5]` → `""`.
  - `it("MiniArea draws nothing for an all-zero series")`.
  - `it("MiniArea draws a path with no NaN")`: `values=[1,2,3,2]` → contains `<path` and doesn't contain `NaN`.
- [ ] **Step 2: Run** `npx jest src/components/analytics/__tests__/charts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `MiniArea` and the colour and grid changes above.
- [ ] **Step 4: Run** the test, plus Task 3's test. Expected: PASS.
- [ ] **Step 5: Commit:** `design(analytics): red series charts and MiniArea sparkline`.

### Task 5: Registry and tabs

**Files:**
- Modify: `src/components/analytics/source-registry.ts`, `src/components/analytics/SourceTabsBar.tsx`, the `.src-nav*` rules in `globals.css`
- Test: `src/components/analytics/__tests__/source-tabs.test.ts`

**Interfaces:**
- Produces:
  - `SourceMeta` drops `short`. `Icon: LucideIcon` becomes required: Overview `House`, Search Console `Search`, Google Analytics `Activity`, Business Profile `MapPin`, Google Ads `Megaphone`, Local Services Ads `ShieldCheck`, Facebook Ads `Facebook`. The other team sources keep their current Icon.
  - `color` stays in the type, but tabs and tiles no longer use it.
  - Labels: `ga` "Google Analytics", `gbp` "Business Profile", `lsa` "Local Services Ads", `gsc` "Search Console", `llm` "AI search traffic".
  - `SourceTabsBar` keeps its props. With `links` set, an unconnected tab is no longer hidden: it renders greyed with `aria-disabled="true"`, label `"<label> (not connected)"`, and no click handler. The active tab is `bg-[var(--an-sunk)]` with a red icon. The "JUMP TO" eyebrow and the glow underline go.
  - New pure export: `export function tabState(id: SourceId, links: PlatformLinks | null): "on" | "off"`.

- [ ] **Step 1: Write the failing tests:**
  - `it("tabs use full names, never abbreviations")`: render `SourceTabsBar` with active `overview`, `hiddenIds = AGENCY_HIDDEN_SOURCES` (export it from a new `src/components/analytics/agency-sources.ts`, moved out of `AnalyticsOverviewView`) → markup contains "Search Console" and "Local Services Ads", and doesn't match `/>(GSC|GADS|GHL|Bing)</`.
  - `it("an unconnected source is greyed, not hidden")`: links with `fb: false` → contains `Facebook Ads (not connected)` and `aria-disabled="true"`.
  - `it("tabState")`: `gsc` with `gsc: true` → "on", `google` with `googleAds: false` → "off", `links` null → "on".
- [ ] **Step 2: Run** `npx jest src/components/analytics/__tests__/source-tabs.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the changes above, and update `BySourceGrid` / `PortalAnalytics` imports if they read `short`.
- [ ] **Step 4: Run** the test and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit:** `design(analytics): full-name tabs with icons`.

### Task 6: Page shell (panel and band), overview routing

**Files:**
- Create: `src/components/analytics/AnalyticsBand.tsx`, `src/components/analytics/overview-routing.ts`
- Modify: `src/components/analytics/AnalyticsOverviewView.tsx`, `ClientFilterChip.tsx` and `AnalyticsWindowToggle.tsx` (add `tone?: "default" | "band"` for the dark-band style: `border-white/15 bg-white/5 text-white`, 12 px radius)
- Test: `src/components/analytics/__tests__/overview-routing.test.ts`, `src/components/analytics/__tests__/band.test.ts`

**Interfaces:**
- Produces:
  - `AnalyticsBand({ title, subtitle, tile, right }: { title: string; subtitle: string; tile: { kind: "icon" } | { kind: "initials"; text: string }; right?: ReactNode })`. `title` and `subtitle` get `truncate`. The icon tile is red-gradient `LineChart`. The initials tile is a dark gradient with 1–2 uppercase letters.
  - `initialsOf(name: string): string`: first letters of the first two words, falling back to the first two letters.
  - `overview-routing.ts`:
    - `resolveSource(requested: SourceId, opts: { clientId: string | null; agency: boolean }): SourceId`. It returns "overview" when there's no client, or when the viewer is an agency and the source is in `AGENCY_HIDDEN_SOURCES`; otherwise `requested`.
    - `showTabs(clientId: string | null): boolean`, which is `clientId != null`.
  - `AnalyticsOverviewView` renders `<div className="analytics-stage"><div className="an-panel">` with the band, then the tabs (only when `showTabs`), then the body. The band gets the picker and window toggle with `tone="band"`.
    - Removed: the LIVE eyebrow, the "Marketing performance" hero, the "not yet linked to a project" banner and the "SEO-weighted period-over-period" subtitle (now "Compared with the previous period").
    - Overview body: `<OverviewAllClients>` (Task 7) without a client, `<OverviewOneClient>` (Task 8) with one. Then, team only and without a client, the existing AI insight, Overall analysis and Client health sections.
    - Imports of `AnalyticsKpiGrid`, `LeadsDailyCard`, `ConversionFunnel`, `BySourceGrid` and `RankCompareCard` are removed. Delete each file if nothing else imports it (`grep -r`), and its test too.
  - Subtitles: all clients `All ${n} clients, compared with the previous period` (n = `clientOptions.length`); one client → the client's website host, or nothing.

- [ ] **Step 1: Write the failing tests:**
  - `resolveSource("gsc", { clientId: null, agency: false })` → "overview".
  - `resolveSource("bing", { clientId: "c1", agency: true })` → "overview".
  - `resolveSource("gsc", { clientId: "c1", agency: true })` → "gsc".
  - `initialsOf("Summit Roofing Co.")` → "SR". `initialsOf("acme")` → "AC".
  - `AnalyticsBand` with a 200-character title → markup contains `truncate` and no "Magnet".
- [ ] **Step 2: Run** `npx jest src/components/analytics/__tests__/overview-routing.test.ts src/components/analytics/__tests__/band.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the band, routing and shell changes. `handleSourceChange` and the initial state use `resolveSource`, and changing the client to "All clients" resets the source to "overview".
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit:** `design(analytics): panel and band shell, tabs only for one client`.

### Task 7: Overview, all clients

**Files:**
- Create: `src/components/analytics/overview/OverviewAllClients.tsx`, `src/components/analytics/overview/kpi-cards.ts`
- Test: `src/components/analytics/__tests__/overview-all.test.ts`

**Interfaces:**
- Consumes: `SourceKpiCard` with `spark` (Task 3), `AreaSparkline`, `ShareDonut`, `MiniArea` (Task 4), `BarList` (Task 3), `deriveKpiSparklines` (existing), `ClientRow`, `OverviewKpis`, `DetailedAnalytics`.
- Produces:
  - `kpiCards(kpis: OverviewKpis, sparks: ReturnType<typeof deriveKpiSparklines>, mode: "all" | "one"): { key: string; label: string; value: string; current: number | null; prior: number | null; invert?: boolean; spark: number[] }[]`. It returns six cards in this order: Search clicks, Impressions, Profile actions, Website sessions, Leads, then the last card:
    - `all` → Ad spend.
    - `one` → Cost per lead (`spend / leads`, `invert`), or Ad spend when `leads.current === 0`.

    Values use the existing `fmtNum` / `fmtMoney`. Profile actions with `gbpActions.hasData === false` → value "—", `current: null`.
  - `OverviewAllClients({ kpis, clients, detailed, windowLabel, onOpenClient }: { kpis: OverviewKpis; clients: ClientRow[]; detailed: DetailedAnalytics | null; windowLabel: string; onOpenClient: (id: string) => void })`, laid out as in the mockup's "All clients" screen:
    - **KPI row:** six cards in a `grid-cols-6`, `max-[1100px]:grid-cols-3`, `sm:` 2-column grid.
    - **Row** (`1.7fr 1fr 1fr`, 1 column under 1100 px):
      - "Search clicks, all clients" `AreaSparkline` from `detailed.gsc.daily`, comparison `detailed.gsc.dailyPriorClicks`.
      - "Top clients" `BarList`: the top 5 by `gscClicks`, names truncated.
      - "Ad spend" `ShareDonut`: Google Ads `kpis.spend.google` and Facebook Ads `kpis.spend.fb`, or "No ad spend in this period" when both are 0.
    - **Clients table** (`TableCard`, `maxHeight={null}`):
      - Columns: Client (initials tile + name), Search clicks, Sessions, Leads, Ad spend. Zero leads and zero spend show "—".
      - Sorted by search clicks, descending.
      - Each row is a `<button>`-backed row (keyboard focusable) calling `onOpenClient`.

- [ ] **Step 1: Write the failing tests:**
  - `it("six cards in the agreed order")`: `kpiCards(k, s, "all").map(c => c.label)` → `["Search clicks","Impressions","Profile actions","Website sessions","Leads","Ad spend"]`.
  - `it("cost per lead in one-client mode, ad spend when there are no leads")`: one mode with leads 47 and spend 1840 → the last card is `Cost per lead` / `$39.15` / `invert: true`. With leads 0 → `Ad spend`.
  - `it("profile actions without data show a dash")`.
  - `it("clients table sorts by clicks and shows dashes for no leads")`: render with 3 rows → the first name in the markup is the highest clicks, and it contains "—" for a row with `leads: 0`.
  - `it("never says Magnet")`: markup doesn't match `/magnet/i`.
- [ ] **Step 2: Run** `npx jest src/components/analytics/__tests__/overview-all.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the cards, layout and table above.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(analytics): all-clients overview in the agencyseo.ai look`.

### Task 8: Overview, one client, with highlight cards

**Files:**
- Create: `src/components/analytics/overview/OverviewOneClient.tsx`, `src/components/analytics/overview/BeforeAfterCard.tsx`, `src/components/analytics/overview/KeywordRankingsCard.tsx`, `src/components/analytics/overview/use-highlights.ts`
- Test: `src/components/analytics/__tests__/overview-one.test.ts`

**Interfaces:**
- Consumes: `getClientHighlights` and `ClientHighlights` (Task 2), `kpiCards(…, "one")` (Task 7), `Rankings` and the rank colours `var(--chart-rank-1..4)` (same buckets and labels as `src/components/client-report/RankingsCard.tsx`).
- Produces:
  - `useHighlights(clientId: string | null): ClientHighlights | null`:
    - Calls `getClientHighlights` once per client id and keeps `{ forId, result }`.
    - Returns the result only when `forId === clientId`.
    - On rejection, including Forbidden, it returns `{ beforeAfter: null, rankings: null }` and logs nothing to the UI.
  - `BeforeAfterCard({ data }: { data: NonNullable<ClientHighlights["beforeAfter"]> })`:
    - Title "Before vs after", subtitle `Monthly, since ${monthName(fromMonth)}`.
    - One figure, "Search clicks per month": the `from` value muted, `→`, the `to` value in `var(--an-up)` if `to >= from`, else in default foreground. Under it, `June → November`.
  - `KeywordRankingsCard({ data }: { data: Rankings })`:
    - Title "Keyword rankings", subtitle "Last 4 full weeks".
    - Weekly stacked bars (top 3 / 4 to 10 / 11 to 20 / below 20), with a legend and two counts: "Top 3" `top3`, "Top 10" `top10`.
  - `OverviewOneClient({ clientId, kpis, detailed, windowLabel })`, laid out as in the mockup's "One client: Overview" screen:
    - **KPI row:** six cards (`kpiCards` "one").
    - **Before vs after** card, when the highlight data has it.
    - **Row** (`1.7fr 1fr 1fr`):
      - "Performance trend" `AreaSparkline` (gsc daily clicks, prior dashed).
      - "Top searches" `BarList`: top 5 of `detailed.gsc.topQueries` by clicks.
      - "Leads": the big number plus `DeltaPill`, then "This period" red bar and "Previous period" grey bar, scaled to `max(current, prior)`, or "No leads in this period".
    - **Keyword rankings** card, when present.
    - **Row** (`1.6fr 1fr`):
      - "Business Profile actions" table: Calls, Direction requests, Website clicks from `detailed.gbp.summary.current` / `.prior`, each with a `DeltaPill`. Hidden when `!detailed.gbp.connected`.
      - "Ad spend" donut: Google Ads / Facebook Ads, hidden when both are 0.

- [ ] **Step 1: Write the failing tests:**
  - `it("no before/after card without data")`: `OverviewOneClient` rendered with highlights `null` → markup doesn't contain "Before vs after". (Test the pure part: export `OneClientBody({ …, highlights })` and keep the hook in the wrapper.)
  - `it("before/after shows months and values")`: `BeforeAfterCard` with `{fromMonth:"2026-06",from:410,toMonth:"2026-11",to:1284}` → contains "410", "1,284", "June" and "November".
  - `it("keyword rankings show top 3 and top 10")`: weeks with known numbers → contains the counts and four bars per week.
  - `it("profile actions table hidden when the profile isn't connected")`.
  - `it("leads bars scale to the larger period")`: current 47, prior 36 → widths `100%` and `77%` (rounded).
  - `useHighlights` race: covered by the pure guard `pickForClient(state, clientId)`. Test: `pickForClient({forId:"a",result:R}, "b")` → null, and `(…, "a")` → R.
- [ ] **Step 2: Run** `npx jest src/components/analytics/__tests__/overview-one.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the hook, cards and body above.
- [ ] **Step 4: Run** the test, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(analytics): one-client overview with before/after and keyword rankings`.

### Task 9: Source views, portal client page, docs

**Files:**
- Modify:
  - `src/components/analytics/source-views/*.tsx`: drop uppercase / tracking classes and `meta.color` styling. `GscView` gets the report layout.
  - `src/components/analytics/SourceHeader.tsx`
  - `src/components/portal/PortalKpiStrip.tsx`
  - `.claude/rules/analytics-ui.md` (rewrite the "Source switcher" and "Design system" sections to this look; keep it under 40,000 characters)
  - `docs/ui-patterns.md` (add an "Analytics surface" note with the `.an-panel` / `.an-card` / `--an-*` recipe)
- Test: `src/components/analytics/__tests__/no-eyebrows.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `SourceHeader({ meta, scopeLabel, subtitle, right })` keeps its props and renders one row: a 30 px `.an-sunk` icon tile with a red icon, the 18 px semibold `meta.label`, the muted subtitle, and the right slot. No colour plate, no scope pill (the band names the client).
  - `GscView`, mockup screen 3:
    - Two `ChartCard`s side by side: Impressions and Clicks, each `AreaSparkline` with the prior series dashed and the total plus `DeltaPill` in `right`.
    - Then four `SourceKpiCard`s with `spark`: Impressions, Clicks, Click rate, Average position (invert).
    - Then "Top pages" and "Top searches" tables, each number with its `DeltaPill` under it.
    - The existing extra sections (branded split, striking keywords, movement, CTR outliers) stay below in the new primitives.
  - `PortalKpiStrip` renders `SourceKpiCard`s.

- [ ] **Step 1: Write the failing test** `no-eyebrows.test.ts`. Read every file in `src/components/analytics/source-views/`, `src/components/analytics/overview/`, `source-primitives.tsx`, `SourceHeader.tsx`, `SourceTabsBar.tsx` and `AnalyticsOverviewView.tsx`, and assert that none matches `/\buppercase\b/`, `/>\s*(GSC|GADS|GHL)\s*</` or `/Marketing performance|linked to a project|SEO-weighted/`.
- [ ] **Step 2: Run** `npx jest src/components/analytics/__tests__/no-eyebrows.test.ts`. Expected: FAIL, listing the offending files.
- [ ] **Step 3: Implement** the view cleanups, the `GscView` layout, `SourceHeader` and `PortalKpiStrip`, then update the two docs.
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit` and `npm run lint`. Expected: all green (if a failure also fails on `staging`, report it, don't fix it here).
- [ ] **Step 5: Commit:** `design(analytics): source views and portal client page in the new look`.

### Task 10: Browser check

**Files:** none (fixes go back into the owning task's files and commit).

- [ ] **Step 1:** `npm run dev` from the worktree (port 3000; if the main checkout's server holds it, use `PORT=3001`). Sign in as the dev admin.
- [ ] **Step 2: Team, agency picked:** check `/analytics` in light and dark:
  - all clients;
  - one client: Overview, Search Console, Google Analytics, Business Profile, Google Ads, Local Services Ads;
  - 7 days, 30 days, month to date.

  Check against the mockup: band, panel depth, red series, no uppercase labels, "—" for missing data, long names truncate. Screenshot each.
- [ ] **Step 3: Portal:** Preview as agency, then `/portal/analytics` and `/portal/clients/<id>` in light and dark. No Bing / GHL / project banner, and no "Magnet" anywhere (also check `document.body.innerText` for /magnet/i).
- [ ] **Step 4: Pages that share the pieces:** `/analytics/billing` and a project's Analytics tab in light and dark. Fix layout breaks in this branch.
- [ ] **Step 5:** Re-run `npm test`, `npx tsc --noEmit` and `npm run lint`, then report the screenshots and results to Jom.
