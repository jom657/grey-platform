---
paths:
  - "src/components/analytics/**"
  - "src/app/*/analytics/**"
  - "src/actions/lsa.ts"
  - "src/lib/lsa/**"
  - "src/app/globals.css"
---

# Analytics UI: page layout, source tabs, files, design system

Spec `docs/superpowers/specs/2026-12-05-analytics-agencyseo-look-design.md` (Jom, 2026-12-05): `/analytics` and `/portal/analytics` look and read like the agencyseo.ai dashboard. Both render `AnalyticsOverviewView` (`viewer="agency"` in the portal).

### Page layout
- **Panel and band.** `<div class="analytics-stage"><div class="an-panel">`: one grey panel. At its top `AnalyticsBand` (dark band): a red-gradient `LineChart` tile for all clients, or the client's initials (`initialsOf`) for one; title (client name or "All clients"), subtitle ("All N clients, compared with the previous period", or the client's website host), and on the right `ClientFilterChip` and `AnalyticsWindowToggle` with `tone="band"`.
- **Routing** (`overview-routing.ts`): `resolveSource(requested, { clientId, agency })` gives "overview" when there's no client (`AGENCY_HIDDEN_SOURCES` in `agency-sources.ts` is empty: agencies are partners and see every source for their own clients, Jom 2026-12-05). `showTabs(clientId)`: **source tabs only for one client** (Jom: "Drop them"); `?source=` with no client opens the Overview, and picking "All clients" resets the source.
- **Overview, all clients** (`overview/OverviewAllClients.tsx`): six KPI cards (`kpiCards(kpis, sparks, "all")`: Search clicks, Impressions, Profile actions, Website sessions, Leads, Ad spend), then Search clicks trend (prior dashed), Top clients (by clicks), Ad spend donut (Google Ads / Facebook Ads), then the clients table (Client, Search clicks, Sessions, Leads, Ad spend; zeros as "—"; sorted by clicks; a row opens the client). Then the AI insight, Overall analysis (Re-run refetches) and Client health, for the team and for agencies (their own clients only, tenant login, no links into team projects).
- **Overview, one client** (`overview/OverviewOneClient.tsx`): KPI cards (`"one"`: Cost per lead replaces Ad spend when there are leads, lower is better), Before vs after (`BeforeAfterCard`), Performance trend, Top searches, Leads (this vs previous period bars), Keyword rankings (`KeywordRankingsCard`, rank colours `--chart-rank-1..4`), Business Profile actions (hidden when not connected) and the Ad spend donut (hidden with no spend). The two highlight cards come from `getClientHighlights(clientId)` (`src/actions/analytics.ts` → `readClientHighlights` in `src/lib/reports/highlights.ts`, stored data only, agency on its tenant login) through `useHighlights`, which keys the reply by client id (`pickForClient`) and treats any failure as "no highlights". Before vs after: Search Console clicks in the first full month vs the last full month ("Monthly, since June"), null with under two full months. Keyword rankings: the last 4 full weeks ending 3 days ago.
- **No MagnetOS leftovers:** no hero, LIVE eyebrow, project-link banner, "SEO-weighted" or source abbreviations (`__tests__/no-eyebrows.test.ts`).

### Source tabs (`SourceTabsBar` + `source-registry.ts` + `source-views/`)
- **Registry**: each `SourceMeta` has `id`, full `label` (Search Console, Google Analytics, Business Profile, Google Ads, Local Services Ads, Facebook Ads, AI search traffic…; no short labels), plain `subtitle`, required line `Icon` (lucide), optional `iconUrl` (unused by tabs), legacy `color` (not used by tabs or tiles), `detailedKey`, `openInUrl`.
- **Tabs**: rounded tabs with the icon and full name; the active tab sits on `--an-sunk` with a red icon. With `links` (one client), an unconnected source is **greyed, not hidden**: `aria-disabled="true"`, "(not connected)" and no click (`tabState(id, links)`). Local Presence shows only when the client has geogrid / AdviceLocal links; agencies get every tab, the on-demand panels (Site Health, AI Visibility, Rank Tracker, Backlinks), Bing and HighLevel included, for their own clients only; only the live LSA panel (`getLsaKpis`, team only) is left out.
- **Source pages** (`source-views/*.tsx`): `SourceHeader` is one row (30px sunk tile with the red icon, 18px name, muted subtitle, "Open in …" on the right; the band names the client). `GscView`: Impressions and Clicks charts, four KPI cards (Impressions, Clicks, Click rate, Average position), Top pages and Top searches with each figure's change under it, then the one-client SEO reports (branded split, striking distance, movement, CTR outliers, cannibalization). `FormsView` / `CallsView` take `hideHeader` so `GhlView` can embed both.

