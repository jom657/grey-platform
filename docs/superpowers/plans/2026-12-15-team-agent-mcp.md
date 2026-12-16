# Team Agent Connection (team MCP) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new MCP endpoint, `/api/team-mcp`, that our team's Discord agents use with team-only keys to list agencies and clients, read and update a client's Brain and details, and upload recordings and files that land in the client's Drive folder, with recordings transcribed.

**Architecture:** A stateless per-request MCP server built the same way as `/api/agent-mcp`, with its own key table and a context of `{ key }` instead of a run token; every tool takes `agencyId` and goes through one scope helper, then `tenantDb(agencyId)` or a helper that takes `agencyId`. Uploads use a one-time signed URL that streams the request body into Drive; a separate BullMQ queue extracts audio, splits it into 20-minute pieces and transcribes them.

**Tech Stack:** Next.js 16 route handlers (Node runtime), `@modelcontextprotocol/sdk`, Prisma 7, BullMQ + Redis, googleapis Drive v3, `ffmpeg-static`, Jest.

**Spec:** `docs/superpowers/specs/2026-12-15-basic-intake-and-team-agent-mcp-design.md` (Part 2, sections 5.1 to 5.9). Read it with this plan.

**Depends on:** `docs/superpowers/plans/2026-12-15-basic-intake-form.md` Task 6 (`listSubmissions`, `getSubmission`, `findDuplicateClient` in `src/lib/intake/submissions.ts`). Build that plan first.

## Global Constraints

- Before any `npx prisma ...`, `npm test` or `npm run dev`: confirm `.env` has `DATABASE_URL` naming a `platform_*` database and `OUTBOUND_MODE=off`. If you can't confirm, stop and ask.
- Write `migration.sql` with the Write tool on a new file.
- Keys are team-only. `AgentAccessKey` keys (the inherited `/api/mcp`) must be refused here, and team keys refused there. Keys travel only in `Authorization: Bearer`; no query-string fallback.
- Every tool except `list_agencies` takes `agencyId` and calls the scope helper first. A client that is missing and one that belongs to another agency return the same text: `That client isn't available.`
- No `@/lib/prisma` import in `src/lib/team-mcp/*-tools.ts` (ESLint override). Client data only through `tenantDb(agencyId)` or a helper that takes `agencyId`.
- Never return Brain `credentials` or `legacy`, any token, a raw provider body or a vendor error message.
- No tool sends anything or changes anything outside the platform database and the client's Drive folder.
- Drive writes use `reason: "agent-upload"`, which passes under `OUTBOUND_MODE` `off` / `test` only when `AGENTS=on`.
- Limits: upload 500 MB; file name 1 to 100 characters of `[A-Za-z0-9._-]`, no leading dot, no `..`; upload must start within 15 minutes of the link and finish within 30 minutes; note text 200,000 characters; inline text pages 50,000 characters; rate limit 300 calls per 10 minutes per key; recordings over 4 hours are not transcribed.
- Brain writes from this endpoint are stamped source `agent` with the name `Platform team`. The key that wrote is recorded only in `TeamToolCall`.
- Transcription keeps `transcribeFile` (self-hosted service, then OpenAI Whisper). No LLM call is added.
- Nothing here touches the agent server. Pointing the Discord agents at the endpoint is a separate step that needs Jom's go-ahead (Task 9 only writes the instructions).
- Never commit unless Jom asked for commits in this run; stage named files only; end messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A key limited to agency A calls any tool with agency B's id, or agency A's id with a client of B: refused with the shared text, no data, and the call is logged as failed.
2. An upload link used twice, after 15 minutes, with a changed file id, or with a body larger than the declared size: refused or aborted, the partial Drive file trashed, the row never STORED with wrong content.
3. A 400 MB recording: the platform never holds the file in memory (upload, download for transcription, and audio extraction all stream to disk), and temp files are removed when the job ends either way.
4. `OUTBOUND_MODE=off` without `AGENTS=on`: `request_file_upload` and `save_client_note` refuse with a readable text before any row or Drive call; reads still work.
5. A client with no Drive folder, or whose agency Drive login is BROKEN: upload tools refuse with a readable text and never fall to the grey Drive for a broken own login.

## File Structure

