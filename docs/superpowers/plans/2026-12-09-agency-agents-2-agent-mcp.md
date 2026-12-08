# Agency agents, Plan 2: Agent MCP — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new MCP endpoint, `/api/agent-mcp`. The platform's agency agents (Sonic, SEO, Content, Ads, running in the sidecar) call it with a short-lived signed run token. They get read tools and propose-only tools over one agency's clients, and nothing else.

**Architecture:**
- **Server:** same pattern as `/api/mcp`: the official MCP SDK (`@modelcontextprotocol/sdk` ^1.27, already a dependency), one stateless `McpServer` per request, over `WebStandardStreamableHTTPServerTransport`.
- **Auth:** a run token signed with `AUTH_SECRET` (shape of `src/lib/agencies/preview-token.ts`), checked on every request together with the agency's agent feature keys.
- **Data access:** every tool reaches data through `tenantDb(token.agencyId)` or the existing agency-scoped readers (`loadPortalStoreClients`, `getPortalMapGrids`, `listAgencyTasks`).
- **Proposals:** written to two new tenant models under `ClientAccount`. Every call is logged to one new platform-only model.

**Tech Stack:** Next.js 16 route handler, `@modelcontextprotocol/sdk` 1.x, Zod 4, Prisma 7 (+ hand-written migration), Jest.

**Spec:** `docs/superpowers/specs/2026-12-08-agency-agents-design.md`: §5.5 (agent tools), §5.6 (client resolution), §5.10 (data model), §5.12 (feature keys), §6 (white label). The roadmap is `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md`.

**Reuse check (CLAUDE.md "Reuse before building"):**
- Vercel's `mcp-handler` (Next.js MCP adapter with `withMcpAuth`) was the open-source candidate. Its 2.x line needs MCP SDK v2, and it would add a dependency to do what `/api/mcp` already does with the SDK we ship.
- Decision: reuse the in-repo `/api/mcp` pattern and the in-repo HMAC token helpers. Nothing new to vendor.

## Global Constraints

- **Tenant isolation:**
  - Every tool reads and writes through `tenantDb(token.agencyId)` or a reader that takes `agencyId` and uses `tenantDb` / RLS (`loadPortalStoreClients`, `getPortalMapGrids`, `listAgencyTasks`).
  - Never raw `prisma` for client data. The one raw write is the platform-only tool-call log.
- **Read or propose only:**
  - No tool changes live client data, sends anything, or spends a paid API.
  - Excluded: DataForSEO rank tracker, image generation (deferred, see Decisions), WordPress, Drive, email.
- **Credentials never reach a tool result:**
  - The Brain's `credentials` and `legacy` are never returned or accepted.
  - Neither are `ProjectOverview.sectionData` credential rows.
- **Run token:**
  - `{ agencyId, clientAccountId | null, chatId, agentKey, exp }`, HMAC-SHA256 with `AUTH_SECRET` and purpose tag `agency-agent-run`.
  - Lifetime at most 30 minutes; `exp` is in the token, so a token is never valid past it.
- **Feature gate on every request:**
  - The agency must have `tool:agents` and `agent:<agentKey>` (`agencyHasFeature`, so the house agency passes every key).
  - It is re-read from the database on each request, so switching a key off stops a running agent at its next call.
- **Client scope:**
  - A token with a `clientAccountId` may touch only that client.
  - A token with `clientAccountId: null` (agency-level chat) may touch any client of that agency.
  - Both refusals use the exact text `That client isn't available to this chat.`, the same message for a foreign id and an id that doesn't exist.
- **No magnet DB:** never `src/lib/magnet/*`, never the legacy `get_client_kpis` / `get_client_platform_report` read paths in `src/app/api/mcp/route.ts`.
- **Nothing an agency sees says "Magnet" or "MagnetOS".** Tool descriptions and errors are agent-facing, but agencies may read tool steps in Plan 5's UI.
- **Migrations:**
  - Never `prisma migrate dev`.
  - Write `migration.sql` with the Write tool, apply with `npx prisma migrate deploy` against `platform_dev`, then `npx prisma generate`.
  - Every new model goes in exactly one of `TENANT_MODELS` / `PLATFORM_ONLY_MODELS` (`src/lib/tenant/model-paths.ts`; the coverage test enforces it).
