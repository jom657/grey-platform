---
paths:
  - "src/lib/tool-pages/**"
  - "src/actions/portal-tools/**"
  - "src/app/(portal)/portal/tools/**"
  - "src/components/tool-pages/**"
  - "src/app/(dashboard)/tools/**"
  - "src/app/(dashboard)/admin/agencies/[agencyId]/tools/**"
  - "src/lib/lsa/old-links.ts"
  - "src/lib/gbp/api.ts"
---

# Agency tool pages and team overviews

Spec: `docs/superpowers/specs/2026-12-09-agency-workspace-tools-design.md`; plan: `docs/superpowers/plans/2026-12-09-agency-tool-pages.md`.

Business Profile (GBP), Local Services Ads (LSA), Content, SEO Fixes and Map grids each have a page in the agency portal (`/portal/tools/<tool>`). The team's `/tools/<tool>` pages (not Map grids) are cross-agency **overviews** that open the agency's portal page. One write path serves both: the portal and the team call the same helper with a different `db`.

## Page shape (every tool)

`ToolPageShell` (`src/components/tool-pages/`) with tabs **To review**, **Clients**, **History** (`?tab=` and `?page=`; To review and History are 50 per page, paged on the server). `counts.review` is `number | null`; null hides To review (Map grids). The shared pieces are `ToolClientsTable`, `ToolStatusChip`, `ToolPager`, `AddClientsDialog` (its `onAdd` returns `{ok:true}|{ok:false;error}` and the dialog shows the error). Only **ACTIVE** clients are listed.

**Clients tab (2026-12-29):** loaders send every row (`allRows`), and `ToolClientsTable` searches, filters by status, sorts and pages (50) in the browser with the pure helpers in `src/lib/tool-pages/client-list.ts`. `ClientStatusFilter` shows the on / off / needs setup / problem counts. Rows keep their first order after a switch (`keepOrder`). `rowSwitch` is the per-row on/off (GBP `enabled`, LSA `enabled`, SEO Fixes weekly scan), saved at once through the portal action with an Undo toast; Content has none (enrolment is team only) and shows how many clients aren't on it instead. `AddClientsDialog` is labelled **Turn on clients** (LSA: **Set up clients**, since it only creates settings, switched off); never "Add clients", which is the screen that creates clients. A GBP client without a config row opens with `unsavedGbpConfig` (all off, not stored until saved). Every tool's row opens in place (see "Opened rows").

Each client row has: **status** (`on`, `off`, `setup`, `problem`), **last**, **next**, **mode**, and a Fix link for setup. "Problem" is a failure the agency can see (a failed GBP post or Content run or post in the last 7 days, a failed last SEO scan or Map grids scan, LSA can't reach the account). Missing logins and setup gaps are `setup`, with a Fix link (the client's Setup tab, or `/portal/settings?tab=accounts` for a login). Rows sort problem, setup, on, off (`sortClientRows`). Readers: `loadGbpPage`, `loadLsaPage`, `loadContentPage`, `loadSeoFixesPage`, `loadMapGridsPage` in `src/lib/tool-pages/`. Each reads through `tenantDb(agencyId)` and batches its queries (login checks go through one `checkClientLogins` call, never one per client).

| Tool | Clients are | last / next / mode | To review | History |
|---|---|---|---|---|
| GBP | ACTIVE clients, enabled or not (Turn on clients enables) | own columns: new reviews in 30 days, to approve, next post (the cadence date or the earliest SCHEDULED post, whichever is first) | drafted posts and replies | published, failed and scheduled posts (`Scheduled for <date> UTC`) and posted replies |
| LSA | one row per linked Google Ads id | own columns: leads in 30 days, first reply, last sync | open proposals | submitted ratings and auto/follow-up/manual replies |
| Content | clients enrolled in `blog-social` | own columns: published in 12 weeks, to review, next post | posts waiting for approval or with changes requested, research waiting for approval | published, partial and failed posts with their link, plus social posts (agent actions) with their channels and any SCHEDULED ones |
| SEO Fixes | every ACTIVE client (enabled = `SeoFixConfig.enabled`) | own columns: open fixes, clicks after fixes, last scan | OPEN fixes by expected gain | DONE and SKIPPED fixes |
| Map grids | clients with grids | own columns: in top 3 (with the small map), average rank, newest scan, earliest next run | none (null) | PLATFORM scan runs |

