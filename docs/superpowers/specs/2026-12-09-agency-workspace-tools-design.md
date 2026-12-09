# Agency workspace: one navigation, agency-managed settings and tools

Date: 2026-12-09. Status: draft for Jom's approval.

## 1. Why

Working inside an agency today feels like two apps. The team sees a red bar with Tools / Health / Projects / Settings that jump out of the agency's screens into the team layout, filtered by the agency picked. Switching GBP or LSA on (Accounts → Features) adds nothing to the agency's menu: the tools only open from that bar, on the team layout. Magnet behaves differently from other agencies (the house agency has every tool implicitly). Agencies can't connect their own Google / Ads / Gmail accounts, can't add their own staff, and can't run the tools for their own clients.

Jom (2026-12-09): "Its like I'm exploring a new app." "In the first place it's their client so they have to manage it too." Agencies manage their clients and tools; we keep only what costs us money, carries risk, or is platform plumbing.

## 2. Goals, non-goals, anti-goals

Goals
- One navigation inside an agency, the same for the team and the agency: the portal sidebar.
- Every switched-on tool has its own page in that sidebar, usable with 100+ clients.
- Agency users run the tools for their own clients and edit their own settings, including connecting their own accounts and inviting their own staff.
- Magnet is an agency like any other (tools switchable, nothing implicit).

Non-goals
- Agency-written AI prompts or skills (agencies shape output through per-client settings, the Brain and the playbook).
- Billing / plans UI beyond showing what is on.
- Photos, Video editor, Vault and SEO Utils pages (hidden platform-wide today; they follow this pattern when switched back on).
- ~~Changing the team's all-agency tool views at `/tools/*` (they stay for our own use).~~ Reversed by Jom (2026-12-09), see §6.5.

Anti-goals (a failure even if it works)
- An agency reading or changing another agency's client, setting or login by id.
- An agency seeing the platform grey account, raw provider errors or our costs.
- An agency switching on a paid tool, raising a quota, or editing prompts.
- Two copies of a write path (team action and portal action must share one lib helper).

## 3. Who can do what

Three viewers (from `portalAuth()`):

| Viewer | Reads | Writes |
|---|---|---|
| Agency user (role AGENCY, OWNER or STAFF) | own agency only | everything marked "agency" below. **OWNER and STAFF have the same rights** (Jom, 2026-12-09); `agencyRole` stays in the schema, unused for permissions. |
| Team ADMIN / MANAGER with the agency picked | that agency | everything, including "team only" |
| Team MEMBER with the agency picked | that agency | nothing (`requirePortalWrite`, `TEAM_READ_ONLY`) |

Risky agency actions (disconnect an account, change the reply-to email, remove a user) ask for confirmation.

## 4. Navigation

### 4.1 Inside an agency (team and agency)

```
[A] Agency Designs  ⌄      ← team: agency switcher + "Team view" label; agency: name and logo, no switcher
Clients
Projects                   ← when tool:tasks is on (as today)
Analytics
Tools                      ← heading only when at least one tool below is on
  Business Profile         /portal/tools/gbp         (tool:gbp)
  Local Services Ads       /portal/tools/lsa         (tool:lsa)
  Content                  /portal/tools/content     (tool:content)
  SEO Fixes                /portal/tools/seo-fixes   (tool:seo-fixes)
  Map grids                /portal/tools/map-grids   (tool:map-grids)
Settings                   /portal/settings
← All agencies             ← team only, clears the scope, opens /admin/agencies
```

