# Team Uses the Agency Portal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Picking an agency in the sidebar dropdown opens that agency's own portal (`/portal/*`) for the team, with editing and team-only extras; Preview as agency and the team's separate agency pages go away.

**Architecture:** `portalAuth()` gains a second viewer, a team member working in the agency picked in the switcher (scope cookie). Every portal page and action keeps reading through `tenantDb(agencyId)`; `requirePortalWrite()` admits agency users and team ADMIN/MANAGER, refuses team MEMBER. Team-only parts render only for the team viewer. Old `/admin/agencies/[agencyId]/...` pages become route handlers that set the scope and redirect into the portal.

**Tech Stack:** Next.js 16 App Router, NextAuth 5, Prisma 7, Jest.

**Spec:** `docs/superpowers/specs/2026-12-08-team-uses-agency-portal-design.md` (read it first; it decides every open question, including the "Calls made" section).

## Global Constraints

- `.env` must point at `platform_dev` with `OUTBOUND_MODE=off` before any npm/jest/prisma command (verified for this worktree). Never connect to MagnetOS, "magnet" or `platform_prod`.
- Portal code reaches the database only through `tenantDb(agencyId)`; never `@/lib/prisma` (lint ban). Team-only extras that reuse existing team actions keep those actions' own checks.
- Team write rule: active ADMIN or MANAGER = `teamMayConnectReportingLogin(userId)` (`src/lib/agency-workspace/team-access.ts`). MEMBER is read-only and never sees Accounts or Settings.
- Read-only message, exact: `Only admins and managers can change this` (export it as `TEAM_READ_ONLY` from `src/lib/portal/write-guard.ts`, replacing `PREVIEW_READ_ONLY`).
- Agency users (role AGENCY) see no change at all: no team bar, no team menu items, no team fields. Nothing agency- or client-facing shows "Magnet", "MagnetOS" or the platform name.
- "use server" files export only async functions (guard `src/actions/__tests__/use-server-exports.test.ts`).
- UI in light and dark, semantic tokens only. `<main className="app-canvas ...">` stays the only scroll container.
- Jest in this worktree: `npx jest <paths> --testPathIgnorePatterns=/node_modules/ --forceExit`.
- Commits: lowercase prefix, specific files only (`git add <path>`), trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- `node_modules` is a junction: never delete it, never `git clean -fdx`.

## Review Focus

1. A team user with no agency picked opens `/portal` (bookmark, old link): expect a redirect to `/admin/agencies`, never a blank or erroring portal.
2. A team user picks agency B in one tab while a portal page for agency A is open in another, then saves in the A tab: expect "Client not found" / "Forbidden", nothing written to either agency.
3. An AGENCY user whose browser also carries an `agency-scope` cookie (shared machine): `portalAuth()` must still return their own agency, never the cookie's.
4. A deactivated team user, or one whose role changed to CLIENT, with a scope cookie: `portalAuth()` returns null.
5. Old links (`/admin/agencies/X/clients/Y?tab=setup&focus=GOOGLE_GA`, Health rows, OAuth return to `/admin/agencies/X/add-clients?google=ok`): land on the matching portal page with the query kept and agency X in scope; a client Y not in agency X → the portal answers 404 as for any foreign client.

---

### Task 1: The team viewer in `portalAuth` and the write gate

