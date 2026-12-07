# Agency client page tabs: design

Date: 2026-12-06. Asked by Jom: the agency's client page (`/portal/clients/[clientId]`) is "very confusing and messy, hard to set up, not user friendly"; "everything we have in this page is good, but it's just messy". Mostly used for monthly upkeep; setup happens once.

Mockup (sample data): artifact "Agency client page mockup" (private), source in the session scratchpad.

## Intent

Keep every section and regroup them into three tabs, so the agency lands on the monthly work and setup is out of the way once it's done. The team's client page (`/admin/agencies/[agencyId]/clients/[clientId]`) gets the same layout, so there is one page to learn.

## Goals

- **Header:** back link, client name, website, Drive folder (portal, when set), and **See what the client sees**, which opens the live client report read-only inside our app.
- **Setup checklist line** under the header: "Setup N of M" plus one item per step, ticked or "to do". A to-do item links to the Setup tab. The steps are:
  1. Accounts linked: at least one Search Console, GA4, Business Profile or Ads/LSA id.
  2. Report day set.
  3. Report link: one active link (not revoked, not expired).
  4. Goal written: `ClientGoals.goal`.
  5. Onboarding form complete: `completion.pct === 100`, portal only. Hidden when the client has no form.
- **Tabs:** This month, Results, Setup. They are links (`?tab=this-month|results|setup`) that keep `workMonth`, `window` and `period`.
  - Labels carry small counts: "N done" for this month's visible work items, and "N to do" for open setup steps (left out when 0).
  - **Starting tab:** with no `?tab`, the page opens on Setup while any setup step is open, else on This month. An explicit `?tab` always wins.
- **This month:** `ClientWorkPanel` (work done, add by hand, hide/show, Coming up, month switch) and the note for the month (`ReportNotes`).
- **Results:** the analytics summary with its window toggle and "Open in Analytics", then the Reports section ("Work delivered" counts and performance, week/month). The portal has both. The team page has neither today, so its Results tab is left out.
- **Setup**, in two columns on wide screens:
  - Goals and strategy.
  - Onboarding form (portal).
  - Accounts: on the team page, today's `DataSourcesCard`. On the portal, a list of sources (linked / not linked) and a "Change accounts" link to the client on the portal Clients page.
  - Report day: both pages. A new portal action for agencies.
  - Report link: active links listed. Revoked and expired links are folded under "Show N old links".
  - Automations (portal).
- **Report day for agencies:** `setPortalClientReportDay(clientAccountId, day)`, using `requirePortalWrite()` and ownership through `tenantDb(agencyId)` (another agency's client gets "Forbidden"). It has the same validation as the team action (`parseReportDay`, 1 to 31 or empty).
- **See what the client sees:**
  - Routes: `/portal/clients/[clientId]/report` and `/admin/agencies/[agencyId]/clients/[clientId]/report`.
  - They render `ClientReportView` with the live report (`getClientReport` / `getLiveClientReport`, as `/r/[token]` does), with the three views and the month picker. Links stay inside the preview route.
  - A slim bar above it reads "Back to {client}". The bar is outside the report, in our app's chrome.
  - It is read-only by nature (no actions on the report). Agency preview mode works the same.

## Non-goals

- Removing or rewriting any section's own behaviour (work panel, notes, goals card, link panel internals beyond folding old links, analytics summary, reports, automations, onboarding form).
- Changing the client report itself, tokens or the client surface.
- Merging the Reports counts with the work list.

## Anti-goals

- A tab that shows an empty page with no direction: an empty tab says what to do.
- Hiding a setup gap: an open step is always visible in the checklist line, whichever tab is open.
- Platform brand on anything agency-facing (grey-label rule 3).

## Constraints

- Portal code reads through `tenantDb(agencyId)` only. The preview route checks that the client belongs to the agency (portal: `getPortalClient`; team: the agency id in the URL owns the client, else 404).
- Semantic tokens, light and dark, sentence case. Works down to 360px: tabs scroll sideways without a scrollbar, and the two columns stack. Tap targets are 44px (the root font is 15px, so use `min-h-[44px]`, not `min-h-11`).
- `<main className="app-canvas">` stays the only scroll container.

## Approaches

1. **Three tabs: This month, Results, Setup (chosen by Jom).** Short tabs, monthly work first, setup checklist always visible.
2. One page reordered with setup folded at the bottom: no hidden content, but still long, with the Reports zeros in the middle.
3. Two columns with a setup rail: good on wide screens, but a long stack on laptops and phones, and a crowded rail.

Starting tab (Jom, 2026-12-06): Setup while setup is incomplete, then This month. The tab order never changes.

## White label

1. Whose accounts: none new.
2. Sender: no email.
3. Reaches the client: no. The preview shows the agency what the client already sees, in the agency's name only.
4. Roles and isolation: portal reads go through `tenantDb`. The new report-day action uses `requirePortalWrite` + an ownership check. Cross-agency tests cover the action and the preview route (agency B gets 404 or Forbidden for agency A's client).
5. Per-agency feature: none.
6. Data: unchanged.
7. Agents and intake: not affected.
8. Tests: two agencies; the preview read-only path.

## Calls I made

- "Accounts linked" counts as done with one linked analytics id. Asking for all of them would never finish for clients without ads.
- The onboarding step appears only on the portal and only when a form exists, so "Setup N of M" counts only steps that apply.
- The portal Accounts block links to the existing Clients edit sheet rather than embedding `DataSourcesCard`, whose portal mode lives in that sheet.
- The tab counts are computed on the server from data the page already loads.

## Left to the builder

- Exact component split. Suggestion: `ClientPageTabs`, `SetupChecklist`, and a pure `clientSetupSteps()` in `src/lib/agency-workspace/`.
- The preview bar's look, within the app's tokens.
