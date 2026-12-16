# Team agent MCP: Discord agent hand-over

**Nothing in this runbook has been done.** No key exists, nothing has been changed on the agent server, and no Discord agent has been given the platform tools. Every step below waits for Jom's approval. Part A is a check Jom runs himself before anything touches the agent server.

Design: `docs/superpowers/specs/2026-12-15-basic-intake-and-team-agent-mcp-design.md` (Part 2, section 5.8). Code and rules: `.claude/rules/team-agent-mcp.md`. Tool list and refusal texts: `docs/MCP-REFERENCE.md`, "Team agent MCP (internal)".

Anything in `<angle brackets>` is a value you fill in. Never paste a real key into a file, a chat or a commit.

## Now vs after

| | Now | After this change |
|---|---|---|
| How the Discord agents know a client | `discord-bridge` answers from local `~/clients` folders | The same. Nothing existing changes |
| Platform access | None | One named agent also has the platform tools (find clients, results, tasks, Brain, agency info, onboarding, files, transcripts) and the `platform-assistant` skill |
| What it can reach | Nothing in the platform | The agencies its key covers (one canary agency while testing); each tool checks the agency first |
| Where the key lives | n/a | In that agent's project-scope MCP entry on the agent server, as an `Authorization: Bearer` header |
| `~/clients` | Read by `discord-bridge` | Untouched. Nothing is copied from it into the platform |
| Other agents | Unchanged | Unchanged (opt-in per agent) |
| To undo | n/a | Revoke the key and remove the one entry (Part C) |

## Part A: check it on your own machine first (Jom)

A key can only be handled by Jom, so this was not run for you. It uses the local dev server and one canary agency in `platform_dev`; it never touches the agent server.

Before you start, `.env` must point at a `platform_*` database (locally `platform_dev` / `platform_shadow`) with `OUTBOUND_MODE=off` (see CLAUDE.md "Commands"). Also set `AUTH_SECRET` (the upload link needs it).

What needs what:

| Needs | Steps it covers |
|---|---|
| Plain safe mode (`OUTBOUND_MODE=off`, nothing else) | Everything except the file steps below: finding, results, tasks, Brain, details, agency info, onboarding, the cross-agency refusal |
| `AGENTS=on`, Redis running, and the client's Drive folder set up (the client's agency has a Drive login, or the grey account is connected) | `request_file_upload` + upload, `save_client_note`, `list_client_files`, a transcript from `read_client_file`. ffmpeg and a transcription provider must be available for the transcript |

Without `AGENTS=on`, `request_file_upload` and `save_client_note` answer "File uploads are off on this server right now." That is correct safe-mode behaviour, not a fault.

1. Start the dev server (`npm run dev`) and sign in as an admin.
2. Open `/admin/agencies`, card **Team agent keys**, click **New key**. Name it (for example `local check`), tick **one canary agency only**, create it and copy the key. It is shown once.
3. Add the server to a Claude Code session (use a throwaway session, not the agent server):

   ```
   claude mcp add --transport http team-agents-local http://localhost:3000/api/team-mcp --header "Authorization: Bearer <key>"
   ```

4. In that session, run these in order and compare with the expected result:

   | Step | Expected |
   |---|---|
   | `list_agencies` | Only the canary agency, with its id and active client count |
   | `list_clients` for the canary agency | Its clients (id, name, website, service area, status) |
   | `get_client` for one client | Facts, the Brain (no credentials), `driveFolder` `ready` or `not_set_up` |
   | `update_client_brain` on that client (a harmless section, then `append`) | `{ changed, updatedAt }`. In the portal, the client's Brain history shows the entry by "Platform team" |
   | `update_client_details` (change a phone number, then put it back) | `{ id, name }` |
   | `request_file_upload` for a small `.mp3` or `.txt` file with its exact byte size | `uploadUrl` and a `curl -T` command. With `AGENTS=on` and a Drive folder; otherwise the refusal text |
   | Run the `curl -T` command | `{"ok":true,"fileId":"..."}`. Running it a second time gives 409 "This upload link was already used." |
   | `list_client_files` | The file, with a transcript state for a recording |
   | `read_client_file` on a recording | `transcribing`, then the transcript with `state: "done"` once the worker has finished. Check the transcript text looks right |
   | `save_client_note` twice with the same title | One note in `Uploads/Notes`, replaced the second time |
   | The portal client page, Setup tab, **Files** card | The uploaded file, and the Transcript link for a recording |
   | `get_client` with a **second agency's client id** under the canary agency's `agencyId` | "That client isn't available." |
   | `get_client` with the second agency's own `agencyId` | "That agency isn't available to this key." (the key is limited to the canary agency) |
   | `find_client` with part of a canary client's name | That client with its agency name and ids. A name that exists only in another agency finds nothing |
   | `get_client_analytics` for a client (try `window` 30d, then `startDate` / `endDate` for last month) | Numbers, or `not_connected` / `not_available` for a source that isn't linked (a fine answer: never zero) |
   | `get_rankings`, `gsc_query`, `ga4_report`, `gbp_read`, `ads_report`, `list_past_work` for a client | Data, or a plain "not connected" style refusal. Nothing mentions CSV |
   | `create_task` for a client (give a title, a due date and a priority) | `{ id, board, column, onReport }`. The task shows on the client's board in the portal (Projects). Creator and later comments show the name of the admin who made the key |
   | `list_tasks` for that client | The task, with `onReport`. On a board whose "show on report" is off, `onReport` is `false` |
   | `update_task` (new title), `move_task` (to Done), `comment_on_task` | `{ id }`, `{ id, column }`, `{ id }`. The task moves and completes; the comment appears in the portal under that admin's name. No email arrives |
   | `get_agency` for the canary agency | Names, features, `hasStartFormLink`, and the playbook (never a link) |
   | `update_agency_info` (`append` a short harmless line to `about`, then `replace` it back) | `{ section, mode, length, updatedAt }`. The line shows in the agency's playbook; check the playbook is back as it was |
   | `create_clients` with three rows, one of them the same business twice | `created: 2, skipped: 1`; the repeat is `duplicate`. Nothing is emailed. Remove the test clients afterwards in the platform |
   | `get_client_access_link` for one of them | A link, and `done` / `offered` counts. Asking again returns the same link |
   | `get_onboarding_status` for the canary agency | The setup checklist and the clients still missing a connection |
   | `get_start_form_link` for an agency that already has a link | Refused with "already has a start form link". Don't pass `replace` unless you mean to cancel the old link |
   | `create_agency_sign_in_link` | A link that works once for 7 days. Skip this step if you don't want to cancel an earlier link |
   | `create_agency` | Refused, "This key can't create agencies." (your key covers one agency). It works only with a key that covers every agency; try it on `platform_dev` only |

