# Live client page: "this month so far", what improved, what we did

Jom, 2026-12-05. Status: approved by Jom 2026-12-05 ("proceed, adjust moving forward").

## Intent

An agency's end client wants to open one link, whenever they like, and see how things are going: are they getting more customers, are they easier to find, what has the agency done for them and what comes next. No login. Today the client only gets the monthly report (`/r/<token>`, `/my-report`), which compares two finished months and doesn't change until the month ends.

Asked "if you were the client, what would you want to see?", the answer, in this order:

1. Am I getting more customers? (calls, leads, cost per lead when I run ads)
2. Am I easier to find? (Google clicks, profile actions, keywords that moved up)
3. What did you do for me? (dated list with links)
4. What's next? (short plan from the agency)
5. Is the money working? (ad spend and results, only when I run ads)

## Goals

- The existing report link (`/r/<token>`) opens on **This month**: the running month so far against the same days of last month, refreshed daily as data arrives.
- A **What improved** list of plain, true sentences.
- A **What we did** list filled automatically from work the platform records, plus items the agency adds by hand.
- A **Coming up** plan the agency writes.
- Past months stay available below as today's monthly reports, now also with their own "What we did".

## Non-goals

- Minute-by-minute data. Data arrives with the nightly fetch, and Search Console runs about 3 days late. The page says when it was updated.
- A login, user accounts or a client dashboard with source tabs, tables or settings.
- Showing board (Kanban) tasks: they have no "client can see this" flag and their titles are often internal.
- LSA replies: they're platform-only data (`LsaLead`, `LsaMessage` are in `PLATFORM_ONLY_MODELS`).
- Any AI-written text on this page.

## Anti-goals

- Anything that shows the platform, Magnet, Reporting CEO or `info@team.marketing` (clients see only their agency).
- A number that looks like a drop or a jump only because data is missing (a source not connected or not loaded shows a reason, never 0, same as the report today).
- One client seeing anything of another client, or of another agency.

## Approaches considered

1. **Make the existing report link the live page (picked by Jom).** `/r/<token>` opens on This month; finished months stay under the month picker. One link per client, nothing new to send, reuses the report's branding, no-login and link revocation.
2. A second, separate live link next to the monthly one. Rejected: every agency manages and sends two links per client, and clients mix them up.
3. The agency's analytics dashboard, read-only. Rejected: its cards load through signed-in server actions (`auth()` is null for clients), and it shows far more than a client needs.

## What the client sees

```
[Agency logo]  Believe Plumbing                     Updated through Dec 2
[This month] [Nov] [Oct] [Sep] ...
──────────────────────────────────────────────────────────────
This month so far (Dec 1–2) vs the same days last month (Nov 1–2)
 Calls 9 ▲12%   Leads 14 ▲27%   Search clicks 412 ▲18%   Website visits 1,020 ▲6%
 (Ad spend $840 · Cost per lead $60 ▼10%   only when ads are connected)
What improved
 • "emergency plumber austin" moved from 8 to 3 on Google
 • Calls from your Google profile up 22%
What we did
 Dec 2  Blog post: "Signs your water heater is failing" ↗
 Dec 2  Google post: holiday hours
 Dec 1  Replied to 3 reviews
 Dec 1  Improved the title and description of /water-heaters ↗
 Dec 1  Added a citation on Yelp ↗                 (added by the agency)
Coming up
 Two more blog posts and a review request push.     (agency's text)
Notes from your agency (existing monthly notes)
Keyword rankings · Map grid · AI visibility (existing report sections)
```

Picking a past month shows today's monthly report for that month, with that month's "What we did" added. "Coming up" shows only on This month.

## The parts

### 1. This month window