**Files:**
- Modify: `src/lib/auth.ts` (PortalContext, portalAuth; delete previewAuth and its preview-token import)
- Modify: `src/lib/portal/write-guard.ts`
- Modify every caller of `.preview` / `actorUserId` / `PREVIEW_READ_ONLY` in portal code: `src/actions/agency-workspace.ts`, `src/actions/analytics.ts` (only the preview branch; Task 5 does the rest), `src/actions/client-access.ts`, `src/actions/portal-tasks.ts`, `src/actions/portal-clients.ts`, `src/actions/portal-map-grids.ts`, `src/actions/portal-projects.ts`, `src/actions/portal.ts`, `src/actions/client-report-day.ts`, and the pages under `src/app/(portal)/portal/` (layout keeps PreviewBanner removal for Task 6; here just stop reading `.preview`)
- Test: `src/lib/__tests__/portal-auth.test.ts`, `src/actions/__tests__/portal-write-guard.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PortalContext =
    | { viewer: "agency"; userId: string; agencyId: string; agencyRole: AgencyUserRole; canWrite: true }
    | { viewer: "team"; userId: string; agencyId: string; teamRole: "ADMIN" | "MANAGER" | "MEMBER"; canWrite: boolean };
  export async function portalAuth(): Promise<PortalContext | null>;
  // write-guard.ts
  export const TEAM_READ_ONLY = "Only admins and managers can change this";
  export async function requirePortalWrite(): Promise<{ ok: true; me: PortalContext & { canWrite: true } } | { ok: false; error: string }>;
  ```
- Pages use `readOnly={!me.canWrite}` where they used `me.preview`.

- [ ] **Step 1: Write the failing tests** in `portal-auth.test.ts` (mock `baseAuth`, `prisma.user.findUnique`, `getAgencyScope`, `teamMayConnectReportingLogin`):
  - AGENCY user → `{ viewer: "agency", agencyId: <their own>, canWrite: true }` even when `getAgencyScope` would return another agency (assert `getAgencyScope` not called).
  - Active MANAGER + scope "agB" → `{ viewer: "team", agencyId: "agB", teamRole: "MANAGER", canWrite: true, userId }`.
  - Active MEMBER + scope → `canWrite: false`.
  - Team user, scope null → `null`. Inactive team user → `null`. CLIENT → `null`. No session → `null`.
  - In `portal-write-guard.test.ts`: MEMBER viewer → `{ ok: false, error: TEAM_READ_ONLY }`; MANAGER viewer → ok; agency user → ok; null → `"Please sign in again."`. Keep the enumeration of portal actions/routes calling `requirePortalWrite` (update its expected strings).
- [ ] **Step 2: Run them, expect failures** on the new shape.
- [ ] **Step 3: Implement.** Team branch: `baseAuth()` role in ADMIN/MANAGER/MEMBER → re-read the user (active, same role) → `getAgencyScope()` (it already checks the agency exists) → `canWrite = await teamMayConnectReportingLogin(userId)`. Remove the preview branch. Replace every `.preview` / `actorUserId` read in portal code; where an action derived `viewer: "agency"` from a portal session (e.g. `authorizeAddClients`, `startReportingLogin` host), use `me.viewer`: a team viewer gets the team behaviour (`viewer: "team"`, reporting-login `host: "admin"` so the OAuth callback uses its team path and returns via the redirect in Task 6). Every check `portal.me.agencyId !== agencyId → Forbidden` stays.
- [ ] **Step 4: Run** the two tests plus `src/actions/__tests__` and `src/lib/__tests__/auth-*.test.ts`; expect PASS. `npx tsc --noEmit` clean (ignore `.next/dev/types` stale errors).
- [ ] **Step 5: Commit** `feat(portal): the team works in the picked agency's portal`.

### Task 2: Let the team onto `/portal` in the proxy

**Files:**
- Modify: `src/lib/platform/agency-routes.ts` (replace `portalPreviewDecision` with `portalTeamDecision`), `src/proxy.ts`
- Test: `src/lib/platform/__tests__/agency-routes.test.ts`

**Interfaces:**
- Produces: `portalTeamDecision(pathname: string, user: { role?: string | null } | null | undefined, scopeCookie: string | null | undefined): "none" | "pass" | "pick" | "signin"`: outside `/portal` → "none"; team role with a scope cookie → "pass"; team role without → "pick" (proxy redirects to `/admin/agencies`); anyone else → "signin" (`/client-login`, as today). Pages still re-check via `portalAuth()`.

