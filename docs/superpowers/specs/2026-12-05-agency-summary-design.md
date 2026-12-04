# Admin view vs agency view, and the agency summary (short design)

Decided by Jom, 2026-12-05.

## Why

The team manages each agency's clients inside that agency's view (the agency switcher). The all-agencies view should answer one question per agency: is it improving or not. Today it shows a Clients list and a client-level Analytics page, which belong in the agency view.

## What

**Sidebar (team):**
- **All agencies:** Health, Agencies, Onboarding, Analytics (ADMIN / MANAGER), then Troubleshoot and Settings as before. No Clients.
- **Agency view** (an agency picked in the switcher, Magnet included): Clients and Analytics only, for ADMIN / MANAGER. Troubleshoot tools, Projects, Automations and Settings are hidden while they're under construction (sidebar only; the pages still answer). A MEMBER keeps Health, Agencies and Onboarding.

**Analytics, all agencies:** a summary with one row per agency, last 30 days against the 30 before, from the existing Health Score (`buildClientHealth`, one read over every active analytics client):
- **Agency score:** mean Health Score of its rated clients (50 = flat), ▲ above 50, ▼ below.
- **Improving / steady / declining:** star + growing / stable / at-risk + critical.
- **Search clicks** (GSC), **GBP actions** (GBP calls + directions), **leads** (LSA leads + Ads conversions): totals with % change. Calls are left out until HighLevel is fetched (switch-over).
- **Needs attention:** clients with a tracking issue, no data, or critical.
- Sorted worst score first; agencies with no rated client last. Clicking a row switches to that agency's view and opens its Analytics.

**Analytics, agency view:** the existing page, scoped to the agency (unchanged).

Approaches considered: a separate `/agencies/summary` page (rejected: Analytics already is the place Jom looks); scoring agencies with a new formula (rejected: the Health Score already answers "improving or not", per client, with absent sources skipped).

## White label

1. **Whose accounts?** None: reads the analytics store only.
2. **Sender:** no email.
3. **Reaches the client?** No; team-only page (ADMIN / MANAGER).
4. **Tenancy:** team page, no portal code. The switcher stays display only; the summary reads every agency on purpose and is refused to other roles.
5. **Per-agency feature:** none new; clients without `tool:analytics` aren't in the store reads (`loadStoreClients`).
6. **Data:** `analytics_*` schemas through the existing read path; no magnet DB.
7. **Tests:** summary math (score, buckets, sums, sort, empty agency) with two agencies; sidebar in both views.
