# Analytics in the agencyseo.ai look

Mockup approved by Jom on 2026-12-05 ("Yes, plan it"): `.superpowers/brainstorm/analytics-redesign/analytics-v2.html` (main checkout; not committed, `.superpowers/` is ignored). v1 in the same folder was rejected as flat and cheap-looking.

## Intent

We promised agencies that the platform looks like agencyseo.ai ("Agency SEO is us"). Today the Analytics page they open is still the inherited MagnetOS screen: a "Marketing performance" hero with a LIVE eyebrow, a tab bar of abbreviations (GADS, GSC, GHL …), uppercase-label KPI tiles in Geist, a "SEO-weighted period-over-period" panel and a "not yet linked to a project" banner. It reads as a different, cheaper product than the one we sell. Jom's words: it should look premium, "not a scam".

## Goals

- `/analytics` (team, one agency picked) and `/portal/analytics` (agency portal, `viewer="agency"`) look like the v2 mockup in light and dark.
- The look recipe, taken from agencyseo.ai's own dashboard images:
  - **Depth:** grey page, one white rounded panel (24 px radius, soft shadow), cards inside it (18 px radius, hairline border, faint shadow).
  - **Dark header band** at the top of the panel: icon tile, title, subtitle, and the client picker and date picker on the right. All clients shows a red chart tile; one client shows the client's initials on a dark tile.
  - **One accent colour:** red (`#E5383B` line, red gradient fill) for every series. Green or red only on change figures (an arrow plus a percentage, no heavy pill). Last period is a grey dashed line.
  - **Typography:** Outfit everywhere, KPI values 26 px bold, labels 14 px regular in sentence case. No uppercase tracked eyebrows.
  - **Detail:** a red area sparkline under every KPI, icons in soft square tiles on table rows, red bar lists, donuts in red shades, and "this period vs previous" comparison bars.
- Tabs use full names and an icon (Overview, Search Console, Google Analytics, Business Profile, Google Ads, Local Services Ads, Facebook Ads). An unconnected source shows greyed out as "(not connected)" for one client.
- Nothing says Magnet or MagnetOS (already true; kept by the existing test).

## Screens

1. **All clients** (no client picked):
   - Band: "Analytics", "All N clients, compared with the previous period".
   - Six KPI cards: Search clicks, Impressions, Profile actions, Website sessions, Leads, Ad spend. Each has a value, a change figure and a sparkline.
   - Row: "Search clicks, all clients" trend chart (this period red, previous dashed) | "Top clients" red bar list by search clicks | "Ad spend" donut (Google Ads, Facebook Ads).
   - Clients table: client (initials tile, name), search clicks, sessions, leads, ad spend. A click opens that client.
   - Team only, below: the existing AI insight, Overall analysis and Client health sections, restyled through the shared pieces. The agency viewer never gets them (unchanged).
2. **One client, Overview:**
   - Band: client name, website.
   - Tabs, then six KPI cards: Search clicks, Impressions, Profile actions, Website sessions, Leads, Cost per lead (or Ad spend when there are no leads).
   - **Before vs after** card: search clicks per month, first full month → last full month. Shown only when there are at least two full months.
   - Row: Performance trend (search clicks, previous dashed) | Top searches (red bar list, top 5 by clicks) | Leads, this period vs previous (red and grey bars).
   - **Keyword rankings:** green stacked weekly bars (top 3 / 4–10 / 11–20 / below 20), plus top-3 and top-10 counts. Uses the same reader and colours as the client report (`--chart-rank-*`).
   - Row: Business Profile actions table (calls, direction requests, website clicks, this period / previous / change) | Ad spend donut.
3. **One client, a source tab** (Search Console shown in the mockup): the existing per-source views keep their content, restyled through the shared primitives (cards, KPI cards, tables, charts, section titles). Search Console gets the report layout: two trend charts, four KPI cards, Top pages, Top searches, with the change shown under each table number.

## Non-goals

- No new data sources and no change to what the store fetches. Every figure is one the actions already return, apart from the two client-report readers reused for the one-client Before vs after and Keyword rankings.
- The team's all-agencies `AgencySummaryView` is unchanged this round. It can follow later with the same pieces.
- The client report (`/r/[token]`, `/my-report`) keeps its own agency-accent look. It is client-facing and must not use our red.
- No map grid card: `readMapGrid` covers house clients only.

