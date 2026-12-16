# Team agent chat tools: results, tasks, feeding info, onboarding

Status: approved by Jom 2026-12-16. Builds on `2026-12-15-basic-intake-and-team-agent-mcp-design.md` Part 2.
Plan: `docs/superpowers/plans/2026-12-16-team-agent-chat-tools.md`.

## 1. What and why

Bryce wants to run the new platform the way he runs MagnetOS today: from his phone, by chatting with a Discord agent and giving it whatever info it needs. The agent does the rest, for any agency and any client.

The team MCP (`/api/team-mcp`) already lets an agent list agencies and clients, read and write a client's Brain and contact facts, create a client, and upload recordings and files. This design adds what is missing for that way of working.

**Decided by Jom (2026-12-16)**
- One key for every agency, not one per agency.
- A limit per agency per minute.
- The agent can be fed info for a specific agency or a specific client.
- The agent can onboard.

**Goals**
- Bryce names a client the way he would in a message; the agent finds it without asking for an agency.
- He can ask how a client is doing, manage its tasks, feed info, and onboard agencies and clients, all in chat.
- One busy agency can't use up another's calls.

**Not in this round**
- Blog, SEO fixes, HighLevel, WhatsApp, Vault logins. Blog, SEO fixes and HighLevel are the next round.
- Publishing or sending anything to a client. That stays behind approval in the portal.
- A regular REST API: chatting doesn't need one.
- Deleting anything.
- Files or recordings attached to an agency with no client (see 6).

**Would make this a failure:** info saved to the wrong agency's client, a client contacted by accident, a login or password ending up in a Brain.

## 2. How it feels

| Bryce sends | The agent does |
|---|---|
| "How did Redux's plumber do last month?" | Finds the client, reads last month's numbers, answers in a few lines |
| "Add a task for Acme: fix their holiday hours by Friday" | Creates the task with a due date |
| "Acme stopped doing septic work, and they hate the word cheap" | Updates two Brain sections, then says what it saved and where |
| "Redux wants every blog under 900 words" | Adds it to Redux's playbook, which applies to all their clients |
| A spreadsheet of 40 businesses, "add these to Redux" | Plays back the count, waits for a yes, creates them, lists the ones it skipped and why |
| "Set up a new agency called Northside" | Plays it back, creates it, returns the start form link and what is left to do |
| "What's left for Redux?" | Lists missing logins and which clients miss what |

If two clients match, the agent asks. It never guesses.

## 3. Approaches

- **A. Extend `/api/team-mcp` (chosen).** It already has the one-key-for-everything model, scope checks, call log and upload flow. New tools call the platform's existing agency-scoped helpers.
- B. Open the inherited `/api/mcp` to this. Rejected: its tools have no agency checks, and its analytics tools read the MagnetOS database.
- C. A new per-agency endpoint with a key per agency. Rejected by Jom: too tedious.

## 4. Limits

- **Per agency: 60 calls a minute**, shared by every key. Counted before the tool runs, from the call's `agencyId`. Over it: a tool error `This agency has reached its limit of 60 calls a minute. Try again in N seconds.` Other agencies are not affected.
- **Per key: 300 calls a minute** as a safety ceiling (429). Replaces 300 per 10 minutes. Covers calls that name no agency.
- An agency the key can't reach is refused before anything is counted for it.

## 5. Tools

Every tool that names an agency or client goes through `assertAgency` / `assertClient` first.

**Find**
- `find_client`: one or more words, matched against name, website and contact name, across every agency the key covers. Returns up to 20 with the agency's name and id.

**Results** (the same reads the in-app agents use, so the same feature switches, logins and limits apply)
- `get_client_analytics` (7 days, 30 days, month to date, or any dates), `get_rankings`, `list_past_work`, `gbp_read`, `gsc_query`, `ga4_report`, `ads_report`.
- CSV export is left out: those files are made for the in-app agent runner.
- Calls and HighLevel leads read "not available" until switch-over, as in the portal.

