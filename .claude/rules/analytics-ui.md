---
paths:
  - "src/components/analytics/**"
  - "src/app/*/analytics/**"
  - "src/actions/lsa.ts"
  - "src/lib/lsa/**"
  - "src/app/globals.css"
---

# Analytics UI: source switcher, files, design system

### Source switcher (`SourceTabsBar` + `source-registry.ts` + `source-views/`)
The analytics layout is built around an **in-page source switcher** instead of stacked sections. One Overview view + one dedicated per-source view; switching is local state + `?source=` URL sync.

- **Registry** (`source-registry.ts`): single source of truth for every tab. Each `SourceMeta` carries `id`, `label`, `short` (compact label rendered in the navbar — Overview / Facebook / GADS / LSA / GSC / Bing / GA / LLM / GHL / Presence; full name on hover tooltip), `subtitle`, `iconUrl` or `Icon`, identity `color`, optional `badge`, and `detailedKey` mapping to `DetailedAnalytics`. **Notable**: `ghl` is one tab combining Forms + Calls; `local` is hidden everywhere except single-client view where presence data exists.
- **Navbar** (`SourceTabsBar.tsx` + CSS in `globals.css` under `.analytics-stage .src-nav*`): flat row (Stripe / Linear style) — no card chrome, single hairline border at the bottom. Active tab gets a glowing 2px underline in the source's identity color + bold text via inline `--tab-accent` CSS variable. "JUMP TO" eyebrow + vertical hairline divider on the left. Responsive: horizontal scroll with right-edge fade mask, scroll-snap, eyebrow drops below 640px, and active tab auto-scrolls into view via `useEffect` so phone users aren't stranded.
- **Per-source views** (`source-views/{FacebookAds,GoogleAds,Lsa,Gsc,Bing,Ga,Llm,Ghl,Forms,Calls,LocalPresence}View.tsx`): each renders its own `SourceHeader` + body composed from the shared primitives. `FormsView` and `CallsView` accept `hideHeader` so `GhlView` can embed both under one combined header + "FORMS" / "CALLS" section eyebrows.
- **By-Source grid** (`BySourceGrid.tsx`): the Overview's discoverability strip. Built from a custom `GridTile` array decoupled from `SOURCES` — drops Local Presence (no headline metric), **splits the single GHL tab into two tiles** (GHL Forms purple + GHL Calls green) that both jump to the combined `ghl` tab on click. Tile icons render naked (no chip background), 32px square in the source's color.
- **Tabs / tiles per-platform link state**: when filtering to a single client, the view receives `links: PlatformLinks` (from `getClientLocalPresence` for the overview, inline on `ProjectAnalytics` for the project tab). `SourceTabsBar` hides tabs for unlinked platforms (active tab always renders); `BySourceGrid` renders unlinked tiles with grayscale icon + **"Not connected — No account linked for this client."** copy + disabled click. Linkage keys: fb_account_id, google_ads_id, lsa_customer_id, ghl_location_id, ga_id, website (GSC). Bing / LLM have no per-client signal and always render.