5. Check the limits: run `list_clients` more than 60 times in a minute on the canary agency (a short loop is fine); the call after the 60th answers "This agency has reached its limit of 60 calls a minute. Try again in N seconds." Wait a minute and it works again.
6. Back on `/admin/agencies`, click **Revoke** on the key. Run `list_agencies` again: the call is refused with 401.
7. Remove the local entry: `claude mcp remove team-agents-local`.

Not yet confirmed by anyone: a large upload (hundreds of MB) to a real Drive folder, a long real transcription run (ffmpeg, memory), and this whole sequence with a real key. Report anything that differs from the table before going on to Part B.

## Part B: the agent server change (only after Part A, and only with Jom's go-ahead)

The change is one MCP server entry for one agent. It is opt-in: only the agent it is added to gets the tools.

1. On `/admin/agencies`, create a key for that agent. Name it after the agent. For the phone-chat agent that adds agencies and finds clients across all of them, use a key with **no agency list** (every agency): `create_agency` and `find_client` across agencies need it. To test first, limit a key to one canary agency (the agent then can't create agencies). Copy the key once into the agent server's secret store, not into any repo. The key's creator is the person shown as the author of every task and comment the agent writes, and the agency sees that name: create it as the admin who should be named, and make a new key if that person leaves.
2. On the agent server, in the working folder of the one agent that will use it, add the entry at **project scope**:

   ```
   claude mcp add --scope project --transport http team-agents <APP_URL>/api/team-mcp --header "Authorization: Bearer <key>"
   ```

   `<APP_URL>` is the platform's public address (the same origin the upload links will carry). Project scope writes a `.mcp.json` in that folder; do not commit the key. If the key must stay out of the file, use the header expansion form your Claude Code version supports (to confirm on the agent server).
3. Install the skill: copy `docs/agent-skills/platform-assistant/SKILL.md` into that agent's skills folder (`.claude/skills/platform-assistant/SKILL.md` in its working folder; the sidecar repo's shared library if it should be shared later). Keep the agent in private channels or direct messages only: it can read and change client data and make access links, so it must not sit in a channel agencies or clients can see.
4. Restart only that agent's session. Ask it to run `list_agencies`; it should list only the agencies the key covers.
5. Leave `discord-bridge` and every `~/clients` folder as they are. Do not copy anything from `~/clients` into the platform.
6. Widen the key's agencies later by making a new key and revoking the old one (a key's agency list is set when it is created).
7. A follow-up skill for the shared library ("client intake from a call": upload the recording, wait for the transcript, propose Brain entries in Discord, then write them) is separate work in the sidecar repo.

## Part C: remove it

1. On `/admin/agencies`, click **Revoke** on the agent's key. It stops working on the next call.
2. On the agent server, remove the entry in that agent's folder: `claude mcp remove team-agents --scope project` (or delete the `team-agents` block from its `.mcp.json`), and restart that session.
3. Nothing else needs undoing: `discord-bridge` and `~/clients` were never changed. Notes and files already uploaded stay in the clients' Drive folders and in their Files card.

## Production notes

- The migration for the key and file tables (`20261227000000_team_agent_mcp`) runs on deploy with the rest, through `prisma/deploy-migrate.ts`.
- Keys are per environment. A key made on `platform_dev` does nothing on prod; make a new one on prod's `/admin/agencies`.
- Until go-live (`OUTBOUND_MODE` not `live`), uploads, notes and transcripts need `AGENTS=on` on the Railway service, and Redis. Without `AGENTS=on` the Brain, detail, create-client and read tools still work, and file tools say "File uploads are off on this server right now."
- `AUTH_SECRET` must be set (it signs the upload links); it already is for the agent run tokens.
- An upload must finish within 5 minutes of starting: Railway closes a request whose body isn't in by then. A 500 MB file needs about 14 Mbps from the agent server; split or compress anything that can't make it.
- Transcription runs in the web container (ffmpeg and temp disk, one recording at a time). Watch memory and disk on the first long recording; this has not been tried at scale.
- Webhooks and the MagnetOS database are not involved.
