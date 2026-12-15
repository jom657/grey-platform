---
paths:
  - "src/lib/team-mcp/**"
  - "src/app/api/team-mcp/**"
  - "src/actions/team-agent-keys.ts"
  - "src/actions/portal-client-files.ts"
  - "src/components/agency-workspace/ClientFilesCard.tsx"
  - "src/components/admin/agencies/TeamAgentKeysCard.tsx"
---

# Team agent MCP (`/api/team-mcp`)

Design: `docs/superpowers/specs/2026-12-15-basic-intake-and-team-agent-mcp-design.md` Part 2. A second MCP endpoint for our own team's agents (Claude Code sessions on the Discord agent server): list agencies and clients, read and write a client's Brain and contact facts, upload recordings and files to the client's Drive folder, read transcripts. Team only; never offered to an agency. Tool reference with arguments and texts: `docs/MCP-REFERENCE.md` "Team agent MCP (internal)". Hand-over steps for the agent server: `docs/superpowers/runbooks/2026-12-15-team-agent-mcp-discord.md` (nothing in it is done until Jom approves). Separate from the inherited `/api/mcp` (`AgentAccessKey`, untouched) and from `/api/agent-mcp` (agency run tokens).

## Keys (`src/lib/team-mcp/keys.ts`, `src/actions/team-agent-keys.ts`)

- Model `TeamAgentKey` (platform-only): `name`, `keyHash`, `agencyIds String[]`, `createdById`, `lastUsedAt`, `revokedAt`. A key is `tmk_` + 32 random bytes (base64url). Only its sha256 is stored; `createTeamKey` returns the key once and nothing logs it. The card shows it once in a dialog and drops it from memory when the dialog closes.
- `agencyIds` empty = every agency; otherwise the key reaches only those agencies. The card's "Team agent keys" list shows the name, the agencies ("All agencies" or their names), last used and revoked state.
- `createTeamAgentKey(name, agencyIds)` and `revokeTeamAgentKey(id)` are ADMIN only (`requireAdmin()`; otherwise "Only admins can manage agent keys"). Name 1 to 80 characters; an agency id that doesn't exist is "One of the agencies doesn't exist". The card (`TeamAgentKeysCard`) sits on `/admin/agencies` and is passed to the page only for an ADMIN (`listTeamKeys`). Revoking sets `revokedAt`; it takes effect on the next call.
- `verifyTeamKey` accepts `Authorization: Bearer tmk_...` only: no query string, no `/api/mcp` key. Missing, malformed, unknown or revoked = 401 `{ "error": "Unauthorized" }`. `lastUsedAt` is stamped fire-and-forget.

## Endpoint (`src/app/api/team-mcp/route.ts`)

- `POST` only (stateless, JSON responses, the MCP SDK web transport); `GET` is 405 with `Allow: POST`. Order: key (401), rate limit 300 calls per 10 minutes per key via `checkAgentMcpRateLimit` (429, `Retry-After`), then the body. A JSON-RPC batch (array body) is 400 "Batch requests aren't supported." so the limit counts calls. Any other failure is 500 "Internal error".
- `buildTeamMcpServer(ctx, { baseUrl })`: `baseUrl` is the app's public origin (`appUrl('/').origin`), never the request host, so upload links point at the real app.
- Every tool call is wrapped (`server.ts`): a thrown error becomes the generic "Something went wrong. Try again." and the real message goes to the server log only. One `TeamToolCall` row per call: key id, tool, `agencyId` and `clientId` from the arguments (each cut to 200 characters), ok, ms, a short error (200 characters). Never arguments or results (so never Brain text or note text). A failed log write never fails the tool. Retention 180 days (`src/lib/retention/rules.ts`).

## Scope rule (`context.ts`)

