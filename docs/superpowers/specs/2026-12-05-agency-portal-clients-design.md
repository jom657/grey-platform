# Agency portal: same Clients and Analytics as the team's agency view (design)

Decided by Jom, 2026-12-05.

## Why

The team manages an agency's clients in the agency view (switcher picked: Clients + Analytics). Agencies should have the same screens in their portal so they can add their own clients and keep details current. Tools and Automations come later, view-only for agencies.

## Goals

- Portal gets a sidebar: **Clients** (`/portal`) and **Analytics** (`/portal/analytics`), the agency's brand at the top, sign-out as today.
- **Clients** looks like the team's Clients page (`ClientsAdminView`): stat tiles, search, status filter, table, **New client**, and the client sheet. Agencies (OWNER and STAFF) can:
  - create a client (the agency always comes from the session, never the form);
  - edit business name, website, contact name, contact email, phone, address, service area;
  - set status Active / Cancelled (the existing `status` field, ACTIVE / ARCHIVED, shown as "Cancelled");
  - pick the client's data sources on the Data sources card (GBP, GA, Search Console, Ads ids from what the resolved login can see).
  - An **Add from Google** button links to the existing `/portal/add-clients`.
- **Analytics** is the team's `/analytics` client-level page (`AnalyticsOverviewView`), scoped to the agency's clients, on the tenant store login.
- **Billing and Project are removed from the Clients page for everyone** (team too, Jom): no Billing column / Paying tile, no Project column / Linked tile / link filter / Create project, no billing or project fields in the sheet. The underlying actions stay.

## Non-goals

- Tools, Automations, Projects in the portal (later, view-only).
- Agencies deleting a client or moving it to another agency (team only). The brain / AI context sheet, CallRail section, Muse connector, pinning a login, grey Ads link requests, sign-in links and releasing ids stay team-only (hidden in the portal).
- No change to Preview as agency: still read-only (`requirePortalWrite`).

## Anti-goals

- An agency reading or writing another agency's client by any id or link.
- Portal code importing `@/lib/prisma` or the unscoped store loaders (lint ban); agencyId from request bodies.
- Anything agency-facing showing "Magnet", "MagnetOS" or the platform's grey address.

## Approaches

1. **Shared screens with a `host` mode (chosen).** `ClientsAdminView`, `ClientsTable`, `ClientEditSheet`, `DataSourcesCard` take `host: "team" | "portal"`; portal mode hides team-only parts and calls portal actions with the same shapes. One look, two locked doors. Matches `ClientBoard`'s existing `host` prop.
2. **Let AGENCY users into the team pages.** Rejected: team pages read every agency (`@/lib/prisma`, `requireAdminOrManager`); one missed check exposes other agencies.
3. **Separate portal-only components.** Rejected: two UIs drift; Jom wants the same view.

## Design

**Portal actions** (`src/actions/portal-clients.ts`, new): every read uses `portalAuth()`, every write `requirePortalWrite()` (preview → "Preview is read-only"); the agency is `me.agencyId`; a client id is checked with `tenantDb(agencyId)` first (missing or another agency's → "Forbidden", same as missing). Writes reuse the team's own helpers after that check (one write path, per CLAUDE.md), e.g. the create path that makes Drive folders and syncs ids, and `syncClientDataSourceIds` for ids.
- `listPortalClientAccounts()` → the same row shape the table uses (project and billing fields null/absent).
- `createPortalClient(input)`, `updatePortalClient(id, patch)` with a portal patch schema (the field list above only; anything else stripped).
- `getPortalDataSources(id)`, `listPortalVisibleProperties(id, service)`, `setPortalDataSourceIds(id, service, ids)`.
- All added to `portal-write-guard.test.ts`.

**Analytics access** (`src/actions/analytics.ts`): `requireAnalyticsAccess` gains `{ kind: "agency", agencyId }` from `portalAuth()` when `auth()` is null. Clients come from `loadPortalStoreClients` (tenantDb), reads on the tenant login (`storeAccessFor(clients, { team: false })`), single-client reads check the client is the agency's. Same limits as today's portal analytics: no Bing, no live LSA panel, no HighLevel revenue, no "Open in" links, no paid on-demand panels (Site Health, AI visibility, Rank tracker, Backlinks). `getAgencySummary` stays ADMIN / MANAGER.

**Portal layout**: sidebar left (Clients, Analytics; active state), brand + sign-out kept, `PreviewBanner` kept, mobile drawer like the dashboard's. `/portal/clients/[id]` (client report page) stays and is linked from the table.

**Portal home**: `/portal` becomes the Clients page. The workspace `ClientBoard` stays on the team's agency page. (My call: the board's setup tabs duplicate the Clients table; Add from Google keeps the onboarding path.)

## White label

1. **Whose accounts?** Unchanged: data-source pickers use the same resolver (`resolveClientLogin`); the portal never shows grey-account details beyond today's.
2. **Sender:** no new email.
3. **Reaches the client?** No; agency staff only. Nothing shows Magnet / MagnetOS / the grey address.
4. **Tenancy:** portal reads through `tenantDb(agencyId)` and `loadPortalStoreClients`; writes check ownership via tenantDb first; agencyId from the session only; preview read-only.
5. **Per-agency feature:** Analytics needs `tool:analytics` (as today). Clients has no feature key.
6. **Data:** analytics store via tenant login; no magnet DB.
7. **Tests:** two agencies: agency B can't list, read, update, or set data sources on agency A's client by id; preview refused for every write; created client always gets the session's agency; team Clients page no longer renders Billing / Project; agency analytics never returns another agency's client.
