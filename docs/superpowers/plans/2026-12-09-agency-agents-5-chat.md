# Agency agents, Plan 5: Chat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agency staff (and the team) chat with the SEO, Content and Ads agents per client or at the agency level, see the reply stream in, and act on what the agent produced: Copy, Save to Drive, Send to WordPress (draft), accept or dismiss its suggestions.

**Architecture:**
- A chat message is saved as a USER row plus a QUEUED ASSISTANT row, and a BullMQ `agency-agent` job runs it.
- The worker builds the prompt (with a transcript when there is no session to resume), mints a run token and calls the sidecar through `runAgencyAgent`. It condenses the sidecar's frames into chat events, which go to the browser over an in-memory SSE broadcaster (single Railway instance).
- At the end it saves the reply, the session id, the run's files and usage, and links the run's deliverables and proposals to the reply.
- Everything agency-facing goes through `portalAuth()` / `requirePortalWrite()` and `tenantDb`. The team reaches the same screens as a team viewer inside the agency's portal.

**Tech Stack:** Next.js 16 App Router (server actions, route handlers), React 19, shadcn/ui, Prisma 7 (hand-written migration), BullMQ, Jest (node environment, `*.test.ts` only).

**Spec:** `docs/superpowers/specs/2026-12-08-agency-agents-design.md` (§5.3, §5.6, §5.7, §5.9–§5.13, §6). Roadmap carries: `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md` (Plan 1, 2 and 3 "Plan 5" bullets).

## Global Constraints

- **Tenant isolation:**
  - Portal and chat code reach client data only through `tenantDb(agencyId)`, with `agencyId` taken from `portalAuth()` (never from the request).
  - `@/lib/prisma` is allowed only for platform-only models (`Agency`, `SystemSettings`, `AgentUsage`, `AgentToolCall`) and for decrypting the WordPress login. Every new Prisma model goes in exactly one of `TENANT_MODELS` / `PLATFORM_ONLY_MODELS`.
- **Writes:** every new server action that changes data calls `requirePortalWrite()` first (`src/actions/__tests__/portal-write-guard.test.ts` enforces it). Team MEMBER viewers can read chats but not send.
- **Feature gate:** every send, run, deliverable action and proposal action checks `agentAccessBlock(agency, agentKey)` (`src/lib/agency-agents/features.ts`) server-side, not only in the UI.
- **Runnable agents:** `RUNNABLE_AGENT_KEYS = ["seo", "content", "ads"]`. Sonic waits for Plan 3b; it is never offered in the UI or accepted by an action.
- **Safe mode (spec §5.13):**
  - `OUTBOUND_MODE` stays the guard. Under `off`/`test` the agent worker starts only with `AGENTS=on`; otherwise sends are refused with `Agents are not running right now.`
  - Drive writes are allowed under `off`/`test` only for agent deliverables (reason `agent-deliverable`) and only with `AGENTS=on`.
  - WordPress is refused under `off`, allowlist-only under `test`.