**LSA Clients tab (2026-12-31):** `loadLsaPage` also returns `insights` (`src/lib/tool-pages/lsa-insights.ts`): leads per day for 30 days (`LsaActivity`), and per LSA id the missing setup, lead count, waiting, median first reply, reply flow and newest leads. "Waiting" covers message leads of the last 7 days only, because older conversations aren't read from Google any more. Rows open in place (`LsaClientPanel`, `opensInPlace` + `renderExpanded`), the lead count links to the inbox, and the team-only Analyze leads is in the row's menu (`endActions`). `ToolClientsTable` takes `columns` to replace Last activity / Next run / Mode; hide a column with container classes (`@xl:`), since the sidebar takes part of the screen. `ToolPageShell` takes `description` and `action` (the button beside the title).

**Opened rows on the other tools (2026-12-31):** the clients tab of GBP, Content, SEO Fixes and Map grids gets `insights` from `gbp-insights.ts`, `content-insights.ts`, `seo-insights.ts` and `map-insights.ts` (`src/lib/tool-pages/`), all read through the same `tenantDb` and batched. Shared UI: `ActivityChart` (bars per day or week from `buckets.ts`, UTC, nothing when the total is 0), `SetupSteps`, and `OpenedRow` / `RowSettingsButton` / `StateDot` in `opened-row.tsx`. With one client the row starts open.
- GBP (`GbpClientPanel`): what happens to a new review per star rating comes from `replyOutcome` in `src/lib/gbp/reply-rule.ts`, the same rule the scheduler posts by. Don't show an average rating or a review total: the poll reads only a location's newest 50 reviews.
- Content (`ContentClientPanel`): queued topics in the writer's order; a post opens `BlogPostPanel`, an idea list `ChooseIdeasDialog`.
- SEO Fixes (`SeoClientPanel`): a fix opens `FixPanel`. "Clicks after fixes" adds `result.deltaClicks` over the fixes done in the last 180 days.
- Map grids (`MapCoverage`, `MiniMap`): counts the same scans as the opened `MapGridPanel` (current `geometryVersion`, current keywords). "Up from N%" compares with the opened grid's "Before" (the baseline, else the first scan) and shows only when every keyword was in it.
- In dark mode the theme removes box shadows from `bg-card` boxes, so a ring on one doesn't show: use a transparent fill.

**GBP master switch:** `GbpAutomationConfig.enabled` gates replies, alerts and the automatic post sweep (`tickGbpPosts` needs `enabled` and `postsEnabled`). Posts a person scheduled for a date (`publishDueGbpPosts`) still go out.

## Feature keys

Two kinds, both enforced on the server:
- `tool:<name>` gates the page and every write (`tool:gbp`, `tool:lsa`, `tool:content`, `tool:seo-fixes`, `tool:map-grids`).
- `automation:<key>` gates **Run now** and enrolment (`automation:blog-social`, `automation:seo-autopilot`). With the automation off the page still works for review, approve and history; the shell shows an `automationOff` line.
- `run:<tool>` (`RUN_NOW_TOOLS`) is the switch the team sets per agency for Run now.

## Guard order for every portal write

In `src/actions/portal-tools/*.ts`, in this order:
1. `requirePortalWrite()` (first line of every write body, so `portal-write-guard.test.ts` finds it). A MEMBER viewer is refused.
2. Ownership through `tenantDb(me.agencyId)` on an **ACTIVE** client. Not the agency's, or not active: `"Not found"`. The agency id always comes from the session.
3. The feature check (`tool:*`; for Run now and enrolment also `automation:*`). Off: a plain "isn't turned on" text for the caller's own agency, never anything about another agency.
4. The shared helper.

Reads call `portalAuth()` and are listed in `PORTAL_READS` in `src/actions/__tests__/portal-write-guard.test.ts`. Never `@/lib/prisma` or `@/lib/agencies/features` in portal code (lint ban); `agencyHasContentTool` in `src/lib/blog/content-feature.ts` is the escape hatch for the media route.

## The write helper contract