Every tool calls `assertAgency` or `assertClient` first, before reading anything.
- `assertAgency(ctx, agencyId)`: the key must cover the agency and it must exist, else "That agency isn't available to this key." An agency the key isn't allowed and one that doesn't exist get the same text.
- `assertClient(ctx, agencyId, clientId)`: the agency check, then the client is read through `tenantDb(agencyId)`; missing or another agency's gives "That client isn't available." Same text for both, so ids can't be probed. Only `list_agencies` skips this (`listAgenciesForKey` returns the key's agencies and their active-client counts).
- The `src/lib/team-mcp/*-tools.ts` files are under the ESLint `@/lib/prisma` ban: client data only through `tenantDb(agencyId)` or helpers that take `agencyId`. The raw-prisma spots are `context.ts` (the platform-only `Agency` row), `server.ts` (the call log), `keys.ts`, and the two cross-agency sweeps in `files.ts`.
- The tools do not check per-agency feature keys; the key itself is the gate (team-only).

## Tools

Read: `list_agencies`, `list_clients` (200 at most; `ACTIVE` default, `ARCHIVED`, `ALL`; `query` matches part of a name), `get_client` (facts, Brain with `credentials` and `legacy` stripped at any depth, `driveFolder` `ready` or `not_set_up`), `list_intake_submissions`, `get_intake_submission`.
Write: `update_client_brain` (one section, `replace` or `append`; `expectedUpdatedAt` guards against overwriting a newer edit; stamped `by: "Platform team"`, source `agent`, which is what agency staff see in Brain history; same limits and refusals as `src/lib/clients/brain-api.ts`; a `BrainApiError` message is returned as is), `update_client_details` (contact facts only; `status` and `agencyId` are never settable; unknown fields refused by name), `create_client` (contact facts, explicit `agencyId`; the duplicate check stops the call unless `force: true`; no email, no project, no Magnet sync). Validation errors name the fields, never the values.
Files: `request_file_upload`, `save_client_note`, `list_client_files`, `read_client_file`, `retry_transcript`.
Not here: approving submissions, analytics and ranking reads, deleting anything, summarising transcripts (the agent reads the transcript and writes the Brain itself).

## Files (`files.ts`, `file-tools.ts`, `src/app/api/team-mcp/upload/[token]/route.ts`)