- **Tests run with:**
  - `npx jest --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns='[.]integration[.]test[.]ts$' -- <paths>`
  - The worktree's default config ignores `.claude` paths.
  - Before the last commit, run the full unit suite (it holds guard tests such as `src/lib/__tests__/auth-client.test.ts`).
- **Commits:**
  - Lowercase prefixes.
  - Stage specific files.
  - Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Decisions this plan makes (spec allows builder's call)

1. **Models:**
   - `AgentDeliverable` as in the spec.
   - Spec's `BrainSuggestion` becomes `AgentProposal` with `kind BRAIN_UPDATE | TASK`, so `propose_task` has a home without a third table.
   - All three proposal tools require a client, so both models hang off `ClientAccount` and fit the existing tenant layer. There is no `agencyId` column (spec §5.10 lists one): the agency comes from the client, the way the tenant layer expects.
   - `chatId` is a plain string here; Plan 5 adds `AgentChat` and decides its carrier.
2. **`generate_image` moves to Plan 5.**
   - It spends paid image credits, which need the per-agency image cap (§5.11).
   - Its output needs deliverable file storage. Both arrive in Plan 5.
3. **`propose_deliverable.files`:**
   - Holds names of files in the run's `out/` folder, not file bytes.
   - The Plan 5 worker attaches them when the run ends (the sidecar returns `out/`, Plan 3).
4. **`get_rankings`:**
   - Returns map grid results (needs `tool:map-grids`) and Search Console positions from stored data.
   - Never the DataForSEO rank tracker, a live paid call.
5. **Feature keys:**
   - `tool:agents` and `agent:sonic|seo|content|ads` are defined and enforced here.
   - Not added to `DEFAULT_AGENCY_FEATURES` or the agency toggles UI. Until Plan 5's launch switch, only the house agency passes.
6. **Client-level `list_clients`:** a token with a client returns just that client.

## Review Focus

1. A token for agency A calls each client tool with agency B's client id → refused with the scope message, nothing returned or written. The test lives with each tool (Tasks 4–6).
2. A client-level token passes a sibling client id from the same agency → refused (Tasks 4–6).
3. Expired, tampered, wrong-purpose or `AUTH_SECRET`-unset tokens, and a valid token after the agency loses `agent:<key>` → 401 / 403 on that request (Tasks 1, 2, 7).
4. A Brain with credentials and a planted secret string → `get_client` output never contains the secret (Task 4).
5. Hostile propose input (200 KB+ body, file name `../../etc/passwd`, section `credentials`, unknown kind) → rejected with a readable error, no row written (Task 6).

---

### Task 1: Run token

**Files:**
- Create: `src/lib/agency-agents/run-token.ts`
- Test: `src/lib/agency-agents/__tests__/run-token.test.ts`

**Interfaces:**
- Consumes: `AGENT_KEYS`, `AgentKey` from `src/lib/agency-agents/brain-profile.ts`.
- Produces:
  - `type AgentRunToken = { agencyId: string; clientAccountId: string | null; chatId: string; agentKey: AgentKey; exp: number }`.
  - `AGENT_RUN_TOKEN_MAX_TTL_SECONDS = 1800`.
  - `signAgentRunToken(p: Omit<AgentRunToken, 'exp'>, opts?: { ttlSeconds?: number; now?: number }): string | null`. Returns null when `AUTH_SECRET` is unset. `ttlSeconds` is clamped to 1..1800, default 1800.
  - `verifyAgentRunToken(token: string | null | undefined, now?: number): AgentRunToken | null`.
  - Format: `<base64url JSON>.<base64url HMAC>`. The HMAC is taken over `agency-agent-run:<payload>`, with `timingSafeEqual` (copy `preview-token.ts`).

- [ ] **Step 1: Write failing tests:**
  - `round-trips a client-level and an agency-level token`.
  - `rejects a tampered payload`.
  - `rejects an expired token`.
  - `rejects a preview-cookie token (different purpose)`. Sign with `signPreviewToken`, then verify with `verifyAgentRunToken` → null.
  - `rejects an unknown agentKey`.
  - `clamps ttl to 30 minutes`: `exp - now === 1800000` for `ttlSeconds: 99999`.
  - `returns null without AUTH_SECRET`.
- [ ] **Step 2: Run** `npx jest … -- src/lib/agency-agents/__tests__/run-token.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `run-token.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): signed run tokens for the agent MCP`.

### Task 2: Agent feature keys and run context

**Files:**
- Create: `src/lib/agency-agents/features.ts`, `src/lib/agency-agents/run-context.ts`
- Test: `src/lib/agency-agents/__tests__/features.test.ts`, `src/lib/agency-agents/__tests__/run-context.test.ts`

**Interfaces:**
- Consumes: `agencyHasFeature` (`src/lib/agencies/features.ts`), Task 1.
- Produces:
  - `AGENTS_FEATURE = 'tool:agents'`.
  - `agentFeatureKey(k: AgentKey): \`agent:${AgentKey}\``.
  - `AGENT_FEATURE_KEYS` (the four keys).
  - `agentAccessBlock(agency: { kind: string; features: string[] }, agentKey: AgentKey): string | null`. Returns `"AI agents are off for this agency."` without `tool:agents`, `"This agent is off for this agency."` without the agent key, else null.
  - `type RunContext = { token: AgentRunToken; agency: { id: string; kind: string; name: string } }`.
  - `loadRunContext(token: AgentRunToken): Promise<RunContext | { error: string; status: 403 }>`. Reads the agency (`prisma.agency.findUnique`; `Agency` is platform-only) and applies `agentAccessBlock`. When the token names a client, it checks via `tenantDb(token.agencyId).clientAccount.findFirst` that the client still belongs to the agency, else 403 `That client isn't available to this chat.`
  - `assertClientInScope(ctx: RunContext, clientAccountId: string): Promise<{ id: string } | { error: string }>`:
    - Client-level token: the id must equal `token.clientAccountId`.
    - Agency-level token: `tenantDb(...).clientAccount.findFirst({ where: { id }, select: { id: true } })`.
    - Refusal text is exactly `That client isn't available to this chat.`

