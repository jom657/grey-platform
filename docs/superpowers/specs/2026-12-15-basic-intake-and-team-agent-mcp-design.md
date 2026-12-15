# Basic client start form and team agent connection

Date: 2026-12-15. Status: draft for Jom's approval.

Two pieces, built in this order, each with its own plan:

1. **Basic start form**: the agency's public client form becomes short, with common questions shared by every agency and per-agency changes on top.
2. **Team agent connection**: a new MCP endpoint our team's Discord agents use to reach any agency's clients, fill in their details and upload recordings and files.

## 1. Why

Getting a client started should take a client two minutes. Today's form (`/start/<token>`) asks every onboarding question for the services ticked, and only the platform team can approve a submission. The detailed knowledge about a client (calls, documents, notes) is better gathered by our team with the Discord agents than typed by the client into a long form. So: a short form to open the client, then agents fill the Client Brain.

Decided by Jom (2026-12-15):

- Keep the same link (`/start/<token>`).
- Common basic questions across all agencies; each agency can customise its own form.
- Both the agency's staff and our team can approve a submission.
- Discord agents are for our team only.
- The MCP endpoint is new, separate from the one inherited from MagnetOS (`/api/mcp`).

Everything else below is Claude's call unless marked "Jom".

## 2. Goals, non-goals, anti-goals

Goals
- A client can finish the form on a phone in about two minutes.
- Our team changes the common questions once and every agency's form follows.
- An agency can hide optional questions, make questions required and add its own.
- Agency staff (OWNER / STAFF) and team ADMIN / MANAGER approve or reject submissions in the portal.
- A team Discord agent can list agencies and clients, read and update a client's Brain, and upload a recording or file to a client, for any agency.

Non-goals
- No per-agency Discord agents, and no agency-held keys for the new endpoint.
- No change to `/api/agent-mcp` (in-app chat) or `/api/mcp` (inherited; left as is).
- No new long onboarding wizard. The project Forms tab and the onboarding catalog stay.
- No automatic Brain filling from a transcript by the platform. The Discord agent reads the transcript and writes the Brain itself.
- No client-facing upload. Uploads come only from the team's agents.

Anti-goals (would make this a failure even if it works)
- An agency's client, file or answer readable through another agency's id.
- The form or any message to the client showing "Magnet", "MagnetOS", the platform name or `info@team.marketing`.
- Any read or copy of MagnetOS data or the Discord agent server's `~/clients` folder into the platform.
- A public form that creates clients without a person approving.

## 3. Approaches

### 3.1 Where the common questions live

- **A. A platform list of field keys picked from the existing onboarding catalog's common sections (chosen).** The catalog (`loadCatalog`, `COMMON_STEPS` as the seed) already holds business name, contact, website, phone, email, address, service area, description, goals. A platform setting names which of those appear on the start form. One definition of each question, the existing field renderer, and answers keep their existing keys, so they still map onto the client record. Cost: the start form's common questions can only be ones that exist in the catalog's common sections (the team adds one there first).
- B. A separate list of start-form questions stored on its own. Free-form, but a second copy of "business name, website, phone" that drifts from the catalog, and new mapping code for every key.
- C. Each agency owns its whole form, starting from a template copy. Rejected: a team change would not reach existing agencies, which is the opposite of "common across all agencies".

### 3.2 How the team's Discord agents reach clients

- **A. A new endpoint with its own key type and platform-only tools (chosen).** Jom asked for an endpoint separate from the inherited one. It reuses the tenant-safe readers and write helpers that `/api/agent-mcp` and the Brain API already use; every tool takes an explicit `agencyId`.
- B. Add tools to the inherited `/api/mcp`. Rejected by Jom; it also still carries legacy tools that read the magnet database.
- C. Give Discord agents `/api/agent-mcp` run tokens. Rejected: those are 30 minutes, one agency, read-and-propose only, and tied to an in-app chat.

### 3.3 How a recording gets from Discord to the client