- Model `ClientFile` (tenant model through `clientAccount`): `name`, `mimeType`, `sizeBytes`, `kind` (RECORDING / DOCUMENT / IMAGE / OTHER), `status` (PENDING / UPLOADING / STORED / FAILED), `driveFileId`, `driveUrl`, `transcriptStatus` (NONE / QUEUED / DONE / FAILED), `transcriptDriveFileId`, `transcriptError`, `uploadedByKeyId`. Kept with the client (no retention). Reads are only STORED rows.
- **Where files go:** the client's Drive folder, `<root>/Uploads/` for uploads and `<root>/Uploads/Notes/` for notes. The Drive login is the client's agency's own, else the grey account; a BROKEN own login is refused and never falls to grey (`DriveAccountError`, account `agency`).
- **`request_file_upload`** checks, in order: scope; `fileName` (the C1 tool-file rule: 1 to 100 characters of letters, digits, dot, dash, underscore, no leading dot, no `..`); type (audio, video, PDF, Word, Excel, PowerPoint, text/plain, CSV, Markdown, PNG, JPEG, WebP, GIF; anything else "That file type can't be uploaded. Allowed: ..."); `sizeBytes` 1 to 500 MB (`UPLOAD_MAX_BYTES`); `kind` `recording` needs audio or video; `AUTH_SECRET` set (else "File uploads aren't set up on this server."); then the folder. Folder refusals (`UPLOAD_REFUSAL_TEXT`): `drive_off` "File uploads are off on this server right now." (safe mode, or no login can serve Drive), `no_folder` "This client's Drive folder isn't set up yet.", `drive_broken` "This agency's Drive login needs reconnecting." The safe-mode check runs first, before any read of the client's folder or any Drive call. On success it makes a PENDING row and returns `fileId`, `uploadUrl`, `method: "PUT"`, `expiresAt` (15 minutes) and a `curl -T` command.
- **Upload link** (`upload-token.ts`): `<base64url payload>.<HMAC>`, HMAC-SHA256 with `AUTH_SECRET` over the tag `team-mcp-upload` plus the payload (no other signed value passes), payload `fileId`, `agencyId`, `clientAccountId`, `exp`. `exp` bounds when the upload may START (15 minutes; a token claiming more than 15 minutes + 60 s ahead is refused). "Once" is the row's PENDING to UPLOADING claim (`claimUpload`, one conditional update).
- **`PUT /api/team-mcp/upload/<token>`** authorizes by the token alone (no session), and is excluded from the `src/proxy.ts` matcher so the proxy doesn't buffer the body. Answers: 401 "This upload link isn't valid." (bad token or no such row for that file and client); 413 "The file is larger than the size given when the link was made." (declared `Content-Length` over the size, checked before the claim so it doesn't use the link up); 409 "This upload link was already used."; 503 with a folder refusal text (row set FAILED); 500 "The upload didn't finish. Ask for a new link." for any failure after that; 200 `{ ok: true, fileId }`. The body is streamed through a byte counter to Drive (`uploadStream`), never held in memory. A body longer than declared fails as it passes; one shorter fails before the stream ends, so Drive never completes a short file. The row becomes STORED only on an exact byte count; a failed upload sets FAILED and trashes any partial Drive file; if the row can't be saved after Drive has the file, the file is trashed. A started upload may run 30 minutes (abort signal). Responses never echo Drive or provider messages. A recording is queued for transcription after the row is STORED.
- **`save_client_note`**: title 1 to 200 characters (becomes the file name: cleaned, 96 characters at most, plus `.txt`; "Give the note a title with letters or numbers." when nothing is left), text 1 to 200,000 characters. Saved to `Uploads/Notes/` with `uploadReplace`, so a note replaces only an earlier note with the same title, never an uploaded file. Saving again under the same title updates that note's one row (`recordStoredNote` only touches a STORED DOCUMENT text/plain row with the same Drive file).
- **`list_client_files`**: newest first, 100 at most, each with a transcript state (`none`, `queued`, `done`, `failed`); no Drive links for the agent. **`read_client_file`**: not found (or another client's) "Not found."; a recording returns `{ state: "failed", reason }`, `{ state: "not_started" }`, `{ state: "transcribing" }` or the transcript `{ name, state: "done", offset, text, nextOffset, totalChars }`; a `text/*` file up to the Drive read cap returns its text in pages; anything else returns name, type, size and Drive link. Pages are `MAX_INLINE_CHARS` (50,000) characters; pass `nextOffset` as `offset`. Unreadable Drive text is "That file couldn't be read right now."
- **`retry_transcript`**: for a recording whose transcript FAILED, never started (`NONE`, the first queue write failed), or sat QUEUED unclaimed for over an hour (its job was lost). Anything else: "Only a recording whose transcript failed can be retried."

## Safe mode

Uploads, notes and transcripts are Drive writes with `reason: "agent-upload"` (`UPLOAD_OUT`, `src/lib/platform/outbound.ts`). Outside `live` they pass only with `AGENTS=on` (the same carve-out as `agent-deliverable`); without it `request_file_upload`, `save_client_note` and the upload route refuse with the `drive_off` text. Reads, Brain writes, detail writes and `create_client` don't touch an outbound channel and work under plain `OUTBOUND_MODE=off`. The transcribe worker starts where the agency-agent worker starts (`src/instrumentation.ts`: always in `live`, with `AGENTS=on` outside it); without it a queued job waits. New file tools need an `OUTBOUND_MODE=off` refusal test.

## Transcription (`transcribe-queue.ts`, `transcribe-job.ts`)

- Own BullMQ queue `client-file-transcribe`, one job at a time, so a long recording never holds an agent chat slot. The queue is made on first use (importing the module opens no Redis connection). If Redis is down when queueing, the file is FAILED with "Transcription couldn't be queued. Try again." and `retry_transcript` can queue it again.
- A job first **claims** its row in one conditional update: a claimed row stays `QUEUED` with `transcriptError = "running:<uuid>"` (waiting rows have it null). Only the holder of that exact token can finish the row; a double-delivered job or a retry while an old job runs does nothing. Claims older than 6 hours (crash or restart) are marked FAILED by `failStaleTranscripts`, run when the worker starts and by the nightly sweep (`sweepStaleUploads`, called from `src/lib/retention/nightly.ts` as its own step; it also deletes PENDING and UPLOADING rows older than 24 hours, links never used or uploads that never finished, never touching Drive).
- Steps: stream the recording from Drive to a temp dir (30-minute abort), extract a 16 kHz mono mp3 with the existing ffmpeg helper, split into 20-minute pieces, transcribe each in order with `transcribeFile` (self-hosted service first, OpenAI Whisper fallback; allowed, the sidecar rule covers LLM text only), join the text, save `<name>.transcript.txt` in `Uploads/` through the same login and reason, mark DONE. More than 12 pieces (4 hours) fails with "This recording is too long to transcribe." Any other failure sets "The recording couldn't be transcribed." (the real error is in the server log only). The temp dir is removed in `finally`. Transcript text is never logged.

## Agency side

`ClientFilesCard` (`src/components/agency-workspace/ClientFilesCard.tsx`) is on the client page's Setup tab in the portal (`/portal/clients/[clientId]`), for agency users and the team viewer: name, kind, date, Open (Drive), Transcript link when done, "Transcribing…", "Transcript failed" (never the error text), 50 most recent. Copy says "files your account team uploads"; never "agent", "MCP" or a platform name. Data from `listPortalClientFiles(clientAccountId)` (`src/actions/portal-client-files.ts`): `portalAuth()`, agency from the session, read through `tenantDb`, so another agency's client id returns nothing. Read only.

## White label

- **Whose accounts / who can use it:** team-only. Keys are made by a team ADMIN and never given to an agency; no agency key, no agency UI to create one. Agencies never see "agent", "MCP" or a key. Uploads show to the agency only as files in the client's Files card, in their own Drive folder.
- **Scope:** every tool is scoped to one agency (`assertAgency` / `assertClient`), with a refusal that doesn't tell a missing id from another agency's. A key can be limited to named agencies.
- **Drive account:** the client's agency's own Drive login, then the grey account; a broken own login refuses and never drops to grey (grey-label rule 1).
- **Sends:** nothing is emailed or sent to clients; `create_client` sends nothing and starts no project. Brain edits are stamped "Platform team".
- **Safe mode:** see above; every Drive write uses `agent-upload`.
- **Data:** no MagnetOS data and nothing from the agent server's `~/clients` folder is read or copied. Tests use two agencies (cross-agency refusal) in `src/lib/team-mcp/__tests__/` and `src/app/api/team-mcp/__tests__/`.

## Adding a tool

Scope helper first (`assertAgency` / `assertClient` before any read), data only through `tenantDb(agencyId)` (no `@/lib/prisma` in a `*-tools.ts` file), validation errors that name fields and never echo values, a two-agency test (agency B's client under agency A's id is refused), an `OUTBOUND_MODE=off` refusal test if it writes to Drive, and update `docs/MCP-REFERENCE.md`. One row in the call log comes free from the wrapper in `server.ts`.

## Not verified yet

- A real large upload (hundreds of MB) to a real Drive folder through the upload link.
- A real transcription run: ffmpeg in the container, memory use on a long recording, the self-hosted transcription service and the Whisper fallback.
- The end-to-end run with a real key from a real MCP client (the runbook's Part A), including the Brain history showing "Platform team".