- **Errors shown to agency staff:** only fixed public messages (Task 3's `publicAgentError`). Never the raw sidecar text, `AgentToolCall.error`, stack traces or internal paths.
- **Files:** never relay sidecar `done.files` base64 to the browser. Files are stored server-side (`AgentFile`) and the browser gets names, sizes and a download route.
- **Text:** nothing agency-facing says "Magnet", "MagnetOS", "Reporting CEO" or `info@team.marketing`. Agent display names come from `AGENT_LABELS` (`src/lib/agency-agents/brain-profile.ts`).
- **UI:** light and dark mode, semantic tokens only (`bg-card`, `text-foreground`, `border-border`, `text-muted-foreground`); cards `rounded-2xl border border-border bg-card`; follow `docs/ui-patterns.md`.
- **Migrations:**
  - Never `prisma migrate dev`.
  - Write `migration.sql` with the Write tool, confirm `.env` points at `platform_dev`, apply with `npx prisma migrate deploy`, then `npx prisma generate`.
  - Additive only.
- **Tests run with:**
  - `npx jest --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns='[.]integration[.]test[.]ts$' -- <paths>`
  - Tests are `.ts` files (node environment, no jsdom). UI logic is tested through pure helpers.
  - Before each task's last commit, run `npx tsc --noEmit` and `npm run lint`. Before the final task's commit, also run the full unit suite.
- **Commits:**
  - Lowercase prefixes.
  - Stage specific files only, never `.claude/settings.local.json`.
  - Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Decisions this plan makes (spec §9 leaves them to the builder)

1. **Chat models.**
   - `AgentChat` is a third tenant **carrier**: it holds `agencyId` itself and an optional client. It follows `Project`'s pattern: a composite FK `[clientAccountId, agencyId] → ClientAccount [id, agencyId]`, and `tenantDb` forces `agencyId` on create and refuses changing it.
   - `AgentChatMessage` and `AgentFile` hang off it.
   - `AgentUsage` is platform-only.
   - Spec's `BrainSuggestion` is the existing `AgentProposal`. The spec's `AgencyPlaybook` is the existing `Agency.agentPlaybook`, and the portal already has a Playbook settings tab, so neither is rebuilt.
2. **Run state lives on the assistant message:**
   - `status QUEUED | RUNNING | DONE | FAILED | STOPPED`, plus `startedAt`, `finishedAt` and `error`. The `error` field holds a public message only.
   - One run per chat at a time.
3. **Memory:**
   - With `chat.sidecarSessionId`, the worker sends `resume: { sessionId, prompt: <new text> }` and, as the fallback `prompt`, the transcript plus the new text. The runner falls back by itself when the session is gone.
   - The transcript is the last 12 messages, capped at 16,000 characters, oldest dropped first.
4. **Concurrency:**
   - Worker concurrency is `AGENT_MAX_CONCURRENT` (default 2).
   - Per agency, one run at a time, except the house agency, which gets `AGENT_HOUSE_CONCURRENT` (default 3). This is enforced with an in-process counter; a busy agency's job is delayed 5 s (`moveToDelayed` + `DelayedError`). The single-instance caveat is documented.
5. **Usage and caps:**
   - A run counts when the worker starts it.
   - The default cap is `SystemSettings.agentDefaultMonthlyRunCap` (200), with a per-agency override in `Agency.agentMonthlyRunCap`. The house agency has no cap.
   - The month is UTC `YYYY-MM`. Image caps wait for `generate_image` (not in this plan).
6. **Linking work to a reply:** `AgentDeliverable` and `AgentProposal` gain a nullable `messageId`. At the end of a run, the worker sets it on rows with the run's `chatId`, a null `messageId` and `createdAt ≥ startedAt`.
7. **Agency-level client chip (§5.6):** deliverable and proposal cards show the client's name. There is no separate chip.
8. **The team:**
   - The team uses the same screens through the portal as a team viewer.
   - The team Clients table action goes through `/admin/agencies/<agencyId>/clients/<clientId>?agents=1`, which already opens the agency and redirects; it now keeps `agents`.
   - There is no separate team chat code.
9. **Local checks:** the sidecar runner does not run on Windows. `scripts/dev-agent-runner.ts` (Task 9) serves `POST /platform/agent` on `127.0.0.1` for local end-to-end checks; it is never used in production.
10. **Brain fill carry:**
    - Portal "Fill from website" (single and bulk) is gated by `tool:agents` and counts against the monthly cap: one run per client filled.
    - Moving fills onto the job queue stays a follow-up, recorded in the roadmap.

## Review Focus

1. **Double send / double click on Send:** a second send while a run is QUEUED or RUNNING is refused with `This chat is already running.`, not queued twice (Task 5 test).
2. **Browser opens the stream after frames were sent, or reconnects:** the UI must still end in the right state. The SSE route first sends a `snapshot` event with the message's current status and content (Task 5 test). The panel reloads the chat on `done` and `error` (Task 7 helper test).
3. **Run killed mid-way (deploy, crash):** a message left RUNNING over 30 minutes shows as failed. `getAgentChat` marks it FAILED with `The agent stopped before finishing. Please try again.` (Task 5 test).
4. **Agency B probing agency A by id:** chat, message, deliverable, proposal, file download and SSE route all return the same not-found answer for a foreign id and a missing one (Tasks 5 and 6 tests).
5. **Huge or odd agent output:**
   - A reply over 100,000 characters is cut, with a note.
   - Files are stored only with names matching `^[a-z0-9][a-z0-9._-]{0,120}$`, at most 5 MB each, 10 MB per run and 20 files; others are listed as skipped.
   - The file route answers with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` (Tasks 3 and 6 tests).

---

### Task 1: Models and migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261222000000_agent_chat/migration.sql`
- Modify: `src/lib/tenant/model-paths.ts`, `src/lib/tenant/db.ts`
- Test: `src/lib/tenant/__tests__/agent-chat-tenant.test.ts`

**Interfaces:**
- Produces (Prisma):
  - `enum AgentChatRole { USER ASSISTANT }`
  - `enum AgentRunStatus { QUEUED RUNNING DONE FAILED STOPPED }`
  - `model AgentChat`: `id String @id @default(cuid())`, `agencyId String`, `clientAccountId String?`, `agentKey String`, `title String`, `sidecarSessionId String?`, `createdById String`, `createdAt`, `updatedAt @updatedAt`. Relations:
    - `agency Agency @relation("AgencyAgentChats", fields:[agencyId], references:[id], onDelete: Cascade)`;
    - `clientAccount ClientAccount? @relation(fields:[clientAccountId, agencyId], references:[id, agencyId], onUpdate: Cascade, onDelete: Cascade)`;
    - `messages AgentChatMessage[]`, `files AgentFile[]`.

    Indexes `@@index([agencyId, agentKey, updatedAt])` and `@@index([clientAccountId, agentKey, updatedAt])`.
  - `model AgentChatMessage`: `id`, `chatId` (relation `chat AgentChat`, cascade), `role AgentChatRole`, `content String @default("")`, `toolEvents Json @default("[]")`, `status AgentRunStatus?` (null for USER), `startedAt DateTime?`, `finishedAt DateTime?`, `error String?`, `createdById String?`, `createdAt`, `files AgentFile[]`. Index `@@index([chatId, createdAt])` and `@@index([status, startedAt])`.
  - `model AgentFile`: `id`, `chatId` (relation `chat`, cascade), `messageId` (relation `message AgentChatMessage`, cascade), `name String`, `size Int`, `mimeType String`, `data Bytes`, `createdAt`. Index `@@index([chatId, name])`.
  - `model AgentUsage`: `id`, `agencyId String`, `month String`, `runs Int @default(0)`, `runSeconds Int @default(0)`, `updatedAt`. Unique on `[agencyId, month]`. No relations.
  - `AgentDeliverable` and `AgentProposal` gain `messageId String?` with `@@index([messageId])`. No FK, matching the existing bare `chatId`.
  - `Agency` gains `agentMonthlyRunCap Int?` and `agentChats AgentChat[] @relation("AgencyAgentChats")`. `ClientAccount` gains `agentChats AgentChat[]`.
  - `SystemSettings` gains `agentsLaunched Boolean @default(false)` and `agentDefaultMonthlyRunCap Int @default(200)`.
- Produces (tenant):
  - `TenantCarrier` becomes `"ClientAccount" | "Project" | "AgentChat"`.
  - `PARENTS` gains `AgentChat: ["clientAccount", "clientAccountId", "ClientAccount"]`, `AgentChatMessage: ["chat", "chatId", "AgentChat"]` and `AgentFile: ["chat", "chatId", "AgentChat"]`.
  - `AgentUsage` goes in `PLATFORM_ONLY_MODELS`.

- [ ] **Step 1: Write the failing test** `agent-chat-tenant.test.ts`. Mirror how the existing Project tests drive `tenantDb` (mock or test client, as `src/lib/tenant/__tests__/scope.test.ts` does):
  - `"AgentChat is a carrier"`: `TENANT_MODELS.AgentChat.carrier === "AgentChat"` and `TENANT_MODELS.AgentChat.path` is `[]`.
  - `"AgentChatMessage reaches AgentChat"`: `TENANT_MODELS.AgentChatMessage.path` equals `["chat"]`, carrier `"AgentChat"`; the same for `AgentFile`.
  - `"create forces the agency"`: an `agentChat.create` through `tenantDb("agA")` with `agencyId: "agB"` throws `TenantModelError` with "A chat can only be created for this agency".
  - `"create without a client is allowed"`: an agency-level chat with `clientAccountId` omitted is created with `agencyId` set to `"agA"`.
  - `"update can't move a chat"`: an update with `agencyId` throws.
  - `"AgentUsage is platform only"`: `PLATFORM_ONLY_MODELS` includes `"AgentUsage"`.
- [ ] **Step 2: Run** it and `src/lib/tenant/__tests__/model-paths.test.ts`. Expected: FAIL.
- [ ] **Step 3: Edit `schema.prisma`, `model-paths.ts` and `db.ts`.**
  - In `db.ts`, `AgentChat` gets the same create and update handling as `Project`. A create with a `clientAccountId` still runs `assertParentOwned`. A create without one is allowed and only gets `agencyId` set.
  - The carrier filter for `AgentChat` is its own `agencyId`.
- [ ] **Step 4: Write** `migration.sql` with the Write tool. Use only `CREATE TYPE`, `CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE … ADD COLUMN` and `ADD CONSTRAINT … FOREIGN KEY`. Then run `npx prisma migrate deploy` and `npx prisma generate`. Expected: "1 migration applied". On drift, stop and report.
- [ ] **Step 5: Run** the two tests, `src/lib/tenant/__tests__`, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(agents): chat, message, file and usage models`.

### Task 2: Caps, usage, feature keys and the launch switch

**Files:**
- Create: `src/lib/agency-agents/usage.ts`, `src/lib/agency-agents/launch.ts`, `src/actions/agency-agents-admin.ts`
- Modify: `src/lib/agency-agents/features.ts`, `src/actions/agencies.ts` (`setAgencyFeatures`, agency create), `src/components/admin/agencies/AgencyFeatures.tsx`
- Test: `src/lib/agency-agents/__tests__/usage.test.ts`, `src/lib/agency-agents/__tests__/launch.test.ts`, extend `src/components/admin/agencies/__tests__/agency-features.test.ts`

**Interfaces:**
- Produces:
  - `RUNNABLE_AGENT_KEYS: readonly ["seo", "content", "ads"]` and `type RunnableAgentKey`, in `features.ts`.
  - `usageMonth(now?: Date): string`, the UTC `YYYY-MM`.
  - `agentRunCapBlock(agencyId: string, now?: Date): Promise<string | null>`. It returns `"Your agency has used this month's agent runs."` at or over the cap, and `null` for the house agency or under the cap.
  - `recordAgentRun(agencyId: string, runSeconds: number, now?: Date): Promise<void>`: an upsert that increments `runs` by 1 and `runSeconds`.
  - `agentUsageSummary(agencyId: string, now?: Date): Promise<{ runs: number; cap: number | null }>`.
  - `agentsLaunched(): Promise<boolean>`.
  - `launchAgents(): Promise<{ agencies: number }>`: sets the switch and adds `tool:agents` and all four `agent:*` keys to every agency's `features`, without duplicates.
  - `defaultFeaturesForNewAgency(base: string[]): Promise<string[]>`: adds the agent keys when launched.
  - Server actions:
    - `setAgentsLaunched(on: boolean): Promise<{ ok: true } | { error: string }>`, ADMIN only. Turning it off only clears the switch.
    - `setAgencyAgentRunCap(agencyId: string, cap: number | null): Promise<{ ok: true } | { error: string }>`, ADMIN or MANAGER. `cap` is an integer from 0 to 100000, or null.

- [ ] **Step 1: Write failing tests:**
  - `usage.test.ts` (prisma mocked as in `src/lib/agency-agents/__tests__/run-context.test.ts`):
    - the house agency is never blocked;
    - the default cap of 200 is used when `agentMonthlyRunCap` is null;
    - an override of 5 blocks at `runs === 5` with the exact message;
    - `usageMonth(new Date("2026-12-31T23:30:00Z")) === "2026-12"`;
    - `recordAgentRun` upserts on `agencyId_month`.
  - `launch.test.ts`:
    - `launchAgents` adds the 5 keys once (running it twice leaves no duplicates) and sets `agentsLaunched`;
    - `defaultFeaturesForNewAgency(["tool:lsa"])` returns the input unchanged before launch and adds the 5 keys after.
  - `agency-features.test.ts`: `setAgencyFeatures` keeps `tool:agents` and `agent:seo` in the saved list.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The known-keys list in `setAgencyFeatures` gains `AGENTS_FEATURE` and `AGENT_FEATURE_KEYS`.
  - `AgencyFeatures.tsx` shows an "AI agents" group (the whole feature, plus SEO, Content and Ads; Sonic is left out) with one-line descriptions.
  - Agency create uses `defaultFeaturesForNewAgency`.
  - Keep the house exception in `agentAccessBlock`.
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): run caps, usage and the launch switch`.

### Task 3: Run pipeline

**Files:**
- Create: `src/lib/agency-agents/chat-run.ts`, `src/lib/agency-agents/chat-events.ts`, `src/lib/agency-agents/run-registry.ts`
- Test: `src/lib/agency-agents/__tests__/chat-run.test.ts`, `src/lib/agency-agents/__tests__/chat-events.test.ts`

**Interfaces:**
- Consumes:
  - `runAgencyAgent`, `agentChannelFor` and `AgentRunResult` (`sidecar-run.ts`);
  - `signAgentRunToken` (`run-token.ts`);
  - `agentAccessBlock` and `RUNNABLE_AGENT_KEYS`;
  - Task 2's `recordAgentRun` and `agentRunCapBlock`;
  - `broadcastRunEvent` (`src/lib/agents/skills/run-broadcaster.ts`);
  - `AGENT_LABELS`.
- Produces:
  - In `chat-events.ts`:
    - `type ChatEvent`, one of:
      - `{ type: "snapshot"; status: string; content: string }`
      - `{ type: "status"; text: string }`
      - `{ type: "text"; text: string }`
      - `{ type: "done"; messageId: string }`
      - `{ type: "error"; message: string }`
    - `chatChannel(chatId: string): string`, which returns `` `agent-chat:${chatId}` ``.
    - `condenseFrame(frame: unknown): ChatEvent | null`. It maps:
      - `queued` to `status "Waiting for a free slot…"`;
      - claude `assistant` text blocks to `text`;
      - `tool_use` blocks to `status`, using `TOOL_STATUS` (`list_clients` "Looking at your clients…", `get_client` "Reading the client's Brain…", `get_client_analytics` "Checking analytics…", `get_rankings` "Checking rankings…", `list_tasks` "Checking tasks…", `list_past_work` "Checking past work…", `propose_deliverable` "Saving a draft…", `propose_brain_update` "Suggesting a Brain update…", `propose_task` "Suggesting a task…", `WebSearch` "Searching the web…", `WebFetch` "Reading a web page…", `Write` "Writing a file…", `Skill` "Using a skill…"; anything else returns `null`);
      - `ping`, `started`, `dequeued`, `done`, `error`, `result` and `user` frames to `null`.

      It strips the `mcp__agency-agents__` prefix before the lookup.
  - In `chat-run.ts`:
    - `publicAgentError(err: unknown): string`. Use fixed strings:
      - for a sidecar 409, `This chat is already running.`;
      - for a sidecar 503 or a missing runner/MCP URL, `The agent runner isn't available right now. Please try again later.`;
      - for a timeout, `The agent took too long and was stopped.`;
      - for a cancel, `Stopped.`;
      - otherwise `Something went wrong. Please try again.`

      The raw error goes to `console.error` only.
    - `buildTranscript(messages: { role: "USER" | "ASSISTANT"; content: string }[], newText: string): string`: the last 12 earlier messages, capped at 16,000 characters with the oldest dropped first, formatted as `User: …` / `Agent: …` blocks and ending with `User: <newText>`.
    - `runChatMessage(messageId: string, deps?: { run?: typeof runAgencyAgent; now?: () => Date }): Promise<void>`.
  - In `run-registry.ts`:
    - `registerRun(messageId: string): AbortController`, `abortRun(messageId: string): boolean` and `unregisterRun(messageId: string): void`;
    - `acquireAgencySlot(agencyId: string, isHouse: boolean): boolean` and `releaseAgencySlot(agencyId: string): void`, with limits from `AGENT_HOUSE_CONCURRENT` (default 3) and 1 for other agencies.

`runChatMessage` steps:
1. Load the message, its chat and the chat's agency (raw prisma; the worker is platform code).
2. Skip if the status isn't QUEUED.
3. Re-check `agentAccessBlock`, the agent being runnable, and `agentRunCapBlock`. On a block, mark the message FAILED with that message and broadcast `error`.
4. Mark it RUNNING with `startedAt`, call `recordAgentRun(agencyId, 0)`, and broadcast `status "Starting…"`.
5. Build `prompt`:
   - for a client chat, the line `The client for this chat is <businessName> (clientAccountId <id>).`, then `buildTranscript(...)`;
   - for an agency-level chat, the line `This is an agency-level chat: no client is chosen yet.`, then the transcript.
   - Set `resume` only when `chat.sidecarSessionId` is set.
6. Mint a 30-minute token `{ agencyId, clientAccountId, chatId, agentKey }`.
7. Call `run(...)` with `runId = messageId`, `channel = agentChannelFor(agency)`, the abort signal from `registerRun`, and an `onFrame` that condenses each frame and broadcasts non-null events. Text events are also appended to an in-memory buffer, written to `content` at most every 2 s.
8. On success:
   - save `content` = result (cut at 100,000 characters with `\n\n[Reply shortened]`), `status DONE`, `finishedAt`, and `toolEvents` (the status lines);
   - set `chat.sidecarSessionId`;
   - store files as `AgentFile` rows. Apply the name rule, the 5 MB / 10 MB / 20-file limits and the mime type from the extension (`.md` text/markdown, `.html` text/html, `.txt` text/plain, `.csv` text/csv, `.json` application/json, `.png` image/png, `.jpg`/`.jpeg` image/jpeg, `.webp` image/webp, else application/octet-stream).
   - link deliverables and proposals (Decision 6);
   - add `runSeconds`;
   - broadcast `done`.
9. On failure: `status FAILED` (or STOPPED when the user aborted), `error = publicAgentError(err)`, and broadcast `error`.
10. Always `unregisterRun`.

- [ ] **Step 1: Write failing tests.**
  - `chat-events.test.ts`:
    - a sidecar `queued` frame gives the waiting status;
    - an assistant frame with text gives a `text` event;
    - a `tool_use` named `mcp__agency-agents__get_rankings` gives "Checking rankings…";
    - an unknown tool gives null;
    - `done` gives null.
  - `chat-run.test.ts` (prisma mocked, `run` injected):
    - **happy path:** the status ends DONE, the session id is saved, two files are stored and an invalid name `../x.md` lands in skipped, deliverables are linked by `messageId`, and `recordAgentRun` is called.
    - **resume:** with `sidecarSessionId: "s1"` the call has `resume.sessionId === "s1"` and `resume.prompt` equal to the new text.
    - **feature off:** status FAILED with `"This agent is off for this agency."` and `run` is never called.
    - **cap reached:** FAILED with the cap message.
    - **errors:** a run throwing `new Error("/app/secret stderr")` stores `Something went wrong. Please try again.`, and `"/app/secret"` appears nowhere in the update calls.
    - **stopped:** an abort stores STOPPED with `Stopped.`
    - **not queued:** a message whose status isn't QUEUED is skipped without a call.
    - **long reply:** a 150,000-character result is cut and ends with `[Reply shortened]`.
    - `buildTranscript` keeps at most 12 messages and 16,000 characters.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the three files.
- [ ] **Step 4: Run** the tests and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): chat run pipeline`.

### Task 4: Queue, worker and the `AGENTS=on` carve-out

**Files:**
- Create: `src/lib/agency-agents/queue.ts`, `src/lib/agency-agents/worker.ts`
- Modify: `src/lib/platform/outbound.ts`, `src/instrumentation.ts`, `docs/environment-variables.md`, `CLAUDE.md` (safe-mode paragraph), `docs/superpowers/specs/2026-12-01-platform-operations-design.md` (one paragraph)
- Test: `src/lib/agency-agents/__tests__/agent-queue.test.ts`, `src/lib/platform/__tests__/outbound-agents.test.ts`

**Interfaces:**
- Produces:
  - In `outbound.ts`:
    - `agentsCarveOut(): boolean`: `process.env.AGENTS === "on"`.
    - `agentWorkerExpected(): boolean`: true when the mode is `live`, or `agentsCarveOut()` is true.
    - `assertOutboundAllowed(channel, target, opts?: { reason?: "agent-deliverable" })` and `outboundAllowed(channel, target, opts?)`. Under `off` or `test`, `channel === "drive"` with reason `agent-deliverable` and `agentsCarveOut()` passes; everything else is unchanged.
  - In `queue.ts`:
    - `AGENCY_AGENT_QUEUE = "agency-agent"` and `type AgencyAgentJob = { messageId: string }`;
    - `enqueueAgentRun(messageId: string): Promise<void>`: `jobId` `run:<messageId>`, attempts 1, `removeOnComplete` and `removeOnFail` 200. When Redis is down it falls back inline, as `src/lib/email-replies/queue.ts` does.
  - In `worker.ts`, `startAgencyAgentWorker(): Worker`:
    - concurrency is `AGENT_MAX_CONCURRENT` (default 2), on `getWorkerRedisConnection()`;
    - the processor loads the agency id. If `acquireAgencySlot` fails, it calls `job.moveToDelayed(Date.now() + 5000, token)` and throws `DelayedError`;
    - otherwise it runs `runChatMessage` and releases the slot in `finally`.
  - `instrumentation.ts`:
    - In each non-live branch (backfill, fetch-only, plain off), when `agentsCarveOut()` is true and `redisMissingInProduction()` is false, start only `startAgencyAgentWorker()` and log `OUTBOUND_MODE=<mode> + AGENTS=on: agent worker started`.
    - In live, start it with the other workers under `if (!skipWorkers)`.

- [ ] **Step 1: Write failing tests:**
  - `outbound-agents.test.ts`:
    - under `off` with `AGENTS=on`, `outboundAllowed("drive", "f1", { reason: "agent-deliverable" })` is true;
    - under `off` with `AGENTS` unset it is false;
    - `outboundAllowed("drive", "f1")` with no reason is false under `off` with `AGENTS=on`;
    - `assertOutboundAllowed("wordpress", "https://x.test")` throws under `off` with `AGENTS=on`;
    - `agentWorkerExpected()` is true for `live`, true for `off` with `AGENTS=on`, and false for `off` alone.
  - `agent-queue.test.ts`:
    - `enqueueAgentRun` adds the job with id `run:m1`;
    - when `add` rejects, it runs `runChatMessage("m1")` inline;
    - the worker processor delays when the agency slot is taken, and releases the slot after a run that throws.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, plus the docs:
  - `AGENTS`, `AGENT_MAX_CONCURRENT`, `AGENT_HOUSE_CONCURRENT` and `AGENT_MCP_URL` rows in `environment-variables.md`;
  - one sentence on `AGENTS=on` in CLAUDE.md's safe-mode bullet, next to `ANALYTICS_FETCH`;
  - the carve-out in the operations design.
- [ ] **Step 4: Run** the tests, the existing `src/lib/platform/__tests__/outbound.test.ts` and `send-guards*.test.ts`, then `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agency-agent queue, worker and AGENTS=on carve-out`.

### Task 5: Chat actions and the event stream

**Files:**
- Create: `src/actions/agency-agent-chat.ts` (`"use server"`), `src/app/api/agency-agents/chats/[chatId]/events/route.ts`, `src/lib/agency-agents/chat-read.ts`
- Modify: `src/actions/__tests__/portal-write-guard.test.ts` (register the new writes)
- Test: `src/lib/agency-agents/__tests__/chat-actions.test.ts`, `src/app/api/agency-agents/chats/[chatId]/events/__tests__/route.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4, `portalAuth`, `requirePortalWrite`, `tenantDb`, `subscribeRun`/`unsubscribeRun`, `missingForAgent` and `AGENT_LABELS` (`brain-profile.ts`).
- Produces:
  - In `chat-read.ts`, types for the UI:
    - `type ChatSummary = { id: string; title: string; agentKey: RunnableAgentKey; clientAccountId: string | null; updatedAt: string }`
    - `type ChatMessageView = { id: string; role: "USER" | "ASSISTANT"; content: string; status: string | null; error: string | null; statusLines: string[]; createdAt: string; files: { id: string; name: string; size: number }[]; deliverables: DeliverableView[]; proposals: ProposalView[] }`
    - `type DeliverableView = { id: string; kind: string; title: string; body: string; clientAccountId: string; clientName: string; files: { id: string; name: string; size: number }[]; driveUrl: string | null; wordpressPostId: string | null; canWordPress: boolean; createdAt: string }`
    - `type ProposalView = { id: string; kind: "BRAIN_UPDATE" | "TASK"; summary: string; detail: string; clientAccountId: string; clientName: string; status: string }`
    - `type ChatView = { chat: ChatSummary; messages: ChatMessageView[]; running: boolean; canWrite: boolean; missingBrain: string[] }`
  - Server actions, each returning `T | { error: string }`:
    - `listAgentChats(input: { clientAccountId: string | null; agentKey: string })`: the latest 30 `ChatSummary` rows for that client (or the agency level) and agent.
    - `createAgentChat(input: { clientAccountId: string | null; agentKey: string })`: `{ chatId }`. The title is `New chat`; the first send renames it to the first 60 characters.
    - `getAgentChat(chatId: string)`: `ChatView`. A message RUNNING or QUEUED for over 30 minutes is first marked FAILED with `The agent stopped before finishing. Please try again.`
    - `sendAgentMessage(input: { chatId: string; text: string })`: `{ messageId }`. The text is 1 to 8,000 characters.

      Checks, in order: `requirePortalWrite`; chat found through `tenantDb`; `agentWorkerExpected()`, else `Agents are not running right now.`; `agentAccessBlock`; `agentRunCapBlock`; no QUEUED/RUNNING message, else `This chat is already running.`

      Then it creates the USER row and a QUEUED ASSISTANT row, touches the chat, and calls `enqueueAgentRun`.
    - `stopAgentRun(chatId: string)`: `{ ok: true }`. It marks a QUEUED message STOPPED, or aborts a RUNNING one through `abortRun`.
    - `listClientDeliverables(clientAccountId: string)`: the latest 50 `DeliverableView` rows.
    - `getAgentUsage()`: `{ runs; cap }`, for team viewers only (portalAuth `viewer === "team"`), otherwise an error.
  - Route `GET /api/agency-agents/chats/[chatId]/events`:
    - It calls `portalAuth()`, and answers 404 (`{ error: "Not found" }`) when there is no session or the chat isn't found through `tenantDb(me.agencyId)`.
    - Otherwise it opens an SSE stream subscribed to `chatChannel(chatId)`. The first event is `snapshot`, with the latest assistant message's status and content. A `: ping` comment follows every 25 s.
    - It unsubscribes on cancel.