## Anti-goals

- No second set of chart or card components living next to the old ones. The old primitives change in place, so every source view and the portal client page (`/portal/clients/[id]`, `PortalAnalytics`) pick up the look together.
- No colour per source (the old `SourceMeta.color` blue / gold / green …). That rainbow is what made v1 look cheap.
- No zeros standing in for missing data. Missing stays "—" with a reason, as today.

## Constraints

- The UI must work in light and dark with semantic tokens. The analytics tokens live under `.analytics-stage` in `globals.css`. Raw hex is allowed only for the red series colour and the rank greens, which are brand constants (as `--chart-rank-*` already is).
- `<main className="app-canvas">` stays the only scroll container.
- Agency viewer rules stay as they are: no Bing, live LSA, HighLevel / GHL, Local presence, on-demand panels, "Open in" links or team links (`AGENCY_HIDDEN_SOURCES`, `requireOneClientWithAccess`).
- Fonts load through `next/font/local` (Outfit is already loaded).

## Approaches

1. **Restyle the shared pieces in place, rebuild only the page shell and Overview** (chosen). New `AnalyticsBand`, restyled `SourceTabsBar`, new Overview bodies, and the existing `source-primitives.tsx`, `charts.tsx`, `AnalyticsCard` and `.analytics-stage` CSS switched to the new recipe. Every source view follows with no edits, or only small ones (dropping per-source colours and uppercase titles). Cost: medium. Risk: the billing page and the project Analytics tab also sit in `.analytics-stage` and change look. That is wanted (one look), but they must be checked.
2. **New parallel component set** (`analytics-v2/`) used only by the two pages. Clean, but two looks to maintain, and the source views would have to be copied or stay old. Rejected (anti-goal).
3. **CSS-only override** under a new wrapper class. Cheapest, but it can't change the structure: band, tabs with icons, Overview layout, sparklines under KPIs. It wouldn't reach the mockup. Rejected.

## How it's built (decided)

- **Shell:**
  - `AnalyticsOverviewView` drops the hero, the LIVE eyebrow and the project-link banner, and renders `<AnalyticsPanel>` (the white panel) holding `<AnalyticsBand>` (title, subtitle, `ClientFilterChip` and `AnalyticsWindowToggle` restyled for the dark band), then the tabs, then the body.
  - The "Overall analysis" subtitle becomes "Compared with the previous period".
  - `unlinkedClientCount` stays in the action's type but is no longer rendered.
- **Tabs:**
  - `SourceTabsBar` becomes rounded-rect tabs with a lucide icon per source and full labels.
  - `source-registry.ts` gets `label` used in the navbar (no `short`) and an `icon`. `color` is no longer used for chrome.
  - Tabs show only on the one-client view. All clients shows the Overview body only, because source tabs across all clients duplicate the client table.
  - **Decided (Jom, 2026-12-05: "Drop them"):** today's all-clients source tabs go for the team too. A `?source=` deep link with no client picked opens the Overview.
- **Overview, all clients:**
  - New `OverviewAllClients` built from `data.kpis`, `data.clients` and `detailed` (sparklines from `deriveKpiSparklines`, the trend from `detailed.gsc.daily` plus the prior series).
  - Replaces `AnalyticsKpiGrid`, `LeadsDailyCard`, `ConversionFunnel` and `BySourceGrid` on this page. Those files stay while other pages import them, otherwise they're deleted.
- **Overview, one client:**
  - New `OverviewOneClient` from `data.kpis` + `detailed` (gsc topQueries, gbp summary current/prior, spend split).
  - New server action `getClientHighlights(clientId)` in `src/actions/analytics.ts`:
    - Access goes through `requireOneClientWithAccess`: agency → tenant store, HighLevel stripped.
    - Returns `{ beforeAfter, rankings }`, reusing the client report's `firstFullMonth` history read and `readWeeklyQueryPositions` + `buildRankings` over the last 4 full weeks.
    - Each part is null on failure, and a null part's card isn't rendered.
    - Those helpers move out of `client-report.ts` into `src/lib/reports/` exports (no logic copy).
