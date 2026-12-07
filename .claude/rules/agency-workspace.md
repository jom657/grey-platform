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
  - "src/lib/client-access/**"
  - "src/app/access/**"
  - "src/components/client-access/**"
  - "src/actions/client-access*.ts"
  - "src/lib/gbp/invitations.ts"
---

# Agency workspace and client reports

Spec: `docs/superpowers/specs/2026-12-04-agency-workspace-and-brand-design.md`; plan: `docs/superpowers/plans/2026-12-04-agency-workspace-and-brand.md`. The look follows agencyseo.ai ("Agency SEO is us", Jom 2026-12-04). The agency and our team set everything up. End clients only view.

## Portal Clients and Analytics (Jom, 2026-12-05)

Spec `docs/superpowers/specs/2026-12-05-agency-portal-clients-design.md`. The portal has the same screens as the team's agency view: `PortalSidebar` (pure list `portalNav()` in `src/components/portal/portal-nav.ts`) with **Clients** (`/portal`, `/portal/clients/*` counts as active) and **Analytics** (`/portal/analytics`).
- **Clients:** `ClientsAdminView` / `ClientsTable` / `ClientEditSheet` / `DataSourcesCard` take `host: "team" | "portal"` (default team). Portal mode calls `src/actions/portal-clients.ts` (`listPortalClientAccounts`, `createPortalClient`, `updatePortalClient`, `getPortalDataSources`, `listPortalVisibleProperties`, `setPortalDataSourceIds`): reads via `portalAuth()`, writes via `requirePortalWrite()` (preview read-only), ownership via `tenantDb(agencyId)` first (another agency's id = "Forbidden"), then the shared helpers (`createClientRecord` in `src/lib/clients/create.ts`, `syncClientDataSourceIds`). Editable: business name, website, contact, phone, address, service area, Active / Cancelled (ARCHIVED); schemas in `src/lib/clients/portal-schema.ts` strip everything else. Hidden in portal mode: agency picker, delete, brain, CallRail, Muse, login pin, grey Ads link request, sign-in link, release, Services / Platform IDs / Links / Reporting / Notes. On a shared (grey) login the Data sources card shows "Ask your account manager to connect this account." with no picker. **Add from Google** links to `/portal/add-clients`. OWNER and STAFF have the same rights. Billing and Project are gone from the Clients page for everyone.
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
  - It also returns three optional sections, built in `sections.ts`:
    - `rankings`: top 100 GSC queries, full 7-day weeks, read from `analytics_api.gsc_query_page_day`.
    - `mapGrid`: SEO Utils grid runs, house clients only, no URL yet.
    - `aiVisibility`: the cached `llm-visibility` snapshot, at most 90 days old.
  - Each section has its own try, so one failure sets only that section to null. Readers use stored or cached data only, never a live fetch, and never the magnet DB.
  - Missing numbers show "—" with the reason, never 0. A missing section isn't rendered.
- **Shared link.** `/r/[token]`: tokens come from `issueReportLink` (`src/lib/reports/links.ts`): 32 random bytes, base64url, stored only as a sha256 `tokenHash` in `ClientReportLink`.
  - Agencies create and revoke links in `ReportLinkPanel`.
  - Agency notes per month are `ClientReportNote` (`ReportNotes`, `notes.ts`).
  - The proxy sends `no-store` and `X-Robots-Tag: noindex` for these pages.
- **Signed-in clients.** CLIENT users land on `/my-report`.
  - Their clients come from `Project.clientUsers`. A foreign `?client=` returns 404.
  - `clientRouteDecision` (`src/lib/platform/client-routes.ts`) redirects every other page to `/my-report`.
  - Server actions and `/api/*` refuse them too: `auth()` returns null for CLIENT (as for AGENCY), so every `auth()` check treats a client as signed out. Legacy `role === "CLIENT"` branches are unreachable. Only `/my-report` and `/client-login` read the client, through `clientAuth()` (re-read from the database; a deactivated client goes to `/client-login`). Never use `clientAuth()` in an action or `/api` route (guard: `src/lib/__tests__/auth-client.test.ts`).
- **Client surface.** `/r/`, `/access/`, `/client-login` and `/my-report` are client surfaces.
  - On these, the proxy adds the request header `x-client-surface: 1`. `withClientSurfaceMark` rebuilds pass-through responses so the header survives next-auth.
  - The root layout and the (auth) layout then read `isClientSurface()` and render a neutral brand and metadata.
  - The header only changes what is displayed, never access.
  - Rule: no "Reporting CEO", "Agency SEO", "Magnet", "MagnetOS", `info@team.marketing` or brand red on these pages. Only the agency accent may colour them (`.client-report` / `.client-surface` CSS in `globals.css`).
  - Tests: `src/app/r/__tests__/no-platform-brand.test.ts` and `root-layout-neutral.test.ts`, `src/lib/platform/__tests__/proxy-client-surface.test.ts`, `src/lib/__tests__/client-role-routes.test.ts`; `/access/` has `src/app/access/__tests__/no-platform-brand.test.ts` (same banned strings).

## Client access page

Spec `docs/superpowers/specs/2026-12-07-client-access-page-design.md`; plan `2026-12-07-client-access-page.md`. The agency sends each client one link, `/access/<token>` (no login), where the client gives the agency's own logins access. Shows only the agency's name, logo and accent; never the grey account or grey Ads manager.
- **Models.** `ClientAccessLink` (`PLATFORM_ONLY_MODELS`): `tokenHash` sha256 for lookup, `tokenEnc` (encrypted, so the agency can copy the link again), one open link per client (issuing revokes the old), `lastOpenedAt`. `ClientAccessItem` (`TENANT_MODELS` via `clientAccount`): one row per (client, item), item `GBP|GSC|GA|ADS|WORDPRESS`, state `WAITING|DONE|NEEDS_PICK|INVITE_PENDING|PROBLEM|SKIPPED|OFF`, `detail` (agency only), `adsCustomerId`, `checkedAt`, `skippedByClient`.
- **Link.** `links.ts`: `resolveAccessLink` is null for unknown, revoked, archived client or moved agency (one neutral "This link is no longer active.", no names). `clientsWithOpenAccessLink` feeds the board.
- **Targets** (`targets.ts` `accessTargets`, agency's own logins only): GBP/GSC/GA = first CONNECTED `AgencyGoogleLogin` email; ADS = the agency's own `GOOGLE_ADS` manager id when it has that connection (client enters a 10-digit customer id and accepts our link request), else the login email; WORDPRESS = `Agency.replyToEmail`. No login/reply-to yet = `waiting` target (client sees "your agency is still setting this up"). Offered rows by agency features (`offeredFor`). A BROKEN own login gives PROBLEM for the agency, never a fall back to the grey account; the client sees "We're checking this".
- **Verification** (`verify.ts` `checkAccess`): only open rows (not DONE/SKIPPED/OFF), each in its own try; a row checked in the last 60 s is skipped (agency Refresh and the client's "check now" force 10 s). DONE rows are never re-checked. Reads against the agency's own login only (`resolveLogin` pinned by `agencyLoginId`); a match links a data source (`linkMatch`: domain overlap via `matchableDomain`/`domainsOverlap`, never for a missing or shared host; GBP also by unique normalised name; one free match links, several = NEEDS_PICK; a property owned by another client is never linked). GBP invitations (`lib/gbp/invitations.ts`) are accepted only when the target name matches the client: guarded by `assertOutboundAllowed("gbp")`, else INVITE_PENDING. A failed invitations call counts as no invites (the location match still runs). GSC with several matches and exactly one `sc-domain:` property picks that one. Ads manager mode sends the link request via `sendAdsLinkRequestFrom` (`ads-link.ts`, guard `"ads"`; a rejected id isn't re-sent until the client types one again). WordPress (`wordpress.ts`): the client pastes URL, username and application password, checked with `GET users/me` (a read), needs Editor/Administrator, saved to blog (and photo) settings; the URL is normalised (`/wp-admin`, no scheme, trailing slash) and SSRF-guarded (public hosts on 80/443 only, every resolved address checked, one same-site redirect hop). The password is never logged or stored on the row.
- **Public actions** (`src/actions/client-access-public.ts`): take the token, never a client id, never `auth()`. Rate limit per IP + token 120/h and per token 600/h (`consumeAccessRateLimit`, `src/lib/intake/rate-limit.ts`); over = "Too many tries". Answers go through `toPublicItems` (`public.ts`): PROBLEM -> CHECKING, INVITE_PENDING/NEEDS_PICK -> RECEIVED, OFF left out, `detail` and `agencyReason` never leave the server. Unexpected errors answer neutrally and log without the token. `getAccessPage` (the render) reads stored rows only, never Google; `AccessPage` then calls `refreshAccessItems` after mount (the throttled check, 20 s budget; stored rows on failure or overrun) and open rows read "Checking" meanwhile.
- **Agency side** (`src/actions/client-access.ts`, `panel.ts`, `ClientAccessPanel` on the team and portal client pages, `#access`): team = active ADMIN/MANAGER and the client must belong to the named agency; portal = `portalAuth()` reads, `requirePortalWrite()` writes, client found through `tenantDb` first. Actions: panel (+ Refresh), new link (revokes the old), email link (`email.ts`, `sendEmail` kind `requested`, `OutboundBlockedError` = safe-mode message), turn row off/on, reset row. A portal preview may look but not refresh (Refresh can accept invites and send requests) and gets no link issued. "Not used" shares `ClientAccount.unusedServices` (SKIPPED/OFF add it; reset removes it).
- **Board.** `BoardRow.access` (`boardAccess`: `done/offered`, `no_link`), the Access column (`AccessPill`), and Needs you: INVITE_PENDING "Accept the Business Profile invite for X", NEEDS_PICK "Pick the property for X", one line per client and state, linking to `#access`.
- **UI.** `AccessPage` / `AccessRow` / `AccessNotActive`: phone first, `min-h-dvh` and normal document scroll (never `h-screen`, mobile Safari hides the bottom). The proxy adds `no-store` and `X-Robots-Tag`; `/access` is allowed for signed-in clients (`client-routes.ts`).
- **Tests:** `src/lib/client-access/__tests__/`, `src/actions/__tests__/client-access*.test.ts`, `src/lib/gbp/__tests__/invitations.test.ts`, `src/lib/platform/__tests__/ads-link.test.ts`, `src/app/access/__tests__/no-platform-brand.test.ts`. New sends keep an `OUTBOUND_MODE=off` refusal test.

## Tenancy

- Portal code reads through `tenantDb(agencyId)`.
- `AgencyGoogleLogin`, `ClientReportLink` and `ClientAccessLink` are `PLATFORM_ONLY_MODELS`; `ClientReportNote` and `ClientAccessItem` are in `TENANT_MODELS`.