- [ ] **Step 1: Write failing tests:**
  - `chat-actions.test.ts` (portalAuth, `requirePortalWrite`, tenantDb, queue and outbound mocked):
    - **refusals:**
      - a send for a MEMBER team viewer returns the read-only error;
      - a send with `AGENTS` unset under `off` returns `Agents are not running right now.`;
      - a second send while a message is QUEUED returns `This chat is already running.`;
      - a send for agency B's chat id from agency A returns the not-found error, identical to a missing id;
      - `createAgentChat` with `agentKey: "sonic"` is refused;
      - a client chat for another agency's client is refused.
    - **happy path:** two rows created and `enqueueAgentRun` called with the ASSISTANT row id.
    - **stale run:** `getAgentChat` turns a 31-minute-old RUNNING message into FAILED with the exact text.
  - `route.test.ts`:
    - an unauthenticated request gets a 404;
    - a foreign chat gets a 404;
    - a stream's first chunk is a `snapshot` event.
  - Add the new actions to `portal-write-guard.test.ts`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): chat actions and event stream`.

### Task 6: Deliverable and proposal actions

**Files:**
- Create: `src/lib/agency-agents/deliver.ts`, `src/actions/agency-agent-work.ts` (`"use server"`), `src/app/api/agency-agents/files/[fileId]/route.ts`
- Modify: `src/lib/wordpress/client.ts` (add `wpCreateDraft`), `src/lib/blog/video/drive.ts` (thread `reason` through `ensureFolder` and `uploadReplace` to `assertOutboundAllowed`)
- Test: `src/lib/agency-agents/__tests__/deliver.test.ts`, `src/lib/wordpress/__tests__/wp-draft.test.ts`, `src/app/api/agency-agents/files/[fileId]/__tests__/route.test.ts`

**Interfaces:**
- Produces:
  - `wpCreateDraft(creds: WpCreds, input: { type: "post" | "page"; title: string; html: string }): Promise<{ id: number; editUrl: string }>`: posts `status: "draft"` to `/wp-json/wp/v2/posts` or `/pages` through `wpFetch`, which keeps the outbound guard. `editUrl` is `<siteUrl>/wp-admin/post.php?post=<id>&action=edit`.
  - `saveDeliverableToDrive(agencyId: string, deliverableId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }>`:
    - the folder is `clientDriveRoot(clientId)` / `AI agents` / `<Agent label>` / `<YYYY-MM-DD> <title>` (title cut to 80 characters, `/` and `\` replaced);
    - the Doc is `title`, uploaded as `text/html` from `renderMarkdownToHtml(body)` with `convertTo: GOOGLE_DOC`;
    - every stored file of the deliverable is uploaded as-is, all with reason `agent-deliverable`;
    - it stores `driveFileId`.

    Errors: `NO_DRIVE_FOLDER_MESSAGE`; `plainDriveError(e)`; a blocked write gives `Saving to Drive is off right now.`
  - `sendDeliverableToWordPress(agencyId: string, deliverableId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }>`:
    - only for `BLOG_POST` and `PAGE`. The creds come from `getBlogWpCreds`, read with raw prisma after the tenant check;
    - with no creds it returns `Add the WordPress login in Blog settings.`;
    - the HTML is `sanitizeBlogHtml(renderMarkdownToHtml(body))`;
    - it stores `wordpressPostId`.

    `OutboundBlockedError` gives `Sending to WordPress is off right now.`
  - `acceptProposal(agencyId: string, proposalId: string, userId: string)` and `dismissProposal(...)`, each returning `{ ok: true } | { ok: false; error: string }`:
    - `BRAIN_UPDATE` applies through the existing portal Brain save path (`src/actions/portal-brain.ts` helpers / `src/lib/clients/brain*`). The payload `{ section, text, mode }`, appended to the text section or added as list lines, is validated by `clientBrainSchema` and stamped like other saves.
    - `TASK` needs `tool:tasks` and creates a task in the client's project through the same helper the portal task create action uses (find it under `src/actions/` for agency tasks).
    - Both set `status`, `decidedById` and `decidedAt`. A proposal already decided returns `Already decided.`
  - Server actions in `agency-agent-work.ts`: `saveAgentDeliverableToDrive(id)`, `sendAgentDeliverableToWordPress(id)`, `acceptAgentProposal(id)` and `dismissAgentProposal(id)`. Each calls `requirePortalWrite`, finds the row through `tenantDb(me.agencyId)` (else `Not found.`), checks `agentAccessBlock` with the row's `agentKey`, then calls the lib.
  - `GET /api/agency-agents/files/[fileId]`: `portalAuth()`, then the file through `tenantDb`, else 404. The response sets `Content-Type` (the stored mime type), `Content-Disposition: attachment; filename="<name>"`, `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store`.

- [ ] **Step 1: Write failing tests:**
  - `deliver.test.ts` (Drive and WP functions mocked, real `outbound.ts`):
    - under `off` with `AGENTS=on`, a Drive save reaches `uploadReplace` with reason `agent-deliverable` and stores `driveFileId`;
    - under `off` without `AGENTS`, it returns `Saving to Drive is off right now.`;
    - a WordPress send under `off` returns `Sending to WordPress is off right now.`;
    - no creds returns the Blog settings message;
    - an `AUDIT` deliverable can't go to WordPress;
    - the proposal tests: accepting twice gives `Already decided.`; a TASK without `tool:tasks` is refused; a BRAIN_UPDATE appends to the section and keeps the other sections.
  - `wp-draft.test.ts`: the body has `status: "draft"`, a page goes to `/pages`, and under `off` it throws `OutboundBlockedError`.
  - `route.test.ts` (files): a foreign file gets a 404, and the headers include `nosniff` and `attachment`.
  - Add the four actions to `portal-write-guard.test.ts`.
  - Extend `src/lib/platform/__tests__/send-guards-more.test.ts`: `ensureFolder` without a reason is still refused under `off` with `AGENTS=on`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, the blog Drive tests (`src/lib/blog/__tests__`), `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): save to Drive, WordPress drafts and proposal decisions`.

### Task 7: Chat UI components

**Files:**
- Create in `src/components/agency-agents/`:
  - `chat-state.ts`, the pure helpers;
  - `AgentChatPanel.tsx`, `AgentTabs.tsx`, `AgentChatSheet.tsx`;
  - `DeliverableCard.tsx`, `ProposalCard.tsx`, `Markdown.tsx`.
- Test: `src/components/agency-agents/__tests__/chat-state.test.ts`

**Interfaces:**
- Consumes: Task 5's actions and types, and Task 6's actions.
- Produces:
  - `chat-state.ts`:
    - `type LiveRun = { messageId: string | null; statusLine: string | null; text: string; ended: "done" | "error" | null; error: string | null }`;
    - `applyChatEvent(run: LiveRun, e: ChatEvent): LiveRun`. `snapshot` sets the text when it is longer than the current text; `status` sets the line; `text` appends; `done`/`error` set `ended`;
    - `shouldReload(run: LiveRun): boolean`, true once ended;
    - `fileSizeLabel(bytes: number): string`, e.g. "3.4 KB";
    - `kindLabel(kind: string): string`, e.g. `BLOG_POST` → "Blog post".
  - `Markdown({ children }: { children: string })`: `react-markdown` + `remark-gfm` with the `pre` and `code` wrap overrides used in `src/components/agents/AgentChat.tsx`.
  - `AgentTabs({ agents, active, onChange }: { agents: RunnableAgentKey[]; active: RunnableAgentKey; onChange: (k: RunnableAgentKey) => void })`: a vertical tab list with labels from `AGENT_LABELS`.
  - `AgentChatPanel({ clientAccountId, agentKey, canWrite }: { clientAccountId: string | null; agentKey: RunnableAgentKey; canWrite: boolean })`:
    - The header has a past-chats `Select` (from `listAgentChats`) and a New chat button.
    - A "Missing from Brain: …" hint shows when `missingBrain` is not empty, linking to the Setup tab for client chats.
    - The message list renders through `Markdown`. Assistant messages show their files as download links (`/api/agency-agents/files/<id>`), then the DeliverableCards and ProposalCards.
    - While running there is a status line with a spinner and a Stop button. The composer (Textarea + Send, Enter sends, Shift+Enter adds a new line) is disabled while running or when `!canWrite`, which shows `TEAM_READ_ONLY`.
    - After a send it opens `EventSource('/api/agency-agents/chats/<id>/events')`, applies events and reloads the chat through `getAgentChat` when `shouldReload` is true.
    - The first send in a new chat creates the chat first.
  - `DeliverableCard({ d, canWrite })`:
    - It shows the kind chip, the title, the client name, a collapsed preview (first 600 characters, Show more) and the file list.
    - Buttons: Copy (`navigator.clipboard.writeText(body)`, sonner toast "Copied"), Save to Drive (shows "Open in Drive" when `driveUrl` is set) and Send to WordPress (only for blog posts and pages; disabled with a tooltip when `!canWordPress`).
    - Results are shown as toasts.
  - `ProposalCard({ p, canWrite })`: the summary, a detail preview, and Accept / Dismiss, or a status chip once decided.
  - `AgentChatSheet({ open, onOpenChange, clientAccountId, businessName, agents, canWrite, initialAgent? })`:
    - It uses `Sheet` with `SheetContent className="!w-full !max-w-[min(1100px,95vw)] p-0 flex flex-col gap-0 sm:!max-w-[min(1100px,95vw)]"`.
    - The title is `AI agents — <businessName>`. `AgentTabs` sits on the left and the `AgentChatPanel` on the right.
    - With no agents it shows the empty text `AI agents are off for this agency.`

- [ ] **Step 1: Write the failing test** `chat-state.test.ts`:
  - text events append in order;
  - a `snapshot` with longer content replaces shorter live text and never shortens it;
  - `done` sets `ended` and `shouldReload`;
  - `fileSizeLabel(3482) === "3.4 KB"`;
  - `kindLabel("AD_COPY") === "Ad copy"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and components. Use semantic tokens only; user bubbles are `bg-primary/10`, agent bubbles `bg-card border border-border`.
