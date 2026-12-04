# Agency portal Clients and Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give agencies the team's agency-view Clients and Analytics screens in their portal, with add/edit/data-source rights, and drop Billing and Project from the Clients page.

**Architecture:** The team's client components take `host: "team" | "portal"`; portal mode hides team-only parts and calls new portal actions (`src/actions/portal-clients.ts`) that authorize with `portalAuth` / `requirePortalWrite`, check ownership with `tenantDb`, then reuse the team's write helpers. Analytics actions gain an `agency` access kind on the tenant store login.

**Tech Stack:** Next.js 16 App Router, server actions, Prisma 7 via `tenantDb`, Jest.

**Spec:** `docs/superpowers/specs/2026-12-05-agency-portal-clients-design.md`

## Global Constraints

- Portal code (`src/app/(portal)/**`, `src/components/portal/**`, `src/lib/portal/**`) never imports `@/lib/prisma`, `@prisma/client` or `loadStoreClients` / `loadStoreClientNames` (lint rule). Actions may use prisma only after a `tenantDb(agencyId)` ownership check.
- agencyId comes from `portalAuth()` / `requirePortalWrite()` only, never from arguments or bodies.
- Every portal write calls `requirePortalWrite()` first; preview returns/throws "Preview is read-only". Every new portal action is listed in `src/actions/__tests__/portal-write-guard.test.ts`.
- Another agency's id is indistinguishable from a missing one ("Forbidden").
- Agency-editable client fields: businessName, website, contactName, contactEmail, phone, address, serviceArea, status (ACTIVE | ARCHIVED, labelled "Cancelled"). Nothing else.
- Hidden in portal mode: agency picker / move agency, delete, brain sheet, CallRail section, Muse connector, login pin, grey Ads link request, sign-in link, release id.
- Billing and Project are removed from the Clients page in both modes.
- Analytics for agencies: no Bing, no live LSA panel, no HighLevel revenue, no "Open in" links, no Site Health / AI visibility / Rank tracker / Backlinks panels.
- UI: semantic tokens only, light and dark, sentence case. No "Magnet", "MagnetOS" or the grey address on any portal screen.
- Run Jest as `npx jest <paths> --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/`. Type check `npx tsc --noEmit`. Lint `npx eslint <files>`.
- Commits: lowercase prefix, stage specific files, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage `prisma/migrations/migration_lock.toml` or `.claude/rules/.impeccable/`. No pushes.

## Review Focus

- A STAFF user (not OWNER) creates and edits: allowed, same as OWNER.
- A portal user passes a client id from another agency to any portal action (list never includes it; get/update/data sources → "Forbidden").
- A create/update body carries `agencyId`, `gbpLocationIds`, `lsaCustomerId`, `status: "DELETED"` or billing fields: ignored or refused, never written.
- Preview as agency: every new write refused, reads work.
- Agency analytics with `?clientId=` of another agency's client: falls back to the overview, never that client's data.

---

### Task 1: Remove Billing and Project from the Clients page

**Files:**
- Modify: `src/components/analytics/clients/ClientsAdminView.tsx`, `src/components/analytics/clients/ClientsTable.tsx`, `src/components/analytics/clients/ClientEditSheet.tsx`, `src/app/(dashboard)/analytics/clients/page.tsx`
- Test: `src/components/analytics/clients/__tests__/clients-page-columns.test.tsx` (new; React Testing Library if the repo has it, else a pure test on any extracted column list)

**Interfaces:** Produces `ClientsAdminView` without `projectOptions` (page stops loading `listProjectsForClientPicker`).

- [ ] Write a failing test: rendering the Clients table/view shows no "Billing" or "Project" header and no "Paying" / "Linked to project" tile, and has no Linked / Unlinked filter.
- [ ] Remove the Billing column, Project column (`ProjectInlinePicker`, Create project / `CreateProjectModal`), Paying and Linked tiles, link filter, and any billing/project fields in the sheet. Keep the actions.
- [ ] Tests pass, `npx tsc --noEmit` clean.
- [ ] Commit `refine(clients): drop billing and project from the clients page`.

### Task 2: Portal client actions

**Files:**
- Create: `src/actions/portal-clients.ts`, `src/lib/clients/portal-schema.ts`
- Modify (only if the create logic is inline in the action): extract the team's create path from `src/actions/clients.ts` into a lib helper both call.
- Modify: `src/actions/__tests__/portal-write-guard.test.ts`
- Test: `src/actions/__tests__/portal-clients.test.ts`

**Interfaces:**
- Produces `listPortalClientAccounts(): Promise<ClientAccountWithProject[]>` (same type the table takes; project/billing fields null), `createPortalClient(input: unknown): Promise<ClientAccountWithProject>`, `updatePortalClient(id: string, patch: unknown): Promise<ClientAccountWithProject>`.
- `portalClientPatchSchema` / `portalClientCreateSchema`: zod objects with only the agency-editable fields (create requires businessName); unknown keys stripped.