| File | Responsibility |
|---|---|
| `prisma/migrations/20261227000000_team_agent_mcp/migration.sql`, `prisma/schema.prisma` | `TeamAgentKey`, `TeamToolCall`, `ClientFile` + enums |
| `src/lib/team-mcp/keys.ts` | Create, revoke, verify keys (hash only stored) |
| `src/lib/team-mcp/context.ts` | `TeamContext`, scope helpers, refusal texts |
| `src/lib/team-mcp/server.ts` | Build the MCP server, per-call wrapper that logs to `TeamToolCall` |
| `src/lib/team-mcp/read-tools.ts` | `list_agencies`, `list_clients`, `get_client`, intake reads |
| `src/lib/team-mcp/write-tools.ts` | `update_client_brain`, `update_client_details`, `create_client` |
| `src/lib/team-mcp/file-tools.ts` | `request_file_upload`, `save_client_note`, `list_client_files`, `read_client_file`, `retry_transcript` |
| `src/lib/team-mcp/files.ts` | `ClientFile` reads and state changes (through `tenantDb`), Drive folder resolution, stale sweep |
| `src/lib/team-mcp/upload-token.ts` | Sign and verify the one-time upload token |
| `src/lib/team-mcp/transcribe-queue.ts`, `transcribe-job.ts` | Queue, worker, the job |
| `src/lib/agents/ingestion/extractors/ffmpeg.ts` (modify) | `splitAudio` |
| `src/lib/blog/video/drive.ts` (modify) | `downloadToFile` (stream to disk) |
| `src/app/api/team-mcp/route.ts`, `src/app/api/team-mcp/upload/[token]/route.ts` | The endpoint and the upload route |
| `src/actions/team-agent-keys.ts`, `src/components/admin/agencies/TeamAgentKeysCard.tsx` | ADMIN key management on `/admin/agencies` |
| `src/actions/portal-client-files.ts`, `src/components/agency-workspace/ClientFilesCard.tsx` | Read-only Files card on the client Setup tab |

---

### Task 1: Models

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/tenant/model-paths.ts` (L61 area `PARENTS`, L152 `PLATFORM_ONLY_MODELS`), `src/lib/retention/rules.ts`
- Create: `prisma/migrations/20261227000000_team_agent_mcp/migration.sql`
- Test: existing `src/lib/tenant/__tests__/model-paths.test.ts`, `src/lib/retention/__tests__/rules.test.ts`

**Interfaces:**
- Produces:

```prisma
model TeamAgentKey {
  id          String    @id @default(cuid())
  name        String
  keyHash     String    @unique          // sha256 hex of the key
  agencyIds   String[]  @default([])     // empty = every agency
  createdById String
  lastUsedAt  DateTime?
  revokedAt   DateTime?
  createdAt   DateTime  @default(now())
}
model TeamToolCall {
  id              String   @id @default(cuid())
  keyId           String
  tool            String
  agencyId        String?
  clientAccountId String?
  ok              Boolean
  ms              Int
  error           String?
  createdAt       DateTime @default(now())
  @@index([keyId, createdAt])
  @@index([createdAt])
}
enum ClientFileKind { RECORDING DOCUMENT IMAGE OTHER }
enum ClientFileStatus { PENDING UPLOADING STORED FAILED }
enum ClientFileTranscript { NONE QUEUED DONE FAILED }
model ClientFile {
  id                    String               @id @default(cuid())
  clientAccountId       String
  clientAccount         ClientAccount        @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  name                  String
  mimeType              String
  sizeBytes             BigInt
  kind                  ClientFileKind
  status                ClientFileStatus     @default(PENDING)
  driveFileId           String?
  driveUrl              String?
  transcriptStatus      ClientFileTranscript @default(NONE)
  transcriptDriveFileId String?
  transcriptError       String?
  uploadedByKeyId       String
  createdAt             DateTime             @default(now())
  updatedAt             DateTime             @updatedAt
  @@index([clientAccountId, createdAt])
}
```

- Tenant lists: `ClientFile: ["clientAccount", "clientAccountId", "ClientAccount"]` in `PARENTS`; `TeamAgentKey`, `TeamToolCall` in `PLATFORM_ONLY_MODELS`.
- Retention: `TeamToolCall` deleted after 180 days (copy the `AgentToolCall` rule); `TeamAgentKey` and `ClientFile` in `KEPT_FOR_GOOD`.

- [ ] **Step 1: Add the models, the `ClientAccount.files ClientFile[]` back-relation, the tenant entries and the retention entries.**
- [ ] **Step 2: Write the migration SQL** for the three tables, three enums, the unique index and the three indexes, with the FK `ON DELETE CASCADE`.
- [ ] **Step 3: Apply** (env check first): `npx prisma migrate dev`.
- [ ] **Step 4: Run** `npx jest src/lib/tenant/__tests__/model-paths.test.ts src/lib/retention/__tests__/rules.test.ts` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(team-mcp): models for keys, tool calls and client files`.

---

### Task 2: Keys

**Files:**
- Create: `src/lib/team-mcp/keys.ts`, `src/actions/team-agent-keys.ts`, `src/components/admin/agencies/TeamAgentKeysCard.tsx`
- Modify: `src/app/(dashboard)/admin/agencies/page.tsx` (render the card where `isAdmin`, beside `AgentsLaunchCard`, L33)
- Test: `src/lib/team-mcp/__tests__/keys.test.ts`, `src/actions/__tests__/team-agent-keys.test.ts`