- [ ] **Step 4: Run** the test, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): chat panel, sheet and work cards`.

### Task 8: Wire the screens

**Files:**
- Modify:
  - `src/components/analytics/clients/ClientsTable.tsx`, `ClientsAdminView.tsx`;
  - `src/app/(portal)/portal/clients/[clientId]/page.tsx`;
  - `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/route.ts`;
  - `src/components/portal/portal-nav.ts`, `src/app/(portal)/portal/layout.tsx`.
- Create: `src/app/(portal)/portal/agents/page.tsx`, `src/components/agency-agents/ClientAgentsButton.tsx`, `src/components/agency-agents/ClientDeliverablesCard.tsx`, `src/components/agency-agents/AgentUsageCard.tsx`, `src/lib/agency-agents/enabled.ts`
- Test: `src/lib/agency-agents/__tests__/enabled.test.ts`, extend `src/components/portal/__tests__/portal-sidebar.test.ts`

**Interfaces:**
- Produces:
  - `enabledAgents(agency: { kind: string; features: string[] }): RunnableAgentKey[]`: the runnable keys `agentAccessBlock` lets through, in the order SEO, Content, Ads.
  - `PortalNavOptions` gains `agents: boolean`. `portalNav` adds `{ title: "AI agents", href: "/portal/agents", icon: Bot }` after Analytics when it is true.
  - `ClientsTable` gains the prop `onChatWithAi?: (c: ClientAccountWithProject) => void` and an `IconBtn title="Chat with AI"` (Bot icon) before the Brain button, shown when the prop is set.
    - `ClientsAdminView` sets it. On host `portal` it opens `AgentChatSheet` with the row's client.
    - On host `team` it navigates to `/admin/agencies/<agencyId>/clients/<clientId>?agents=1`. That route passes `agents=1` through to the portal client page URL.
  - The portal client page:
    - The header row gets `ClientAgentsButton` ("AI agents"), which opens `AgentChatSheet`. It opens at load when `searchParams.agents === "1"`.
    - The "This month" tab ends with `ClientDeliverablesCard`, the saved work (`listClientDeliverables`), with each item rendered as a `DeliverableCard`.
    - Both show only when `enabledAgents` is not empty.
  - `/portal/agents`:
    - The page heading is "AI agents" with the subtitle "Work across all your clients. The agent asks which client when it needs one."
    - `AgentTabs` drive an agency-level `AgentChatPanel` (`clientAccountId: null`).
    - For team viewers, `AgentUsageCard` shows `Runs this month: <runs> / <cap or "No cap">`, with an editable cap for ADMIN and MANAGER (`setAgencyAgentRunCap`).
    - With no enabled agents it shows the empty state `AI agents are off for this agency.`
  - The launch switch is on the team's agencies list page (`src/app/(dashboard)/admin/agencies/page.tsx`): a small ADMIN-only card "AI agents for every agency" with a switch calling `setAgentsLaunched`, and a confirm dialog that says the keys are added to every agency.

- [ ] **Step 1: Write failing tests:**
  - `enabled.test.ts`: the house agency gets the three keys; an agency with only `tool:agents` gets none; with `tool:agents` and `agent:content` it gets `["content"]`; Sonic is never included.
  - `portal-sidebar.test.ts`: with `agents: true` the "AI agents" link is present and active on `/portal/agents`; with `agents: false` it is absent.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The layout computes `agents` from `enabledAgents` (the agency row read through the existing platform-only agency loader the layout already uses).
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): chat with AI from clients, client page and portal`.