- `PortalTeamBar` is removed. Its switcher moves into the sidebar header; "Back to all agencies" becomes the last sidebar item. The Tools / Health / Projects / Settings bar links go.
- The **Accounts** sidebar item goes; its content moves into Settings tabs (4.3).
- A tool appears when its feature is on for the agency and disappears when turned off (`portalNav` gets the agency's features). Pure function, tested.
- Agency Health ("Needs attention") stays on the agency's Clients page for the team.

### 4.2 All agencies (team, no agency picked)

Agencies, Health, the team's all-agency tool overviews (`/tools/*`, §6.5), Projects, My Tasks, Automations, platform Settings. Nothing per-agency lives here; picking an agency opens its portal (as today).

### 4.3 Settings (`/portal/settings`, tabs by `?tab=`)

| Tab | Item | Agency | Team only |
|---|---|---|---|
| General | Name clients see (`brandName`), logo, accent colour, owner's report email, client reply-to email | edit | |
| | Internal agency name (`name`), delete agency | not shown | edit |
| Connected accounts | Reporting login (GA + Search Console), Business Profile, Google Ads manager, Gmail, Drive, Facebook, CallRail, WhatsApp | connect, reconnect, disconnect | everything |
| | WhatsApp READ_ONLY / FULL mode | view | edit (ADMIN, as today) |
| | LSA portal session name | not shown | edit |
| | Get sign-in link (agency or reporting) | not shown | yes |
| | Call leads that need a look | view | view |
| Team | Agency users: invite, resend, cancel, remove (5.1) | yes | yes |
| Playbook | `AgencyPlaybook` (already built) | edit | edit |
| Intake form | Copy / send the `/start/[agencyToken]` link | yes | yes |
| Plan & features | Tools and automations on/off (`AgencyFeatures`), and per tool "Agency can press Run now" (§6.4) | view; off items say "Contact your account manager to add this" | switch, see map grid spend |

- A tool that needs a connection shows the reason and a **Connect** button that opens the Connected accounts tab at that row (today: a yellow warning only).
- Where a service runs on the grey account, agencies see "Managed by your account manager", never the address. Team sees the address as today.
- `/portal/accounts` redirects to `/portal/settings?tab=accounts`.

## 5. Agency-managed setup

### 5.1 Agency users (Settings → Team)

There is no UI to create agency users today (only `prisma/seed-canary.ts`). New:
- List: name, email, status (Active / Invited / Removed), last sign-in.
- Invite (email, name): creates an inactive `User` (role AGENCY, `agencyId` = the session's agency, never from the form) and an invite token (hashed, 7 days, single use; resend makes a new one and cancels the old). The email goes from the grey sender in the platform's name with the agency's brand (agency users get team email from the grey sender, grey-label rule 3), `kind: "requested"`, obeys `OUTBOUND_MODE`.
- **Copy invite link (Jom, 2026-12-09):** the invite shows a one-time link to copy (shown once, like sign-in links), so the team can send it themselves while email is off. "Email invite" is offered too and is refused with the safe-mode message while `OUTBOUND_MODE` is off.
- Accepting (opening the link and confirming) activates the user and signs them in for that session. Later sign-ins use the 6-digit email code (`authorizeEmailCode`, `src/lib/auth.ts`); no password is added. Until email is on, a signed-out agency user gets a fresh invite link from the team.
- Refused: an address that is a team user, a CLIENT user, or another agency's user. Remove deactivates (history kept); a user can't remove themselves if they are the last active user.
- First user of a new agency: the team invites them from that agency's Settings → Team.

### 5.2 Agencies connect their own accounts

- The Connected accounts card (`AgencyAccounts` / `ServiceCard` / `ReportingLoginRow`) renders for agency users with the actions above.
- Connect routes (`/api/integrations/google/connect`, reporting login start, Meta agency connect, CallRail / WhatsApp save actions) accept an agency session: the agency is the session's (`agencyAuth()`), never a query parameter; the OAuth state binds that agency; the callback re-checks it. Team sessions keep today's checks (`teamMayConnectReportingLogin`, `requireAgencyManager`).
- All existing guards stay: mailbox uniqueness (`agencyMailboxAllowed`, `platformAccountAllowed`), `missingScopes`, never replacing a CONNECTED login without disconnecting first, `oauthClientFor`.
- A BROKEN login shows the agency a **Reconnect** button and a line on its Clients page.

### 5.3 Magnet is a regular agency

- Remove the HOUSE exemption from `agencyHasFeature`, `featureClientWhere`, `clientHasFeature`, `scopedFeatures` and the `isHouse` branches in `AgencyFeatures` / `AgencyAccounts`. `NO_HOUSE_EXEMPTION` goes.
- Data migration: add to `agency_magnet.features` every `TOOL_FEATURES` entry except `tool:map-grids` (keeps its current value), and the four automation keys in code from a fixed list in the migration: `automation:blog-social`, `automation:seo-autopilot`, `automation:monthly-highlights`, `automation:photo-optimization` (`BLOG_AUTOMATION_KEY`, `SEO_AUTOPILOT_KEY`, `HIGHLIGHTS_KEY`, `PHOTO_AUTOMATION_KEY`; `Automation` rows come only from the seed, so prod has none to read), so nothing Magnet uses turns off. Idempotent; runs on prod via `deploy-migrate`. One-time grant: an automation added later is switched on for Magnet like for any agency (Claude's call).
- `HOUSE_AGENCY_ID` keeps its other meanings (client-less team work belongs to the house agency).

## 6. Tool pages

### 6.1 One pattern for every tool

`/portal/tools/<tool>`:

```
Business Profile                         On for 62 of 100 clients   [Add clients]
[ To review (14) ]  [ Clients ]  [ History ]
```

- **To review**: every item waiting for a person across the agency's clients; search by client, filter by type; select many → Approve selected; each row Edit / Approve / Skip. Empty: "Nothing to review."
- **Clients**: one row per client of the agency with the tool's status (On / Off / Needs setup / Problem), last run, next run, and the main mode (for example auto-publish). Problems first, then A–Z; search; filter by status; Fix opens the client's setting or Connected accounts. A row opens the client's settings for this tool in a side sheet.
- **History**: what was published, replied or fixed, newest first, filter by client and month, link to the live item.
- **Add clients**: tick clients to turn the tool on for them.
- Lists are paginated server-side (50 per page) and counts come from one query; nothing loads every client's details at once.
- The client page gets the same three views scoped to that client, as a section on its This month tab.
- **Run now** (where the tool has one): agency users get the button only when the team has switched on "Agency can press Run now" for that tool (§6.4, off by default). With it on, once per client per tool per 24 h, checked in the portal action. Team viewers (ADMIN / MANAGER) always have it and are not limited (Claude's call).

### 6.2 Per tool: what agencies edit vs team only

Fields are the current Prisma fields. Portal actions accept only the agency fields; anything else in the input is ignored (schema strips it), so a crafted request can't change a team-only field.

| Tool | Queue (To review) | Agency edits | Team only |
|---|---|---|---|
| **Business Profile** (`GbpAutomationConfig`, `GbpPost`, `GbpReviewRecord`, `GbpLocationLink`) | `GbpPost` QUEUED when `postAutoPublish` is off; `GbpReviewRecord` replies DRAFTED | `enabled`, `monitorEnabled`, `replyMode`, `autoPostMinStars`, `signature`, `replyInstructions`, alert / notify flags, `notifyWhatsapp`, `negativeThreshold`, `timezone`, `postsEnabled`, `postAutoPublish`, `postContentStrategy`, `postCadence`, `postCtaType`, `postCtaUrl`, `postInstructions`, `postTopics`; approve / edit / discard / regenerate posts; edit / post / discard replies; learn reply voice | `postDriveFolderId`, global tick timings |
| **Local Services Ads** (`LsaAutomationConfig`, `LsaLead`) | AI rating proposals (`ratingProposal` set, not dismissed or submitted) | `enabled`, `businessName`, `businessInfo`, `replyInstructions`, `initialTemplate`, `followups`, `afterHoursTemplate`, `noPhoneTemplate`, `businessHours`, `timezone`, `alertsEnabled`, `sensitivity`, `notifyWhatsapp`, `rateInstructions`, `autoRateEnabled`, `autoRateAutoSubmit`, `weeklyReportEnabled`; leads inbox, submit / dismiss ratings, lead status | `portalSyncEnabled` (needs the LSA portal session), `callTranscription` (paid transcription), tick timings |
| **Content** (`BlogAutomationConfig`, `BlogTopic`, `BlogKeywordResearch`, `BlogPost`, `AutomationClient` for `blog-social`) | `BlogPost` PENDING_APPROVAL and CHANGES_REQUESTED; keyword research awaiting approval | topics (add, order, park); approve / reject keyword research; approve / edit / reject drafts; `autoPublish`, `channels`, WordPress site / user / app password / category (password write-only, never returned), `location`, `localAreas`, `approveTopicsFirst`, `deliverToDrive`, `design`, `seoSheetId`, `youtubeChannel` | enrol / unenrol clients, `cadence` (posts per month cost us sidecar runs), writing rules (`AutomationRuleVersion`), models (`SystemSettings`), the Automation's `cronExpr` |
| **SEO Fixes** (`SeoFixConfig`, `SeoFix`, `AutomationClient` for `seo-autopilot`) | `SeoFix` OPEN | `enabled`; approve (mark done) / skip with reason; view drafts and live checks | enrol / unenrol clients, `cap` per client, `SystemSettings.seoAutopilotDailyRunCap` |
| **Map grids** (`MapGrid`, `MapGridRun`) | none | set up / edit / pause grids, Run now within the existing caps (already built for the portal; the page lists every client's grids) | caps and monthly interval (constants), spend view |

Automations enrolment for Content and SEO Fixes uses `AutomationClient` with `clientHasFeature(automationFeature(key))` as today.

**Which key gates what (Claude's call):** the tool key (`tool:content`, `tool:seo-fixes`) shows the page and nav item and gates the review, edit and history actions. The automation key (`automation:blog-social`, `automation:seo-autopilot`) gates enrolment, Run now and scheduled runs. Tool on, automation off: the page shows To review and History for existing items and the line "Automatic runs are off for your plan."

**Enrolment is team only for Content and SEO Fixes (Jom, 2026-12-09):** each client added costs sidecar runs. On these two pages Add clients shows only for team ADMIN / MANAGER viewers; agency users see the enrolled clients and the line "Ask your account manager to add clients." GBP, LSA and Map grids keep agency Add clients.

### 6.3 Server side

- New portal actions per tool (`src/actions/portal-tools/<tool>.ts`): reads `portalAuth()`, writes `requirePortalWrite()`, then prove the record belongs to the agency through `tenantDb(agencyId)` (client by id; posts, reviews, leads, fixes through their client; LSA config through a `ClientDataSourceId` / `lsaCustomerId` the agency's client owns), then check the feature (`agencyHasFeature`), then call the shared lib helper.
- Team actions in `src/actions/{gbp,gbp-posts,lsa-automation,blog*,seo-fixes}.ts` keep `requireAdminOrManager` for the all-agency views, and are refactored to call the same lib helpers (one write path, CLAUDE.md). Gaps found in research are fixed on the way: `gbp-posts.ts` has no feature check; `lsa-automation.ts` has no feature check and some actions take an `lsaCustomerId` without proving the client.
- The portal pages reuse the existing view components with a `host: "team" | "portal"` prop (as Clients does), hiding team-only controls and raw errors in portal mode.
- Every new Prisma model goes in `TENANT_MODELS` or `PLATFORM_ONLY_MODELS` (invite tokens: `PLATFORM_ONLY_MODELS`).

### 6.4 Run now switch per agency (Jom, 2026-12-09)

Agencies could spam Run now (sidecar runs, DataForSEO spend), so pressing it is a separate permission the team grants per agency and per tool, **off by default**.
- Stored as permission keys in `Agency.features`: `run:gbp`, `run:lsa`, `run:content`, `run:seo-fixes`, `run:map-grids` (constant `RUN_NOW_PERMISSIONS`; not in `DEFAULT_AGENCY_FEATURES`, so new agencies don't get them; no schema change). Magnet gets none by the migration either; Magnet runs are done by the team.
- Plan & features shows, under each tool that is on, a switch "Agency can press Run now" (team ADMIN / MANAGER change it; agency users don't see the switch).
- Enforced server-side in every portal Run now action (`agencyMayRunNow(agencyId, tool)`): an agency user without the key gets "Ask your account manager to run this."; the button is hidden for them. Team viewers are never blocked by it. Scheduled runs are not affected.
- Map grids already has a portal Run now for agencies: it becomes subject to `run:map-grids`, so existing agencies lose it until switched on.
- Tests: agency user without the key refused (each tool); with the key allowed once per 24 h per client; team viewer allowed without the key; agency B's key doesn't let agency B run agency A's client.

### 6.5 Team tool overviews (Jom, 2026-12-09)

The team's `/tools/<tool>` pages stop being MagnetOS's flat all-client lists (unusable at 100+ agencies, no agency column, nothing says what's waiting). Each becomes a cross-agency overview, the same shape as the Health page's Setup to finish:

```
Business Profile                                   12 agencies use it
Agency            On   Needs setup   Problem   To review
Agency Designs     3        1            0          4        →  opens /portal/tools/gbp for that agency
Glos Digital       0        4            1          0        →
+ 6 agencies with the tool off
```

- One row per agency that has the tool's feature on: clients on, needing setup, with a problem, and items waiting for review (the same counts the portal page's Clients and To review tabs show, from the same lib readers, one grouped query per count).
- Problem rows first, then most to review, then name. Agencies with the tool off fold into one line.
- A row sets the agency scope and opens that agency's portal tool page (`/portal/tools/<tool>`), where the team manages it like the agency does, plus the team-only controls.
- The old all-client views go. Anything only the team uses (GBP: Sync all and unlinked locations; Content: writing rules and models; SEO Fixes: daily run cap) moves to the portal page's team-only controls or the overview's header, nothing lost.
- Team only (ADMIN / MANAGER / MEMBER read; writes as today).

## 7. White label

1. **Whose accounts:** unchanged resolver order (client → agency → grey → fail). Agencies now connect their own `AgencyConnection` / reporting login themselves; the grey account is never shown to them.
2. **Sender:** invite emails are team-type mail from the grey sender with the agency's brand, `kind: "requested"`. Tool sends to end clients (GBP replies, LSA replies, blog publishing) are unchanged and keep their guards.
3. **Reaches the client:** no new client-facing surface. Nothing agency-facing shows "Magnet" or "MagnetOS".
4. **Roles and isolation:** portal code reaches the database only through `tenantDb(agencyId)`; agency id always from the session.
5. **Per-agency feature:** existing `tool:*` / `automation:*` keys, enforced server-side in every portal action and in the nav. Defaults unchanged (`DEFAULT_AGENCY_FEATURES`).
6. **Data and analytics:** unchanged.
7. **Agents and intake:** unchanged; the intake link is copied from Settings.
8. **Tests:** below.

## 8. Tests

- Two agencies: agency B can't read or change agency A's client, post, review, lead, fix, grid, config, connection or user by id (each portal action).
- Team-only fields: a portal write containing them changes nothing.
- MEMBER: every portal write refused.
- Feature off: the nav hides the tool and every action refuses.
- Magnet: after the migration, `agencyHasFeature` is true for the features it had implicitly; turning one off stops it.
- Content / SEO Fixes: an agency user's enrol request is refused; a team ADMIN / MANAGER's works.
- Invites: copied link signs in once (second use refused); `OUTBOUND_MODE=off` refuses the email invite; duplicate / team / other-agency address refused; token single use and expiry; last-user removal refused.
- Connect routes: an agency session connects only its own agency; a query-string agency id is ignored.
- Grey account address never in an agency-facing payload.

## 9. Build order

Each step ships on its own.
0. Run now switches (§6.4) on the agency's Features card, and gate the existing map grids Run now. Small; ships first.
1. Navigation (sidebar header switcher, remove the bar, Tools section, All agencies), Settings tabs (move Accounts in), Plan & features read-only for agencies with Connect buttons, Magnet migration.
2. Agency users (Settings → Team) and agencies connecting their own accounts.
3. Business Profile page.
4. Local Services Ads page.
5. Content page.
6. SEO Fixes page.
7. Map grids page.
8. Team tool overviews (§6.5), once each tool's portal page exists.

## 10. Approaches considered

- **Agencies view results only (an Activity page)**: rejected by Jom: unmanageable at 100 clients and agencies should manage their own clients.
- **Keep tools on the team layout, link from the portal menu**: rejected: still jumps between two layouts, which is the complaint.
- **Chosen: tools inside the portal, one page per tool, shared components with a host prop, agency-managed with team-only fields.**

## 11. Calls made by Claude (check these)

- Run now limit for agencies: once per client per tool per 24 h.
- Content `cadence` and SEO Fixes `cap` are team only (they drive sidecar runs).
- GBP `postDriveFolderId` and LSA `portalSyncEnabled` / `callTranscription` are team only.
- Invite email from the grey sender in the platform's name with the agency's brand.
- Paging 50 per page.
- Tool key gates the page and review; automation key gates enrolment, Run now and schedules (§6.2).
- Magnet migration grants the two automation keys from a fixed list, once.
- Run now limit applies to agency users only, not team viewers.

## 12. Decided by Jom (2026-12-09)

1. **Agency sign-in before switch-over:** copy invite link; opening it signs the user in (§5.1).
2. **Content and SEO Fixes enrolment:** team only (§6.2).
3. **Run now:** a per-agency, per-tool switch, off by default (§6.4).
4. **Team `/tools/*` pages:** become cross-agency overviews that open each agency's portal tool page (§6.5).
