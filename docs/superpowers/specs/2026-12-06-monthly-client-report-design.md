# Monthly client report, standing link and monthly email

Date: 2026-12-06. Asked for by Jom. Builds on `2026-12-05-client-dashboard-design.md`, `2026-12-05-live-client-page-design.md` and `2026-12-06-client-page-tabs-design.md`.

## Why

Jom's words: "once the link is generated per client, how can we see it again? … send it directly to client's email every month and rotate the link every month too … a tab there to be able to view what will the report looks like, so the agency or us can edit or add some data or notes … we can add ai agents to create it then we can adjust it … however the analytics page should be always be live data and let's remove any explanation from there."

Today:
- A report link is shown once and then lost (only its sha256 is stored).
- Nothing goes to the client on its own.
- The report rebuilds itself from live data on every visit, so "the report we sent in November" doesn't exist.

**What the client wants from the link:**
- Is it working? More calls, leads and customers.
- What did I pay for? The work done.
- What's next? The plan.
- One link that keeps working.

**What the agency owner wants the client to see:**
- Proof of value tied to the client's goal, told the agency's way (a note on a bad month).
- Visible effort.
- Control: nothing goes out unread.
- A steady monthly rhythm.
- Their brand only.
- No internal or raw detail without a frame.

The design splits the link in two:
- **Overview** and **Work and goals** become the monthly report: drafted by AI, edited by the agency, frozen when published.
- **Analytics** is the agency's own per-client analytics, always live, with no commentary.

## Goals

1. The agency (and our team) can copy any client's current report link at any time, from the portal Clients table, the team agency board and the client page.
2. Each month the platform drafts a report for the client's report day. The agency edits and publishes it, and publishing can email it to the client with a fresh link.
3. The client's Overview and Work and goals show the latest published report. Past published reports stay in the month picker.
4. The client's Analytics shows the same per-client analytics agencies see, live, read-only, without explanation text.

## Non-goals

- No change to who can see a report (anyone with the link, plus signed-in clients on `/my-report`).
- No PDF attachment in the email; the client opens the link, and the existing "Save as PDF" still works there.
- No client replies or comments on the report.
- No WhatsApp sending.
- No editing of analytics numbers. Headline numbers come from stored data; the agency can choose which to show and can refresh them, not type them.

## Anti-goals (a failure even if it works)

- A client ever sees "Magnet", "MagnetOS", "Reporting CEO", "Agency SEO", `info@team.marketing`, or a platform tool name.
- A report email goes out that the agency didn't approve, or one reaches a real client before switch-over (`OUTBOUND_MODE`).
- A link the client bookmarked stops working with no warning. Rotation gives the old link 30 days.
- One agency sees or copies another agency's link or report.

## Approaches considered (Jom's picks in bold)

**1. Showing the link again**
- **Picked: one standing link per client, with the token stored encrypted (AES-256-GCM, the existing `encryptKey` helper) next to its sha256 hash, so it can be shown and copied any time.**
- Rejected: a new link on every copy. Nothing secret is stored, but every copy breaks the link the client already has.
- Trade-off accepted: someone holding both the database and `AGENT_ENCRYPTION_KEY(S)` could open reports. The links are view-only and can be turned off, and the key lives apart from the database.

**2. Monthly email**
- **Picked: approve, then send with a new link each month; the old link keeps working for 30 days.**
- Rejected: the same link forever with manual rotation. Kinder to bookmarks, but Jom wants forwarded links to die.
- Rejected: auto-send without approval.

**3. Editable report**
- **Picked: a frozen monthly report (`ClientMonthlyReport`): AI-drafted for a chosen period, edited in a new Report tab, published.**
- Rejected: keeping the report live with an editable summary on top. The numbers shift after sending, and there's no period.

**4. Analytics on the link**
- **Picked: the agency's per-client analytics components, read-only, server-fed.**
- Rejected: keeping today's client Analytics view and stripping its text. It wouldn't match what the agency sees.

## Design

### 1. Standing link

- **Schema:** `ClientReportLink` gains `tokenEnc String?`.
  - New links store `encryptKey(token)` as well as `tokenHash`; lookup stays by hash.
  - Links made before this change have no `tokenEnc` and can't be shown. They keep working until turned off.
- **Current link:** the client's newest link with `tokenEnc` that isn't revoked or expired and has no `expiresAt`. A rotated-out link gets an `expiresAt`, so it stops being current but still opens.
  - `currentReportLink(agencyId, clientAccountId)` returns `{ id, url, createdAt } | null`.
  - It decrypts only after the caller has authorized the agency.
- **Creating:** `issueReportLink` drops the expiry argument from the UI; links never expire unless rotated.
  - Making a link when one is current = rotate: the old one gets `expiresAt = now + 30 days`.
  - "Turn off" revokes at once.
