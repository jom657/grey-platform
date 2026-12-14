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

`/api/agent-mcp` is a separate MCP endpoint used only by the platform's own AI agents (Sonic, SEO, Content, Ads). It is not for external access keys: `Authorization: Bearer` takes a signed **run token** (agency, optional client, chat, agent, expiry of 30 minutes at most), not an API key. Rules: `.claude/rules/agency-agents.md`.

- **Auth and limits:** missing, expired or tampered token gives 401. The agency must have `tool:agents` and `agent:<key>`, checked on every request (403). 120 calls per 10 minutes per chat (429 with `Retry-After`). A token with a client reaches only that client; an agency-level token reaches any client of its agency. A client outside the agency gets "That client isn't available to this chat."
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
| `generate_image` | Makes one image from a prompt (aspect ratio and file name optional) and returns it as a file the runner saves to `./in/`; name it in `propose_action` or `propose_deliverable`. Counted per agency per UTC month against the image cap (default 100; the house agency has none); at the cap it answers "Your agency has used this month's images." |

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

Local testing: `npm run agent:token -- --agency <id> [--client <id>] --agent <sonic|seo|content|ads>` prints a token and a `--mcp-config` snippet (team only).

---

## Keeping this in sync

When you add or remove an MCP tool, update **three** places so they never drift:
`src/app/api/mcp/route.ts` (or `src/lib/crm/mcp-tools.ts` for `ghl_*`), the count + grid in
`src/components/admin/api-docs-content.tsx`, and this file.