- Current: the 1st of this month through the **last day every connected source has loaded** ("Updated through …"). Prior: the same day numbers of last month (clamped to last month's length).
- Per-source lag is handled by that rule: if Search Console is loaded through Dec 2 and GA through Dec 4, the window ends Dec 2 for every tile, so the tiles compare like with like.
- "Connected" = a linked source with at least one stored day. "Loaded through" = its latest stored day. **A source more than 5 days behind the freshest source is left out of the minimum** (my call), so one broken login can't freeze the page; its tile shows "Not updated since <date>" with no change figure.
- Dates: analytics days are the stored days (each source's own day, as today). "Today", the 1st of the month and the work feed's days use UTC, like the monthly report (my call; no per-client time zone exists to use).
- **Before 3 days are loaded** (roughly the 1st to the 5th), This month isn't meaningful. The default view is then last month's full report, labelled "Last month", with a line "This month starts showing on <date>". (My call.)
- New helper next to `monthWindow` in `src/lib/reports/months.ts` (`monthToDateWindow(now, throughDay)` or similar). `resolveWindow`'s MTD branch doesn't fit: its prior period ends on the 1st instead of covering the same days of last month.
- The coverage rule from the analytics board applies: a tile's change shows only when the source's stored history reaches back to the prior window's start (`readCoverage`, including `coverageSlackDays`). Otherwise the tile shows the number with "No earlier data yet".

### 2. Tiles

In order: **Calls** (Business Profile calls only, same as the report's hero today; not CallRail), **Leads** (LSA leads, plus HighLevel forms once HighLevel is fetched in live mode; hidden when neither is connected), **Search clicks**, **Website visits** (GA sessions), **Profile actions**. **Ad spend** and **Cost per lead** appear only when Google Ads or Facebook Ads is connected. Cost per lead = ad spend ÷ the Leads tile, shown only with at least 3 leads in the window (my call), lower is better.
- **Little or no history** (my call): 0 or fewer than 3 loaded days this month → the default view is last month's report (part 1). If last month has nothing either, today's "No data for this month yet" message, with What we did and Coming up still shown when they have content. An empty What we did is hidden. A source that isn't connected hides its tile on This month (the monthly report keeps today's "isn't connected" reasons). Same store readers and tenant login as the report today (`loadPortalStoreClients`, `storeAccessFor(..., { team: false })`).

### 3. What improved

Up to 5 sentences, rule-based, best first. Hidden when there's nothing to say; never padded and never lists declines (the tiles already show every change honestly).

- A search that entered the top 3, or the top 10, in the latest full week against 4 weeks earlier (from `readWeeklyQueryPositions` / `buildRankings`, same tracked searches as the Keyword rankings card).
- A tile up at least 10% with a volume floor (the same floors as the Health Score: clicks ≥ 25, GA users ≥ 50, LSA leads ≥ 3, and so on; calls ≥ 5 is my call).
- The before-vs-after line when it exists ("Search clicks went from 120 in June to 412 in November").

Sentences are plain English with no percentages above 999% (anything bigger reads "more than 10×").

### 4. What we did

A dated list for the selected month (This month: the 1st to today, not limited by the data window). Built by one reader, e.g. `readWorkDone(agencyId, clientAccountId, month)` in `src/lib/reports/`, through `tenantDb(agencyId)` only. Sources:

| Item | Model, done when | Text | Link |
|---|---|---|---|
| Blog post | `BlogPost` PUBLISHED or PARTIAL, `publishedAt` | "Blog post: <title>" | `wpUrl`, else the Drive doc (`https://docs.google.com/document/d/<driveDocId>`) |
| Social share | `SocialPost` PUBLISHED (`publishedAt`) or MANUAL with `markedPostedAt` | grouped under its blog post: "Shared on Facebook, LinkedIn" | `url` of each |
| Google post | `GbpPost` PUBLISHED, `publishedAt` | "Google post: <first line of body, ≤ 80 chars>" | none |
| Review replies | `GbpReviewRecord` POSTED, `postedAt` | grouped per day: "Replied to 3 reviews" (no reviewer names) | none |
| Site fix | `SeoFix` DONE, `doneAt` | by `type`: TITLE_META "Improved the title and description of <path>", SCHEMA "Added search-result details to <path>", REFRESH "Refreshed the content of <path>", CHECK_INDEXING "Asked Google to index <path>" | `pageUrl` |
| Photos | `PhotoCandidate` PUBLISHED/PARTIAL | "Added a photo: <caption>" | `wpUrl` |
| Added by the agency | new model, below | the agency's title | optional URL |

- Photos only when the Photos module is enabled (`isModuleEnabled`, `src/lib/platform/modules.ts`); it's hidden today, so no photo rows for now.
- Newest first; at most 50 rows on the page with "and N more" (my call).
- Links open in a new tab with `rel="noopener noreferrer"`. Only `http(s)` URLs are rendered as links.

**Added by the agency:** a new tenant model, e.g. `ClientWorkItem { id, agencyId, clientAccountId, doneOn (date), title (≤ 200), url (optional, http/https), authorId, createdAt }`, in `TENANT_MODELS`. The agency adds and deletes them on the client's page in the agency workspace, next to the existing report notes (`ReportNotes.tsx`), through an action in `src/actions/agency-workspace.ts` that checks the agency owns the client. Team members can add them too from the same screen.

**Hiding an automatic item** (Jom, 2026-12-05: yes, adjust later as needed): the agency's client page lists the selected month's automatic items with a Hide / Show toggle, for tests or mistakes. A hidden item disappears from the client's page; nothing is deleted. New tenant model, e.g. `ClientWorkHidden { agencyId, clientAccountId, kind (BLOG_POST | SOCIAL_POST | GBP_POST | REVIEW_REPLY | SEO_FIX | PHOTO), refId, hiddenById, createdAt }`, unique on `(kind, refId)`, in `TENANT_MODELS`. Review replies are hidden per reply record, so a grouped day's count drops by one.

**Who can edit** (my call): any of the agency's staff (OWNER or STAFF) and the platform team (ADMIN / MANAGER) can add, edit and delete work items and the plan, whoever wrote them. The admin's agency preview is read-only, as everywhere in the portal. Auto-posted review replies (`autoPosted`) count as the agency's work.

### 5. Coming up

One plain-text plan per client (≤ 2,000 characters), written by the agency next to the report notes, shown only on This month with "Updated <date>". New tenant model, e.g. `ClientPlan { agencyId, clientAccountId (unique), body, updatedById, updatedAt }`. Empty plan: section hidden. Rendered as text nodes like the notes (no HTML, no markdown).

### 6. The page

- `/r/[token]/page.tsx` and `/my-report` both use `ClientReportView`; both get This month. `?month=YYYY-MM` keeps opening a finished month; no `month` (or `month=now`) opens This month.
- `getClientReport` gains a this-month mode (or a sibling `getLiveClientReport`); the builder decides, as long as the page makes one load per request (it already uses `cache`).
- Sections fail on their own (today's `section()` pattern): a failed reader hides its section, never the page.
- Still `force-dynamic`, `Cache-Control: private, no-store`, `X-Robots-Tag` as today. The token is never logged.

## White label

1. **Whose accounts?** None are used at view time: the page reads stored analytics and platform records only. Nothing is fetched from Google on page load.
2. **Sender:** no email. (The monthly report email is a separate item on the build list.)
3. **Does it reach the client?** Yes, by the link the agency shares, in the agency's brand only (name, logo, accent). No platform name, icon or address anywhere, including link previews and the page title. The existing "nothing agency-facing shows Magnet" test covers the new components.
4. **Roles and tenant isolation:** the agency id comes from the link row (`resolveReportLink`), never the URL. Every read goes through `tenantDb(agencyId)` or the tenant store login. The three new models go in `TENANT_MODELS`. A client of agency A can never appear on agency B's link.
5. **Per-agency feature?** It's part of the client report, which every agency with `tool:analytics` already has. No new feature key (my call).
6. **Data and analytics:** stored data in the `analytics_*` schemas only, through the tenant-safe views. Nothing from the magnet database.
7. **Agents and intake:** not involved.
8. **Tests:** two agencies (one may be Magnet); agency B's token can't show agency A's work items, plan or analytics; a revoked link shows the neutral page; the work feed shows only done items, only for the selected month, and only http(s) links; the window helper (month ends, the 31st against a 30-day month, February, before 3 loaded days); "What improved" never lists a decline and stays hidden with nothing to say; no "Magnet"/platform strings in the new components; light and dark mode.

## Constraints

- Semantic tokens, light and dark, sentence case, no eyebrows (`docs/ui-patterns.md`, the report's own styles).
- Prisma migrations only against `platform_*` databases, `migration.sql` written with the Write tool.
- No new LLM calls.

## Left to the builder

- Function and component names, file split, and whether This month is a mode of `getClientReport` or its own loader.
- Exact sentence wording in What improved and What we did, within the patterns above.
- The agency-side form layout for work items and the plan, as long as it sits with the report notes and works in the agency preview as read-only.