### Task 9: Local runner for end-to-end checks

**Files:**
- Create: `scripts/dev-agent-runner.ts`, `scripts/dev-agent-runner-frames.ts`
- Modify: `package.json` (`"agent:dev-runner": "tsx scripts/dev-agent-runner.ts"`)
- Test: `src/lib/agency-agents/__tests__/dev-runner-frames.test.ts` (imports `../../../../scripts/dev-agent-runner-frames`)

**Interfaces:**
- Produces:
  - `scripts/dev-agent-runner-frames.ts`:
    - `sseFrame(o: object): string`, which returns `` `data: ${JSON.stringify(o)}\n\n` ``;
    - `outFiles(dir: string): Promise<{ files: { name: string; size: number; base64: string }[]; skipped: { name: string; reason: string }[] }>`, with the same 5 MB / 10 MB / 20-file limits.
  - `scripts/dev-agent-runner.ts`: an HTTP server on `127.0.0.1:<DEV_AGENT_RUNNER_PORT or 8790>`, serving `POST /platform/agent` only.
    - **Refusals:** it refuses to start when `NODE_ENV === "production"`. It accepts only loopback requests and does not check the signature (local only).
    - **Run folder:** the agent's `AGENT.md` becomes `CLAUDE.md`. It copies the agent's `.claude/skills` and the shared skills named in the front matter, from `DEV_AGENT_SIDECAR_DIR/platform-agents`, and writes `.claude/settings.json` with the runner's allow and deny lists. Folders go under the OS temp folder `agent-runs/<agencyId>/<chatId>`, with a per-agency `CLAUDE_CONFIG_DIR`.
    - **Claude run:** it runs `claude` with the same flags as the sidecar's `agentArgs`, and the prompt (or `resume.prompt` with `--resume`) on stdin. Auth comes from `DEV_AGENT_CLAUDE_TOKEN` (`CLAUDE_CODE_OAUTH_TOKEN` for the child), and `ANTHROPIC_API_KEY` is removed from the child's env.
    - **Frames:** it streams `started`, each stream-json frame, then `done` (`result`, `sessionId`, `files`, `skipped`) or `error`. When a resume reports the session missing, it retries once with `prompt`.
  - The Usage comment at the top lists the env needed for a local check:
    - the platform runs with `CLAUDE_SIDECAR_URL=http://127.0.0.1:8790`, `AGENT_MCP_URL=http://localhost:<port>/api/agent-mcp`, `AGENTS=on` and `OUTBOUND_MODE=off`;
    - the runner runs with `DEV_AGENT_SIDECAR_DIR` and `DEV_AGENT_CLAUDE_TOKEN`.