### Files
- **Lib**: reads go through `src/lib/analytics-store/read.ts` (see `analytics.md`); pure shapes in `src/lib/analytics/`. Highlights: `src/lib/reports/highlights.ts` (months helpers in `src/lib/reports/months.ts`).
- **LSA live API**: `src/lib/lsa/{oauth,api,types}.ts`, `src/actions/lsa.ts` (`getLsaKpis`), `LsaKpiPanel.tsx` at the top of `LsaView` (team only; own date range and account picker).
- **Server actions**: `src/actions/analytics.ts`. **Pages**: `src/app/(dashboard)/analytics/{page,loading}.tsx`, `src/app/(portal)/portal/analytics/page.tsx`.
- **Shell**: `AnalyticsOverviewView.tsx`, `AnalyticsBand.tsx`, `overview-routing.ts`, `agency-sources.ts`, `SourceTabsBar.tsx`, `SourceHeader.tsx`, `overview/` (`OverviewAllClients`, `OverviewOneClient`, `kpi-cards.ts`, `BeforeAfterCard`, `KeywordRankingsCard`, `use-highlights.ts`).
- **Primitives** (`source-primitives.tsx`): `SourceKpiCard` (label, value, change, optional `spark`), `ChartCard`, `TableCard` (`maxHeight={null}` = no inner scroll), `BarList`, `BreakdownCard`, `DataTable` / `Th` / `Td`, `DeltaPill` (arrow + %, `.an-trend.up/.down`, "—" when there's no prior), `Chip`, `StatusPill`, `ProgressBar`, `HourHeat`, `EmptyStateCard`, `SectionTitle` (plain heading), formatters. Colour props on these are kept for compatibility and ignored.
- **Charts** (`charts.tsx`): `AreaSparkline` (red line, light area, prior period grey dashed), `DualLineChart` (red + grey dashed), `MiniArea` (KPI sparkline; nothing under 2 points or all zeros), `ShareDonut` (one red ladder; `format="money"`), `ScoreGauge`.
- **Team sections**: `AiInsightBanner`, `HeadlineReadCard`, `PerformanceScoresCard`, `KeyFindingsCard`, `HealthCountTrio`, `TopMoversTable`.
- **Project tab**: `project/project-analytics/ProjectAnalyticsSummaryTab.tsx` (+ `ActivityCards.tsx`, `summary-format.ts`).
- **Shared**: `AnalyticsCard.tsx` (renders `.an-card`), `AnalyticsWindowToggle.tsx`, `ClientFilterChip.tsx` (`locked`, `tone`), `kpi-sparklines.ts`, `number-format.ts`.

### Design system (analytics-specific)
Everything sits under `.analytics-stage` (tokens in `globals.css`, light and dark):
- **Depth:** grey page, then `.an-panel` (24px radius, `--an-panel`), then `.an-card` (18px radius, `--an-card`, hairline `--an-line`, faint shadow). Inner wells use `--an-sunk`. `AnalyticsCard`, shadcn `[data-slot=card]` and the legacy `.analytics-card-*` hooks all render as `.an-card`.
- **Band:** `.an-band` (near-black gradient, white text), `.an-band-tile.icon` (red gradient) / `.initials` (dark gradient).
- **Colour:** `--an-series` (#E5383B) is the only data colour (lines, bars, donut ladder, sparklines); comparisons are grey (`--an-grey`, dashed). Change is green `--an-up` / red `--an-down` via `.an-trend`. Never a per-source colour.
- **Type:** Outfit (the app font); labels in sentence case, never uppercase or tracked eyebrows; KPI values 26px bold tabular, card titles 16px semibold, muted 13–14px subtitles.
- `--text-0..4`, `--line`, `--pos` / `--neg` are remapped to these tokens so older views follow.
