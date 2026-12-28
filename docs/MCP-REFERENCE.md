# MagnetOS — MCP Tools Reference

The **MCP server** exposes MagnetOS to AI clients (Claude.ai, Claude Desktop,
Claude Code) as callable tools. It's the same data as the REST API, but shaped
for an LLM to use directly in a conversation — the agent decides which tool to
call and with what arguments.

> Looking for plain HTTP endpoints instead? See [API-REFERENCE.md](./API-REFERENCE.md).

**Endpoint:** a single URL — `https://<your-app>/api/mcp` — serves all tools.
**43 tools** are available.

---

## Connecting

Auth is the same API key as the REST API (`AgentAccessKey`), sent as a bearer token.
Claude.ai's connector UI can't send custom headers, so a `?api_key=` query fallback is also accepted.

| Client | How to connect |
|--------|----------------|
| **Claude.ai** | Settings → Integrations → Add MCP Server → paste `https://<your-app>/api/mcp?api_key=mm_...` |
| **Claude Desktop** | Add to `claude_desktop_config.json` with an `Authorization: Bearer mm_...` header |
| **Claude Code** | `/mcp add --name mm-tracker --url https://<your-app>/api/mcp` (add the bearer header) |

```json
// claude_desktop_config.json
{
  "mcpServers": {
    "mm-tracker": {
      "url": "https://<your-app>/api/mcp",
      "headers": { "Authorization": "Bearer mm_your_api_key_here" }
    }
  }
}
```

**R** = read-only · **W** = writes/creates data.

---

## Projects & boards

| Tool | R/W | Description |
|------|-----|-------------|
| `search_projects` | R | Search projects by name → id, name, description, owner |
| `get_project` | R | Full project details incl. members, departments, and `ghlLocationId` |
| `list_subprojects` | R | List boards (subprojects) in a project |
| `create_subproject` | W | Create a board — default columns, or from a template |
| `apply_template` | W | Apply a template's columns/tasks to an existing board |
| `get_project_progress` | R | Project-wide completion stats (good for client reports) |
| `get_subproject_progress` | R | Per-board completion + completed-task list |

## Tasks & subtasks

| Tool | R/W | Description |
|------|-----|-------------|
| `list_tasks` | R | List tasks in a board (optional column filter) |
| `get_task` | R | Full task incl. subtasks, assignees, departments, attachments |
| `create_task` | W | Create a task in a board |
| `update_task` | W | Update any task field (title, priority, due date, column, assignees…) |
| `create_subtask` | W | Add a subtask to a task |
| `update_subtask` | W | Complete / rename / reassign a subtask |
| `list_completed_tasks` | R | All completed tasks (in "Done" columns) across a project |

## Files

| Tool | R/W | Description |
|------|-----|-------------|
| `list_task_attachments` | R | Files attached to a task |
| `list_chat_files` | R | Files shared in project chat |
| `list_drive_files` | R | Files in the linked Google Drive folder |
| `search_drive_files` | R | Search Drive files by name |

## Client details & onboarding