- **A. Upload link (chosen).** A tool returns a one-time upload URL; the agent sends the file there with `curl` from its shell; the platform streams it into the client's Drive folder. Works for large recordings.
- B. File bytes inside the tool call (base64). Rejected for recordings: MCP calls are JSON and size-limited. Kept only as a convenience for small text notes (see `save_client_note`).
- C. The agent uploads to Drive itself and tells the platform the file id. Rejected: the agent would need Drive logins, and the platform could not check the file sits inside the client's own folder.

## 4. Part 1: the basic start form

### 4.1 What the client sees

```
[Agency logo]  Agency name
---------------------------------------
Let's get you started

Business name *        [______________]
Your name              [______________]
Best contact email *   [______________]
Business phone         [______________]
Website                [______________]
Business address       [______________]
Service area           [______________]
What do you offer?     [______________]
Main goal              [______________]

(the agency's own questions, if any)
How did you hear about us?   [ v ]

                [ Send ]
```

One page, no service picker, no access steps. After Send: the existing thank-you state.

### 4.2 Common questions (platform)

- Stored as an ordered list of field keys in `SystemSettings` (new column, e.g. `intakeCommonFields`). Each key must exist in the catalog's always-included sections; unknown keys are skipped when the form is built.
- Default list: `companyName`, `clientName`, `businessEmail`, `businessPhone`, `website`, `businessAddress`, `serviceArea`, `businessDescription`, `primaryGoal`.
- `companyName` and `businessEmail` are always on the form and always required, whatever the list or an agency says. (Email becomes required: the agency needs a way to reach the person, and the client record's contact email comes from it.)
- Team ADMIN / MANAGER edit the list (tick and reorder) on a team settings page. Where exactly is left to the builder; the onboarding builder pages are a hidden module, so it should sit on `/admin/agencies` or beside it, not there.
- Labels, help text and field type come from the catalog, with the existing `swapAccessEmail` treatment kept.

### 4.3 Agency customisation

Stored on `Agency` as one JSON column (e.g. `intakeForm`), validated with zod on write and on read (bad data reads as "no customisation"):

```
{
  hidden:   string[]   // common field keys not shown (never companyName, businessEmail)
  required: string[]   // common field keys made required
  custom:   [{ id, label, type, options?, required?, help? }]
  intro?:   string     // one short line under the heading, max 300 chars
}
```

- Custom question types: `text`, `textarea`, `select` (2 to 12 options), `boolean`. No `file`, `url`, `grant-access`.
- Limits: 15 custom questions, label 200 characters, option 80, help 300.
- `id` is generated by the server (`c_` + random), never reused, so old answers stay attached to the right question after an edit.
- Edited in the portal, Settings, next to the start-form link (`IntakeLinkCard`): a list of the common questions with Show and Required switches, then "Your questions" with add, edit, reorder, delete, and a "Preview form" link to the public page. Writes go through `requirePortalWrite()`; a team MEMBER viewer is read-only. The team gets the same editor when working in that agency's portal.
- Not built: Preview form (the link is stored as a hash and can't be shown again); open the copied link instead.
- The offerings tick list (`Agency.intakeOfferings`) is removed from this card and the form no longer shows a service picker. The column stays and is ignored by the start form. Services are set on the client afterwards, as today.

### 4.4 Submitting

`submitIntake(token, { answers, website2 })`, agency from the token as now. Kept: honeypot, per-link and per-IP rate limit, 5,000 characters per answer, 40,000 total, only answers to questions on this agency's form are kept. Changes:

- The question set is `buildBasicIntakeForm(agency)` = platform common list, minus the agency's hidden, plus its custom questions.
- `IntakeSubmission.answers` keeps common answers by catalog key and custom answers under their `c_` ids. A new JSON column `questions` snapshots the custom questions' id and label as they were at submit time, so a later edit or delete doesn't orphan the answers.
- `services` is stored as `[]`.
- `loadIntakeForm` (which re-read questions when offerings were ticked) is no longer needed by the form.

### 4.5 Reviewing and approving

- `IntakeSubmission` stays in `PLATFORM_ONLY_MODELS` (Claude's call after the builder check: a pending submission has no client, project or chat, so making it a tenant model would mean a fourth carrier in the tenant layer). Portal code reaches it only through helpers in `src/lib/intake/` that take `agencyId` and put it in every `where` (`listSubmissions(agencyId)`, `getSubmission(agencyId, id)`, `approveSubmission(agencyId, id, ...)`, `rejectSubmission(agencyId, id, ...)`), the same pattern as `ClientAccessLink` and `AgencyGoogleLogin`. Each helper has a cross-agency test.
- The queue card shows in the portal for agency users and team viewers (Settings, same tab as the link; a count badge on the Clients page header that links to it is a nice-to-have). Each row opens to show every answer, custom ones with their snapshotted labels.
- New portal actions `approvePortalIntake(id)` and `rejectPortalIntake(id, reason)`: `requirePortalWrite()`, then the row through the agency-scoped helpers (another agency's id and a missing id both read "Not found"). The existing team actions `approveIntake` / `rejectIntake` become thin callers of the same helper so there is one approval path.
- **What approval does (one helper, `approveSubmission`, in `src/lib/intake/`):**
  1. Claims the row with one conditional update PENDING to APPROVED-in-progress so two people can't both approve (the builder picks the mechanism; a status compare-and-set is enough).
  2. Creates the client with `createClientRecord` (the same path as the portal's Add client: explicit `agencyId`, `syncMagnet: false`, then `afterClientCreated`, which makes the Drive folder). Mapped fields: business name, contact name, contact email, phone, website, address, service area.
  3. Writes the remaining answers into the Client Brain: `businessDescription` is appended to the Brain's "Business snapshot" section (`businessSnapshot`); **every other answer**, `primaryGoal` included (the client's goal is not copied into `ClientGoals`, because that text shows on the client's report and staff should word it), (custom questions, and any common question that has no client field or Brain section, such as tone of voice or competitors when the team adds them to the common list) into one custom Brain section labelled "Start form answers" as `Question: answer` lines. No answer is dropped. Stamped with a new Brain source `intake` (the stamp type today allows `manual | website | agent`; add the value) and the approver's name (agency-side history shows team members as "Platform team", as elsewhere). Nothing is written to the project Forms tab, since no project exists yet.
  - Submissions still PENDING from the old long form are approved the same way: their service answers also go into "Start form answers" with the catalog labels, and their `services` are not applied (staff set services on the client).
  4. Stores `clientAccountId` on the submission (new column), status APPROVED, reviewer and time.
- **Change from today:** approval no longer runs `provisionProject` (which created a project, boards and service rows). A project is made the same way as for any portal client (on first use, or "Create project"). Reason: with no services on the form there is nothing to provision, an agency user can't be a team project owner, and one path for "new client" is safer than two.
- **Duplicates:** if the agency already has a client with the same normalised website domain, or the same business name when no website was given, approval stops with "This looks like <client name>. Open that client or approve anyway." (a second click with `force` creates it). A match in another agency is never revealed and never blocks.
- Rejecting keeps the row with a reason only the agency and team see. Nothing is sent to the person who filled the form.
- No email is sent on submit or approve in this version. (A "new submission" notice to the agency is a natural follow-up; it would go through `sendEmail` with the usual gates.)

### 4.6 White label

1. Whose accounts: none used. Drive folder creation on approval goes through the existing resolver (agency Drive, else grey, else none).
2. Sender: nothing is sent.
3. Reaches the client: only the public form page, in the agency's brand or neutral; it is already a client surface with the no-platform-brand rule. The existing brand test must cover custom question text paths (labels are agency-written, so only our own strings are checked).
4. Roles and isolation: public actions take the token only. Portal actions use `portalAuth` / `requirePortalWrite`; clients through `tenantDb`, submissions through the agency-scoped helpers (the model stays platform-only).
5. Per-agency feature: no key. Every agency has a start form, as today.
6. Data: no analytics, no magnet database.
7. Intake: `agencyId` always from the token; creating the client passes it explicitly.
8. Tests: two agencies. Agency B can't read, approve or reject agency A's submission by id; agency B's customisation doesn't change agency A's form; a hidden-but-posted field is dropped; `companyName` / `businessEmail` can't be hidden; duplicate in another agency isn't revealed. No send, so no `OUTBOUND_MODE` test.

## 5. Part 2: the team agent connection

### 5.1 Shape

- Endpoint: `POST /api/team-mcp` (name is the builder's to adjust). Stateless, JSON responses, built with the same MCP SDK setup as `/api/agent-mcp`. `GET` answers 405.
- Used by our team's Discord agents (Claude Code sessions on the agent server). Not offered to agencies, not shown in any agency UI.
- Tool code lives beside the agent tools (e.g. `src/lib/team-mcp/`) and gets the same ESLint ban on `@/lib/prisma` in its `*-tools.ts` files: client data only through `tenantDb(agencyId)` or helpers that take `agencyId`.

### 5.2 Keys

- New model `TeamAgentKey` (platform-only): `name`, `keyHash` (sha256; the key is shown once on creation), `createdById`, `lastUsedAt`, `revokedAt`, optional `agencyIds String[]` (empty = every agency; lets us give an agent a narrower key later without a new design).
- Created and revoked by a team ADMIN on a small card on `/admin/agencies` (the old API-keys admin page is a hidden module and belongs to the inherited endpoint).
- Sent only as `Authorization: Bearer`. No query-string fallback. Keys for `/api/mcp` (`AgentAccessKey`) do not work here and the reverse.
- Per request: bad, missing or revoked key 401; rate limit 300 calls per 10 minutes per key (reuse `mcp/rate-limit.ts`) 429; then the tool.

### 5.3 Scope rule

Every tool except `list_agencies` takes `agencyId`. One helper (`assertAgencyInKey`, then `assertClientInAgency` through `tenantDb(agencyId)`) runs first. A client id that is missing or belongs to another agency gets one refusal text for both, so a wrong `agencyId` + `clientId` pair never returns data. Agency features are respected the same way the agent tools do (for example analytics tools need `tool:analytics`).

### 5.4 Tools

Read
- `list_agencies`: id, name, client count (limited to the key's `agencyIds` when set).
- `list_clients(agencyId, query?, status?)`: id, name, website, service area, status.
- `get_client(agencyId, clientId)`: facts, the whole Brain (all sections, lists, custom sections; never `credentials` or `legacy`), what's missing, the client's Drive folder state.
- `list_intake_submissions(agencyId, status?)` and `get_intake_submission(agencyId, id)`: so an agent can see what a client answered.
- `list_client_files(agencyId, clientId)` and `read_client_file(agencyId, clientId, fileId, offset?)`: files uploaded through this endpoint; text and transcripts inline in pages of 50,000 characters, other types as name, type, size and Drive link.

Write (direct, since only our team holds keys; each write is stamped and logged)
- `update_client_brain(agencyId, clientId, section, mode, content, expectedUpdatedAt?)`: the same semantics, limits and refusals as the existing Brain API helper (`src/lib/clients/brain-api.ts`: fixed, list and custom sections, `append` / `replace`, `credentials` and `legacy` refused). Stamped source `agent`; the name stored in the Brain history is "Platform team" (agency staff read that history). Which key made the write is recorded only in the tool-call log.
- `update_client_details(agencyId, clientId, fields)`: the same editable fields as the portal's client edit (`portal-schema.ts`): business name, website, contact, phone, address, service area. Nothing else.
- `create_client(agencyId, fields)`: through `createClientRecord`, explicit `agencyId`, same duplicate rule as approval.
- `request_file_upload(agencyId, clientId, fileName, mimeType, sizeBytes, kind)`: returns `{ uploadUrl, expiresAt, fileId }`. `kind` is `recording | document | image | other`.
- `save_client_note(agencyId, clientId, title, text)`: a text file (max 200,000 characters) saved as a client file without the upload round trip, for call notes an agent wrote itself.

Not in this version: approving intake submissions from an agent, analytics and ranking reads (the in-app agents have them; add later by registering the same readers), deleting anything.

### 5.5 Uploads

- `request_file_upload` checks scope, name (the existing C1 rule: 1 to 100 characters of `[A-Za-z0-9._-]`, no leading dot, no `..`), type against an allow-list (audio, video, PDF, Office documents, text, CSV, images) and size (max 500 MB), requires the client to have a Drive folder (else a readable refusal telling the agent the folder isn't set up), and creates a `ClientFile` row in state PENDING.
- The upload URL is `PUT /api/team-mcp/upload/<token>`: the token is HMAC-signed with `AUTH_SECRET` and its own purpose tag, carries the file id and works once; the upload must start within 15 minutes (a started upload may run up to 30 minutes before it is aborted; see the as-built note below: in practice 5 minutes). The route is left out of the `src/proxy.ts` matcher, because the proxy would buffer the body, and authorizes itself by the signed token alone; the plan must first confirm the proxy's body handling and add a test that the route refuses a missing, expired, reused or tampered token. The route streams the body to the client's Drive folder under `Uploads/` with `uploadStream`, enforcing the declared size, then marks the row STORED with the Drive file id. A failed or abandoned upload leaves the row PENDING; PENDING rows older than a day are removed by the nightly retention job.
- Drive goes through `getClientDrive({ clientAccountId }, ...)` (agency Drive, else grey, a BROKEN own login fails). Safe mode: Drive writes are refused under `OUTBOUND_MODE` `off` / `test` today except for agent deliverables with `AGENTS=on`. Uploads use the same carve-out with their own reason (`agent-upload`), allowed only with `AGENTS=on`. They need an `OUTBOUND_MODE=off` refusal test without it.
- `ClientFile` (tenant model through `clientAccount`): `clientAccountId`, `name`, `mimeType`, `sizeBytes`, `kind`, `status` (PENDING / STORED / FAILED), `driveFileId`, `transcriptStatus` (NONE / QUEUED / DONE / FAILED), `transcriptDriveFileId`, `uploadedByKeyId`, timestamps. Retention: kept (it belongs to the client), like `AgentDeliverable`.
- Staff see uploaded files on the client page's Setup tab in a small "Files" card (name, kind, date, open in Drive, transcript link). Read-only in this version.
- **As built (2026-12-15):** the host (Railway, and Node's default `requestTimeout`) closes a request whose body isn't uploaded within 5 minutes, and no server timeout is raised for this route, so an upload must finish within 5 minutes of starting (a 500 MB file needs about 14 Mbps); `request_file_upload` says so in its description and result. The route's own abort signal is 10 minutes (body plus Drive finishing). The 500 MB cap stays. A failed or abandoned upload ends FAILED (or stays PENDING / UPLOADING until the nightly sweep deletes it after a day).

### 5.6 Transcripts

- When a STORED file is audio or video, a job is queued on its own queue (`client-file-transcribe`, concurrency 1), started under the same rule as the agent worker (always in `live`, with `AGENTS=on` outside it), so a long recording never holds an agent chat slot.
- The job downloads the file to a temp path (streamed to disk, never held in memory), extracts the audio with the existing ffmpeg helper to a small 16 kHz mono mp3, cuts it into pieces of at most 20 minutes, runs the existing `transcribeFile` on each piece (`src/lib/agents/ingestion/extractors/transcribe.ts`: the self-hosted service first, OpenAI Whisper as fallback) and joins the text. The extract-and-split step is new: today both transcription paths read the whole file into memory and only the OpenAI path downmixes, so a long call would fail without it. Recordings longer than 4 hours are not transcribed (`transcriptStatus` FAILED, "This recording is too long to transcribe.").
- It saves the text as `<name>.transcript.txt` beside the recording and sets `transcriptStatus`. Temp files are removed in `finally`.
- Transcription keeps its current providers (allowed: the sidecar rule covers LLM text calls, not transcription).
- `read_client_file` on a recording returns the transcript when DONE, or a plain "still transcribing" / "transcription failed" state. The Discord agent then decides what goes into the Brain and calls `update_client_brain`. The platform does not summarise.
- If Redis is down in production the job isn't queued and `transcriptStatus` is FAILED with a public reason; `retry_transcript(agencyId, clientId, fileId)` queues it again.

### 5.7 Logging

Every call writes one row: key id, tool, agency, client, ok, milliseconds, a short error. Never arguments or results. Reuse `AgentToolCall` if its required chat and agent fields can take a fixed value for this endpoint cleanly; otherwise a sibling table. 180-day retention as today.

### 5.8 The Discord side

- The agent server gets one MCP server entry pointing at the endpoint with a team key, installed the same opt-in way as the existing plugins. This is a change on the agent server, done only with Jom's go-ahead, and described "now vs after" first.
- The existing `discord-bridge` (which answers from `~/clients`) is untouched. Nothing from `~/clients` is copied into the platform by this work. Whether Magnet's own Discord workflow later switches to platform Brains is a separate decision.
- A short skill for the shared library ("client intake from a call": upload the recording, wait for the transcript, propose Brain entries to the team member in Discord, then write them) is a follow-up in the sidecar repo, not part of these plans.

### 5.9 White label

1. Whose accounts: Drive only, through the existing resolver. No other login is touched.
2. Sender: nothing is sent.
3. Reaches the client: no. Brain text can later appear in agent output that staff approve; the existing review steps cover that.
4. Roles and isolation: team keys only. All client data through `tenantDb(agencyId)`. New models: `TeamAgentKey` platform-only, `ClientFile` tenant. The upload route checks the signed token, then re-reads the file row and client through `tenantDb`.
5. Per-agency feature: none for the endpoint itself (it is a team tool). Tools that read gated data respect the agency's keys.
6. Data: no magnet database, no MagnetOS data.
7. Agents and intake: consistent with rule 7 (keys stay platform-team only); `create_client` needs an explicit `agencyId`.
8. Tests: two agencies. A key limited to agency A is refused agency B; `agencyId` B with a client of A is refused with the shared text on every tool; an upload token for A's file can't write into B's folder; `/api/mcp` keys are refused; uploads refused under `OUTBOUND_MODE=off` without `AGENTS=on`; credentials and `legacy` never appear in `get_client`.

## 6. Reuse check

- Form builders (Formbricks, SurveyJS, Tally-style projects) were considered and set aside: the app already has a field model (`FieldDef`), a renderer (`IntakeForm`) and the answer limits; four custom field types on top is less work than embedding and trimming a form product, and Formbricks' AGPL licence is a poor fit for vendoring.
- MCP: the official SDK is already in use for both existing endpoints; same setup here.
- Transcription: the existing `transcribeFile` chain is reused as is.

## 7. Docs to update when built

- `.claude/rules/white-label.md` or a new rules file for the start form, plus a new `team-agent-mcp.md` with `paths:` frontmatter; one row each in the CLAUDE.md feature index.
- `docs/MCP-REFERENCE.md` (new section), `docs/environment-variables.md` if any variable is added.
- User guide `public/guide/index.html`: the start form editor, the approval queue, the Files card, and a "What changed" line.

## 8. Left to the builder

- Exact names of columns, routes and files.
- Where the team's common-questions editor sits.
- How the approval claim is implemented.
- Whether tool-call logging reuses `AgentToolCall` or a sibling table.
- Layout of the portal editor and the Files card (follow `docs/ui-patterns.md`, both themes).