- [ ] **Step 1: Write failing tests:**
  - `house agency passes every agent key`.
  - `regular agency needs tool:agents and the agent key`.
  - `loadRunContext refuses a token whose client moved to another agency`.
  - `assertClientInScope: agency-level token accepts own client, refuses foreign and missing ids with the same text`.
  - `assertClientInScope: client-level token refuses a sibling client`.
  - Mock `@/lib/prisma` and `@/lib/tenant` the way `src/actions/__tests__/portal-brain.test.ts` does. Use two agencies: the house `agency_magnet` (kind HOUSE) and agency B.
- [ ] **Step 2: Run** both test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agent feature keys and run context`.

### Task 3: Models and migration

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/tenant/model-paths.ts`
- Create: `prisma/migrations/20261220000000_agent_mcp/migration.sql`
- Test: `src/lib/tenant/__tests__/model-paths.test.ts` and `relations.test.ts` (existing, must stay green)

**Interfaces:**
- Produces Prisma models. Check that no enum or model names collide: existing `Agent*` models are `AgentAccessKey`, `Agent`, `AgentConversation`, `AgentMessage`, `AgentMemory`, `AgentSkill`.
  - **`AgentDeliverable`:**
    - `id` cuid, `clientAccountId` (FK → ClientAccount, onDelete Cascade), `chatId String`, `agentKey String`, `kind AgentDeliverableKind`, `title String`, `body String`, `files Json @default("[]")`, `driveFileId String?`, `wordpressPostId String?`, `createdAt DateTime @default(now())`.
    - Indexes on `[clientAccountId, createdAt]` and `[chatId]`.
  - **`AgentProposal`:**
    - `id`, `clientAccountId` (FK, Cascade), `chatId`, `agentKey`, `kind AgentProposalKind`, `payload Json`, `status AgentProposalStatus @default(PENDING)`, `decidedById String?`, `decidedAt DateTime?`, `createdAt`.
    - Indexes on `[clientAccountId, status]` and `[chatId]`.
  - **`AgentToolCall`** (platform-only log):
    - `id`, `agencyId String`, `clientAccountId String?`, `chatId String`, `agentKey String`, `tool String`, `ok Boolean`, `ms Int`, `error String?`, `createdAt`.
    - Index on `[agencyId, createdAt]`.
    - No FKs: a log outlives deletions.
  - **Enums:**
    - `AgentDeliverableKind { BLOG_POST PAGE AD_COPY AUDIT PLAN SOCIAL OTHER }`.
    - `AgentProposalKind { BRAIN_UPDATE TASK }`.
    - `AgentProposalStatus { PENDING ACCEPTED DISMISSED }`.
  - Back-relations on `ClientAccount`: `agentDeliverables`, `agentProposals`.
  - `model-paths.ts`:
    - `PARENTS` gains `AgentDeliverable` and `AgentProposal` → `["clientAccount","clientAccountId","ClientAccount"]`.
    - `PLATFORM_ONLY_MODELS` gains `AgentToolCall`.