Every `*With(db, ...)` helper (`src/lib/gbp/{config,post-actions,reply-actions}.ts`, `src/lib/lsa/{config-write,lead-actions}.ts`, `src/lib/blog/{config,topic-actions,post-review}.ts`, `src/lib/blog/research/reject.ts`, `src/lib/seo-autopilot/fix-actions.ts`, `setEnrollment` in `src/lib/automations/enrollment.ts`):
- Takes `db` as its first parameter. **The team passes `prisma`; the portal passes `tenantDb(agencyId)`.** The team's server actions are thin wrappers (auth, `revalidatePath`) over the same helper. Never two copies of the write logic.
- **Proves the record is visible through `db` before any call on global prisma** (`db.<model>.findFirst`, then the feature check). A cross-agency id returns `"Not found"` and the feature check never runs, so a probe can't learn anything. A helper that creates a missing row (GBP, Content config) creates it through `db`.
- Moves state with an atomic claim (`updateMany` with the expected status) where the record has one. A lost claim returns **`"Already handled"`** (two people approving the same post: one wins). GBP posts: approve and edit claim `QUEUED` (approve with a future `scheduledFor` claims `QUEUED` → `SCHEDULED` with no Google call; the 5-minute `scheduled-posts` job, `publishDueGbpPosts`, re-checks feature, client, login and location, claims `SCHEDULED` → `PUBLISHED` and leaves a failure `FAILED`, never `SCHEDULED` again); discard claims `QUEUED`, `FAILED` or `SCHEDULED`; regenerate claims `QUEUED` or `FAILED`, and regenerate checks before the LLM call and writes only if the post is still open after it, so a post published meanwhile is never overwritten. Content settings write on the condition that `wpSiteUrl` is still the value read (`updateMany`), so a login can't land on a site changed between the read and the write; a lost write is "Already handled". Settings rows without a status (GBP, LSA config) are plain updates.
- Takes an `allowed` field list where settings are written. A key outside it is ignored.
- Returns `{ ok }` or `{ error }` (never throws on a normal refusal). `revalidatePath` stays in the action.

`shown()` in each portal action file maps helper errors for the viewer: the team sees the raw text; an agency user sees a known plain text (Not found, Already handled, the setup texts) or `portalErrorText("other")` ("Something went wrong. Ask your account manager."). Post and publish failures use `portalErrorText("publish")`.

## Team host vs portal host

The server decides: `host = me.viewer === "team" && me.canWrite ? "team" : "portal"` (an ADMIN or MANAGER who picked the agency in the switcher). A MEMBER viewer is read-only: `canWrite` false, `readOnly` on the views, no buttons the server would refuse.
- Portal host: portal actions, plain errors, agency fields only.
- Team host: still the portal reads and queue actions (tenant scoped, raw errors), but **team actions for team-only fields**: the GBP settings sheet (Drive folder), the LSA dialog, the Content `BlogSettingsSheet` (cadence, Make due now), the SEO Fixes settings sheet (cap). The components take `actions` and `host` props; the team defaults are bound in `src/components/tools/**` (`content-actions.ts`, `seo-fix-actions.ts`, `lsa-lead-actions.ts`).

## Agency vs team fields