**Interfaces:**
- Produces:

```ts
// keys.ts
export const TEAM_KEY_PREFIX = "tmk_";
export type TeamKey = { id: string; name: string; agencyIds: string[] };
export async function createTeamKey(name: string, agencyIds: string[], createdById: string): Promise<{ id: string; key: string }>; // key = "tmk_" + 32 random bytes base64url, returned once
export async function revokeTeamKey(id: string): Promise<void>;
export async function verifyTeamKey(authorization: string | null): Promise<TeamKey | null>; // Bearer only; unknown, revoked or non-"tmk_" -> null; stamps lastUsedAt fire-and-forget
export async function listTeamKeys(): Promise<{ id: string; name: string; agencyIds: string[]; lastUsedAt: string | null; revokedAt: string | null; createdAt: string }[]>;

// actions/team-agent-keys.ts ("use server"), guard: requireAdmin() from "@/lib/agents/auth" as in src/actions/platform-ads.ts
export async function createTeamAgentKey(name: string, agencyIds: string[]): Promise<{ ok: true; key: string } | { ok: false; error: string }>; // name 1-80 chars; every agencyId must exist
export async function revokeTeamAgentKey(id: string): Promise<{ ok: true } | { ok: false; error: string }>;
```

- [ ] **Step 1: Write failing tests:** `verifyTeamKey("Bearer " + key)` returns the key after `createTeamKey`; a revoked key returns null; a key without the `tmk_` prefix returns null without a database read; `"bearer"` casing accepted; a raw key is never stored (the create call's data has `keyHash` and no `key`). Action tests: a non-admin gets `{ ok: false, error: "Only admins can manage agent keys" }`; an unknown `agencyId` is refused.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `keys.ts` and the actions.**
- [ ] **Step 4: Build `TeamAgentKeysCard`** (title "Team agent keys", subtitle "Keys our own agents use to work on any agency's clients. Never share one with an agency."): list (name, agencies or "All agencies", last used, revoked), **New key** dialog (name, optional agency multi-select), the key shown once with Copy and the note "You won't see this again.", **Revoke** with confirm.
- [ ] **Step 5: Run the tests and `npx tsc --noEmit`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(team-mcp): team agent keys`.

---

### Task 3: Endpoint, scope and logging

**Files:**
- Create: `src/lib/team-mcp/context.ts`, `src/lib/team-mcp/server.ts`, `src/app/api/team-mcp/route.ts`
- Modify: `src/lib/agency-agents/mcp/rate-limit.ts` (L53), `eslint.config.mjs` (add `src/lib/team-mcp/*-tools.ts` to the override at L50-61, message "Team agent tools must use tenantDb(agencyId) or a helper that takes agencyId.")
- Test: `src/lib/team-mcp/__tests__/context.test.ts`, `src/app/api/team-mcp/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `verifyTeamKey` (Task 2); `ok`, `err`, `AgentToolServer` from `@/lib/agency-agents/mcp/tool-kit`; `tenantDb` from `@/lib/tenant/db`.
- Produces:

```ts
// rate-limit.ts: add an optional limit
export async function checkAgentMcpRateLimit(chatId: string, nowMs?: number, limit?: { ms: number; cap: number }): Promise<AgentMcpRateResult>;

// context.ts
export const TEAM_CLIENT_REFUSAL = "That client isn't available.";
export const TEAM_AGENCY_REFUSAL = "That agency isn't available to this key.";
export type TeamContext = { key: TeamKey };
export function agencyAllowed(ctx: TeamContext, agencyId: string): boolean;                 // key.agencyIds empty or includes it
export async function assertAgency(ctx: TeamContext, agencyId: string): Promise<{ id: string; name: string } | { error: string }>; // also refuses an id that doesn't exist, same text
export async function assertClient(ctx: TeamContext, agencyId: string, clientAccountId: string): Promise<{ id: string } | { error: string }>; // assertAgency, then tenantDb(agencyId).clientAccount.findFirst

// server.ts
export function buildTeamMcpServer(ctx: TeamContext, env: { baseUrl: string }): McpServer;   // registers Task 4-6 tools via registerTeamReadTools(logged, ctx) etc.
```

Route (`runtime = "nodejs"`), copying `src/app/api/agent-mcp/route.ts`: `verifyTeamKey` null → 401 `{ error: "Unauthorized" }`; rate limit bucket `team-key:<id>` with `{ ms: 600_000, cap: 300 }` → 429 + `Retry-After`; array body → 400; build server, stateless transport with `enableJsonResponse: true`; catch → 500 `Internal error`; `GET` → 405 with `Allow: POST`. `baseUrl` comes from the app's existing public base-URL helper (the one report links use to build `/r/<token>` URLs; grep `issueReportLink` callers), not from the request.

The `logged` wrapper mirrors the agent one: a thrown error becomes `err("Something went wrong. Try again.")`; one `TeamToolCall` row per call with `keyId`, `tool`, `agencyId` and `clientAccountId` read from the args when they are strings, `ok`, `ms`, and `error` cut to 200 characters; never arguments or results; a failed log write is only logged. `assertAgency` reads the platform-only `Agency` model with raw prisma in `context.ts` (not a `*-tools.ts` file).

- [ ] **Step 1: Write failing tests.** `context.test.ts`: a key with `agencyIds: ["A"]` → `assertAgency(ctx, "B")` is `{ error: TEAM_AGENCY_REFUSAL }`; `assertClient(ctx, "A", <client of B>)` and `assertClient(ctx, "A", "missing")` both `{ error: TEAM_CLIENT_REFUSAL }`; an all-agency key passes for A and B. `route.test.ts`: no header → 401; an `AgentAccessKey`-style key (no `tmk_`) → 401; `GET` → 405; over the limit → 429 with `Retry-After`; a JSON-RPC batch → 400.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the rate-limit parameter, `context.ts`, `server.ts` (with empty register functions for now), the route and the ESLint override.
- [ ] **Step 4: Run the tests, `npx tsc --noEmit`, `npm run lint`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(team-mcp): endpoint, key gate, scope helpers and call log`.

---

### Task 4: Read tools

**Files:**
- Create: `src/lib/team-mcp/read-tools.ts`
- Test: `src/lib/team-mcp/__tests__/read-tools.test.ts`

**Interfaces:**
- Consumes: Task 3; `readClientAiContext(clientAccountId)` from `@/lib/clients/brain-api`; `listSubmissions`, `getSubmission` from `@/lib/intake/submissions`; `clientDriveRootFor(agencyId, clientAccountId)` from `@/lib/platform/client-drive-read`.
- Produces: `export function registerTeamReadTools(server: AgentToolServer, ctx: TeamContext): void` registering:

| Tool | Args | Returns |
|---|---|---|
| `list_agencies` | none | `[{ id, name, clients }]` (active client count), limited to the key's agencies |
| `list_clients` | `agencyId`, `query?` (name contains, case-insensitive), `status?` `ACTIVE` (default) \| `ARCHIVED` \| `ALL` | up to 200 `{ id, name, website, serviceArea, status }` |
| `get_client` | `agencyId`, `clientId` | `{ facts: { id, name, website, contactName, contactEmail, phone, address, serviceArea, status }, brain: <AiContextView>, driveFolder: "ready" \| "not_set_up" }` |
| `list_intake_submissions` | `agencyId`, `status?` | `SubmissionRow[]` without `answers` |
| `get_intake_submission` | `agencyId`, `id` | one `SubmissionRow`, or the tool error `Not found.` |

`readClientAiContext` is called only after `assertClient` passed. The list of agencies and the client counts are read in a helper in `context.ts` (raw prisma is not allowed in this file).

- [ ] **Step 1: Write failing tests** (call the registered handlers through a fake `server.tool` collector, the pattern the agent tool tests use in `src/lib/agency-agents/mcp/__tests__/`): `list_clients` for agency B with a key limited to A → `TEAM_AGENCY_REFUSAL`; `get_client("A", <B's client>)` → `TEAM_CLIENT_REFUSAL` and `readClientAiContext` not called; `get_client` output has no `credentials` and no `legacy` key anywhere (`JSON.stringify(result)` doesn't contain them, given a Brain fixture that has both); `get_intake_submission` passes the tool's `agencyId` to `getSubmission`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(team-mcp): read tools`.

---

### Task 5: Write tools

**Files:**
- Create: `src/lib/team-mcp/write-tools.ts`
- Test: `src/lib/team-mcp/__tests__/write-tools.test.ts`

**Interfaces:**
- Consumes: `updateClientAiContextSections(clientAccountId, edits, { expectedUpdatedAt, by, source })` and `BrainApiError` from `@/lib/clients/brain-api`; `portalClientPatchSchema`, `portalClientCreateSchema` from `@/lib/clients/portal-schema`; `applyClientAccountPatch(id, patch, { syncMagnet: false, cascadeProjects: false })` from `@/lib/clients/update`; `createClientRecord` from `@/lib/clients/create`; `findDuplicateClient` from `@/lib/intake/submissions`.
- Produces: `export function registerTeamWriteTools(server: AgentToolServer, ctx: TeamContext): void` registering:

| Tool | Args | Behaviour |
|---|---|---|
| `update_client_brain` | `agencyId`, `clientId`, `section`, `mode` (`replace` \| `append`), `content`, `expectedUpdatedAt?` | one `BrainEdit`; `by: "Platform team"`, `source: "agent"`; a `BrainApiError` message is returned as the tool error (those texts are ours); returns `{ changed, updatedAt }` |
| `update_client_details` | `agencyId`, `clientId`, `fields` | `portalClientPatchSchema.omit({ status: true }).strict()`; unknown keys → tool error naming them; then `applyClientAccountPatch` |
| `create_client` | `agencyId`, `fields`, `force?` | `portalClientCreateSchema` without `status`; `findDuplicateClient` unless `force` → tool error `This looks like <name> (<id>). Pass force: true to create it anyway.`; `createClientRecord({ ...parsed, agencyId }, { syncMagnet: false })`; returns `{ id, name }` |

- [ ] **Step 1: Write failing tests:** every tool refuses another agency's client with `TEAM_CLIENT_REFUSAL` before calling its helper; `update_client_brain` passes `by: "Platform team"` and `source: "agent"`; a `credentials` section edit surfaces the helper's refusal; `update_client_details` with `{ status: "ARCHIVED" }` or `{ agencyId: "B" }` is refused and `applyClientAccountPatch` isn't called; `create_client` passes the tool's `agencyId` and `syncMagnet: false`, and stops on a duplicate unless `force`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(team-mcp): Brain, details and create-client tools`.

---

### Task 6: Upload link, upload route and file tools

**Files:**
- Create: `src/lib/team-mcp/upload-token.ts`, `src/lib/team-mcp/files.ts`, `src/lib/team-mcp/file-tools.ts`, `src/app/api/team-mcp/upload/[token]/route.ts`
- Modify: `src/lib/platform/outbound.ts` (L53 `OutboundOpts = { reason?: "agent-deliverable" | "agent-upload" }`; L69 accept either reason under `agentsCarveOut()`), `src/proxy.ts` (L79 matcher), `src/lib/retention/` nightly job (call `sweepStaleUploads()`)
- Test: `src/lib/team-mcp/__tests__/upload-token.test.ts`, `files.test.ts`, `file-tools.test.ts`, `src/app/api/team-mcp/upload/__tests__/route.test.ts`, extend `src/lib/platform/__tests__/` outbound test

**Interfaces:**
- Consumes: `ensureFolder`, `uploadStream`, `uploadReplace`, `trashFile` from `@/lib/blog/video/drive`; `clientDriveRootFor`, `readClientDriveFile` from `@/lib/platform/client-drive-read`; `outboundAllowed` from `@/lib/platform/outbound`; `isToolFileName`, `toAgentFileName`, `MAX_INLINE_CHARS` from the agent tool kit; the streaming pattern at `src/lib/agency-agents/deliver.ts:219-243`.
- Produces:

```ts
// upload-token.ts  (same construction as run-token.ts, purpose tag "team-mcp-upload")
export const UPLOAD_START_TTL_MS = 15 * 60_000;
export type UploadToken = { fileId: string; agencyId: string; clientAccountId: string; exp: number };
export function signUploadToken(p: Omit<UploadToken, "exp">, now?: number): string | null;   // null when AUTH_SECRET is unset
export function verifyUploadToken(token: string, now?: number): UploadToken | null;

// files.ts  (all ClientFile access through tenantDb(agencyId))
export const UPLOAD_MAX_BYTES = 500 * 1024 * 1024;
export const UPLOAD_FOLDER = "Uploads";
export const UPLOAD_OUT = { reason: "agent-upload" } as const;
export const ALLOWED_UPLOAD_TYPES: RegExp[];      // audio/*, video/*, image/(png|jpeg|webp|gif), application/pdf, text/(plain|csv|markdown), docx, xlsx, pptx
export function kindIsRecording(mimeType: string): boolean;  // audio/* or video/*
export type UploadRefusal = "drive_off" | "no_folder" | "drive_broken";
export const UPLOAD_REFUSAL_TEXT: Record<UploadRefusal, string>; // "File uploads are off on this server right now." / "This client's Drive folder isn't set up yet." / "This agency's Drive login needs reconnecting."
export async function uploadFolderFor(agencyId: string, clientAccountId: string): Promise<{ folderId: string } | { refusal: UploadRefusal }>;
export async function createPendingFile(agencyId: string, input: { clientAccountId: string; name: string; mimeType: string; sizeBytes: number; kind: ClientFileKind; keyId: string }): Promise<{ id: string }>;
export async function claimUpload(agencyId: string, fileId: string): Promise<ClientFileRow | null>;        // PENDING -> UPLOADING in one updateMany; null when not PENDING
export async function finishUpload(agencyId: string, fileId: string, r: { driveFileId: string; driveUrl: string } | { failed: true }): Promise<void>;
export async function listClientFiles(agencyId: string, clientAccountId: string): Promise<ClientFileView[]>; // STORED only, newest first, 100
export async function sweepStaleUploads(now?: Date): Promise<number>;  // deletes PENDING/UPLOADING rows older than 24 h (platform job: raw prisma allowed here, document why)
```

Tools (`registerTeamFileTools(server, ctx, env: { baseUrl: string })`):

| Tool | Args | Behaviour |
|---|---|---|
| `request_file_upload` | `agencyId`, `clientId`, `fileName`, `mimeType`, `sizeBytes`, `kind` (`recording` \| `document` \| `image` \| `other`) | scope; name rule; type allow-list; `1 <= sizeBytes <= UPLOAD_MAX_BYTES`; `uploadFolderFor` (refusal → its text); `createPendingFile`; returns `{ fileId, uploadUrl: <baseUrl>/api/team-mcp/upload/<token>, method: "PUT", expiresAt, how: "curl -T <file> -H 'Content-Type: <mimeType>' '<uploadUrl>'" }` |
| `save_client_note` | `agencyId`, `clientId`, `title`, `text` | text 1 to 200,000 characters; name `toAgentFileName(title) + ".txt"`; `uploadReplace` into the Uploads folder with `UPLOAD_OUT`; a STORED `ClientFile` (`DOCUMENT`, `text/plain`); returns `{ fileId }` |
| `list_client_files` | `agencyId`, `clientId` | `ClientFileView[]`: `{ id, name, kind, mimeType, sizeBytes, createdAt, transcript: "none" \| "queued" \| "done" \| "failed" }` |
| `read_client_file` | `agencyId`, `clientId`, `fileId`, `offset?` | the row must belong to that client (else `Not found.`); recording: transcript text when DONE, else `{ state: "transcribing" }` or `{ state: "failed", reason }`; `text/*`: the file text; both paged at 50,000 characters with `nextOffset`; anything else: `{ name, mimeType, sizeBytes, driveUrl }` |
| `retry_transcript` | `agencyId`, `clientId`, `fileId` | only for a recording whose transcript is FAILED; queues it (Task 7's `queueTranscript`); returns `{ state: "queued" }` or the queue's public failure text |

Upload route (`PUT`, `runtime = "nodejs"`, `maxDuration` as other long routes set it): `verifyUploadToken` → null: 401 `{ error: "This upload link isn't valid." }`; `Content-Length` present and over the row's `sizeBytes` → 413; `claimUpload` null → 409 `{ error: "This upload link was already used." }`; `outboundAllowed("drive", ..., UPLOAD_OUT)` false → 503 and the row back to FAILED; then stream `request.body` through a byte counter that destroys the stream past `sizeBytes`, into `uploadStream(folderId, name, mimeType, body, { clientAccountId }, { ...UPLOAD_OUT, signal: AbortSignal.timeout(30 * 60_000) })`; success → `finishUpload` STORED, queue the transcript when `kindIsRecording` (Task 7), 200 `{ ok: true, fileId }`; any failure → trash the partial Drive file when an id exists, `finishUpload({ failed: true })`, 500 `{ error: "The upload didn't finish. Ask for a new link." }`. Never echo a Drive or provider message.

Proxy: change the matcher to `"/((?!_next/static|_next/image|favicon.ico|api/team-mcp/upload/).*)"` so the body is not buffered by the proxy. The route needs no session; it authorizes by the signed token alone.

- [ ] **Step 1: Confirm the body limit before building.** With the dev server running, `PUT` a 50 MB file to a throwaway route under `/api/` that just counts bytes, once with the matcher as it is and once with that path excluded. Record both results in the task notes. If the unexcluded route also receives all 50 MB, still exclude the upload path (it is cheaper and avoids the copy). Remove the throwaway route.
- [ ] **Step 2: Write failing tests.**

```ts
// upload-token.test.ts
it("round-trips, and refuses tampering, expiry and another purpose", () => {
  const t = signUploadToken({ fileId: "f1", agencyId: "A", clientAccountId: "c1" }, 0)!;
  expect(verifyUploadToken(t, 1000)).toMatchObject({ fileId: "f1", agencyId: "A" });
  expect(verifyUploadToken(t, UPLOAD_START_TTL_MS + 1)).toBeNull();
  expect(verifyUploadToken(t.replace("f1", "f2"), 1000)).toBeNull();
  expect(verifyUploadToken(signAgentRunToken({ agencyId: "A", clientAccountId: "c1", chatId: "x", agentKey: "seo" })!, 1000)).toBeNull();
});
```

`files.test.ts`: `claimUpload` wins once (second call null); `uploadFolderFor` returns `drive_off` when `outboundAllowed` is false and calls no Drive helper, `no_folder` when `clientDriveRootFor` is null. `file-tools.test.ts`: `request_file_upload` refuses `../x.mp3`, `.hidden`, `application/x-msdownload`, 0 bytes and 500 MB + 1; refuses agency B's client with the shared text and creates no row; `read_client_file` with agency A's `fileId` under one of A's other clients → `Not found.`; a 120,000-character transcript returns 50,000 characters and `nextOffset: 50000`. Route test: bad token 401; second use 409; `Content-Length` over the declared size 413; a body that runs past the declared size is aborted, the Drive file trashed and the row FAILED; a token for A's file never resolves a row through `tenantDb("B")`. Outbound test: with `OUTBOUND_MODE=off`, `reason: "agent-upload"` is refused without `AGENTS=on` and allowed with it; no other channel changes.
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement** the token, `files.ts`, the outbound reason, the route, the tools, the matcher change, and the `sweepStaleUploads()` call in the nightly retention job.
- [ ] **Step 5: Run** the five test files plus `src/lib/platform/__tests__` and `src/lib/__tests__/client-role-routes.test.ts` (proxy fence), `npx tsc --noEmit`, `npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(team-mcp): one-time upload links and client files`.

---

### Task 7: Transcripts

**Files:**
- Create: `src/lib/team-mcp/transcribe-queue.ts`, `src/lib/team-mcp/transcribe-job.ts`
- Modify: `src/lib/agents/ingestion/extractors/ffmpeg.ts`, `src/lib/blog/video/drive.ts`, `src/instrumentation.ts` (start the worker in the two places the agent worker starts: `startAgentWorkerOnly` at L10-11 and the live block near L193)
- Test: `src/lib/team-mcp/__tests__/transcribe-job.test.ts`, `src/lib/agents/ingestion/extractors/__tests__/ffmpeg-split.test.ts`

**Interfaces:**
- Consumes: `extractAudioToMp3(inputPath, outputPath)`, `getFfmpegPath()`; `transcribeFile(filePath)`; `getRedisConnection`, `getWorkerRedisConnection` from `@/lib/agents/queue`; `addWithTimeout` from `@/lib/platform/queue-add`.
- Produces:

```ts
// ffmpeg.ts
export const SEGMENT_SECONDS = 1200;
/** Cuts an mp3 into SEGMENT_SECONDS pieces (stream copy, no re-encode) named <prefix>_000.mp3 ...; returns the paths in order. */
export function splitAudio(inputMp3: string, outDir: string, prefix: string): Promise<string[]>;
export function segmentArgs(inputMp3: string, pattern: string): string[]; // ["-i", inputMp3, "-f", "segment", "-segment_time", "1200", "-c", "copy", pattern]

// blog/video/drive.ts
/** Streams a Drive file to disk (alt=media, responseType "stream"); never buffers the file. */
export async function downloadToFile(fileId: string, owner: DriveOwner, destPath: string, opts?: { signal?: AbortSignal }): Promise<void>;

// transcribe-queue.ts   (queue name "client-file-transcribe", attempts 1, worker concurrency 1)
export type TranscribeJob = { agencyId: string; fileId: string };
export async function queueTranscript(agencyId: string, fileId: string): Promise<{ ok: true } | { ok: false; error: string }>; // sets QUEUED; on a failed add sets FAILED + "Transcription couldn't be queued. Try again."
export function startTranscribeWorker(): void;

// transcribe-job.ts
export const MAX_SEGMENTS = 12; // 4 hours
export const TOO_LONG = "This recording is too long to transcribe.";
export const TRANSCRIBE_FAILED = "The recording couldn't be transcribed.";
export async function runTranscribeJob(job: TranscribeJob, deps?: Partial<TranscribeDeps>): Promise<void>; // deps injectable for tests: downloadToFile, extractAudioToMp3, splitAudio, transcribeFile, uploadReplace
```

Job order: load the row through `tenantDb(agencyId)`; skip unless STORED, a recording and transcript QUEUED; `mkdtemp` in `os.tmpdir()`; `downloadToFile`; `extractAudioToMp3`; `splitAudio`; more than `MAX_SEGMENTS` pieces → FAILED with `TOO_LONG`; `transcribeFile` on each piece in order, joined with a blank line; `uploadReplace(uploadsFolderId, "<name>.transcript.txt", "text/plain", Buffer, owner, UPLOAD_OUT)`; set `transcriptStatus` DONE and `transcriptDriveFileId`. Any throw → FAILED with `TRANSCRIBE_FAILED` (the real error only in the server log). `finally`: `rm(tempDir, { recursive: true, force: true })`.

- [ ] **Step 1: Write failing tests.** `ffmpeg-split.test.ts`: `segmentArgs("a.mp3", "o_%03d.mp3")` equals the array above. `transcribe-job.test.ts` (all deps faked): three pieces → `transcribeFile` called three times in order and the saved text is the three results joined by `"\n\n"`; 13 pieces → FAILED with `TOO_LONG`, `transcribeFile` never called; a throw in `transcribeFile` → FAILED with `TRANSCRIBE_FAILED` and the temp dir removed; a row of another agency (job says A, row under B) → nothing read, nothing written; a row already DONE → skipped.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `segmentArgs` / `splitAudio`, `downloadToFile`, the queue, the job, and the worker start. The worker starts under exactly the condition the agent worker does.
- [ ] **Step 4: Run** the two test files, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Real check (env check first, `AGENTS=on`, Redis running, a test client with a Drive folder):** upload a 2-minute and a 45-minute audio file through a link from `request_file_upload`; confirm the first is transcribed as one piece and the second as three, the transcript file appears beside each recording, and the temp directory is empty afterwards. Note the Node process's peak memory for the 45-minute file in the task notes.
- [ ] **Step 6: Commit** `feat(team-mcp): transcribe uploaded recordings in pieces`.

---

### Task 8: Files card for staff

**Files:**
- Create: `src/actions/portal-client-files.ts`, `src/components/agency-workspace/ClientFilesCard.tsx`
- Modify: `src/app/(portal)/portal/clients/[clientId]/page.tsx` (Setup tab, left column after `ClientBrainCard` at L325; add the read to the `Promise.all` at L104-135 with the `tab === "setup" ? ... : null` pattern), `src/actions/__tests__/portal-write-guard.test.ts` (`PORTAL_READS`)
- Test: `src/actions/__tests__/portal-client-files.test.ts`

**Interfaces:**
- Consumes: `listClientFiles(agencyId, clientAccountId)` (Task 6); `portalAuth`.
- Produces: `export async function listPortalClientFiles(clientAccountId: string): Promise<ClientFileView[]>` — `portalAuth()` (null → `[]`), then `listClientFiles(me.agencyId, clientAccountId)`; another agency's client returns `[]`. The view also carries `driveUrl` and `transcriptUrl` for staff.

- [ ] **Step 1: Write failing tests:** signed out → `[]`; agency B asking for A's client → `[]` (the tenant read finds nothing); the agency id passed down is the session's.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement the action and `ClientFilesCard`** (title "Files", empty state "No files yet. Files your account team uploads for this client appear here."; rows: name, kind chip, date, "Open" link to Drive, "Transcript" link when done, "Transcribing…" or "Transcript failed" otherwise). Read-only; no "Magnet" or platform name.
- [ ] **Step 4: Run the test, `npx tsc --noEmit`; check the card in the browser in light and dark mode.**
- [ ] **Step 5: Commit** `feat(team-mcp): Files card on the client page`.

---

### Task 9: Docs and the Discord hand-over note

**Files:**
- Create: `.claude/rules/team-agent-mcp.md` (`paths:` `src/lib/team-mcp/**`, `src/app/api/team-mcp/**`, `src/actions/team-agent-keys.ts`, `src/actions/portal-client-files.ts`), `docs/superpowers/runbooks/2026-12-15-team-agent-mcp-discord.md`
- Modify: `CLAUDE.md` (feature index row; one clause in the safe-mode paragraph for `reason: "agent-upload"`), `docs/MCP-REFERENCE.md` (new section "Team agent MCP (internal)" with every tool, args, limits and refusal texts), `docs/environment-variables.md` only if a variable was added, `public/guide/index.html` (team topic: keys and what agents can do; agency topic: the Files card; a "What changed" line)

- [ ] **Step 1: Write the rules file:** the key gate, the scope rule and its two refusal texts, the tool list, the upload flow and its limits, the safe-mode rule, the transcription pipeline and its limits, the no-prisma lint rule, "new tools: scope helper first, a two-agency test, update `docs/MCP-REFERENCE.md`".
- [ ] **Step 2: Write the runbook** for the agent server change, as a "now vs after" table and steps Jom can approve: create a key on `/admin/agencies`; add one MCP server entry (`type: http`, the endpoint URL, `Authorization: Bearer <key>`) at project scope for the agent that will use it; opt-in, the existing `discord-bridge` and `~/clients` untouched; how to remove it. State plainly that nothing in the runbook has been done.
- [ ] **Step 3: Run** `npm test`, `npx tsc --noEmit`, `npm run lint`. Expected: all pass.
- [ ] **Step 4: End-to-end check with a real MCP client (local):** create a key, point Claude Code at `http://localhost:3000/api/team-mcp`, and run: `list_agencies`, `list_clients`, `get_client`, `update_client_brain` (then see the entry in the portal Brain history as "Platform team"), `request_file_upload` + `curl -T`, `list_client_files`, `read_client_file` after the transcript is done. Repeat `get_client` with a second agency's client under the first agency's id and confirm the refusal.
- [ ] **Step 5: Commit** `docs: team agent MCP rules, reference and Discord runbook`.
