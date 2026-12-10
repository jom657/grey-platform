# Agent workbench — design

Date: 2026-12-10. Status: approved by Jom 2026-12-10 (with both proposals in section 9).
Context: `docs/superpowers/specs/2026-12-10-agent-parity-gap.md` (what the Discord agents do vs the platform agents). Builds on the agency agents spec `2026-12-08-agency-agents-design.md` and Plans 1 to 5.

## 1. Intent

Jom's goal: agencies use the platform's agents and get **the same result as Magnet gets from its Discord agents**. The gap check showed the Discord agents mostly *do* work: they run scripts and act on live accounts (Google Business Profile, Search Console, GA4, Drive, Sheets, WordPress, HighLevel, Ads, Canva), and deliver files (PDF reports, Google Docs, images, videos). The platform agents can only read a few platform tools and propose text.

The workbench is the groundwork that closes that gap. Skill wave 2 (porting the most-used Discord skills) and our own web agent are separate projects that come after it and run on it.

## 2. Goals

1. **Scripts in a sandbox.** An agent run can run scripts (Python, shell, Node; PDF, image, video, browser screenshots) in its own run folder, as its agency's own Linux user, with no secrets, other agencies' files or internal services in reach.
2. **Live data through the platform.** Agents read live client data through new agent tools that use the agency's own connections on the platform side (grey-label resolver order). Tokens never reach the run.
3. **Proposals the platform carries out.** An agent's changes to the outside world are proposals ("actions"). When staff approve one, the platform carries it out through its existing feature for that job, under `OUTBOUND_MODE` and every existing guard.
4. **Files as deliverables.** PDFs, images, CSVs, videos and Markdown from `./out` reach the deliverable card (already true for files up to the current limit) and can be saved to the client's Drive or turned into a Google Doc on approval.
5. **Images.** `generate_image` (the planned follow-up) with a per-agency monthly image cap.
6. **Parity check.** A repeatable side-by-side test: the same job run by the Discord agent and the platform agent for a Magnet client, with the outputs compared. "Done" for each ported job means the platform output is as good as Discord's.

## 3. Non-goals