- [ ] **Step 1: Write the failing test**:
  - `sseFrame({ type: "done" })` returns `data: {"type":"done"}\n\n`;
  - `outFiles` lists a small `.md` file with base64 content and skips `bad name.md` and a 6 MB file.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `chore(agents): local agent runner for end-to-end checks`.

### Task 10: Brain fill gate and the sidecar token floor (roadmap carries)

**Files:**
- Modify: `src/actions/portal-brain.ts` (single and bulk fill)
- Test: `src/actions/__tests__/portal-brain-fill-gate.test.ts`
- Sidecar repo, new branch `feat/agent-token-floor` from sidecar `main`: `src/agent/request.ts`, `test/agent-request.test.ts`

**Interfaces:**
- Produces:
  - Portal fills refuse with `AI agents are off for this agency.` without `tool:agents` (house passes). They refuse with the cap message at the cap, and call `recordAgentRun(agencyId, 0)` once per client filled.
  - The sidecar's `parseAgentRequest` refuses `mcp.token` shorter than 32 characters with `invalid mcp`.

- [ ] **Step 1: Write failing tests:**
  - **platform:** a fill without the feature is refused before any sidecar call; at the cap it is refused; a bulk fill of 3 clients records 3 runs.
  - **sidecar:** a 31-character token is refused and a 32-character one accepted.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** both.