- **`ReportLinkPanel` (client page, Setup tab):**
  - Shows the current link in a read-only field with Copy, "Open", "New link" (rotate; confirm: "The old link keeps working for 30 days") and "Turn off".
  - Below that: "Old links", each with its state ("Works until Jan 5", "Turned off Dec 2", "Expired").
  - With no current link: "Make report link".
  - The "expires after N days" field is removed.
- **Clients table (portal, `ClientsTable host="portal"`):**
  - The Actions column gets a "Copy report link" icon button (44px tap target, tooltip and `aria-label`).
  - On click it calls `getReportLinkUrl(clientId, scope)`, which makes a link if the client has none, then copies it and toasts "Report link copied".
  - The URL is fetched on click, never sent in bulk with the table.
  - If the clipboard write fails after the await (Safari), a small dialog shows the link selected, with a Copy button.
- **Team agency board (`ClientBoard`, `/admin/agencies/[agencyId]`):** the same button on each row, with `scope="team"`.
- **Actions** (`src/actions/agency-workspace.ts`, same auth as today's `createReportLink`: portal `requirePortalWrite` + `tenantDb` ownership; team `requireAdminOrManager` + agency owns the client):
  - `getReportLinkUrl`
  - `rotateReportLink`
  - `revokeReportLink` (exists)
  - Preview is read-only, so Copy works only when a current link already exists; making or rotating a link is refused.

### 2. Monthly report (`ClientMonthlyReport`)

- **Model** (TENANT_MODELS):
  - `id`, `clientAccountId`
  - `month` (`YYYY-MM`, the month the report is about; `@@unique([clientAccountId, month])`)
  - `periodStart` / `periodEnd` (`@db.Date`, inclusive; default the whole calendar month)
  - `status` (`DRAFT` | `PUBLISHED`)
  - `content Json` (below)
  - `aiDraftedAt?`, `aiError?` (short reason when the AI draft fell back to the template)
  - `publishedAt?`, `publishedById?`
  - `sentAt?`, `sentTo String[]`, `sendError?`
  - `updatedById?`, `createdAt`, `updatedAt`
- **`content` (versioned, `v: 1`), a frozen snapshot:**
  - `headline`: up to 4 `{ key, label, value, prev }` for the period against the same-length period before, built with the existing `buildHeadline` inputs over `periodStart..periodEnd`. Each carries `shown: boolean`, so the agency can hide one.
  - `verdict`: one sentence (h1). AI-drafted, editable, 140 chars max.
  - `summary`: a short paragraph, editable, 600 chars max, optional.
  - `improved`: up to 5 lines, editable, each 160 chars max, optional.
  - `work`: frozen copy of the period's work items (`readWorkDone` + hand-added items) as `{ kind, title, url?, doneOn, hidden }`. The agency can hide items or add lines.
  - `comingUp`: text, prefilled from `ClientPlan`, editable.
  - `note`: optional note from the team, signed "{brandName}, {publishedAt date}".
  - `goals`: snapshot of goal, strategy, roadmap and progress at publish time.
- **Drafting** (`src/lib/reports/monthly/draft.ts`): `draftMonthlyReport(agencyId, clientAccountId, month, period?)`.
  1. Builds the numbers and work snapshot from stored data (the same store readers and tenant login as `getClientReport`).
  2. Asks the sidecar (`runSidecarPrompt`, `skillName: "monthly-report"`) for `{ verdict, summary, improved[], comingUp }` as JSON.
  3. Prompt input: business name, goal and strategy, the headline numbers with prior values, What improved candidates (`buildImprovements`), the work list and the plan. The prompt forbids platform, tool and vendor names and asks for plain words to a business owner.
  4. The output is parsed and validated (lengths, no URLs, no blocked brand words). On failure, or with no sidecar, it falls back to the template (`buildVerdict` + `buildImprovements`, the summary left empty) and sets `aiError`.
  5. It never throws to the scheduler.
  - Re-drafting an existing DRAFT asks first in the UI and replaces AI text; the agency's hidden-items and added lines are kept.
  - A PUBLISHED report can't be re-drafted, only unpublished first.
- **Schedule** (`src/lib/scheduler.ts`):
  - A daily job at 13:00 UTC (early morning US, evening PHT, during working hours) finds active clients whose report day is today (UTC, the `nextReportDate` rule: a day past month end means the last day) and that have no report row for last month.
  - It drafts last month's report for each, one at a time, bounded by `src/lib/platform/limit.ts`.
  - Runs only where schedulers run (`OUTBOUND_MODE` not `off`).
  - Drafting sends nothing.
- **Report tab** (portal and team client pages): a new tab "Report" between This month and Results (team page: between This month and Setup). `?tab=report&reportMonth=YYYY-MM`.
  - **Top:** month chips for the last 6 months, each with a state ("Draft", "Published Dec 5", "Sent Dec 5", none). Default: last month.
  - **No row for the month:** "Draft report" with the period dates (default whole month; changeable from/to within that month and the one before), then the drafting state.
  - **With a row: editor left, live preview right** on desktop (≥1024px); stacked on a phone, with a "Preview" toggle.
    - The editor holds verdict, summary, headline checkboxes, improved lines (add / remove / edit), work list (hide / show, add line), coming up and note.
    - Edits save as a draft (explicit "Save" button; unsaved changes warn on leave).
    - The preview renders the real `OverviewView` / `WorkView` from the draft content.
  - **Actions:**
    - "Refresh numbers" re-reads headline and work from stored data and keeps the text.
    - "Redraft with AI"
    - "Publish"
    - "Publish and email client"
    - On a published report: "Unpublish" (back to draft; the client link falls back to the previous published month) and "Email client" if it wasn't sent.
  - Preview mode (admin previewing a portal) is read-only.
  - Status badge on the tab: "Draft ready" when last month's draft exists and isn't published.
- **Clients table:** a "Report ready" pill next to the client name when last month's draft is waiting (portal and team board).
- The **Results tab's old "Reports" section (`PortalReports` / `getPortalReport`) is removed**; the Report tab replaces it.

### 3. What the client's link shows

- `/r/[token]` and `/my-report` keep three views and the month picker.
- The **month picker** shows the same months as today (`lastMonths()`) plus "This month" (Jom, 2026-12-06: published, then built):
  - A month with a published report shows that report.
  - A month without one shows today's auto-built report (`getClientReport`), so no history disappears.
  - The default is the latest published report; with none, "This month".
- **Overview and Work and goals** read `ClientMonthlyReport.content` for the chosen month (`getPublishedReport`). The views render the frozen content; the verdict, summary and note are the agency's words.
- **"This month"** keeps today's live month so far (`getLiveClientReport`), so a new client's link is never blank.
- **Analytics** ignores the month and is always live (section 4). Switching to Analytics drops `month` from links; switching back restores the latest published month.
- **Save as PDF** (`view=all&print=1`) prints the published Overview and Work and goals plus Analytics at the default window.

### 4. Live analytics on the link

- A server function `getClientLiveAnalytics(agencyId, clientAccountId, window, source)` (`src/lib/reports/live-analytics.ts`):
  - Loads the client with `loadPortalStoreClients(agencyId, { clientId })` and reads `readKpis`, `readDetailed(…, { live: false })` and `readClientHighlights` with `storeAccessFor([client], { team: false })`.
  - Same data the agency sees for that client, no live API calls.
- **View:** a new `ClientAnalyticsView`, which reuses the agency's components fed by props:
  - `OneClientBody` (KPI row, before/after, keyword rankings) for the source "Overview".
  - `GscView`, `GaView`, `GbpView`, `GoogleAdsView`, `FacebookAdsView`, `LsaView` (no live panel), `GhlView` (only when HighLevel is fetched) for their tabs.
  - Source tabs are links (`?view=analytics&source=gsc&window=30d`), shown only for connected sources (`platformLinks`).
  - The window toggle offers 7 days, 30 days and This month as links; the default is 30 days.
- **Removed on the client side:**
  - Verdict h1 and section subtitles.
  - "Open in" links, CTA buttons and re-run buttons.
  - AI insight, Site Health, AI visibility, Rank tracker, Backlinks, Bing and Local presence.
  - Anything linking into team or portal pages.
  - These components take a `readOnly` / `clientFacing` prop where needed, instead of being forked.
- **Ad spend is shown** (Jom, 2026-12-06): clients see spend, cost and cost per lead exactly as the agency does. No spend-hiding prop.
- Charts render in the report's palette: semantic tokens plus `--report-accent`, light and dark, and the light palette when printed.

### 5. Monthly email

- **"Publish and email client"** (and "Email client" on a published, unsent report):
  1. Rotates the link (new link; the old one gets 30 days).
  2. Sends one email to `ClientAccount.contactEmail` with `ccEmails` in Cc, through `sendEmail` with `context: { clientAccountId }`. Not `kind: "requested"`, so the 7-day notice applies.
  3. Records `sentAt` / `sentTo` / `sendError`.
- The dialog shows the recipients before sending.
- **No `contactEmail`:** the button is disabled with "Add the client's email on the Clients page".
- **Refusals** (safe mode `off`, no sender, notice not over, blocked recipient): the report stays published, the link isn't rotated, and the reason shows ("Email is off on this server", "Your agency's email starts on Dec 12", …).
- **Template** `src/lib/email-templates/monthly-report.tsx`:
  - The agency brand (`withEmailBrand`).
  - Subject "Your {Month} report from {brandName}".
  - The verdict, up to 4 headline numbers, 3 work lines and a "See your report" button to the new link.
  - Plain-text part.
  - Nothing about the platform.
- **Rotation also happens** whenever someone presses "New link". The 30-day grace applies to both.

## White label

1. **Whose accounts:** none new. Analytics reads the platform store with the tenant login; email uses the existing sender chain.
2. **Sender:** `sendEmail` + `pickSender({ clientAccountId })`: the agency's own Gmail, else the grey account in the agency's name with its `replyToEmail`, else not sent (shown in the Report tab).
3. **Reaches the client:** yes, by email and the link, in the agency's name only. Automatic-class mail, so `clientEmailGate` (7-day notice) applies. `findBlockedRecipients` keeps another agency's client out. `OUTBOUND_MODE=off` refuses (test).
4. **Roles and isolation:**
   - Portal reads and writes go through `tenantDb(agencyId)`; writes use `requirePortalWrite`, team writes `requireAdminOrManager` + agency owns the client.
   - `ClientMonthlyReport` is in `TENANT_MODELS`; `ClientReportLink` stays platform-only. Decrypted URLs are returned only by actions that checked ownership.
   - `/r/` reads by token as today. `/my-report` reads through `clientAuth()`.
   - Cross-agency tests: agency B can't read, edit, publish, send or copy agency A's report or link.
5. **Per-agency feature:** none. Monthly reports are core for every agency. The scheduled AI draft uses the sidecar like other automations; with no sidecar the template draft is made.
6. **Data:** analytics from the platform `analytics_*` store only; no magnet DB.
7. **Agents:** the draft is a Tools/Automations-style LLM call through the sidecar, with no API fallback. AI Agents are untouched.
8. **Tests:**
   - Two agencies.
   - Own Gmail / grey / no sender.
   - `OUTBOUND_MODE=off` refusal for the new send.
   - The no-platform-brand test extended to the new email template and `ClientAnalyticsView`.

## Constraints

- Semantic tokens; light and dark; sentence case; `min-h-[44px]` tap targets; `app-canvas` is the only scroll container (the report preview is embedded, not its own scroller).
- Migration written with the Write tool. `ClientMonthlyReport` added to retention or ownership lists the way `ClientWorkItem` was.
- Sidecar output is untrusted text: rendered as text, never HTML.

## Builder-check answers (my calls)

- **Legacy links:** any rotation, and making the first standing link, also gives every other active link of the client (legacy ones without `tokenEnc` included) `expiresAt = now + 30 days`. So forwarded links do die.
- **Order for "Publish and email":**
  1. Publish.
  2. Make the new link without touching the old one.
  3. Send with the new URL.
  4. On success, set the old links' 30-day expiry and record `sentAt`.
  5. On any refusal (`{ success: false }` or the `OUTBOUND_MODE` throw from `assertOutboundAllowed`), revoke the new link at once and show the mapped reason. Both refusal paths get tests.
- **Unpublish after sending:** not offered. A sent report can still be edited and re-published in place: same month, same link, `sentAt` kept, no second email. Unpublish exists only for unsent reports.
- **Notes:** the report's own `note` replaces `ClientReportNote` for the client. The draft's note is seeded from that month's existing notes, newest first, joined. `ReportNotes` leaves the This month tab; the table stays (read-only history, no migration). The live fallback still shows notes as today.
- **Views:** `OverviewView` and `WorkView` get a `published` input (an adapter from `content` plus the client/agency brand). In published mode they show the frozen verdict, summary, shown headlines, improved lines, work, coming up and note for any month, not only live. The live path is unchanged.
- **Periods:** custom `periodStart..periodEnd` uses window-based readers (the live path's `WindowRange` readers: `readKpis`, GBP calls, coverage) against the same-length window before it. Work items are read by date range: `readWorkDone` gains a date-range variant. The default period is the whole calendar month, which matches today's monthly numbers.
- **Calls tab:** `CallsView` (CallRail + HighLevel calls from `readDetailed`) is included when the client has calls data.
- **No report day:** no automatic draft; drafting is manual from the Report tab.
- `OneClientBody` gets a non-null highlights value, so it never sits in its loading state.

## Calls I made (check these)

- The report day is read in UTC, and the draft job runs at 13:00 UTC.
- The link opens on the latest published report; "This month" stays available as the live month so far.
- No "report ready" email to agency staff in v1. Badges on the Clients table, the board and the tab do that job.
- The custom "expires after N days" option on links is removed. Links last until rotated or turned off.
- The old Results-tab "Reports" section is removed.
- Recipients are `contactEmail` + `ccEmails`, not editable in the send dialog (edit them on the Clients page).
- Headline numbers compare the period with the same number of days just before it.

## Left to the builder

- Exact component splits, the JSON validation schema, the prompt wording (within the rules above), and how the agency analytics components take a client-facing prop.