- [ ] Write failing tests with two agencies (A, B): B lists only B's clients; B's `updatePortalClient(A's id)` → "Forbidden"; create stores the session's agencyId even when the input has `agencyId: A`; patch with `gbpLocationIds`, `lsaCustomerId`, billing fields is stripped; `status: "ARCHIVED"` allowed, other statuses refused; preview → "Preview is read-only" for create and update; STAFF allowed.
- [ ] Implement with `portalAuth` / `requirePortalWrite`, `tenantDb(agencyId)` ownership check, then the shared write helper; `revalidatePath("/portal")`.
- [ ] Add the new actions to the write-guard test.
- [ ] Tests pass; commit `feat(portal): agencies add and edit their own clients`.

### Task 3: Portal data source actions

**Files:**
- Modify: `src/actions/portal-clients.ts`, `src/actions/__tests__/portal-write-guard.test.ts`
- Test: `src/actions/__tests__/portal-clients.test.ts`

**Interfaces:**
- Consumes the lib calls behind `getDataSources`, `listVisibleProperties`, `setDataSourceIds` in `src/actions/data-sources.ts` (extract shared helpers if they're inline).
- Produces `getPortalDataSources(clientAccountId: string)`, `listPortalVisibleProperties(clientAccountId: string, service: GoogleService)`, `setPortalDataSourceIds(clientAccountId: string, service: GoogleService, ids: string[])`, same return types as the team actions.

- [ ] Failing tests: B can't read or set A's client's sources ("Forbidden"); ids taken by another client refused as in the team action; preview refused for set; reads allowed in preview.
- [ ] Implement; ownership via tenantDb first.
- [ ] Commit `feat(portal): agencies pick their clients' data sources`.

### Task 4: Host mode on the client screens and the portal Clients page

**Files:**
- Modify: `ClientsAdminView.tsx`, `ClientsTable.tsx`, `ClientEditSheet.tsx`, `src/components/clients/DataSourcesCard.tsx`
- Modify: `src/app/(portal)/portal/page.tsx` (becomes the Clients page)
- Test: component or pure tests for the hidden-in-portal list

**Interfaces:** `host?: "team" | "portal"` (default `"team"`) on the four components; portal mode uses Task 2/3 actions and an **Add from Google** link to `/portal/add-clients`; table rows link to `/portal/clients/[id]`.

- [ ] Failing test: portal mode renders none of: agency picker, delete, brain, CallRail, Muse, pin, Ads link request, sign-in link, release; renders New client and Add from Google.
- [ ] Implement host switching; portal page loads `listPortalClientAccounts()` and renders `ClientsAdminView host="portal"`.
- [ ] Commit `feat(portal): clients page matches the team's agency view`.

### Task 5: Portal sidebar

**Files:**
- Modify: `src/app/(portal)/portal/layout.tsx`
- Create: `src/components/portal/PortalSidebar.tsx`
- Test: pure nav list test (`portalNav()` returns Clients `/portal`, Analytics `/portal/analytics`)

- [ ] Sidebar with brand, Clients and Analytics (active state by path, `/portal/clients/*` counts as Clients), sign-out (not in preview), mobile drawer; `PreviewBanner` and the client-email notice stay.
- [ ] Commit `feat(portal): sidebar with clients and analytics`.

### Task 6: Portal Analytics page

**Files:**
- Modify: `src/actions/analytics.ts`, `src/components/analytics/AnalyticsOverviewView.tsx` (agency flags), source registry/views only where needed to hide the off-limits panels
- Create: `src/app/(portal)/portal/analytics/page.tsx`
- Test: `src/actions/__tests__/analytics-agency-access.test.ts`

**Interfaces:** `AnalyticsAccess` adds `{ kind: "agency"; agencyId: string }`; `AnalyticsOverviewView` gets `viewer?: "team" | "agency"` to hide the off-limits panels and links.

- [ ] Failing tests: an AGENCY user's overview only includes its agency's clients (loaded via `loadPortalStoreClients`, tenant store login); `clientId` of another agency's client is ignored; `getAgencySummary` refused; on-demand paid panels and Bing refused for agency.
- [ ] Implement; page `/portal/analytics` renders the overview for the agency (feature off or store unset → the existing `PortalAnalyticsUnavailable`).
- [ ] Commit `feat(portal): analytics page for the agency's clients`.

### Task 7: Docs

- [ ] Add a section to `.claude/rules/agency-workspace.md` (portal Clients/Analytics, host mode, portal actions) and a line in `.claude/rules/white-label.md`; keep both under 40,000 characters.
- [ ] Commit `docs: agency portal clients and analytics`.