- Porting the skills themselves (skill wave 2) and the web agent: separate designs, on top of this.
- Discord itself, or changing how the Discord agents work.
- Agents acting live without approval.
- Sonic in any form (Jom's decision: not cloned; our own web agent is a separate project).

## 4. Anti-goals (a failure even if it works)

- A run that can read a token, `.env`, another agency's files, the sidecar's code or the platform database.
- A script that reaches another agency's accounts, or a client's account without the agency's own connection (or the grey account where the resolver allows it).
- Anything sent to a real client outside `OUTBOUND_MODE` rules, or before the agency's 7-day client notice.
- A second copy of a write path (an agent action must call the same helper the feature uses).
- Any agency-visible text saying Magnet, MagnetOS, Sonic or the vendors behind a tool.

## 5. Approaches considered

| Approach | Trade-off | Picked |
|---|---|---|
| **A. Tokens stay on the platform.** Scripts run in a sandbox with no credentials; live reads go through agent MCP tools; writes are proposals the platform carries out after approval. | Safe, tenant-isolated, keeps `OUTBOUND_MODE` and approval. Each live system needs a platform tool (most exist as features already). | **Yes** (Jom, 2026-12-10) |
| B. Give scripts short-lived scoped tokens (like Discord's scripts calling APIs directly). | Closest to Discord, most flexible. Bypasses approval and the safe-mode guard; a leaked or misused token reaches live accounts. | No |
| C. A separate VM or container per run. | Strongest isolation. Much heavier to run and slower to start; the sidecar already isolates by agency uid. | No for now (revisit if the jail proves weak) |

## 6. Design

### 6.1 Script sandbox (sidecar repo)

- `Bash` becomes allowed for platform agent runs, but every command runs inside a jail (bubblewrap) started by the sidecar for that run:
  - runs as the agency's uid (already used for runs, `agency-user.ts`), new user and PID namespaces, no capabilities;
  - sees only: the run folder (read-write), a read-only toolchain (`/usr`, Python, Node, ffmpeg, Chromium, ImageMagick, fonts, the run's skills folder), a private `/tmp`;
  - cannot see: `/app` (sidecar code), `/agent-config` of other agencies, `/work`, `/proc` of other processes, any env beyond a fixed allowlist (no tokens; the Claude login stays with the `claude` process outside the jail);
  - network: outbound internet allowed (fetching sites, screenshots); private ranges, the Docker networks, the host, cloud metadata and the platform's own hosts blocked;
  - limits per run: CPU time, memory, disk quota on the run folder, process count, wall clock (inside the existing run timeout).
- Packages: scripts may use what the image has. Skills that need extra Python or Node packages ship them in the image (pinned, reviewed); no `pip install` / `npm install` from inside a run.
- The jail is the boundary we test: a test suite of escape attempts (read `/app`, read another agency's folder, read `/proc/1/environ`, reach the platform URL or an internal IP, exceed memory) must all fail.
- The Discord agents and automations are unchanged.

### 6.2 Live read tools (platform, `/api/agent-mcp`)

New read tools, each `assertClientInScope` first and each using the agency's own connection through the existing resolver (`resolveAgencyGoogle` order: agency connection → grey account where allowed → fail; a broken agency connection fails, never falls to grey):

- `gbp_read`: profile, categories, hours, attributes, photos count, recent posts and their status, reviews and replies.
- `gsc_query`: Search Console queries and pages for a date range (dimensions, filters, row limit).
- `ga4_report`: GA4 report for a date range (metrics, dimensions, limit).
- `drive_list` / `drive_read`: the client's Drive folder (list, read text and Sheets as CSV) within the client root only.
- `site_fetch` is not needed: scripts fetch public sites from the sandbox.
- `keyword_data` and `serp_check`: keyword volume and live SERP / maps checks on the platform's DataForSEO account, with per-agency monthly spend recorded and capped. **Needs Jom's decision** (see 9).
- Ads reads (Google Ads, Meta, LSA) are a later phase (gap report order step 4), on the same pattern.

Results are size-limited and paged; every call is logged in `AgentToolCall` (no arguments or results, as today).

### 6.3 Actions: proposals the platform carries out

- New tool `propose_action` with a typed `kind` and payload, saved as `AgentProposal` kind `ACTION` (status PENDING / ACCEPTED / DISMISSED / DONE / FAILED). Nothing runs on proposal.
- First kinds, each mapped to the existing feature's own helper (no second write path):
  - `gbp_post`: a Business Profile post (text, optional image from `./out`, optional schedule) → the GBP post feature (`src/lib/gbp/post-actions.ts` path).
  - `gbp_review_reply`: reply to a review → the GBP replies feature.
  - `gbp_profile_update`: rewrite the Business Profile description and services, and change categories and hours only when needed → new profile helpers in `src/lib/gbp/api.ts` (section 6.7).
  - `social_post`: a post to the client's connected social channels with optional schedule → the Blog & Social publish path (`publishBlogPostTo` channels).
  - `wp_draft` / `wp_update_draft`: a page or post draft on the client's WordPress → the existing WordPress draft path (`deliver.ts`); publishing stays a human click in WordPress.
  - `task`: already `propose_task`, kept.
  - `drive_save` and `google_doc`: save a file from `./out` to the client's Drive, or create a Google Doc from Markdown (agent-deliverable reason, as today).
  - `seo_fix`: an on-page change (title, meta, headings) → the SEO Fixes apply path, which already writes to WordPress after approval.
- Staff see each action as a card in the chat and on the client's page: a preview of exactly what will change, Approve / Edit / Dismiss. Approve runs the helper as the approving user; result (link or error) shown on the card.
- Guards on approval: `requirePortalWrite`, `agentAccessBlock`, the feature key of the target feature (`tool:gbp`, etc.), `OUTBOUND_MODE`, the client email notice where mail is involved, and the feature's own checks.

### 6.4 Files

- Raise the per-run file limits to fit reports and short videos (numbers in the plan), keep the secret scan on every file.
- Large files go to object storage the platform already uses for `AgentFile`, or straight to the client's Drive on approval (decided in the plan from current `AgentFile` storage).

### 6.5 `generate_image`

- Agent tool on the platform, one provider behind it (image generation keeps its provider, per CLAUDE.md), per-agency monthly image cap (`AgentUsage` gains `images`), the image saved as an `AgentFile` of the run.

### 6.6 Parity check

- A test list of real jobs from the gap report (onboarding audit, monthly SEO report, GBP audit and posts, social batch, ads report), each with the Discord skill and the platform skill side by side.
- Run on Magnet clients (house agency, edge channel) by the team: same prompt to both, outputs compared on a short checklist (correct facts, completeness, format, would the team send it). Results recorded in `platform-agents/REVIEW.md`; a skill is `reviewed` only after it matches.

### 6.7 Business Profile content update (`gbp_profile_update`)

Added 2026-12-10 at Bryce's request. Bryce (agency SEO lead) wants a profile rewrite done once in a client's first month of SEO. The agent rewrites the business description and the services. It changes categories and hours only when they are wrong or missing. Staff approve each change before anything reaches Google.

**What it changes.** One action edits one location through Google's Business Information API v1 (`mybusinessbusinessinformation.googleapis.com/v1`), `PATCH /v1/locations/{id}?updateMask=…`, scope `business.manage`. The fields and update-mask paths:

| Field | Mask path | Rules |
|---|---|---|
| Description | `profile.description` (or `profile`, which holds only the description, if Google refuses the sub-path) | 1–750 characters. No links, no HTML, no phone numbers (Google's content rules). |
| Categories | `categories` | Primary plus 0–9 additional, as Google category ids (`categories/gcid:…`). Google takes primary and additional only together, so the action always sends the full set. |
| Regular hours | `regularHours` | One or more periods per day (split shifts allowed), times `HH:MM` 00:00–24:00. A day with no period is closed. The action sends the full week. |
| Special hours | `specialHours` | Dates in the next 365 days, `closed` or open/close times. Google refuses special hours without regular hours, so the action is refused when the profile has none and the payload doesn't add them. |
| Services | `serviceItems` | The full list, at most 100 items. Each is either a structured item (Google `serviceTypeId` from one of the profile's categories, description ≤ 300) or a free-form item (category id, name ≤ 140, description ≤ 250). Google replaces the whole list, so a service missing from the payload is removed. The card shows removed services prominently. |

Products are out of scope: Google has no products API. When the agent suggests products, it lists them as manual steps (`manualSteps`), which the card shows under "Do by hand in Business Profile". They are never sent. The agent's answer says so in plain words: "Products can't be changed through Google's API. Add these in Business Profile by hand." The same applies to photos and attributes here (photos have their own feature, attributes are a later kind).

**Before and after.** `propose_action` reads the live profile first through `gbp_read`'s helper (`getLocationProfile`, owned by W2), drops any field whose proposed value equals the live one, refuses an action that changes nothing, and stores the live values of the changed fields as `before` in the payload. The agent can't set `before`. The card shows before and after for each field (a text diff for the description, added / removed / kept for categories and services, a day-by-day table for hours).

**Approval per field.** Staff tick the fields to send; Approve sends only the ticked ones, in one `PATCH` whose mask names just those fields. Categories start unticked and carry a warning: "Changing categories can make Google ask to verify this profile again, and can change which searches it shows in." Ticking them is the explicit confirmation, and the server refuses a category change without it. Categories are never sent automatically or by default. At approval the platform reads the live profile again; if any ticked field no longer equals its `before`, the action fails with "The Business Profile changed since this was proposed. Ask the agent to propose it again." so a manual edit is never overwritten.

**Google review and re-reading.** Google may hold edits for review. After the `PATCH` the platform re-reads the location and `locations/{id}:getGoogleUpdated` (its `pendingMask` and `diffMask`) and reports each sent field as **applied** (live value matches, not pending), **pending** (in `pendingMask`, waiting for Google's review) or **changed by Google** (in `diffMask`: Google shows another value). After a category change it also reads the verifications API's `VoiceOfMerchantState`; if the location lost its voice of merchant, the result says "Google wants this profile verified again. Open Business Profile to verify it." A failed re-read doesn't fail the action: the edit was accepted, so the result says "Sent. Google's status couldn't be read; check Business Profile." The per-field status goes on the action's result note and card.

**Once per month, not once ever.** At most one open (`PENDING` / `RUNNING` / `FAILED`) `gbp_profile_update` per client. Bryce's "once in the first month" is the agent's job (its SEO onboarding skill), not a platform block; the card shows the date of the last applied profile update so staff can spot repeats.

**Guards.** Same order as every action (section 6.3): `requirePortalWrite`, the row through `tenantDb`, `agentAccessBlock`, feature key **`tool:gbp`**, client ACTIVE, payload parses, claim, then preflight:
- the login through the existing chain, agency → grey → fail (`isGbpConfigured({ clientAccountId })`; a BROKEN agency login fails, never drops to grey);
- the location is one of the client's own (`locationUsableByClient`);
- Google says the listing can be edited: services need `metadata.canModifyServiceList` from the approval-time read. A 403 from Google on the write (the connected account can see the listing but isn't a Manager or Owner) fails with "The connected Google account needs Manager or Owner access to this Business Profile.";
- `OUTBOUND_MODE`: refused under `off` ("Changing the Business Profile is off right now."), only allowlisted locations under `test` (the target is the full `accounts/{a}/locations/{id}` name, same as posts and replies), sent under `live`.

The write itself calls `assertOutboundAllowed("gbp", locationName)` on its first line, like every other GBP write.

#### White label

1. **Whose accounts:** the client's resolved GBP login, agency's own → grey → fail (`isGbpConfigured` / `locationUsableByClient`, through `resolveClientLogin`). The API acts with the rights of the connected account, so that account needs Manager or Owner on the listing. No env logins.
2. **Sender:** no email.
3. **Reaches the client:** changes the client's own public listing, in no one's name but the business's, only after staff approval and only under `OUTBOUND_MODE` rules.
4. **Tenant isolation:** `agencyId` from the run token (propose) and `requirePortalWrite` (approve); the client, its location ids and the action row only through `tenantDb`. Cross-agency tests: agency B's token can't propose for agency A's client, and agency B can't approve, edit or read agency A's action or location.
5. **Feature keys:** `tool:agents` + `agent:<key>` to propose, `tool:gbp` to propose and approve. No new key.
6. **Data:** no magnet DB; reads and writes go to Google with the client's own login.
7. **Agents:** run-token scoped to one agency.
8. **Tests:** two agencies (house + canary: own login / grey / no login refused), an `OUTBOUND_MODE=off` refusal test that makes no Google call, the category confirmation refusal, and the stale-`before` refusal.

## 7. White label

1. **Whose accounts:** every live read and every action uses the resolver order: agency's own connection → grey account where the resolver allows it (Google, Ads) → fail. A broken agency connection fails. No env logins.
2. **Sender:** no new email path. A `google_doc` or `drive_save` uses the client Drive resolver. Any future email action goes through `pickSender` and `clientEmailGate`.
3. **Reaches the client:** only through approved actions on the client's own channels (GBP, social, WordPress drafts), in the agency's name; `OUTBOUND_MODE` applies at the send layer as today.
4. **Tenant isolation:** tools take `agencyId` from the run token and go through `tenantDb(agencyId)`; scripts run as the agency's uid in a jail; cross-agency tests for every new tool and action kind (agency B's token refused agency A's client by id; agency B can't approve agency A's action).
5. **Feature keys:** actions need both `tool:agents` / `agent:<key>` and the target feature's key; new reads need `tool:agents`. New agencies get them through the existing launch switch.
6. **Data:** no magnet DB; analytics reads stay on the `analytics_*` views; live reads go to the source APIs through the agency's connections.
7. **Agents:** still run-token scoped to one agency.
8. **Tests:** two agencies (Magnet + a canary), own login / grey / refuses / sends nothing under `OUTBOUND_MODE=off`, and the jail escape suite.

## 8. Constraints

- Sidecar runs on 31.220.63.80, single instance; the live container restart needs Jom's go-ahead.
- Every LLM call in Automations and Tools still goes through the sidecar; agent runs are already on it.
- `OUTBOUND_MODE` stays the guard; `AGENTS=on` carve-out unchanged except that approved actions follow each feature's existing mode rules.
- Platform code rules: actions in `src/actions/`, shared helpers in `src/lib/`, portal code only through `tenantDb`.

## 8a. Calls made after the builder check (Claude's, for Jom to check)

- **Where scripts run.** Docker's default security profile stops a jail inside the current sidecar container, and loosening that container would also loosen the automations it runs. So scripted agent runs move to a **separate `agent-workbench` container** on the same VPS (same image, its own security profile allowing the jail, its own Docker network). Outbound traffic from it is filtered on the host (private ranges, Docker networks, cloud metadata, the platform's hosts blocked). This replaces approach C's "no" for scripted runs only; the jail inside it stays. Claude Code's own sandbox (bubblewrap plus a network proxy) is used if it can express these rules, else a sidecar-built bubblewrap wrapper; the plan settles which. Setting it up on 31.220.63.80 is a server change that needs Jom's go-ahead at deploy time.
- **Search Console and GA4** use the one existing resolver for client logins, `resolveClientLogin` (client login → agency → grey, as the parity design sets), not `resolveAgencyGoogle`. Existing analytics helpers are reused where they already query live; new query helpers go in the same libs.
- **Drive reads** are limited by the `drive.file` scope: agents can read files the platform created for the client (its Drive folder layout, saved deliverables). Files the agency made themselves become readable when picked through Google's file picker (a later step) or uploaded. Accepted for now.
- **Actions store a payload.** `propose_action` saves only the payload. On approval the platform creates the feature's own row through that feature's own create helper (added to the feature's lib where missing, shared by the feature's UI and the agent, so still one write path) and runs its approve or publish step. Edit changes the payload, re-validates it and re-renders the preview. If the target connection or channel is gone, the action is FAILED with a readable message and can be approved again.
- **Approval rules.** PENDING → RUNNING → DONE / FAILED by compare-and-set (a second click or a second staff member gets "already approved"). Only users who pass `requirePortalWrite` approve (team MEMBERs can read, not approve). No automatic retry. A scheduled post is DONE once the feature has accepted it with its schedule.
- **Images** use the existing provider in `src/lib/agents/image-gen` (OpenAI). Cap per agency per month like the run cap: a default in `SystemSettings` (100) with an `Agency` override, the house agency uncapped, checked at call time, counted in `AgentUsage.images`.
- **Tool files land in the run folder.** Tools that return files (images, large GSC/GA4 exports as CSV) return them as file outputs; the sidecar writes them into the run's `./in/` folder, so scripts can use them and large results don't pass through the model's context. Scripts themselves never reach the platform.
- **Large files.** Small files keep today's path (`AgentFile`, limits raised for PDFs). Videos and other large files stay in the run's storage on the sidecar for 7 days; the card lists them, and "Save to Drive" makes the platform fetch the file from the sidecar (authenticated) and upload it to the client's Drive. No new object store.
- **Parity check** is a written checklist plus a small script that runs the same prompt through the platform agent (on `agent:try`) and saves the output next to the Discord output the team pastes in.
- **Feature keys per action:** `drive_save` / `google_doc` / `wp_draft`: `tool:agents` (as Save to Drive and WordPress draft today); `gbp_post` / `gbp_review_reply` / `gbp_profile_update`: `tool:gbp`; `social_post`: `tool:content`; `seo_fix`: `tool:seo-fixes`; `task`: `tool:tasks`.
- **Ads reads** (Google Ads, Meta, LSA) stay out of this phase.

## 9. Decided by Jom (2026-12-10, both as proposed)

- **Keyword and SERP data for agents** (`keyword_data`, `serp_check`): the Discord SEO agent's main data source is DataForSEO through SEO Utils. The platform already has its own DataForSEO account (map grids). Use it for agents with a per-agency monthly spend cap, or leave keyword data out (the SEO results won't match Discord without it)? Proposed: yes, capped in dollars per agency per month (default $20, team can change per agency), house agency uncapped.
- **Social scheduling through HighLevel:** the Discord Content agent schedules social posts in HighLevel's Social Planner (its most-used outside system). The platform's `social_post` would publish through the platform's own social connections. Proposed: when the agency has HighLevel connected for that client, schedule in HighLevel's Social Planner (same result as Discord); otherwise use the platform's social connections.

## 10. Left to the plan

- Exact jail flags and limits, file size limits, which object storage holds large files.
- Tool payload shapes and page sizes.
- The card UI for actions (follows the existing deliverable and proposal cards).
- Order of action kinds (GBP post, social post and WordPress draft first).