- [ ] **Step 4: Run.**
  - Platform: the test plus `src/actions/__tests__`.
  - Sidecar: `npx vitest run test/agent-request.test.ts` from the repo root.

  Expected: PASS.
- [ ] **Step 5: Commit**, in each repo:
  - platform: `feat(agents): portal Brain fills count as agent runs`;
  - sidecar: `fix(agent): refuse run tokens under 32 characters`.

### Task 11: Docs and full check

**Files:**
- Modify:
  - `.claude/rules/agency-agents.md`: a "Chat (Plan 5)" section covering models, run flow, carve-out, files, caps and the local runner;
  - `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md`: the Plan 5 status, and the carries marked done or moved (fill queue move, image cap with `generate_image`);
  - `docs/architecture.md`: one line for `src/lib/agency-agents/` chat files;
  - the `CLAUDE.md` feature index row, if the rules file name changed.

- [ ] **Step 1: Write** the docs. Keep the rules file under 40,000 characters.
- [ ] **Step 2: Run** the full unit suite, `npx tsc --noEmit` and `npm run lint`. Expected: PASS. Fix anything this plan broke.
- [ ] **Step 3: Commit** `docs(agents): plan 5 chat`.

## White label

1. **Whose accounts?**
   - Drive: the agency's own Google login → grey account → fail, through `clientDriveRoot` / `getClientDrive`.
   - WordPress: the client's own login from Blog settings, else no button.
   - Claude: the sidecar.
   - Nothing new resolves accounts.
2. **Sender:** agents send no email; nothing goes through `pickSender`.
3. **Reaches the client?** No. Output goes to agency staff. Only a staff click saves to the client's Drive or creates a WordPress draft, and WordPress obeys `OUTBOUND_MODE`.
4. **Roles and isolation:**
   - Portal code uses `portalAuth()` / `requirePortalWrite()` and `tenantDb`.
   - The new models are tenant models (`AgentChat` is a carrier) except `AgentUsage`, which is platform-only.
   - Every action and route has a cross-agency test. CLIENT users get nothing (`portalAuth` is null for them).
5. **Per-agency feature:** `tool:agents` + `agent:<key>` server-side in the actions, worker, routes and MCP. On for new agencies after the launch switch; the team can still turn each key off.
6. **Data:** no magnet DB, and no MagnetOS data.
7. **Agents and intake:** this is the spec's deliberate exception for agency agents. Access keys and the AI Agents module stay team-only.
8. **Tests:**
   - two agencies on every action;
   - the `OUTBOUND_MODE=off` refusal for WordPress and for non-agent Drive writes;
   - the Drive allowance only with `AGENTS=on` and the agent reason.