### Files
- **Lib (DB-facing)**: `src/lib/magnet/{db,types,queries,detailed-queries,detailed-types,health-score,analysis,analysis-types,mapping,funnel}.ts`
- **Lib (LSA live API)**: `src/lib/lsa/{oauth,api,types}.ts` — OAuth-authenticated client for Google Local Services `accountReports:search` + `detailedLeadReports:search`, with a 15-min in-memory cache. Read-only.
- **LSA actions**: `src/actions/lsa.ts` — `getLsaKpis()` server action. Fans out per LSA customer ID, optionally aggregates across multiple accounts per client. Returns `{ configured: false }` when env vars are missing.
- **LSA panel** (`src/components/analytics/LsaKpiPanel.tsx`): rendered at the top of `LsaView` when the client has ≥1 customer ID. Owns its own date range (default last 30 days, independent of the global window) and account picker (when client has multiple comma-separated `lsa_customer_id` values). Multiple LSA IDs per client are stored as a comma-separated string in the existing `clients.lsa_customer_id` column.
- **Server actions**: `src/actions/analytics.ts`
- **Pages**: `src/app/(dashboard)/analytics/{page,loading}.tsx`
- **Source registry / views**: `src/components/analytics/source-registry.ts`, `source-primitives.tsx` (`SourceKpiCard`, `ChartCard`, `TableCard`, `BreakdownCard`, `SectionTitle`, `DataTable`, `DeltaPill`, `Chip`, `ProgressBar`, `HourHeat`, `fmtNum`/`fmtMoney`/`fmtDuration`/`fmtPct`), and `source-views/*.tsx`.
- **Orchestration**: `AnalyticsOverviewView.tsx` (main `/analytics`), `project/project-analytics/ProjectAnalyticsSummaryTab.tsx` (+ `ActivityCards.tsx`, `summary-format.ts`: the project Analytics tab), `ProjectAnalyticsTab.tsx` (old per-source project tab, unmounted), `SourceTabsBar.tsx`, `SourceHeader.tsx`, `BySourceGrid.tsx`.
- **Overview widgets**: `AnalyticsKpiGrid.tsx` + `FeatureKpi.tsx`, `LeadsDailyCard`, `ConversionFunnel.tsx`, `AiInsightBanner.tsx`, `HeadlineReadCard.tsx`, `PerformanceScoresCard.tsx`, `KeyFindingsCard.tsx`, `HealthCountTrio.tsx`, `TopMoversTable.tsx`.
- **Shared**: `AnalyticsCard.tsx`, `AnalyticsWindowToggle.tsx`, `AnalyticsClientsTable.tsx`, `ClientFilterChip.tsx` (with `locked` prop for CLIENT users), `MagnetClientPicker.tsx`, `UnlinkedAnalyticsState.tsx`, `MiniSparkline.tsx`, `kpi-sparklines.ts`, `charts.tsx`.

### Design system (analytics-specific)
The dashboard lives under a `.analytics-stage` wrapper that overrides global card chrome to the **flat handoff recipe** (`rgba(24, 34, 48, 0.88)`, 12px radius, hairline border, soft ambient drop, 14px backdrop blur) — replaces the teal-tinted glass used elsewhere. Fonts inside the scope swap to Geist Sans + Geist Mono (mono reserved for `.mono`, `.font-mono`, `.pill` — tabular figures use Geist Sans + `font-variant-numeric: tabular-nums` to avoid the period-spacing artifact monospaced numerals produce).

- **`AnalyticsCard` variants** (still used inside the stage for back-compat where it composes well): `variant="elevated"` for standalone cards, `variant="container"` for cards that *contain* sub-cards — outline frame on canvas, no bg fill, prevents "card-in-card" stacking.
- **Source-view primitives** (in `source-primitives.tsx`): `ChartCard` (subtitle + right slot for chips/CTAs + heightClass-bounded body), `TableCard` (sticky `<thead>` + max-height scroll via `.analytics-table-scroll`), `SourceKpiCard` (28px tabular value + delta pill + optional context line), `SectionTitle` (eyebrow icon + uppercase tracked label + gradient hairline separator + right slot). Eyebrow pattern is applied to every cross-section divider in the source views.
- **Per-source identity color**: registered once on the `SourceMeta.color` field — used by the navbar (active underline + glow), the by-source tile icon + sparkline, the `SourceHeader` icon plate, and any inner accents. Mapping: FB → `#5b8def`, Google Ads → `--c-spend` (#d1b46f), LSA → `--c-organic` (#36d399), GSC → `--accent` (#18cfe3), Bing → `#b794f6`, GA → `#fb7185`, LLM → `--c-llm` (#f59e0b), GHL → `#c084fc` (Forms) / `--c-organic` (Calls split tile only), Local Presence → `--c-organic`.
- **Charts** (`charts.tsx`): SVG with smooth Catmull-Rom curves + Gaussian-blur glow + dashed gridlines (non-baseline rows use `strokeDasharray="2 4"`). `AreaSparkline` / `DualLineChart` use a `ResizeObserver` to render with `width={containerW}` instead of `viewBox + preserveAspectRatio="none"` so labels don't horizontally stretch on wide containers.
- **Tokens added inside `.dark` for the stage**: layered text hierarchy (`--text-0..4`), categorical brand (`--c-spend/leads/calls/organic/llm`), semantic deltas (`--pos`/`--neg`/`--warn` + `-soft` variants), accent extensions (`--accent-soft`/`--accent-line`).
