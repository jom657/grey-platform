---
paths:
  - "src/lib/agency-workspace/**"
  - "src/lib/reports/**"
  - "src/actions/agency-workspace.ts"
  - "src/components/agency-workspace/**"
  - "src/components/client-report/**"
  - "src/app/(portal)/portal/**"
  - "src/app/*/admin/agencies/**"
  - "src/app/r/**"
  - "src/app/(client)/**"
  - "src/app/(auth)/client-login/**"
  - "src/lib/platform/client-surface.ts"
  - "src/lib/platform/client-routes.ts"
  - "src/lib/clients/post-create.ts"
  - "src/lib/clients/report-day.ts"
  - "src/actions/portal-clients.ts"
  - "src/components/portal/**"
  - "src/components/analytics/clients/**"
---

# Agency workspace and client reports

Spec: `docs/superpowers/specs/2026-12-04-agency-workspace-and-brand-design.md`; plan: `docs/superpowers/plans/2026-12-04-agency-workspace-and-brand.md`. The look follows agencyseo.ai ("Agency SEO is us", Jom 2026-12-04). The agency and our team set everything up. End clients only view.

## Portal Clients and Analytics (Jom, 2026-12-05)

Spec `docs/superpowers/specs/2026-12-05-agency-portal-clients-design.md`. The portal has the same screens as the team's agency view: `PortalSidebar` (pure list `portalNav()` in `src/components/portal/portal-nav.ts`) with **Clients** (`/portal`, `/portal/clients/*` counts as active) and **Analytics** (`/portal/analytics`).
- **Clients:** `ClientsAdminView` / `ClientsTable` / `ClientEditSheet` / `DataSourcesCard` take `host: "team" | "portal"` (default team). Portal mode calls `src/actions/portal-clients.ts` (`listPortalClientAccounts`, `createPortalClient`, `updatePortalClient`, `getPortalDataSources`, `listPortalVisibleProperties`, `setPortalDataSourceIds`): reads via `portalAuth()`, writes via `requirePortalWrite()` (preview read-only), ownership via `tenantDb(agencyId)` first (another agency's id = "Forbidden"), then the shared helpers (`createClientRecord` in `src/lib/clients/create.ts`, `syncClientDataSourceIds`). Editable: business name, website, contact, phone, address, service area, Active / Cancelled (ARCHIVED); schemas in `src/lib/clients/portal-schema.ts` strip everything else. Hidden in portal mode: agency picker, delete, brain, CallRail, Muse, login pin, grey Ads link request, sign-in link, release, Services / Platform IDs / Links / Reporting / Notes. On a shared (grey) login the Data sources card shows "Ask your account manager to connect this account." with no picker. **Add from Google** links to `/portal/add-clients`. OWNER and STAFF have the same rights. Billing and Project are gone from the Clients page for everyone.
- **Client page (`/portal/clients/[clientId]`, Jom 2026-12-06, spec `2026-12-06-client-page-tabs-design.md`):** three tabs by `?tab=this-month|results|setup` (`ClientPageTabs`, `clientTabHref`, `pickClientTab` in `src/lib/agency-workspace/client-setup.ts`; each tab loads only its own data). A setup checklist line (`SetupChecklist`, `clientSetupSteps`) sits above the tabs; the starting tab is Setup while any step is open, else This month. This month holds the work panel (`ClientWorkPanel`) and notes (`ReportNotes`); Results holds the analytics summary (`PortalClientSummary` = KPI strip + one line of source states + "Open in Analytics" (`/portal/analytics?clientId=…`), loaded with `getPortalClientAnalytics(…, { sections: false })`, only on this tab; charts and source tabs live on Analytics only) and Reports (`PortalReports`); Setup holds goals (`ClientGoalsCard`), onboarding, accounts (`PortalAccountsCard`, linked / not linked from the active, unreleased `ClientDataSourceId` rows via `loadClientLinkedAccounts`, same rule as the checklist, no analytics store), the report day (`ReportDayCard scope="portal"`, action `setPortalClientReportDay`, any agency staff), the report link (`ReportLinkPanel`) and automations. The team page (`/admin/agencies/[agencyId]/clients/[clientId]`) has This month and Setup only (goals, report day, data sources, report link).
- **Team client page** (`/admin/agencies/[agencyId]/clients/[clientId]`): two tabs (This month, Setup) with the same checklist; a `?focus=` link implies Setup and is not kept in tab links.
- **See what the client sees:** `/portal/clients/[clientId]/report` and `/admin/agencies/[agencyId]/clients/[clientId]/report` render `ClientReportView` inside the app under `ReportPreviewBar` (same month/view query and `loadClientLinkReport` as `/r/[token]`; links keep the preview base path). `embedded`: no "Save as PDF" and `?print=1` is ignored (printing would include the app around it; the client's own link makes the PDF). Portal: `portalAuth` + `getPortalClient` (other agency's client = 404). Team: `requireAdminOrManager` + agency owns the client.
- **Analytics:** `AnalyticsAccess` has `{ kind: "agency", agencyId }` from `portalAuth()` (also for an ADMIN previewing, whose preview cookie only reaches `/portal`). Clients only from `loadPortalStoreClients`, tenant store login; a `clientId` outside the agency falls back to the overview. Refused for agencies: `getAgencySummary`, Bing, on-demand panels (Site Health, AI visibility, Rank tracker, Backlinks); `getOverallAnalysis` / `getClientHealth` return empty. `AnalyticsOverviewView viewer="agency"` hides those plus live LSA, HighLevel revenue / GHL, Local presence, "Open in" links and links into team pages. Feature off or store unset → `PortalAnalyticsUnavailable`.

## Client board (agency view)

- `getAgencyBoard(agencyId)` (`src/lib/agency-workspace/board.ts`) gives one row per client: data-source cells (`cellState`), next report date (`nextReportDate` from `ClientAccount.reportDay`, 1-31, parsed by `parseReportDay`), and status.
- It is rendered by `ClientBoard` / `StatusPill` on the portal home and on `/admin/agencies/[agencyId]` (team), with a per-client page at `/admin/agencies/[agencyId]/clients/[clientId]`.
- **Team agency page (design `2026-12-05-agency-page-setup-design.md`):** header, open health items (only when any), the "Get this agency ready" checklist (`agencySetupSteps` in `setup-steps.ts`: logins = reporting login + Business Profile, link each client, report day; per-client fixes only on the current step), then tabs by `?view=` (Clients, Accounts, Settings). Accounts has a "Google Analytics and Search Console" row that starts the reporting login (`startReportingLogin(agencyId, "team")`). On the team board, unlinked cells and a missing report day link to the client page with `?focus=<GOOGLE_*>` (scrolls to that Data sources service, highlights it, opens "What this login can see") or `?focus=report-day` (`ReportDayCard`, team action `setTeamClientReportDay` in `src/actions/client-report-day.ts`, ADMIN/MANAGER, scoped by agency). Needs you also lists partly linked clients.

## Add clients (onboarding)

1. **Reporting login.** An agency connects one Google login once (`startReportingLogin`, purpose `agency-reporting-login`, `REPORTING_SCOPES`). It is stored as `AgencyGoogleLogin`.
   - The login resolver (`pickLogin`, `src/lib/platform/client-login.ts`) reaches it as kind `AGENCY`, credential key `AGENCY_LOGIN:<id>`.
   - A BROKEN login never falls back to another login.
   - The team may start one only through `teamMayConnectReportingLogin` (active ADMIN/MANAGER). `requireAdminOrManager` admits MEMBER, so it isn't used here.
2. **List.** `listAgencyProperties` (`lister.ts`) lists GSC, GA4, GBP and Ads for that login. Calls are bounded by `src/lib/platform/limit.ts`.
3. **Match.** `matchBusinesses` (`match.ts`) joins by normalised domain, then by unique name.
   - Shared hosts (`SHARED_HOSTS`) never match.
   - Ambiguous names are left unmatched.
   - `alreadyLinked` rows are shown, not re-linked.
   - Shared (grey) account properties reach an agency viewer only through `greyVisibleToAgency`: one of its own client domains, not owned by another agency, and no client of another agency (any status, archived included) on that domain (`loadForeignClaims` in `load-add-clients.ts`). No first-come: a domain shared by two agencies hides the grey properties from both, and "shared" includes subdomains either way (`domainsOverlap`; the own side stays exact). A domain-less grey property (Ads, GBP/GA4 without a website) joins only a row whose domain passed that rule (a grey property on it), never a name-only row or a row of only the agency's own reporting-login properties. `createAndLink` re-validates against the same rows, so never add a second check.
4. **Create and link.** `createAndLinkClients` (`create-and-link.ts`) creates the ticked clients with an explicit `agencyId`.
   - Data-source ids go through `addClientDataSourceId` only.
   - Each new client runs `afterClientCreated` (`src/lib/clients/post-create.ts`).
5. **UI.** `AddClients` / `AddOneClient` at `/portal/add-clients` and `/admin/agencies/[agencyId]/add-clients`. Auth goes through `authorizeAddClients`; portal preview is read-only (`requirePortalWrite`).

`src/actions/agency-workspace.ts` is a "use server" file. Never `export type { X }` from it without `from` (a runtime ReferenceError that tsc and Jest miss; guard: `src/actions/__tests__/use-server-exports.test.ts`).

## Client report

- **Data.** `getClientReport` (`src/lib/reports/client-report.ts`) returns the month's KPIs, hero and history.
  - Months come from `lastMonths()`: complete months only. Comparisons are calendar month over calendar month.
  - Each part has its own try (`section`), so one failure sets only that part to null. Readers use stored data only, never a live fetch, and never the magnet DB. (The old rankings, map grid and AI visibility sections were removed from the report: no view rendered them. `buildRankings` in `sections.ts` still feeds the Analytics highlights.)
  - Missing numbers show "—" with the reason, never 0. A missing section isn't rendered.
- **Which report the link shows (`loadClientLinkReport`, monthly report spec §3).** `/r/`, `/my-report` and both previews pass `?month=` to it. No month (or junk): the latest published `ClientMonthlyReport`, else this month so far; `month=now`: this month so far; a month of `lastMonths()`: its published report, else `getClientReport`. A published report goes through `publishedToReport` (`src/lib/reports/monthly/to-report.ts`): shown headline items, verdict, non-hidden work, goals snapshot and `published` (summary, improved, coming up, note, `publishedAt`, `periodLabel` "Nov 1–30, 2026"); `live`, `liveFallback`, `plan` null and `notes` [] (the report's own note replaces `ClientReportNote`). `OverviewView` / `WorkView` render published mode when `report.published` is set. The month picker marks `publishedMonths` ("Report") and is hidden on Analytics; `reportLink` writes `month` whenever given (`now` included, no month = the default); links to and from Analytics carry no month; Save as PDF keeps the chosen month.
- **Shared link.** `/r/[token]`: tokens come from `issueReportLink` (`src/lib/reports/links.ts`): 32 random bytes, base64url, stored only as a sha256 `tokenHash` in `ClientReportLink`.
  - Agencies create and revoke links in `ReportLinkPanel`.
  - Agency notes per month are `ClientReportNote` (`ReportNotes`, `notes.ts`).
  - **This month (live client page):** the link opens on the current month so far (`live-report.ts`): Overview (verdict, headline numbers, What improved), Analytics, and Work and goals (What we did, Coming up), see the three views below. A fallback (last month's report with this month's work and plan) reads "so far this month" for the work. What we did (`work-done.ts` `readWorkDone`) merges published blogs and social shares, GBP posts, review replies, SEO fixes and photos with the agency's hand-added items; hidden items (`ClientWorkHidden`) are dropped for the client. Coming up is `ClientPlan`. The agency controls all of it in `ClientWorkPanel` (under `ReportNotes` on the portal and team client pages, this month or last month via `?workMonth=YYYY-MM` (`pickWorkMonth`), plan this month only, read-only in preview): save the plan, add or delete work by hand (`ClientWorkItem`, dated in this or last UTC month up to today (`workMonths`/`workDateRange`), http/https links up to 2,000 characters), Hide or Show each automatic item and each social share of a blog post (SOCIAL_POST; a hidden post's shares stay listed, greyed). Share channels show as `CHANNEL_LABELS` names. Actions `addWorkItem`, `deleteWorkItem`, `saveClientPlan`, `setWorkItemHidden` in `src/actions/agency-workspace.ts` (same auth as `addReportNote`; hide first checks the ref row belongs to the client via `tenantDb`, else Forbidden); lib `src/lib/reports/work-items.ts`, page data `work-panel-data.ts`.
  - The proxy sends `no-store` and `X-Robots-Tag: noindex` for these pages.
- **Three views (client dashboard, spec `2026-12-05-client-dashboard-design.md`).** The page is Overview, Analytics and Work and goals, picked by `?view=overview|analytics|work|all` (`pickView` / `reportLink` in `src/components/client-report/views.ts`; junk falls back to overview). `ClientReportView` renders one view, or all three in order for `view=all`. **Save as PDF** is `view=all&print=1` (`PrintOnLoad` opens the print dialog; each view starts a new printed page; a view that renders nothing gets no section, so no blank page). Overview: verdict h1 + headline strip + What improved + What we did (4, "See all work") + goal progress + coming up + latest note. Analytics (`ClientAnalyticsView`, data from `getClientLiveAnalytics` / `loadReportAnalytics` in `src/lib/reports/live-analytics.ts`, loaded only for `view=analytics|all`): always live, ignores the month; the agency's one-client components (`OneClientBody`, the source views) with `clientFacing` (no subtitles, explanations, "Open in", CTAs, re-run or "Live" chips, unconnected KPI cards, LSA customer count, the Search Console fix-it lists: striking distance, CTR opportunities, cannibalization), tabs only for connected sources (`?source=`, `pickSource`; HighLevel (forms and calls) when `highLevelAvailable()`, else Calls when `ghlCalls` has rows), `?window=7d|30d|mtd` (`pickWindow`, default 30d); spend stays visible; no live LSA panel; inside `.client-report .analytics-stage` the `--an-*` tokens map to report tokens and `--report-accent`; the PDF shows the overview at 30 days and leaves Analytics out when there is no data. Work and goals: goal h1, "The plan" (`Roadmap`, 4 steps, labels in `PHASES`), strategy, work done grouped by ISO week, coming up, every note. Verdict and headline numbers are built in `src/lib/reports/verdict.ts` (`buildHeadline`, `buildVerdict`, `buildAnalyticsVerdict`). Spend and cost per lead are no longer on the client page (the live Ad spend tile isn't built; Cost per lead only feeds What improved). A live tile carries `stale` or `noData` and `buildHeadline` skips both, so the headline never shows a 0 for a source with nothing loaded. The Analytics view alone says "No data yet" when the store has nothing for the client. History months with no stored rows are `n: null` (a dash, no bar). Work and goals shows "The plan" and the strategy only when a goal is written. On a phone (<760px) Save as PDF is an icon-only button; printing always uses the light palette.
- **Goals.** `ClientGoals` (one row per client; `src/lib/reports/goals.ts`: `getGoals`, `setGoals`, `roadmapProgress`) is written in `ClientGoalsCard` (above `ClientWorkPanel` on the portal and team client pages) by `saveClientGoals(clientAccountId, fields, scope)`; `ClientReport.goals` carries goal, strategy, roadmap texts, `startedOn` and computed progress (phase 0-3). Notes are signed "{brandName}, {date}".
- **Signed-in clients.** CLIENT users land on `/my-report`.
  - Their clients come from `Project.clientUsers`. A foreign `?client=` returns 404.
  - `clientRouteDecision` (`src/lib/platform/client-routes.ts`) redirects every other page to `/my-report`.
  - Server actions and `/api/*` refuse them too: `auth()` returns null for CLIENT (as for AGENCY), so every `auth()` check treats a client as signed out. Legacy `role === "CLIENT"` branches are unreachable. Only `/my-report` and `/client-login` read the client, through `clientAuth()` (re-read from the database; a deactivated client goes to `/client-login`). Never use `clientAuth()` in an action or `/api` route (guard: `src/lib/__tests__/auth-client.test.ts`).
- **Client surface.** `/r/`, `/client-login` and `/my-report` are client surfaces.
  - On these, the proxy adds the request header `x-client-surface: 1`. `withClientSurfaceMark` rebuilds pass-through responses so the header survives next-auth.
  - The root layout and the (auth) layout then read `isClientSurface()` and render a neutral brand and metadata.
  - The header only changes what is displayed, never access.
  - Rule: no "Reporting CEO", "Agency SEO", "Magnet", "MagnetOS", `info@team.marketing` or brand red on these pages. Only the agency accent may colour them (`.client-report` / `.client-surface` CSS in `globals.css`).
  - Tests: `src/app/r/__tests__/no-platform-brand.test.ts` and `root-layout-neutral.test.ts`, `src/lib/platform/__tests__/proxy-client-surface.test.ts`, `src/lib/__tests__/client-role-routes.test.ts`.

## Tenancy

- Portal code reads through `tenantDb(agencyId)`.
- `AgencyGoogleLogin` and `ClientReportLink` are `PLATFORM_ONLY_MODELS`; `ClientReportNote` is in `TENANT_MODELS`.