- [ ] **Step 1: Edit** the schema and `model-paths.ts`.
- [ ] **Step 2: Run** `npx jest … -- src/lib/tenant`. Expected: PASS, including "%s is in exactly one list" for the three new models.
- [ ] **Step 3: Write** `migration.sql` with the Write tool. Only `CREATE TYPE` / `CREATE TABLE` / `CREATE INDEX` / `ADD CONSTRAINT … FOREIGN KEY`: additive, no changes to existing tables beyond FKs pointing at `ClientAccount`. Confirm `.env` points at `platform_dev`, then run `npx prisma migrate deploy` and `npx prisma generate`. Expected: "1 migration applied". On drift or any other migration being applied, stop and report.
- [ ] **Step 4: Run** `npx tsc --noEmit`. Expected: clean.
- [ ] **Step 5: Commit** `feat(agents): models for agent deliverables, proposals and tool-call log`.

### Task 4: Read tools — clients

**Files:**
- Create: `src/lib/agency-agents/mcp/tool-kit.ts`, `src/lib/agency-agents/mcp/client-tools.ts`
- Test: `src/lib/agency-agents/__tests__/mcp-client-tools.test.ts`

**Interfaces:**
- Consumes: Task 2 (`RunContext`, `assertClientInScope`); `buildAgentContext`, `AGENT_BRAIN_SECTIONS`, `missingForAgent`, `ClientFacts` (`brain-profile.ts`); `readAgencyPlaybook` (`src/lib/agencies/playbook.ts`); `clientBrainSchema` (`src/lib/clients/brain.ts`).
- Produces:
  - `tool-kit.ts`:
    - `ok(data: unknown)` and `err(message: string)` (same shapes as `/api/mcp` route.ts:96-99).
    - `type AgentToolServer = Pick<McpServer, 'tool'>`.
  - `registerAgentClientTools(server: AgentToolServer, ctx: RunContext): void`, registering two tools:
    - **`list_clients {}`:** the agency's ACTIVE clients, `[{ id, businessName, website, serviceArea, services: string[] }]`, ordered by name, at most 200. A client-level token returns only its client. `services` is the client's service names: use the existing relation or the Brain's `serviceList`, whichever the record already has.
    - **`get_client { clientAccountId }`:** after `assertClientInScope`, returns:
      - `{ facts: ClientFacts, brain: { [sectionKey]: string | list }`, holding only `AGENT_BRAIN_SECTIONS[ctx.token.agentKey]` keys, never credentials or legacy;
      - `playbook: AgencyPlaybook | null`;
      - `context: string` (the `buildAgentContext` text);
      - `missing: { key, label }[] }` (from `missingForAgent`).
  - Tool descriptions tell the agent to call `list_clients`, then ask the user to confirm the client before `get_client` (spec §5.6 wording).

