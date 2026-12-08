# The team works inside the agency's own portal

Date: 2026-12-08. Decided by Jom in conversation (option A).

## Why

There are two copies of the agency screens: the agency portal (`/portal/*`) and the team's own agency pages (`/admin/agencies/[agencyId]`, its client page and Add clients). Every feature has to be built twice and the team copy keeps falling behind. Example: the team client page has no Results tab, so the team couldn't set up a map grid for Believe Plumbing and Map Tracker never appeared. Our team runs every agency, so when we pick an agency we should see exactly what the agency sees, plus the few things only we manage.

Jom: "the agency view should also be our view when we select specific agency, because we are the main one to manage everything", and "Preview as Agency should be removed... once we select specific Agency in the side bar dropdown, that's already the same view as the agency".

## Goals

- Picking an agency in the sidebar dropdown opens that agency's portal: the same pages, menu and brand the agency sees, with editing.
- The team also sees team-only extras inside it (below), and agency users never do.
- One set of agency pages. New agency features are built once, in the portal.
- "Preview as agency" is removed.

## Non-goals

- No change to what agency users (role AGENCY) can see or do.
- No change to the company view ("All agencies"): Health, Agencies list, all-agency Analytics, Tools, Settings stay as they are.
- No new permissions model: team rights stay as today (see Roles).

## Anti-goals

- An agency user must never see a team-only extra, a team action, or another agency's data. Tenant isolation stays exactly as strict.
- The team must never lose a capability it has today on the old agency pages.

## Approaches

- **A. The team uses the portal pages themselves (chosen).** The portal learns a second kind of viewer, a team member working in an agency. One set of pages; team-only parts appear when the viewer is the team.
- B. Shared page components rendered by two route trees (`/portal/...` and `/admin/agencies/[id]/...`). Keeps sign-in paths apart but leaves two layouts and two sets of pages to keep in step.
- C. Fill in the missing parts of the team pages. Cheapest now, but it is how the drift happened.

Jom picked A.

## Design

### Who the portal is for

`portalAuth()` returns one of two viewers:

- **Agency** (unchanged): an AGENCY user, their own agency, `agencyRole` OWNER/STAFF.
- **Team** (new): an active team user (ADMIN, MANAGER or MEMBER) with an agency picked in the switcher (`getAgencyScope()`, the existing cookie). It carries the team user's id, the agency id, and `canWrite` = active ADMIN or MANAGER (`teamMayConnectReportingLogin`, the same rule the old team agency pages use). With no agency picked, a team user who opens `/portal` is sent to `/admin/agencies`.

`PortalContext` becomes `{ viewer: "agency", userId, agencyId, agencyRole } | { viewer: "team", userId, agencyId, canWrite }`. The `preview` variant is removed. Every portal read still goes through `tenantDb(agencyId)`.

`requirePortalWrite()` admits an agency user and a team viewer with `canWrite`; a team MEMBER gets "Only admins and managers can change this" (replaces "Preview is read-only"; the portal's `readOnly` props now follow `!canWrite`). The writes keep using the viewer's `userId` as the actor, so audit columns show the team member.

The proxy lets an active team user onto `/portal` (replacing `portalPreviewDecision`); agency users stay fenced as today.

### Picking an agency

- The sidebar dropdown, on choosing an agency (Magnet included), sets the scope cookie and goes to `/portal`. Choosing "All agencies" clears it and goes to the team home.
- In the portal, a team viewer gets the portal layout with a slim team bar on top: "You're working in {agency}", the agency dropdown, links to our own pages (Tools, Health, Projects, and Settings for admins; Jom, 2026-12-08), and "Back to all agencies". Those team pages keep filtering to the picked agency as they do today, and our own sidebar there shows a link back to the agency's portal. Agency users never see the bar.
- The scope is one cookie, so two tabs on two agencies show whichever was picked last (as with the switcher today). This can't put data in the wrong agency: every portal action takes the client id and proves the client belongs to the current `portalAuth().agencyId` through `tenantDb`, so a write from a tab left open on agency A after picking agency B in another tab is refused ("Client not found"). Agency-level writes with no client (Add clients, intake) carry the agency id they were loaded for and are refused when it differs from the current scope.

### Team-only extras in the portal

Shown only when the viewer is the team:

- **Menu items** after the agency's own (Clients, Projects, Analytics): **Accounts** (`/portal/accounts`: the agency's Google, Ads, Gmail, Drive, Meta, WhatsApp, CallRail and LSA logins, the reporting login and sign-in links; today's `AgencyAccounts`) and **Settings** (`/portal/settings`: brand, features, reply-to, intake; today's `AgencySettings` + `AgencyIntakeSection`). Both use the existing team actions (they already take the agency id and check team roles).
- **Top of the Clients page:** the agency's open Health items and the "Get this agency ready" checklist (today on the team agency page), and the client email notice with the not-ready state.
- **Client page, Setup tab:** the full Data sources card (`DataSourcesCard` team mode, with pickers, pins, sign-in links and grey Ads link) instead of the agency's simple linked/not-linked card.
- **Clients table and edit sheet:** team mode (`host="team"`): agency picker, delete, CallRail, login pin, sign-in link, release, and the other fields the portal hides.
- **Analytics:** team access for that agency's clients (`AnalyticsAccess` admin view limited to the agency's clients), so the team keeps Site Health, Rank tracker, Backlinks, Bing, live LSA and HighLevel where it has them today.
- Competitor details and raw scan errors on map grids stay visible to team viewers (agency staff keep seeing competitors, as today).