| Tool | R/W | Description |
|------|-----|-------------|
| `get_project_overview` | R | Client Details tab — website, contacts, keywords, competitors, credentials checklist |
| `assign_project_client` | W | Assign a client to a project by email (find-or-create CLIENT account + link) |
| `set_project_services` | W | Add purchased services (drives the onboarding wizard's steps) |
| `list_project_services` | R | List a project's purchased service codes |
| `get_project_forms` | R | **All onboarding form answers** — fields + values + per-step status, grouped by service |
| `set_project_form_answers` | W | **Import/write onboarding answers** from a flat `{ fieldKey: value }` map (read `get_project_forms` first to get the keys) |

## Templates

| Tool | R/W | Description |
|------|-----|-------------|
| `create_template` | W | Create a reusable project template (columns + tasks + subtasks) |
| `create_email_template` | W | Create a per-task email template (markdown + `{{variables}}`) |

## Analytics (reporting dashboard)

| Tool | R/W | Description |
|------|-----|-------------|
| `search_analytics_clients` | R | Find analytics clients by name → `magnetClientId` (needed by the two below) |
| `get_client_kpis` | R | Headline KPIs — paid spend, leads, calls, GA sessions, GSC clicks/impressions (+ deltas) |
| `get_client_platform_report` | R | Per-platform breakdown — FB Ads, Google Ads, LSA, GHL Forms/Calls, GSC, Bing, GA, LLM |

## WhatsApp

| Tool | R/W | Description |
|------|-----|-------------|
| `send_whatsapp_message` | W | Send a text to a client's linked WhatsApp group (by `clientId` or `projectId`) — rate-limited 3/min, 20/hr |
| `list_clients_with_whatsapp` | R | List clients whose project has a WhatsApp group (resolves name → id) |

## SEO — SERP & forum mentions

| Tool | R/W | Description |
|------|-----|-------------|
| `serp_search` | R | Run a Google SERP query → organic results (position, title, url, domain, snippet) |
| `list_forum_mentions` | R | Already-seen forum thread URLs for a client (dedup) + services/city hint |
| `log_forum_mention` | W | Persist one new forum recommendation-ask thread for a client |

## HighLevel CRM (`ghl_*`)

All take an explicit `locationId` (a connected sub-account) and are **read-only**.
Start with `ghl_list_locations` to discover valid location IDs.

| Tool | R/W | Description |
|------|-----|-------------|
| `ghl_list_locations` | R | Connected sub-accounts + the MagnetOS project/client each links to |
| `ghl_get_location` | R | One sub-account's details (name, address, timezone, contacts) |
| `ghl_search_contacts` | R | Search a sub-account's contacts by name/email/phone |
| `ghl_get_contact` | R | One contact's full record (tags, source, custom fields) |
| `ghl_get_pipelines` | R | Opportunity pipelines + their stages |
| `ghl_search_opportunities` | R | Search deals (filter by pipeline / status / text) |
| `ghl_list_conversations` | R | Message threads, newest first |
| `ghl_get_conversation_messages` | R | Messages in one thread (oldest → newest) |
| `ghl_list_calendar_events` | R | Calendar appointments within a date window |

---

## Example: import a pre-onboarded client's answers

The workflow you'd use for clients onboarded before the in-app forms existed:

1. `get_project` / `search_projects` → resolve the `projectId`
2. `get_project_forms` → see the exact **field keys** for that project's services
3. Map your source file's values onto those keys
4. `set_project_form_answers` → write them (merges into existing answers, marks steps complete,
   re-syncs the Overview tab). Unknown keys reject the whole batch so a typo can't slip through.

---

## Agent MCP (internal)

`/api/agent-mcp` is a separate MCP endpoint used only by the platform's own AI agent. It is not for external access keys: `Authorization: Bearer` takes a signed **run token** (agency, optional client, chat, agent, access level `AGENCY` or `TEAM`, expiry of 30 minutes at most; a token without a level is refused), not an API key. Rules: `.claude/rules/agency-agents.md`.

- **Auth and limits:** missing, expired or tampered token gives 401. An `AGENCY` run needs the agency to have `tool:agents`, checked on every request (403); a `TEAM` run (our team's own chat) doesn't. The run sees only work of its own level. 120 calls per 10 minutes per chat (429 with `Retry-After`). A token with a client reaches only that client; an agency-level token reaches any client of its agency. A client outside the agency gets "That client isn't available to this chat."
- **Reads (stored and live) or proposals.** Nothing changes live client data or sends anything. `keyword_data` and `serp_check` are paid reads under a monthly dollar limit per agency. Credentials are never returned.
- **Files:** CSV exports and Drive files come back as C1 `resource` blocks (`agent-file:///<name>`) after a one-line summary, and the sidecar saves them to `./in/`. Inline results are cut at 50,000 characters with a next-page marker.

| Tool | What it does |
|---|---|
| `list_clients` | The agency's active clients (id, name, website, service area, services) |
| `get_client` | Client facts, the Brain sections this agent uses, the playbook, a context text, what is missing |
| `get_client_analytics` | Stored KPIs and trends for 7d, 30d or month to date; unconnected sources read `not_connected`, never 0 |
| `get_rankings` | Stored map grid results and Search Console query positions (no live paid check) |
| `list_tasks` | The client's task board (needs `tool:tasks`) |
| `list_past_work` | Earlier agent deliverables and published blog posts |
| `gbp_read` | Live Business Profile: profile (category ids, services and the service types its categories allow, hours, edit flags), recent reviews and replies, recent posts, photo count. The result stays under 50,000 characters: reviews are cut first, then posts, then service types (200 at most), then services, attributes and the locations list, each with a marker (if it still can't fit, the call says so); ask for `include` without reviews and posts, or a smaller `reviewsLimit`/`postsLimit`, to see more (needs `tool:gbp`) |
| `gsc_query` | Live Search Console query over a date range, with dimensions and filters; 250 rows inline or a CSV export of up to 25,000 saved to ./in/ (a full export says where to continue with `startRow`); a rejected query returns Google's reason (needs `tool:analytics`) |
| `ga4_report` | Live GA4 report with any metrics, dimensions and one filter; 250 rows inline or a CSV export of up to 10,000 (needs `tool:analytics`) |
| `ads_report` | Live Google Ads report from a fixed list (`account_daily`, `campaigns`, `ad_groups`, `keywords`, `search_terms`, `ads`, `conversions_by_action`, `change_history` (last 30 days)); money converted from micros, in the account currency; 250 rows inline or a CSV export of up to 10,000; optional `customerId` (needs `tool:analytics`; grey Ads only once the client accepted the link) |
| `drive_list` | Lists a folder inside the client's Drive folder |
| `drive_read` | Reads one file from the client's Drive folder: Docs as text, Sheets as CSV or xlsx, text inline, other files saved to `./in/` |
| `keyword_data` | Search volume, CPC, competition and trend for up to 50 keywords, or up to 100 related ideas for a seed; `locationName` is `City,Region,Country` in volume mode (for example `Austin,Texas,United States`) and a country only in ideas mode (for example `United States`); an unrecognised one is refused with the matching hint; long lists and `exportCsv` are saved to ./in/ as CSV; paid, capped per agency |
| `serp_check` | Live Google organic or Maps results for one keyword at a location (`City,Region,Country`, for example `Austin,Texas,United States`) or point; paid, capped per agency |
| `propose_deliverable` | Saves a deliverable (blog post, page, ad copy, audit, plan, social, other) for staff to use |
| `propose_brain_update` | Suggests a replace or append to one Brain section for staff to accept (never credentials) |
| `propose_task` | Suggests a task for staff to accept (needs `tool:tasks`) |
| `propose_action` | Proposes one typed action (GBP post or review reply, Business Profile content update, social post, WordPress draft, SEO fix, Drive save, Google Doc) for staff to approve; saved as PENDING, nothing runs until approved; needs the kind's feature key; at most 25 per reply. A Business Profile update (`gbp_profile_update`) is checked against the live profile (category names to ids, services against the categories' service types, unchanged fields dropped), one open per client; products stay a manual step |
| `generate_image` | Makes one image from a prompt (aspect ratio and file name optional) and returns it as a file the runner saves to `./in/`; name it in `propose_action` or `propose_deliverable`. Counted per agency per UTC month against the image cap (default 100; the house agency has none; our team's own runs have none and count apart, in `teamImages`); at the cap it answers "Your agency has used this month's images." |

### `propose_action` kinds

`{ clientAccountId, kind, payload }`. Payloads are checked on the way in; a bad one returns the field and the rule. `imageFile` and `fileName` are files of the run (`out/`) or from `generate_image`. `scheduledFor` is an ISO date and time with a time zone, 5 minutes to 90 days ahead; leave it out to run on approval. Everything is a PENDING proposal until staff approve it; staff can edit the payload first.

| Kind (feature key) | Payload | On approval |
|---|---|---|
| `gbp_post` (`tool:gbp`) | `body` (1500), `locationId?` (digits, from `gbp_read`; required when the client has more than one profile, stored with its `locationTitle`), `ctaType?` (BOOK, ORDER, SHOP, LEARN_MORE, SIGN_UP, CALL; a link for all but CALL), `ctaUrl?`, `imageFile?`, `scheduledFor?` | Business Profile post, now or scheduled |
| `gbp_review_reply` (`tool:gbp`) | `reviewId` (a synced review), `text` (4096) | Reply on the review |
| `social_post` (`tool:content`) | `text` (2200), `channels[]` (facebook, instagram, gbp, linkedin, x, pinterest), `link?`, `imageFile?` (needed for instagram), `scheduledFor?`; X is 280 characters | Posts through HighLevel Social Planner when the client has HighLevel connected, else the client's own channels |
| `wp_draft` (`tool:agents`) | `type` post or page, `title`, `markdown` | New WordPress draft, never published |
| `wp_update_draft` (`tool:agents`) | `wordpressPostId`, `type`, `title?`, `markdown?` (at least one) | Updates a draft that is still a draft |
| `seo_fix` (`tool:seo-fixes`) | `type` TITLE_META (`pageUrl`, `title`, `metaDescription`, `altTitle`, `altMetaDescription`, `why`, `query?`) or SCHEMA (`pageUrl`, `jsonLd`, `notes`, `missingFacts[]`); the page must be on the client's site | Adds an OPEN fix to the SEO Fixes queue; nothing is applied to the site |
| `drive_save` (`tool:agents`) | `fileName`, `folder?` | Saves a run file to the client's Drive folder |
| `google_doc` (`tool:agents`) | `title`, `markdown`, `folder?` | Creates a Google Doc in the client's Drive folder |
| `gbp_profile_update` (`tool:gbp`) | `reason`, `locationId?` (needed with more than one profile), and at least one of `description` (750; no links or phone numbers), `categories { primary, additional[] }` (Google category ids from `gbp_read`, or exact names), `regularHours { periods[{ day, open, close, closeDay? }] }`, `specialHours[{ date, closed, open?, close?, endDate? }]` (today to a year ahead; needs regular hours), `services[]` (the full list: structured `{ serviceTypeId, description?, price? }` or freeform `{ categoryId, name, description?, price? }`); `manualSteps[]` | Staff tick each field; categories need a confirmation; each field is sent to Google and reported as applied, waiting for Google's review, or changed by Google |

`gbp_profile_update` is checked against the live profile when proposed (names turned into ids, services against the profile's categories' service types, fields that already match dropped, "Nothing would change" if none are left) and only one can be open per client. The result lists the fields that would change. Products can't be changed through Google's API: put them in `manualSteps` and tell staff in the answer to add them in Business Profile by hand.

Local testing: `npm run agent:token -- --agency <id> [--client <id>] [--access agency|team]` prints a token and a `--mcp-config` snippet (team only).

## Team agent MCP (internal)

`POST /api/team-mcp` is a separate MCP endpoint used only by our own team's agents (Claude Code sessions on the agent server). It is never offered to agencies and is separate from `/api/mcp` (access keys) and `/api/agent-mcp` (run tokens). Rules: `.claude/rules/team-agent-mcp.md`. Stateless, JSON responses; `GET` answers 405.

- **Auth:** `Authorization: Bearer tmk_...` only (no query string; a `/api/mcp` key does not work). A team ADMIN creates a key on `/admin/agencies` (card "Team agent keys"); it is shown once, and the dialog closes only with Done. A key reaches every agency, or only the agencies chosen when it was made. Revoking stops it on the next call, and its upload links that haven't started yet stop working (401 `This upload link isn't valid.`); an upload already running finishes. Revoking again keeps the first revoked date.
- **Statuses:** 401 `Unauthorized` (missing, malformed, unknown or revoked key); 429 `Too many requests` with `Retry-After` (300 calls per minute per key); 400 `Batch requests aren't supported.` (send one JSON-RPC call per request); 405 on `GET`; 500 `Internal error`.
- **Scope:** every tool except `list_agencies`, `find_client` and `create_agency` takes `agencyId` (from `list_agencies` or `find_client`). An agency the key doesn't cover, or that doesn't exist: `That agency isn't available to this key.` A client that doesn't exist, or belongs to another agency: `That client isn't available.` (same text for both).
- **Limits:** 300 calls a minute per key (HTTP 429 above) and 60 calls a minute per agency across all keys (the tool answers `This agency has reached its limit of 60 calls a minute. Try again in <n> seconds.`; a call that names no agency, and `list_agencies`, `find_client` and `create_agency`, aren't counted against an agency).
- **Who is recorded:** Brain edits and playbook edits are stamped `Platform team` and don't need the key's maker. Client details (`update_client_details`), new clients (`create_client`, `create_clients`) and `create_agency` record no author; the call log shows which key made them. Tasks (create, update, move, comment), approvals (`approve_intake_submission`), access links and sign-in links are recorded under the admin who made the key (a task's creator and a comment's author show that name, and the agency sees it). If that admin is no longer an active admin or manager, those tools answer `The person who made this key can no longer act on the platform. Make a new key.`
- **The agency sees:** the Brain (history), the playbook, tasks and their comments, and files in the client's Drive folder. Write nothing internal in them. A task on a board that is shown on the client's report can appear there: results say `onReport`.
- **Nothing is sent:** no tool emails, messages, publishes or deletes. The links the tools return (`get_client_access_link`, `create_agency_sign_in_link`, `get_start_form_link`) are for the agent to hand to a person; the platform does not send them.
- **Tool errors** come back as a tool result with `isError`. An unexpected failure is `Something went wrong. Try again.` Validation errors name the fields (`Invalid fields: ...`, `Unknown fields: ...`), never the values.
- **Log:** one row per call that reaches the tool (key, tool, agency and client ids, ok, milliseconds, short error), never arguments or results; kept 180 days. A call the MCP SDK's own argument check rejects (a missing or wrongly typed argument) never reaches the tool and isn't logged. An error built from the arguments is logged as a fixed category, not its text: `unknown_fields`, `duplicate_client`, `brain_refused`, `playbook_refused`, `unknown_board`, `unknown_column`, `results_refused` (every error from the results tools: the caller still gets the full text).

| Tool | Arguments | Returns and limits |
|---|---|---|
| `list_agencies` | none | The key's agencies: `id`, `name`, `clients` (active count) |
| `find_client` | `query` (2 to 200 characters) | `{ clients, more }`: up to 20 clients across every agency the key covers, active first (archived ones can appear: check `status`): `clientId`, `name`, `website`, `status`, `agencyId`, `agencyName`; `more: true` when the list was cut. Matches every word (the first 8) in the name, website or contact name. Straight and curly apostrophes are alike, `joes` finds `Joe's`, and a trailing LLC, Inc, Ltd, Co, Corp or Company is ignored. The same name in two agencies comes back twice |
| `list_clients` | `agencyId`, `query?` (200), `status?` ACTIVE (default), ARCHIVED or ALL | Up to 200 clients: `id`, `name`, `website`, `serviceArea`, `status` |
| `get_client` | `agencyId`, `clientId` | `facts` (id, name, website, contactName, contactEmail, phone, address, serviceArea, status), `brain` (all sections; never `credentials`, `legacy` or `imported`, the old free-form text), `driveFolder` `ready` or `not_set_up` |
| `list_intake_submissions` | `agencyId`, `status?` PENDING, APPROVED or REJECTED | Submissions without answers (`id`, `status`, `businessName`, contact, `createdAt`, `clientAccountId`, `rejectReason`). With no status: every pending one plus the latest reviewed |
| `get_intake_submission` | `agencyId`, `id` | One submission with its answers; `Not found.` otherwise |
| `get_client_analytics` | `agencyId`, `clientId`, `window?` 7d, 30d (default) or mtd, or `startDate` and `endDate` (YYYY-MM-DD, both or neither; up to 400 days; not in the future) | Leads, spend, Search Console clicks, sessions and Business Profile actions with the change from the period before. A figure that is `not_connected` (source not linked), `not_available` (not fetched yet, such as calls; retrying doesn't help) or `no_recent_data` (linked, nothing came in lately) has no number; a whole result `{ state: "unavailable", reason }` means analytics isn't connected, or couldn't be read just now (try again later). Never zero. A metric missing from `trends.series` isn't linked |
| `get_rankings` | `agencyId`, `clientId` | Stored map-grid results (or `not_enabled`) and Search Console top queries with position. Never a live paid rank check |
| `gsc_query` | `agencyId`, `clientId`, `startDate`, `endDate`, `siteUrl?`, `dimensions?`, `filters?`, `searchType?`, `dataState?`, `rowLimit?` (250), `startRow?` | Live Search Console rows (250 at most per call; page with `startRow`) |
| `ga4_report` | `agencyId`, `clientId`, `startDate`, `endDate`, `metrics` (1 to 10), `dimensions?`, `filter?`, `orderBy?`, `limit?` (250), `offset?`, `propertyId?` | Live Google Analytics 4 rows (250 at most per call) |
| `gbp_read` | `agencyId`, `clientId`, `locationId?`, `include?` profile, reviews, posts, photos, `reviewsLimit?` (50), `postsLimit?` (20) | The live Business Profile: profile, recent reviews and replies, recent posts, photo count |
| `ads_report` | `agencyId`, `clientId`, `report`, `startDate`, `endDate`, `customerId?`, `limit?` (250) | Live Google Ads rows in the account's currency (largest spend first) |
| `list_past_work` | `agencyId`, `clientId` | Earlier deliverable titles and published blog posts |
| `list_tasks` | `agencyId`, `clientId?`, `due?` overdue, week or none, `includeDone?` (adds tasks finished in the last 30 days) | Open tasks, soonest due first, 100 at most, with `total`: `id`, `title`, `client`, `clientId`, `board`, `column`, `dueDate`, `priority`, `isDone`, `onReport` (false when the task or its board is hidden from the client's report). `Tasks are off for this agency.` when the agency has tasks switched off |
| `create_task` | `agencyId`, `clientId`, `title` (200), `description?` (5,000), `dueDate?` (YYYY-MM-DD), `priority?` LOW, MEDIUM, HIGH or URGENT, `column?`, `board?` | `{ id, board, column, onReport }`. Goes on the client's first board that isn't a system board, first column, unless named; the client's task project is made on first use. A wrong board or column name is refused and the error lists the names. If the details couldn't be saved the task still exists and a `note` says so. Titles can show on the client's report. Nothing is emailed |
| `create_tasks` | `agencyId`, `clientIds` (1 to 50), `tasks` (1 to 50, each `title` (200), `description?` (5,000), `dueDate?` (YYYY-MM-DD), `priority?`), `column?`, `board?` | The same list for several clients in one call; at most 1,000 tasks (clients times tasks), else `That is more than 1,000 tasks in one call. Send fewer clients at a time.` The whole list is checked first (a bad date or an empty title, named by row, refuses the call and nothing is written). Returns `{ created, skipped, clientsDone, clientsNotDone, clients }`, one row per client: `done` (with `created`, `skipped`, `board`, `column`, `onReport`), `unavailable` (not this agency's client), `no_board` / `no_column` (with the names it has), or `failed` (send the list again). A task whose title (any case) and due date match an open task of that client, or an earlier row of the list, is skipped, so a repeat adds nothing twice. Counts as one call against the agency's limit. No email |
| `update_task` | `agencyId`, `taskId`, `title?`, `description?` (null clears), `dueDate?` (null clears), `priority?` | `{ id }` |
| `move_task` | `agencyId`, `taskId`, `column` (name, any case) | `{ id, column }`. Moves to the end of that column on the same board; a Done column completes the task |
| `comment_on_task` | `agencyId`, `taskId`, `text` (5,000) | `{ id }`. The comment shows under the admin's name who made the key; the agency can read it. Nobody is emailed |
| `update_client_brain` | `agencyId`, `clientId`, `section` (key or label, 80), `mode` replace or append, `content` (1 to 8,000 characters), `expectedUpdatedAt?` | `{ changed, updatedAt }`. Same limits and refusals as the Brain API (credentials and legacy refused; a newer edit than `expectedUpdatedAt` is refused: `The AI context changed since you read it (now updatedAt=...). Call get_client again and re-apply your edit.`). The Brain history shows "Platform team" |
| `update_client_details` | `agencyId`, `clientId`, `fields` (any of businessName, website, contactName, contactEmail, phone, address, serviceArea) | `{ id, name }`. `status` can't be changed; other keys: `Unknown fields: ...` |
| `create_client` | `agencyId`, `fields` (businessName required, plus the contact fields above), `force?` | `{ id, name }`. Sends nothing and makes no project. A likely duplicate stops it: `This looks like <name> (<id>). Pass force: true to create it anyway.` |
| `create_clients` | `agencyId`, `clients` (1 to 50 objects, the same fields as `create_client`) | `{ created, skipped, rows }`, one row per client in order: `row`, `name`, `status` created, duplicate, invalid or failed, `clientId` (created or duplicate), `reason` (names fields, never values). One at a time, so a repeat inside the list is a duplicate. Never forced. Nothing is emailed |
| `approve_intake_submission` | `agencyId`, `id`, `force?` | `{ clientId }`. Same as approving in the agency's portal, as the admin who made the key (`Platform team`); queues the client's Drive folder and vault collection only. A likely duplicate stops it unless `force: true`; `That submission was already reviewed.` |
| `get_client_access_link` | `agencyId`, `clientId` | `{ url, done, offered, items }` (items: `title`, `state`). Returns the client's open link, and makes one only if there is none. The link is in this result only; the agent passes it on. An archived client is refused (`That client is archived, so its access link wouldn't work.`) and no link is made |
| `get_onboarding_status` | `agencyId` | `agency` (setup checklist: `label`, `ok`, `detail`) and `clients` (`total`, `complete`, `incomplete`: up to 100 clients with what each still misses). The `detail` text is for the team: don't repeat it to the agency as written |
| `get_agency` | `agencyId` | Names, report and reply-to email, switched-on features, `hasStartFormLink` (never the link), the playbook sections, and `playbookUpdatedAt` (the playbook's own `updatedAt`, or `none` when it has no stamp) |
| `update_agency_info` | `agencyId`, `section` about, voice, rules, deliverableFormat or neverDo, `mode` replace or append, `content` (1 to 4,000 characters), `expectedUpdatedAt?` (`playbookUpdatedAt` from `get_agency`) | `{ section, mode, length, updatedAt }`. The agency can read the playbook. Replacing a section that already has text needs `expectedUpdatedAt`: without it `Read the agency with get_agency first and pass its playbook's updatedAt as expectedUpdatedAt.` and nothing is written. Append, and replacing an empty section, work without it. A playbook changed since it was read (checked in the same guarded write): `Someone else just changed this. Read it again with get_agency and retry.` Too long: refused with the length |
| `create_agency` | `name` (120), `brandName?`, `reportEmail?` | `{ id, name, next }`. Only for a key that covers every agency; otherwise `This key can't create agencies.` Sets no reply-to address, emails nobody, invites nobody. `next` lists the steps only a person can do |
| `create_agency_sign_in_link` | `agencyId` | `{ url, expiresAt, note }`. A one-time link (7 days) for the agency to connect its own Google login; a new link cancels the earlier one. `Google sign-in isn't set up in this environment` when it can't be made |
| `get_start_form_link` | `agencyId`, `replace?` | `{ url }`: the agency's link, made if it has none. `replace: true` makes a new one and the old link stops working. A link made before 2026-12-17 can't be shown: without `replace: true` the call says so and nothing changes |
| `request_file_upload` | `agencyId`, `clientId`, `fileName`, `mimeType`, `sizeBytes`, `kind` recording, document, image or other | `{ fileId, uploadUrl, method: "PUT", expiresAt, how, note }`. Audio and video are always stored as recordings (transcribed), whatever `kind` says. See the upload flow below |
| `save_client_note` | `agencyId`, `clientId`, `title` (1 to 200), `text` (1 to 200,000) | `{ fileId }`. Saves `<title>.txt` in the client's `Uploads/Notes` Drive folder; the same title replaces that note, never an uploaded file |
| `list_client_files` | `agencyId`, `clientId` | Up to 100 stored files, newest first: `id`, `name`, `kind`, `mimeType`, `sizeBytes`, `createdAt`, `transcript` none, queued, done or failed |
| `read_client_file` | `agencyId`, `clientId`, `fileId`, `offset?` | A recording: `{ state: "transcribing" }`, `{ state: "not_started" }`, `{ state: "failed", reason }`, or the transcript `{ name, state: "done", offset, text, nextOffset, totalChars }`. A text file: its text in the same page shape. Anything else: name, type, size and Drive link. A page is 50,000 characters; pass `nextOffset` as `offset` |
| `retry_transcript` | `agencyId`, `clientId`, `fileId` | `{ state: "queued" }`. Only for a recording whose transcript failed, never started, waited in the queue for over an hour, or has been transcribing for over 6 hours |

The results tools (`get_client_analytics` through `list_past_work`) are the same readers the agency's own agents use, with no CSV export. They read only; the Google tools use the client's agency's own login and refuse in plain words when it needs reconnecting.

Refusal texts of the file tools:

- `Not found.` (no such file for that client)
- `fileName must be 1 to 100 characters of letters, digits, dot, dash or underscore, with no leading dot and no "..".`
- `That file type can't be uploaded. Allowed: audio, video, PDF, Word, Excel, PowerPoint, plain text, CSV, Markdown, PNG, JPEG, WebP, GIF.`
- `sizeBytes must be between 1 and 524288000 (500 MB).`
- `A recording must be an audio or video file.`
- `File uploads aren't set up on this server.` (no signing secret)
- `File uploads are off on this server right now.` (safe mode without `AGENTS=on`, or no Drive login can serve it)
- `This client's Drive folder isn't set up yet.`
- `This agency's Drive login needs reconnecting.` (the agency's own login is broken; it never falls back to the shared account)
- `Give the note a title with letters or numbers.`
- `That file couldn't be read right now.` (Drive read failed)
- `Only a recording whose transcript failed, never started, has waited in the queue for over an hour, or has been transcribing for over 6 hours can be retried.`
- `Transcription couldn't be queued. Try again.` (Redis down)

**Upload flow.**

1. Call `request_file_upload` with the exact size in bytes. The link is valid to start within 15 minutes and works once. The upload must finish within 5 minutes of starting: the host closes a request whose body isn't in by then (a 500 MB file needs about 14 Mbps; the result's `note` says so).
2. Send the file with the command it returns, for example:

```bash
curl -T ./call.mp3 -H 'Content-Type: audio/mpeg' '<uploadUrl>'
```

3. `200 {"ok":true,"fileId":"..."}` means stored. The route needs no `Authorization` header: the link is the credential. Other answers: 401 `This upload link isn't valid.`; 413 `The file is larger than the size given when the link was made.` (checked before the link is used); 409 `This upload link was already used.`; 503 with one of the Drive texts above; 500 `The upload didn't finish. Ask for a new link.` 401 also when the key that made the link has been revoked. A body that is longer or shorter than the declared size fails, and nothing is kept; so does an upload whose client was deleted or moved meanwhile (500). The server aborts an upload still running after 10 minutes (body plus Drive finishing), but the host's 5-minute body limit comes first.
4. A recording is then transcribed (audio and video, split in 20-minute pieces, up to 4 hours; the transcript is saved as `<name>.<fileId>.transcript.txt` beside it: longer fails with `This recording is too long to transcribe.`; any other failure reads `The recording couldn't be transcribed.`). Poll `read_client_file` until `state` is `done`, then write what you learned with `update_client_brain`. The platform does not summarise.

Uploads, notes and transcripts are Drive writes: outside live mode they work only when the server runs with `AGENTS=on` (and Redis for transcripts). Reads, Brain writes and detail writes work in plain safe mode. `create_client` works too: it queues the new client's Drive folder and vault collection like any new client, and those obey safe mode on their own.

---

## Keeping this in sync

**Team agent tools (`/api/team-mcp`):** Settings → API Docs is built from the tools themselves (`src/lib/team-mcp/describe.ts`), so it needs no edit. Update the table above; tests fail when a tool or an argument is missing from it.

**Older `/api/mcp` tools:** when you add or remove one, update **three** places so they never drift (a test checks the docs page):
`src/app/api/mcp/route.ts` (or `src/lib/crm/mcp-tools.ts` for `ghl_*`), the count + grid in
`src/components/admin/api-docs-content.tsx`, and this file.