- [ ] **Step 1: Write failing tests.** Use a fake server that captures handlers, as in `src/lib/agencies/__tests__/mcp-tools.test.ts`:
  - `list_clients returns only active clients of the token's agency`.
  - `list_clients with a client-level token returns that client only`.
  - `get_client returns the agent's sections and playbook`.
  - `get_client never returns credentials`. Plant `credentials: "SECRET-XYZ"` and an extended credential-like section in the stored brain; assert `JSON.stringify(result)` lacks `SECRET-XYZ`.
  - `get_client refuses agency B's client for an agency A token (scope message, no data)`.
  - `get_client with a client-level token refuses a sibling client`.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agent MCP client tools`.

### Task 5: Read tools — analytics, rankings, tasks, past work

**Files:**
- Create: `src/lib/agency-agents/mcp/data-tools.ts`
- Test: `src/lib/agency-agents/__tests__/mcp-data-tools.test.ts`

**Interfaces:**
- Consumes:
  - Task 4 `tool-kit.ts`, Task 2 `assertClientInScope`.
  - `loadPortalStoreClients`, `getPortalClientAnalytics` (`src/lib/portal/analytics.ts`).
  - `withStore`, `storeAccessFor`, `readKpis`, `readTrends`, `readTopQueries` (`src/lib/analytics-store/read.ts`).
  - `resolveWindow` (`src/lib/analytics/window.ts`).
  - `getPortalMapGrids` (`src/lib/portal/map-grids.ts`), `listAgencyTasks` and `agencyHasTasks` (`src/lib/agency-tasks/`).
- Produces `registerAgentDataTools(server, ctx): void` with four tools:
  - **`get_client_analytics { clientAccountId, window?: '7d'|'30d'|'mtd' = '30d' }`:**
    - Returns `{ state: 'ok', window, kpis, trends }`.
    - Returns `{ state: 'unavailable', reason }` when the agency lacks `tool:analytics`, the client has no analytics key, or the store has no rows. Reasons are plain text, e.g. `"Analytics isn't connected for this client yet."`
    - Built on `loadPortalStoreClients(agencyId, { clientId })` → `withStore(storeAccessFor([client], { team: false }), …)`. Follow `src/actions/project-analytics-summary.ts:105`.
  - **`get_rankings { clientAccountId }`:**
    - `{ mapGrids: MapGridView[] | 'not_enabled', searchConsole: { query, position, clicks, impressions }[] }`.
    - Map grids via `getPortalMapGrids` (`[]` without the feature → `'not_enabled'`).
    - Search Console via `readTopQueries(q, client, 30, 25)`.
    - Never DataForSEO.
  - **`list_tasks { clientAccountId, includeDone?: boolean }`:**
    - `agencyHasTasks` false → `err("Tasks are off for this agency.")`.
    - Else `listAgencyTasks(agencyId, { clientAccountId, includeDone })`, mapped to `{ id, title, dueDate, column, isDone, priority }`, at most 100.
  - **`list_past_work { clientAccountId }`:**
    - `{ deliverables: { id, kind, title, agentKey, createdAt }[] }`, the last 50 `AgentDeliverable` via tenantDb.
    - `publishedPosts: { title, url, publishedAt }[] }`, the last 50 `BlogPost` with status PUBLISHED via tenantDb.

- [ ] **Step 1: Write failing tests:**
  - Each tool refuses agency B's client for an agency A token.
  - `get_client_analytics returns unavailable without tool:analytics`.
  - `get_client_analytics returns kpis and trends` (mock the store readers).
  - `get_rankings reports not_enabled without map grids and never imports dataforseo`. A source check: the file must not reference `dataforseo`.
  - `list_tasks refuses without tool:tasks`.
  - `list_past_work lists deliverables and published posts only`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agent MCP analytics, rankings, tasks and past-work tools`.

### Task 6: Propose tools

**Files:**
- Create: `src/lib/agency-agents/mcp/propose-tools.ts`
- Test: `src/lib/agency-agents/__tests__/mcp-propose-tools.test.ts`