- [ ] **Step 1: Failing tests** for the four outcomes (ADMIN, MANAGER, MEMBER each pass with a cookie; CLIENT/no user → signin; AGENCY isn't routed here, unchanged `agencyRouteDecision` tests stay).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** and wire into `src/proxy.ts` with `AGENCY_SCOPE_COOKIE`.
- [ ] **Step 4: Run** `agency-routes`, `proxy-client-surface`, `modules-proxy` tests; PASS.
- [ ] **Step 5: Commit** `feat(portal): team sessions reach the portal of the picked agency`.

### Task 3: Team bar, switcher and menus

**Files:**
- Create: `src/components/portal/PortalTeamBar.tsx` (client component)
- Modify: `src/app/(portal)/portal/layout.tsx`, `src/components/portal/PortalSidebar.tsx`, `src/components/portal/portal-nav.ts`, `src/components/shared/AgencySwitcher.tsx`, `src/components/shared/sidebar-nav.ts`, `src/components/shared/AgencyWorkspaceBanner.tsx`, `src/app/(dashboard)/layout.tsx`
- Test: `src/components/portal/__tests__/portal-nav.test.ts` (or the existing nav test), `src/components/shared/__tests__/sidebar-nav*.test.ts`

**Interfaces:**
- Produces: `portalNav(opts?: { tasks?: boolean; team?: { canManage: boolean } }): PortalNavItem[]`: agency items unchanged; with `team.canManage` add **Accounts** `/portal/accounts` and **Settings** `/portal/settings` after them. `isPortalNavActive` covers both.
- `PortalTeamBar({ agency: {id,name}, agencies: SwitcherAgency[], isAdmin: boolean })`: "You're working in {name}", the `AgencySwitcher`, links Tools (`/tools/content`), Health (`/health`), Projects (`/projects`), Settings (`/admin/settings`, admins only), and "Back to all agencies".

- [ ] **Step 1: Failing tests:** `portalNav({ team: { canManage: true } })` ends with Accounts, Settings; `canManage: false` and no `team` → unchanged list. `buildSidebarNav({ agencyView: true, userRole })` for ADMIN/MANAGER/MEMBER: first item "Agency view" → `/portal`, then the same troubleshoot items as the company view (Content, GBP, SEO Fixes, LSA, Projects, My Tasks per role and hidden-module rules), and admin settings for ADMIN; no `/analytics/clients` item.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Layout: for `me.viewer === "team"` render `PortalTeamBar` above the sidebar row, pass `team={{ canManage: me.canWrite }}` to the sidebar, `showSignOut` false; agency viewers unchanged. Switcher: choosing an agency → `setAgencyScope(id)` then `router.push("/portal")`; "All agencies" → `setAgencyScope(null)` then `router.push("/admin/agencies")` when on `/portal`, else `router.refresh()`; drop the "Agency settings" item. `AgencyWorkspaceBanner` (team pages while scoped): remove Preview, add an "Open agency view" link to `/portal`.
- [ ] **Step 4: Run tests; PASS.** Browser check in Task 7.
- [ ] **Step 5: Commit** `feat(portal): team bar and agency menus`.

### Task 4: Team extras inside the portal

**Files:**
- Create: `src/app/(portal)/portal/accounts/page.tsx`, `src/app/(portal)/portal/settings/page.tsx`
- Modify: `src/app/(portal)/portal/page.tsx`, `src/app/(portal)/portal/clients/[clientId]/page.tsx`, `src/app/(portal)/portal/add-clients/page.tsx`, `src/app/(portal)/portal/clients/[clientId]/report/page.tsx` (only if the team page differs), `src/components/analytics/clients/clients-page-config.ts` (team `clientRowHref` → `/portal/clients/[id]`)
- Test: `src/app/(portal)/portal/__tests__/` (add `team-extras.test.ts`)

**Interfaces:**
- Consumes: `PortalContext` (Task 1), `portalNav` team items (Task 3).
- Reuses as-is: `getAgencyDetail`, `AgencyAccounts`, `AgencyHeader` (without preview), `AgencySettings`, `AgencyIntakeSection`, `getAgencyBoard`/`ClientBoard`, `agencySetupSteps`/`AgencySetupChecklist`, `readHealth`/`NeedsAttention`, `safeClientEmailState`/`ClientEmailNotice showNotReady`, `DataSourcesCard`, `ClientsAdminView host="team"`.

- [ ] **Step 1: Failing tests** (render the server pages with mocked loaders, or test small pure helpers you extract):
  - `/portal/accounts` and `/portal/settings`: agency viewer → `notFound()`; team MEMBER → `notFound()`; team MANAGER → renders with that agency's id passed to `getAgencyDetail`.
  - Clients page: team viewer gets Health items, setup checklist, client email notice and the Board (as a "Board" tab next to the client list, `?view=board`); agency viewer gets exactly today's `ClientsAdminView host="portal"`.
  - Client page Setup tab: team viewer gets `DataSourcesCard` (with `connectLoginHref="/portal/accounts"`), agency viewer `PortalAccountsCard`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Compare each old team page (`src/app/(dashboard)/admin/agencies/[agencyId]/page.tsx`, `clients/[clientId]/page.tsx`, `clients/[clientId]/report/page.tsx`, `add-clients/page.tsx`) with its portal page and carry every team-only part into the portal page behind `me.viewer === "team"` (spec "Calls made": nothing lost; the team version wins for team viewers). The Clients table for the team lists the agency's clients with the team columns and edit sheet (`host="team"`; the team list action already follows the scope cookie). Pages use `readOnly={!me.canWrite}`.
- [ ] **Step 4: Run tests; PASS.** `npx tsc --noEmit`, `npm run lint` clean for touched files.
- [ ] **Step 5: Commit** `feat(portal): team-only accounts, settings, board and data sources`.

### Task 5: Analytics access for a team viewer

**Files:**
- Modify: `src/actions/analytics.ts`, `src/app/(portal)/portal/analytics/page.tsx`
- Test: `src/actions/__tests__/analytics-access.test.ts` (create, or extend the closest existing analytics action test)

**Interfaces:**
- Produces: `AnalyticsAccess` gains `{ kind: "teamAgency"; agencyId: string }`, returned by `requireAnalyticsAccess` for an ADMIN/MANAGER/MEMBER with an agency picked (`getAgencyScope()`); team with no scope stays `{ kind: "admin" }`. MEMBER no longer gets "Forbidden" when scoped (spec: MEMBERs see Analytics read-only); unscoped MEMBER stays Forbidden.
- `teamAgency`: the client list comes from the agency path (`loadPortalStoreClients(agencyId)` / tenant), so a client id outside the agency falls back to the overview exactly like `agency`; panel rights are the team's (`admin`): Site Health, AI visibility, Rank tracker, Backlinks, Bing, live LSA, HighLevel, Local presence, competitors.

- [ ] **Step 1: Failing tests:** scoped MANAGER → `teamAgency`; scoped MEMBER → `teamAgency`; unscoped MEMBER → throws Forbidden; an on-demand panel (e.g. the Site Health action) is allowed for `teamAgency` and refused for `agency`; a `clientId` of another agency under `teamAgency` is not returned (falls back).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Everywhere the file branches on `kind === "agency"` decide per branch: client-scoping branches treat `teamAgency` like `agency`; capability refusals treat it like `admin`. The portal analytics page passes the team viewer value of `AnalyticsOverviewView` (`viewer` as `/analytics` uses for the team) when `me.viewer === "team"`.
- [ ] **Step 4: Run** this test plus `src/actions/__tests__/analytics*.test.ts`; PASS.
- [ ] **Step 5: Commit** `feat(analytics): team analytics inside an agency's portal`.

### Task 6: Redirect old team agency pages, remove Preview, revert the stop-gap grid panel

**Files:**
- Revert: commit `5c0920fc` (`git revert --no-edit 5c0920fc`; removes `src/actions/agency-client-map-grids.ts`, its test, the panel on the old client page and the doc lines)
- Delete: `src/app/(dashboard)/admin/agencies/[agencyId]/page.tsx`, `clients/[clientId]/page.tsx`, `clients/[clientId]/report/page.tsx`, `add-clients/page.tsx`
- Create: `route.ts` beside each (same folders) + `src/lib/agencies/open-agency.ts`
- Delete: `src/actions/agency-preview.ts`, `src/lib/agencies/preview-token.ts`, `src/components/portal/PreviewBanner.tsx`, `src/actions/__tests__/agency-preview.test.ts`; remove the Preview button from `AgencyHeader` in `src/components/admin/agencies/AgencyDetail.tsx`
- Test: `src/lib/agencies/__tests__/open-agency.test.ts`

**Interfaces:**
- Produces: `portalPathFor(oldPath: string, search: URLSearchParams): string` (pure) and `openAgency(req: Request, agencyId: string, portalPath: string): Promise<Response>`: team session (`auth()` + active team role) else redirect `/login`; agency must exist else 404; sets `AGENCY_SCOPE_COOKIE` with the same options as `setAgencyScope` in `src/actions/agencies.ts` (share one helper) and redirects. Mapping: `/admin/agencies/X` → `/portal` (`?view=accounts` → `/portal/accounts`, `?view=settings` → `/portal/settings`, `?tab=` kept); `/clients/Y` → `/portal/clients/Y` keeping `tab`, `focus`, `workMonth`, `reportMonth`; `/clients/Y/report` → `/portal/clients/Y/report` keeping `month`, `view`; `/add-clients` → `/portal/add-clients` keeping `google`.
- `AgencyPreviewAudit` model stays (no writes).

- [ ] **Step 1: Failing tests** for `portalPathFor` (each mapping above, unknown query keys dropped) and `openAgency` (team → 307 + Set-Cookie; agency user / CLIENT / signed out → `/login`; unknown agency → 404).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**, revert, delete preview code; fix imports (`grep -rn "agency-preview\|preview-token\|PreviewBanner\|PREVIEW_READ_ONLY" src` must be empty).
- [ ] **Step 4: Run** the full suite in the background: `npx jest --testPathIgnorePatterns=/node_modules/ --forceExit`; PASS. `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 5: Commit** `refactor(agencies): old team agency pages open the portal; remove Preview as agency`.

### Task 7: Docs and browser check

**Files:**
- Modify: `.claude/rules/agency-workspace.md`, `.claude/rules/white-label.md` (Preview section → team viewer), `.claude/rules/analytics.md` (Map grids "Where it shows"; analytics access kinds), `.claude/rules/platform-health.md` (team nav), `CLAUDE.md` (grey-label rule 4: `portalAuth()` covers the team viewer; mention of preview)

- [ ] **Step 1:** Update the docs to describe what was built (no "Preview as agency" left: `grep -rn "Preview as agency" .claude CLAUDE.md docs/architecture.md`).
- [ ] **Step 2:** Browser check with the `grey-platform-dev` preview, light and dark: pick Canary A in the dropdown → lands on `/portal` with the team bar; Clients, Board, Accounts, Settings; client `cmx0mp01o00025kdokc2ufh8o` Results tab shows the map grid panel and Setup shows Data sources; Analytics shows Map Tracker; "Back to all agencies" returns to the company view; an old link `/admin/agencies/<CanaryA>/clients/cmx0mp01o00025kdokc2ufh8o?tab=setup` lands on the portal Setup tab. Stop the preview server.
- [ ] **Step 3: Commit** `docs: the team works inside the agency portal`.