### What goes away

- **Preview as agency:** the button, `startAgencyPreview` / `stopAgencyPreview`, the preview cookie and token, `PreviewBanner`, `portalPreviewDecision`. The `AgencyPreviewAudit` table stays as read-only history (no new rows); dropping it is a later cleanup.
- **The team's agency pages:** `/admin/agencies/[agencyId]`, `/clients/[clientId]`, `/clients/[clientId]/report` and `/add-clients` become redirects. A route handler sets the scope cookie to that agency and redirects to the matching portal page (`/portal`, `/portal/clients/[clientId]?…` keeping `tab`, `focus`, `workMonth`, `reportMonth`, `/portal/clients/[clientId]/report`, `/portal/add-clients`; `?view=accounts` → `/portal/accounts`, `?view=settings` → `/portal/settings`). So every existing link (Health, Agencies list, client board, setup steps, OAuth callbacks, emails to the team) keeps working. Links in code are moved to the portal paths over time; the redirects stay.
- The old team sidebar "agency view" menu (Clients → `/analytics/clients`, Analytics → `/analytics`) is replaced by going to the portal.
- The map grid panel added to the old team client page (commit 5c0920fc, `src/actions/agency-client-map-grids.ts`) is reverted; grids live in the portal client page's Results tab, which the team now uses.

### Roles

| Viewer | Reads | Writes |
|---|---|---|
| Agency OWNER/STAFF | own agency | yes (as today) |
| Team ADMIN / MANAGER | the picked agency | yes |
| Team MEMBER | the picked agency's Clients, client pages and Analytics, read-only; not Accounts or Settings (Jom, 2026-12-08) | no, "Only admins and managers can change this" |

Team-only extras follow the existing team action rules (Settings and Accounts already check `requireAgencyManager` / ADMIN where they do today).

## White label

1. **Whose accounts?** Unchanged: every resolver still walks the client's own login → the agency's own → grey → fail. The team working in the portal changes who clicks, not whose login is used.
2. **Sender:** unchanged. A report emailed by a team member from the portal goes through `pickSender` with the client as context, in the agency's name.
3. **Reaches the client?** Unchanged rules (7-day notice, `OUTBOUND_MODE`). Team-only extras never render for agency users, and nothing agency- or client-facing gains "Magnet", "MagnetOS" or the platform name; the team bar shows only to team viewers.
4. **Roles and tenant isolation:** portal code keeps reaching the database only through `tenantDb(portalAuth().agencyId)`. The team viewer's agency comes from the switcher cookie, re-validated on every request (the agency must exist; the user must be an active team user). This makes the switcher an access decision for the team inside the portal, which is safe because every team member may already see every agency; it is never an access decision for agency users.
5. **Per-agency feature?** Unchanged: feature checks (`tool:tasks`, map grids, etc.) apply to the team viewer exactly as to the agency.
6. **Data and analytics:** unchanged; analytics come from `analytics_*` through the same readers.
7. **Agents and intake:** unchanged.
8. **Tests:** two agencies. A team viewer scoped to agency A can't read or write agency B's client by id; an agency user never gets team extras or the team bar; a team MEMBER is refused every portal write; an agency user's access is unchanged; the old team URLs redirect to the right portal page with the scope set; `portal-write-guard.test.ts` keeps enumerating every portal action.

## Calls made while writing this up (Claude's, Jom to check)

- **Analytics for a team viewer:** a new access kind, "team in agency": the client list comes from `tenantDb(agencyId)` (so only that agency's clients), and the team keeps its store rights and team panels for those clients. No exception to the tenant rule for the client list.
- **Nothing lost:** the builder compares each old team page with its portal page and carries over every team-only part (report link and notes, access panel, per-client settings, Add clients' team behaviour). Where both exist and differ, the team version is what a team viewer gets; the agency version stays for agency users.
- **Sign-ins the team starts from the portal** (Accounts, Add clients, reporting login) accept the team role in the callback and return to the portal page they started from (`/portal/accounts`, `/portal/add-clients`).
- **Feature switches:** portal pages follow the agency's features for the team as for the agency (what we see is what they see). The team turns a feature on in Settings to set it up.
- **Stale tabs:** a page re-reads the agency on refresh; the team bar always names the agency in view. No extra warning.

## Left to the builder

- Exact layout of the team bar and where Accounts/Settings sit in the portal menu (follow `PortalSidebar` and `docs/ui-patterns.md`, light and dark).
- Splitting the work into tasks (suggested order: viewer + write gate + proxy; switcher and redirects; team extras; analytics access; remove preview and the old pages; docs).
- Updating the rules files (`agency-workspace.md`, `white-label.md`, `analytics.md`, `platform-health.md`) and `CLAUDE.md` mentions of preview.