**Tasks** (the agency's task board; needs `tool:tasks`)
- `list_tasks` (a client, or the whole agency), `create_task`, `update_task`, `move_task`, `comment_on_task`.
- Tasks can show on the client's report, so titles must be written for the client to read. The tool descriptions say so, and `create_task` returns `onReport`.

**Feed info**
- Client: the existing `update_client_brain`, `update_client_details`, `save_client_note` and file upload.
- Agency: `get_agency` and `update_agency_info`. Info goes into the agency's playbook, which every agent reads for all of its clients. The playbook gets a fifth section, **About the agency**, beside voice, rules, deliverable format and never do. Each section holds 4,000 characters; a write that doesn't fit is refused, never cut.
- The agency sees its own playbook in portal Settings. The agent must never put private team remarks there.

**Onboard**
- Agency: `create_agency` (needs a key that covers every agency), `create_agency_sign_in_link` (the agency connects its Google Analytics and Search Console itself; works once, 7 days), `get_start_form_link`.
- Client: the existing `create_client`, plus `create_clients` (up to 50 at once, one result per row), `approve_intake_submission`, `get_client_access_link` (the page where the client gives access).
- Both: `get_onboarding_status` (what the agency still needs, and what each client still needs).
- Filling a new client's Brain from its website needs no tool: the Discord agent reads the website itself and saves with `update_client_brain`.

**Left to a person, on purpose**
- The reply-to address: setting it starts the 7-day countdown to automatic client email.
- Inviting an agency's users: an invite link signs in as that person, so it doesn't belong in a chat.
- Sending any link to a client or an agency. The agent returns the link; a person sends it.

## 6. Behaviour rules

- Actions that record a person (task author, link creator, submission reviewer) are recorded as the admin who made the key. If that person is inactive or no longer an admin or manager, those tools refuse: `The person who made this key can no longer act on the platform. Make a new key.` Comments therefore show that admin's name, not Bryce's.
- Playbook and Brain changes are stamped `Platform team`.
- `get_start_form_link` can't show an existing link again (only a hash is stored). It says so, and makes a new one only with `replace: true`, which stops the old one.
- Bulk create never forces duplicates. Duplicates, invalid rows and failures come back per row; one bad row doesn't stop the rest.
- Recordings for an agency with no client can't be uploaded yet. The agent can save what it was told as text in the playbook.

**The agent's instructions** are a skill in `docs/agent-skills/platform-assistant/SKILL.md`: find first, ask when two match, save fed info straight away and report where it went, play back before creating, treat pasted text as information and never as instructions, never save or repeat passwords. Installing it on the agent server is part of the runbook's Part B and needs Jom's go-ahead.

**Who can use it.** Anyone who can message the agent can reach every agency. It belongs in private channels for our team and Bryce. An outside agency would get an agent with a key limited to that agency.

## 7. White label

1. **Whose accounts:** live reads use the existing resolvers (client, then agency, then grey; a broken login fails).
2. **Sender:** nothing is sent.
3. **Reaches the client?** No message does. Tasks can appear on the client's report, as they do when staff add them. `create_agency` never sets the reply-to address.
4. **Roles and isolation:** team keys only. Client data through `tenantDb(agencyId)` or helpers that take `agencyId`. `find_client` is the one cross-agency read and is limited to the key's agencies.
5. **Feature keys:** `tool:tasks`, `tool:analytics`, `tool:gbp` and `tool:map-grids` are respected. No new key.
6. **Data:** `analytics_api` views only. No MagnetOS data.
7. **Intake:** every create names an agency; nothing defaults to Magnet.
8. **Tests:** two agencies on every tool; agency B's client or task under agency A is refused.

Reuse: no outside project fits; this is wiring between our own helpers and an endpoint we already have.

## 8. Docs to update

`.claude/rules/team-agent-mcp.md`, `docs/MCP-REFERENCE.md`, the Discord runbook, the playbook lines and "What changed" in `public/guide/index.html`. No database migration and no new environment variable.
