# Client report Overview: the four questions an owner asks

Date: 2026-12-09. Status: decisions agreed with Jom on 2026-12-09; doc awaiting his read.

## Intent

The client report (`/r/[token]`, `/my-report`, the agency and team previews, the PDF) is the monthly
report a local business owner reads. Its Overview should answer, in this order, the four questions
an owner actually has (Jom, 2026-12-09):

1. **Am I getting more customers?** Leads and calls this month vs last month and vs the same month
   last year, broken down by where they came from, with real names and times.
2. **Is it worth the money?** Cost per lead.
3. **Can people find me?** Where they show up on Google Maps (the map grid), how many searches they
   are on page 1 for, and their star rating.
4. **What did you do, and what's next?** Work done in plain words, and the plan for next month.

Why: clients renew when they can see more customers, value for money, visibility and effort. The
agency Overview on `/analytics` is for the agency; this is the client's view.

## Goals, non-goals, anti-goals

- Goals: the four answers on the report's Overview for live months ("this month so far"), finished
  months built from stored data, and published monthly reports (frozen at publish). Same in the PDF
  (`view=all`).
- Non-goals: "Since you joined" (dropped, Jom: the report is monthly). "What we need from you"
  (parked). Changing the Analytics tab or the Work and goals tab. New data fetching from source APIs.
- Anti-goals: a 0 for a source that isn't connected or has nothing stored (the report rule: hidden,
  never 0). Customer phone numbers or emails on a report (the `/r/` link works for anyone holding
  it). Showing ad spend itself (only cost per lead). Anything that names the platform, Magnet or
  MagnetOS.

## Constraints (from the project)

- Every report read goes through `tenantDb(agencyId)` and the agency's tenant store login
  (`storeAccessFor(..., { team: false })`), as `report-core.ts` / `live-report.ts` / `snapshot.ts` do.
- Each part fails on its own (`section(...)`): a failed read hides that part, never the page.
- History: sources get 60 days of backfill (`BACKFILL_DAYS`), so "same month last year" exists only
  once the prior-year month is covered (`readCoverage`); until then it isn't shown.
- No HighLevel data (Jom, 2026-12-09): not forms, calls or deals.
- "Calls" on the report today are Business Profile calls (`snapshot.ts` `readNumbers`, the live
  tiles). Keep that meaning.
- Published content (`ClientMonthlyReport.content`, `ReportContentV1`, `content.ts`) is frozen and
  schema-checked. New blocks are optional fields so older published reports still parse and simply
  don't show the new sections.
- Analytics personal fields are nulled after 25 months; frozen report content would outlive that, so
  only the shortened name goes into it (below).

## Approaches considered

1. **Extend the existing Overview and its three data paths (chosen).** Add one "questions" block to
   `ClientReport`, filled by the live report, the built month and the publish snapshot, rendered by
   `OverviewView`. Reuses the store readers, tenant login, failure handling and frozen-content model
   the report already has.
2. A new report page or tab: duplicates the month picker, PDF, preview and publish flow; rejected.
3. Render the agency `OneClientBody` on the Overview: wrong audience (jargon, agency cards) and can't
   be frozen at publish; rejected.

## Design

### Data: `ClientReport.questions` (new, optional)

**No HighLevel (Jom, 2026-12-09):** the platform doesn't use HighLevel yet, so this design reads no
HighLevel data at all: no forms, no HighLevel calls, no deals or "jobs". Leads come from each ad
channel's own results, which are already stored.

```ts
questions?: {
  customers: {
    leads: { value: number; prev: number | null; lastYear: number | null } | null; // sum of byChannel
    byChannel: { channel: "lsa" | "google-ads" | "facebook-ads"; n: number }[];     // only channels with a source and stored rows
    calls: { value: number; prev: number | null; lastYear: number | null } | null; // Business Profile calls
    latest: { name: string; at: string }[]; // newest Local Services leads, at most 8
  } | null;
  value: {
    // Cost per lead per channel, from that channel's own spend and results (readChannelTotals).
    byChannel: { channel: "lsa" | "google-ads" | "facebook-ads"; costPerLead: number; prev: number | null }[];
  } | null;
  found: {
    pageOne: { value: number; prev: number } | null; // buildRankings top10, last full week vs first full week of the period
    rating: { average: number; total: number; newInPeriod: number } | null; // stored Google reviews up to the period end
    traffic: { searchClicks: { value: number; prev: number | null } | null; visits: { value: number; prev: number | null } | null } | null;
  } | null;
};
```

- **Leads by channel:** Local Services leads, Google Ads conversions and Facebook leads, as
  `readChannelTotals` (`read.ts`) already counts them for the agency's Campaigns card. A channel with
  no source or no stored rows is left out.
- **Calls:** Business Profile calls, labelled "Calls from your Google profile" (today's report
  meaning). Not added to leads.