**Interfaces:**
- Consumes: Task 3 models, Task 4 kit, Task 2 scope; `BRAIN_SECTIONS`, `BRAIN_LISTS` (`src/lib/clients/brain.ts`); `agencyHasTasks`.
- Produces `registerAgentProposeTools(server, ctx): void` with three tools:
  - **`propose_deliverable { clientAccountId, kind, title, body, files?: string[] }`:**
    - Caps: `kind` one of `blog_post|page|ad_copy|audit|plan|social|other` (stored as the enum); `title` 1..200 chars; `body` 1..150,000 chars; `files` ≤ 20 names, each matching `^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$` (no slashes, no `..`).
    - Creates an `AgentDeliverable` via `tenantDb(agencyId).agentDeliverable.create` with `chatId` and `agentKey` from the token.
    - Returns `{ deliverableId }`.
  - **`propose_brain_update { clientAccountId, section, mode: 'replace'|'append', text, reason }`:**
    - `section` must be a `BRAIN_SECTIONS` or `BRAIN_LISTS` key (never `credentials` or `legacy`). `text` 1..8,000 chars; `reason` 1..500.
    - Creates an `AgentProposal` with kind BRAIN_UPDATE and payload `{ section, mode, text, reason }`.
    - Returns `{ proposalId }`. The Brain itself is not changed.
  - **`propose_task { clientAccountId, title, description?, dueDate?: 'YYYY-MM-DD' }`:**
    - Without `tool:tasks` → `err("Tasks are off for this agency.")`.
    - Caps: title 1..200, description ≤ 4,000.
    - Creates an `AgentProposal` with kind TASK.
  - Validation errors return `err(<one readable sentence>)` and write nothing.

- [ ] **Step 1: Write failing tests:**
  - Each tool refuses a foreign client and writes nothing.
  - `propose_deliverable rejects a 150,001-char body`.
  - `propose_deliverable rejects file name ../../etc/passwd`.
  - `propose_brain_update rejects section credentials and legacy`.
  - `propose_brain_update stores the proposal and leaves ClientAccount.brain untouched` (no clientAccount.update call).
  - `propose_task refuses without tool:tasks`.
  - `rows carry chatId and agentKey from the token, not from input`. An input `chatId` field is ignored.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agent MCP propose tools`.

### Task 7: The `/api/agent-mcp` route

**Files:**
- Create: `src/app/api/agent-mcp/route.ts`, `src/lib/agency-agents/mcp/server.ts`, `src/lib/agency-agents/mcp/rate-limit.ts`
- Test: `src/lib/agency-agents/__tests__/agent-mcp-server.test.ts`, `src/lib/agency-agents/__tests__/agent-mcp-rate-limit.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 5, 6; `McpServer`, `WebStandardStreamableHTTPServerTransport` (as in `src/app/api/mcp/route.ts:2-3, 1450-1500`); Redis via `getRedisConnection` with the in-memory fallback shape of `src/lib/muse/rate-limit.ts`.
- Produces:
  - **`buildAgentMcpServer(ctx: RunContext): McpServer`:**
    - Name `"agency-agents"`. Registers the Task 4–6 tools.
    - Wraps every handler so each call writes one `AgentToolCall` row: agency, client (the tool's `clientAccountId` arg or the token's), chat, agent, tool, ok, ms, error message (never args or results).
    - A failed log write never fails the tool.
  - **`checkAgentMcpRateLimit(chatId: string, nowMs?: number): Promise<{ ok: true } | { ok: false; retryAfterSec: number }>`:** 120 calls per 10 minutes per chat.
  - **`route.ts` (`POST` and `GET`, `runtime = 'nodejs'`):**
    - `Authorization: Bearer <token>` → `verifyAgentRunToken`; null → 401 `{ error: "Unauthorized" }`. Never accept a token in the query string.
    - `loadRunContext` → its 403.
    - Rate limit → 429 with `Retry-After`.
    - Then a fresh server and transport per request (`sessionIdGenerator: undefined, enableJsonResponse: true`), closed in `finally`.
  - Confirm `/api/agent-mcp` passes `src/proxy.ts` without a session. Hidden-module prefixes are `/agents`, not `/api/agent-mcp`.