- **Primitives (`source-primitives.tsx`):**
  - `SourceKpiCard`: sentence-case 14 px label, 26 px value with an inline change, and an optional sparkline (`spark?: number[]`).
  - `DeltaPill` becomes the arrow-and-percentage text (`.tr up/dn`).
  - `ChartCard` / `TableCard`: 16 px semibold sentence-case titles, no header rule.
  - `SectionTitle`: plain 17 px heading, no eyebrow or gradient rule.
  - `Th` / `Td`: sentence-case 13 px muted headers.
  - `BarList` / `ProgressBar`: red.
- **Charts (`charts.tsx`):**
  - `AreaSparkline` / `DualLineChart` default to the red series with the gradient fill, a grey dashed comparison, and solid light gridlines. The glow filter goes.
  - The `accent` / `aAccent` / `bAccent` props stay for a second series and default to red / grey.
  - `ShareDonut` uses the red shades.
- **CSS:** `.analytics-stage` drops the Geist font override (Outfit is inherited) and the uppercase/mono pill rules, and gets the panel, band, card, tab and change tokens (`--an-series`, `--an-series-fill`, `--an-grid`, `--an-up`, `--an-down`) for light and `.dark`.
- **Source views:** remove uppercase eyebrow classes and per-source `meta.color` use. `SourceHeader` inside a tab shrinks to a one-line title and subtitle (the band already names the client).
- **Portal client page:** `PortalAnalytics` keeps its structure and gets the look through the shared pieces. `PortalKpiStrip` switches to `SourceKpiCard`.

## Calls made after the builder check (Jom can overrule)

- **Spec over mockup where they differ.** The mockup's numbers and some cards were illustrative. Wherever a mockup card needs data the actions don't return, the spec wins:
  - The all-clients donut is "Ad spend" (Google Ads, Facebook Ads), not "Where leads come from".
  - There is no LSA spend slice: `spend` has only `google` and `fb`.
  - Before vs after shows search clicks only.
  - The clients table has no status column, source icons or per-row change: `ClientRow` carries none of these. The only server work is `getClientHighlights` plus moving the report helpers.
- **Highlight cards don't follow the date picker.** Before vs after is monthly (first full month → last full month) and Keyword rankings covers the last 4 full weeks. Each card says so in its subtitle ("Monthly, since June 2026", "Last 4 full weeks"). `getClientHighlights(clientId)` takes no window and is fetched once per client.
- **Billing page and project Analytics tab:** one visual pass in light and dark. Anything the restyle breaks there is fixed in this branch.

## Left to the builder

- Exact spacing and breakpoints. The mockup goes 6 → 3 KPI columns and 3 → 1 row columns under 1100 px. Mobile: the band stacks, and the tabs scroll sideways (the existing scroll and fade behaviour stays).
- Which lucide icon each source gets (the mockup uses search, activity, map-pin, megaphone, shield-check, facebook).
- Loading states: skeleton cards in the new shape instead of the "Loading channels…" text.

## White label

1. **Whose accounts?** No change: reads only, through the existing store access (`storeAccessFor`, tenant login for agencies).
2. **Sender:** none, nothing is sent.
3. **Reaches the client?** No. These are team and agency-staff screens. The client report keeps its own neutral or agency-accent look, and the red here never reaches a client surface.
4. **Roles and tenant isolation:** `getClientHighlights` goes through `requireOneClientWithAccess`. For an agency it uses `loadPortalStoreClients(agencyId, { clientId })` (tenantDb), and a foreign id gets "Forbidden". No new Prisma model.
5. **Per-agency feature?** Same gate as today: `tool:analytics` / `loadPortalStoreClients` returning null shows `PortalAnalyticsUnavailable`.
6. **Data and analytics:** `analytics_*` store only. No magnet DB.
7. **Agents and intake:** not touched.
8. **Tests:**
   - `getClientHighlights` covers the team (admin), agency A on its own client, agency A on agency B's client (Forbidden), and a store read failure (null parts).
   - Rendering tests: the agency viewer sees no Bing / GHL / project banner, and the existing no-"Magnet" test still passes.
