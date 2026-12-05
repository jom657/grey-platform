# Agency page: setup first (short design)

Approved by Jom, 2026-12-05 (mockup in chat).

## Why
The team's agency page (`/admin/agencies/[agencyId]`) stacked health, the client board,
the email notice, the agency header, connected accounts, details and intake in one scroll.
Jom couldn't find what still needed setting up: "Not linked" badges did nothing, "Needs you"
said nothing while Search Console and GA4 were unlinked, and the Google login GA4 and Search
Console need (the agency reporting login) could only be connected from Add clients.

## Design
1. Agency header first (name, client count, Preview as agency, accounts meter); the client
   email notice under it.
2. "Get this agency ready" checklist (a real sequence, so numbered):
   1. Connect the agency's Google logins: the reporting login (Analytics and Search Console)
      and the Business Profile login. Button: Accounts tab.
   2. Link each client's accounts: up to 3 clients with what's missing, each with a button
      that opens the client page on that account's picker. No clients: Add clients.
   3. Set a report day for each client: button opens the client page's report day field.
   All done: one "This agency is ready" line.
3. Tabs by `?view=`: Clients (board) | Accounts (connected accounts, now with a
   "Google Analytics and Search Console" row that starts the reporting login) | Settings
   (agency details, intake link, delete).
4. Client board: whole row opens the client; Not linked / Pick site / Connect login pills
   are links to `clients/[id]?focus=<SERVICE>`. "Needs you" lists partly linked clients too.
5. Client page: `?focus=<SERVICE>` scrolls to and highlights that service and opens
   "What this login can see"; `?focus=report-day` highlights a new report day field.
   The "Set up" text points to the agency's Accounts tab.
6. Health "Needs attention" shows only when something is open; the one-row agencies
   table is dropped from this page.

## White label
Team page only (`(dashboard)`), no portal change: ClientBoard keeps its portal host. The
reporting login row reuses `startReportingLogin(agencyId, "team")` (active ADMIN/MANAGER).
The report day save is a team action (`requireAdminOrManager` + `teamMayConnectReportingLogin`),
no magnet sync. Nothing client-facing changes.