- GBP: `GBP_AGENCY_FIELDS` (src/lib/gbp/config.ts). Team adds `postDriveFolderId` (`GBP_TEAM_FIELDS`). The portal also drops `notifyDiscord` (posts to the platform's Discord; R8) in its own schema and hides the toggle.
- LSA: `LSA_AGENCY_FIELDS` (src/lib/lsa/config-write.ts). Team adds `portalSyncEnabled`, `callTranscription`, `rateMessageAnalysis`, `rateCallAnalysis` (`LSA_TEAM_FIELDS`), the switches that cost money or touch Google. The portal also drops `alertsEnabled` (platform Discord; R9). The portal dialog hides the Call Leads tab, message analysis, Discord alerts, weekly-report Send now and the Google sync pilot, and adds an Auto-reply switch. The starter template has no `{name}` placeholder (nothing fills it).
- Content: `BLOG_AGENCY_FIELDS` (src/lib/blog/config.ts). Team adds `cadence` and `makeDueNow`. The portal shows the schedule read-only.
- SEO Fixes: an agency toggles only `enabled` (`setPortalSeoFixEnabled` takes a boolean; the cap is never in the write). The cap and the daily run cap are team only. Agency toggling is allowed (R14; flag to Jom).

## Run now

- `portalMayRunNow(me, tool)` (`src/lib/agencies/features.ts`): the team always may; an agency viewer only when the agency has `tool:<name>` and `run:<name>` (`agencyMayRunNow`). Off by default. Refusal text: `RUN_NOW_REFUSED` ("Ask your account manager to run this.").
- `takeAgencyRunNow(me, db, clientAccountId, tool)` (`src/lib/tool-pages/run-now.ts`): agency viewers only, one run per client per tool per 24 h, stored in the **`PortalRunNow`** table (so it survives deploys; the retention job deletes rows older than 7 days). Team viewers are never limited or logged. It checks then creates, not atomically (a double click can in theory take two).
- **Every refusal comes before `takeAgencyRunNow`**, so a client that can't run doesn't use up the day's run: guard, ownership, feature, `automation:*` off ("Automatic runs are off for your plan."), `portalMayRunNow`, the tool's own readiness check (login, setup, scan already running; for Content `blogRunRefusal` then `writeNextRefusal`, the "approve ideas first and none queued" check), then take the run, then start the work. Agency users told NEEDS_IDEAS get "This client chooses ideas before writing. Add a topic idea first." (the team's text points at Find ideas, which the portal doesn't have).
- The Clients table disables Run now only on `setup` rows. A `problem` row (a failed post, run or scan) can run again; the server's readiness checks still refuse a client that can't.
- What Run now does: **GBP** `syncGbpReviewsForClient` (new reviews; drafts follow on the next 15-minute tick); **LSA** `syncClientLeads(id, { suppressAlerts: true })` then `analyzeLeadsForCustomer` (a client's second Ads id shares the limit); **Content** `startBlogRun(id, { kind: "WRITE_NEXT" })` and only for an enrolled client; **SEO Fixes** `startSeoScan` (manual), after Search Console linked (`loadGscScope` through the tenant db, "Search Console isn't linked for this client yet."), weekly switch on ("Turn SEO Fixes on for this client first.") and no live scan ("A scan is already running."; same filter as `startSeoScan`: a `kind: "SCAN"` row RUNNING and started within `SCAN_STALE_MS`, so a dead scan or a running regenerate doesn't block), then `takeAgencyRunNow`; **Map grids** keeps its own per-grid 24 h limit (`lastRunNowBlock`), not `PortalRunNow`, and unlike the other tools it limits team viewers too (one finished scan per grid per 24 h for everyone).

## Payload hygiene

- No raw provider text for agency users: failures, warnings and `designWarning` become the plain texts above. No Drive folder id, no reviewer notes, no regenerate history notes, no stored scan error. Only team viewers (`rawErrors`) see raw text.
- Nothing agency-facing shows the grey address (`info@team.marketing`) or "Magnet". Tests assert it on every payload.
- **WordPress password is write-only.** `getPortalBlogSettings` returns `hasWpPassword` (boolean) only. A blank or whitespace-only password means keep (never stored as an empty secret); `null` clears it. Changing `wpSiteUrl` clears the saved password and username unless the same save sends new ones (`dropLoginForNewSite`), so a changed URL can't receive the old login. `testPortalBlogWordPress` uses the saved password only for the saved site, server side, and never returns it. An address inside our network is refused on save, on test and at every call (`src/lib/wordpress/site-guard.ts`, see `blog.md`).
- Content images: the portal uses its own route `/portal/tools/content/media/[postId]/[n]` (`portalAuth`, `tenantDb` ownership of an ACTIVE client, `agencyHasContentTool`, then Drive). The team route `/api/blog/posts/[id]/media/[n]` uses `auth()`, which is null for agency users. `previewBlogHtml` and `renderDesignedPost` take an image URL builder (`portalBlogMediaUrl`).
- Settings reads: Content returns picked fields (`getPortalBlogSettings`). GBP and LSA return the config row with the team-only fields blanked for agency users: GBP `postDriveFolderId` and `postUsedImageFileIds` null, `notifyDiscord` false; LSA `portalSyncEnabled`, `callTranscription`, `rateMessageAnalysis`, `rateCallAnalysis` and `alertsEnabled` false. Team viewers get the row as stored.
- LSA lead threads: `hasRecording` / `hasRecordingUrl` are set only for the team host (playback, transcribe and archive are team routes and actions); agency users and a MEMBER get false. The Drive file id and the Google URL never leave the server.
- Content keyword history: agency users get `steps` without `task` (the team board's outcome, which can hold a raw error); `auto` and `picked` stay.
- Content run notifications: an agency starter's link is `/portal/tools/content`; a team starter's is `toolPageHref(agencyId, "content")`.

## Team overviews

- `loadToolOverview(tool, scope)` (`src/lib/tool-pages/overview.ts`) calls each tool's `*Counts(agencyIds | "all")` (unscoped, team only), sorts problem first, then To review, then name, and lists `off` agencies without the tool. `ToolOverview.tsx` renders it. `isOverviewTool` is in `types.ts` so the open route doesn't load the readers.
- Each row links through `toolPageHref(agencyId, tool)` to `/admin/agencies/<id>/tools/<tool>` (route handler, `[tool]/route.ts`). It calls `openAgency` (sets the switcher scope, redirects to `/portal/tools/<tool>`), 404 on an unknown tool or agency, `/login` for anyone who isn't an active team user. Deep links elsewhere (content run notifications) use `toolPageHref` too.
- Old LSA links `/tools/lsa/[lsaCustomerId]` and `.../leads/[leadId]` are route handlers calling `openOldLsaLink` (`src/lib/lsa/old-links.ts`): team check, find the owning agency with `lsaClientRowFor`, open that agency's portal LSA page, 404 when unowned.
- Team-only controls, and where they live now:
  - GBP: **Sync all** and "Unlinked locations" in the `/tools/gbp` header; `/tools/gbp/unlinked` has the list and the Suggest matches dialog (`src/components/tools/gbp/GbpTeamControls.tsx`).
  - LSA: the header only; per-client settings, leads, reconcile, transcribe and the weekly report Send now are on the portal page's team host.
  - SEO Fixes: the daily cap editor (ADMIN; text for others) in the header, and `/tools/seo-fixes/all` (R15), the old all-client view with the team's manual scan.
  - Content: a "Writing rules and settings" link (ADMIN / MANAGER) to `/automations/blog-social?tab=settings` (house rules, run settings). The YouTube / Meta connect toasts still land on `/tools/content`.
- Map grids has no team page.
- Access is unchanged: `requireAdminOrManager()` (admits MEMBER, reads only) and the `scopeAllowsFeature` gate on each page.

- **GBP profile helpers** (`src/lib/gbp/api.ts`, W3 Task 13; all run on the client's resolved login): `updateLocationProfile(locationName, body, mask, { clientAccountId })` is the one Business Information write (`assertOutboundAllowed` first; refusals throw `GbpHttpError` with Google's body); reads: `getLocationGoogleUpdated` (pending and diff masks), `getVoiceOfMerchantState` (needs the My Business Verifications API enabled in the Google Cloud project), `findCategories` (display name search), plus `getLocationProfile`, `categoryServiceTypes`, `fullLocationName`. Mask building and per-field status are in `src/lib/gbp/profile-patch.ts`. Used by the `gbp_profile_update` action (`agency-agents.md`).
## Known limitations

- SEO Fixes reads Search Console from the analytics store (`src/lib/seo-autopilot/gsc-store.ts`), so portal Run now and Mark done baselines work. `no-magnet.test.ts` fails if SEO Fixes or Content topics files import `@/lib/magnet/` or use `magnetClientId`.
- LSA `notifyWhatsapp` alerts and the weekly report group lookup (`resolveProjectForLsaCustomer`) still go through `src/lib/magnet/db`, so they don't fire on the platform yet. `suggestGbpBackfill` (unlinked locations) also still reads magnet when configured. Inherited; don't add uses.
- The GBP Report tab, the cancelled-but-fetchable list and summary tiles from the old `GbpManagerView` were not restored (R16). GBP history has no "View on Google" link (the API's `searchUrl` isn't stored).
- Content portal sheet has no SEO sheet id field, and no button to remove a client from Blog & Social (the action exists). Team LSA dialog's default template still contains `{name}`.
- Some team actions are now unused (LSA meta and leads, GBP detail). Delete later.
- Content topic ideas read Search Console from the analytics store (`gsc-store.ts`); `no-magnet.test.ts` guards `src/lib/blog/{topics,context,local-context}.ts`.