- [ ] **Step 1: Write failing tests:**
  - **Server:** `lists exactly the nine tools` (list_clients, get_client, get_client_analytics, get_rankings, list_tasks, list_past_work, propose_deliverable, propose_brain_update, propose_task). Use the SDK's in-memory client/transport pair if available in 1.27, else call the registered handlers.
  - **Server:** `logs one AgentToolCall per call without args`.
  - **Server:** `a failing log write still returns the tool result`.
  - **Rate limit:** `allows 120 then refuses with retryAfter`.
  - **Route** (in `agent-mcp-server.test.ts` or a sibling, calling the exported `POST` with `new Request(...)`):
    - 401 with no token, a tampered token and an expired token;
    - 403 when the agency lacks `agent:seo`;
    - 200 for `tools/list` with a valid house-agency token.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): /api/agent-mcp endpoint with run-token auth, rate limit and call log`.

### Task 8: Dev token script, docs, full check

**Files:**
- Create: `scripts/agent-run-token.ts`, `.claude/rules/agency-agents.md`
- Modify: `package.json` (script `agent:token`), `CLAUDE.md` (feature index row), `docs/MCP-REFERENCE.md` (section "Agent MCP (internal)"), `docs/environment-variables.md` (note under `AUTH_SECRET` that it also signs agent run tokens), `docs/superpowers/specs/2026-12-08-agency-agents-design.md` (§5.5 status line and the Plan 2 decisions above), `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md` (Plan 2 status)

**Interfaces:**
- **`npm run agent:token -- --agency <id> [--client <id>] --agent <sonic|seo|content|ads> [--chat <id>]`** (`tsx scripts/agent-run-token.ts`):
  - Refuses unless `DATABASE_URL` names a `platform_*` database (reuse `assertPlatformDatabase`).
  - Checks the agency (and client) exist, then prints a 30-minute token plus a ready-to-use `--mcp-config` JSON snippet for `claude -p` pointing at `http://localhost:3000/api/agent-mcp`.
  - Team use only, for local checks before Plans 3 and 5.
- **`.claude/rules/agency-agents.md`:** `paths:` frontmatter for `src/lib/agency-agents/**`, `src/app/api/agent-mcp/**`, `scripts/agent-run-token.ts`. It covers:
  - the token;
  - the gate;
  - client scope;
  - the nine tools and their refusals;
  - the models;
  - what is deferred to Plan 5 (`generate_image`, files, chats, caps, launch switch);
  - the "no paid APIs from tools" rule.
  - Keep it under 40,000 characters.

- [ ] **Step 1: Write** the script and docs.
- [ ] **Step 2: Run:**
  - the full unit suite: `npx jest --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns='[.]integration[.]test[.]ts$' --testPathIgnorePatterns='[.]claude'`;
  - `npx tsc --noEmit`;
  - `npx eslint` on every file this plan touched.
  - Expected: all pass. `.next/` type noise is not ours; ignore it only if `grep -v '^\.next/'` leaves zero errors.
- [ ] **Step 3: Manual check (controller):**
  - Start the dev server on `platform_dev` with `OUTBOUND_MODE=off`.
  - Mint a house-agency SEO token for a canary client with `npm run agent:token`.
  - `curl` a `tools/list` and a `get_client` call → the nine tools, then the client's facts with no credentials.
  - Mint an agency-B token and call `get_client` with the canary client id → the scope message.
- [ ] **Step 4: Commit** `docs(agents): agent MCP rules, reference and dev token script`.

## White label

1. **Whose accounts?** None. The tools read platform data (`tenantDb`, analytics store under RLS, map grids) and call no external account. No Google, Ads, Meta, WordPress or Drive login is used here.
2. **Sender:** no email or message is sent; `pickSender` is not involved.
3. **Reaches the client?** No. Proposals wait for a staff click in Plan 5.
4. **Roles and isolation:**
   - Agents authenticate with a signed, 30-minute run token naming one agency. Every client read and write goes through `tenantDb(token.agencyId)`.
   - The two new client-data models are in `TENANT_MODELS` under `ClientAccount`. The call log is platform-only and never read by portal code.
   - CLIENT users and access keys have no path to this endpoint.
5. **Per-agency feature:**
   - `tool:agents` plus `agent:<key>`, checked server-side on every request.
   - Not on by default until Plan 5's launch switch; the house agency passes through `agencyHasFeature`.
6. **Data and analytics:** only the `analytics_api` views through the RLS-scoped store readers. Never the magnet DB or the legacy MCP analytics tools.
7. **Agents and intake:**
   - This is the spec §6.7 exception: agencies' agents get these tools.
   - The AI Agents module and access keys stay team-only. `/api/mcp` is unchanged.
8. **Tests:**
   - Two agencies (house `agency_magnet` and agency B) in every tool test.
   - Agency B's token is refused agency A's client by id in each tool (Tasks 4–6).
   - Plus the token, gate and rate-limit tests (Tasks 1, 2, 7) and the manual cross-agency check in Task 8.