- **Cost per lead:** per channel, that channel's spend divided by that channel's own results, so it
  is right without HighLevel (all spend over LSA leads alone would overstate it). Shown only when a
  channel has both spend and results. Ad spend itself isn't shown.
- `prev` is the equal-length window just before the period (a published period is any date range;
  `periodWindow` in `snapshot.ts`), as the live report and snapshot already compare. `lastYear` is
  the same period a year earlier, only when that window is covered; otherwise null and not shown.
- `latest`: newest Local Services leads, from the existing `readRecentLeads` (`read.ts`), changed to
  return LSA `consumer_name` (it nulls it today) for server-side shortening to first name + last
  initial ("Sam W."); no name → "New customer". Never phone or email, on screen or in the payload.
  Google Ads and Facebook results carry no names, so they appear in the counts only.
- `pageOne`: `readWeeklyQueryPositions` over the period's full weeks, through `buildRankings`.
- `rating`: `GbpReviewRecord` through `tenantDb`, reviews created before the period end; reuse
  `summariseReviews` (`src/lib/project-analytics/activity.ts`) with the end bound.
- **A source that is behind** (builder's call, settled in review): reuse the live tiles' stale and
  coverage logic (`liveTiles`, `snapshot.ts` `readNumbers`): a stale or uncovered part is hidden, and
  its `prev` / `lastYear` is null when the earlier window isn't covered. Never a partial count that
  reads as a drop.
- A whole block is null when none of its parts has data; a part is null when its source isn't linked
  or has nothing stored.

### Where it's filled

- **This month so far:** `getLiveClientReport` (`live-report.ts`), alongside the live tiles.
- **A finished month without a published report:** `monthlyReport` / `getClientReport`.
- **Published:** `buildSnapshot` adds the block to the draft; `ReportContentV1` gets an optional
  `questions` field (zod: optional, same shape, `latest` names capped at 40 chars, at most 8 rows);
  `publishedToReport` copies it. Numbers stay non-editable, like the headline.

### Overview layout (report tokens, light and dark, phone first, print)

**The four headline boxes go (Jom, 2026-12-09).** The Overview no longer renders `HeadlineStrip`.
Its Leads box would disagree with the new leads number (forms + LSA vs every channel's results) and
its Calls box would repeat; Search clicks and Website visits move into "Found on Google" as one small
line. The headline data itself stays: the verdict sentence (`buildVerdict`), the published editor's
tick boxes and the monthly email (`send.ts`) keep using it. On a published report, an unticked
headline item hides the matching line in the new sections: Leads → the leads line and its channel
breakdown, Calls → the calls line, Clicks from Google / Website visits → that part of the traffic
line. Profile actions has no line in the new sections (it stays on the Analytics tab).

Under the existing period line, verdict and summary:

```
Your customers        19 leads (+5 vs October)   ·  11 calls from your Google profile (+2)
                      Local Services 6 · Google Ads 9 · Facebook 4
                      Same month last year: 14   (only when covered)
                      Latest: Sam W. · Nov 28, 2:14 pm  (Local Services leads, up to 8)

Worth it              Cost per lead: Local Services $38 (was $45) · Google Ads $52 · Facebook $41

Found on Google       [Map grid summary]   18 searches on page 1 (+4)   ★ 4.8 · 214 reviews (+6 this month)
                      1,284 clicks from Google · 5,200 website visits

What we did | What improved          (existing)
Next month                            (existing Coming up)
Goal progress, note from the team     (existing)
```

- The Map grid summary moves from after the Overview into "Found on Google" (the PDF keeps the
  full heatmaps there, as today).
- Times show in the client's local time where the report already has a timezone; otherwise the
  date only.
- Sections and lines with no data are left out; the page never shows "0" or "Not connected".

## White label

1. Whose accounts: none new; stored data only, read on the agency's tenant login. No HighLevel.
2. Sender: no email changes.
3. Reaches the client: yes, it is the client's report, in the agency's name, through the existing
   report surfaces; no platform or Magnet names.
4. Roles and isolation: `tenantDb(agencyId)` and tenant store login only; the agency id comes from
   the link row or the signed-in client, never the request.
5. Per-agency feature: none (part of the report, which every agency has).
6. Data: `analytics_*` schemas only; no magnet DB.
7. Agents and intake: not affected.
8. Tests: two agencies (agency B's link never shows agency A's customers, by id or by key); a source
   not linked shows nothing, not 0; names shortened and no phone or email anywhere in the payload;
   no HighLevel read anywhere in the block; older published content without
   `questions` still renders; the no-platform-brand report test still passes.

## Left to the builder

- Exact component split and copy within the layout above; reuse `HeadlineStrip` styles and report
  tokens.

## Decisions log (Jom, 2026-12-09)

- "Since you joined" dropped: the report is monthly.
- "What we need from you" parked.
- No HighLevel in this design (not used yet): no forms, HighLevel calls or deals.
- Leads and cost per lead per ad channel from each channel's own results.
- The four headline boxes are replaced by the new sections; clicks and visits move into "Found on Google".
