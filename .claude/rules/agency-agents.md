---
paths:
  - "src/lib/agency-agents/**"
  - "src/components/agency-agents/**"
  - "src/actions/agency-agent-*.ts"
  - "src/actions/agency-agents-admin.ts"
  - "src/app/api/agency-agents/**"
  - "scripts/dev-agent-runner.ts"
  - "src/app/api/agent-mcp/**"
  - "scripts/agent-run-token.ts"
  - "scripts/agent-try.ts"
  - "src/lib/ai-usage/**"
  - "src/app/(dashboard)/admin/ai-usage/**"
  - "src/components/ai-usage/**"
  - "src/lib/dataforseo/keywords.ts"
  - "src/lib/dataforseo/serp-check.ts"
  - "src/lib/platform/client-drive-read.ts"
  - "src/lib/gbp/profile-patch.ts"
  - "src/lib/platform/post-images.ts"
---

# Agency agents (agent MCP)

Spec: `docs/superpowers/specs/2026-12-08-agency-agents-design.md` §5.5. Plan 2 (this endpoint): `docs/superpowers/plans/2026-12-09-agency-agents-2-agent-mcp.md`. Roadmap: `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md`.

`/api/agent-mcp` is the tool endpoint the platform's AI agents (Sonic, SEO, Content, Ads) call while they work for an agency. It is separate from `/api/mcp`, which stays for our own access keys. Agents never get access keys; they get a run token.

## Run token (`src/lib/agency-agents/run-token.ts`)

- Payload `{ agencyId, clientAccountId | null, chatId, agentKey, exp }`, signed HMAC-SHA256 with `AUTH_SECRET` and the purpose tag `agency-agent-run` (so it can't be replayed as another signed value). `exp` is epoch ms, at most 30 minutes out (`AGENT_RUN_TOKEN_MAX_TTL_SECONDS` = 1800).
- `signAgentRunToken` returns `null` when `AUTH_SECRET` is unset; `verifyAgentRunToken` returns `null` for expired, tampered, wrong-purpose or malformed tokens.
- Sent only as `Authorization: Bearer <token>`. No query string or cookie.
- Dev: `npm run agent:token -- --agency <id> [--client <id>] --agent <sonic|seo|content|ads> [--chat <id>]` prints a token and a `--mcp-config` JSON for `claude -p`. Team only; refuses unless `DATABASE_URL` is a `platform_*` database.

## The gate (`route.ts`, `run-context.ts`, `features.ts`)

Per request, in order:
1. Bad or missing token: 401.
2. Rate limit: 120 calls per 10 minutes per `chatId` (`mcp/rate-limit.ts`, Redis sorted set, in-memory when Redis is down): 429 with `Retry-After`.
3. `loadRunContext` re-reads the agency from the database every request. It needs `tool:agents` and `agent:<agentKey>` (`agentAccessBlock`; until Plan 5's launch switch the house agency passes every key through a pre-launch exception in `agentAccessBlock` itself, since `agencyHasFeature` no longer exempts it). Switching a key off stops a running agent at its next call: 403. A client-level token whose client isn't in the agency also gets 403.
4. Any other failure: 500 `Internal error` (details only in the server log).

The server is built per request and stateless (JSON responses, no sessions).

## Client scope

- A token with a `clientAccountId` may touch only that client. A token with `null` (agency-level chat) may touch any client of its agency.
- `assertClientInScope` goes through `tenantDb(token.agencyId)`. A foreign client id and an id that doesn't exist get the same text, `CLIENT_SCOPE_REFUSAL` ("That client isn't available to this chat."), so ids can't be probed.
- Every client read and write goes through `tenantDb(token.agencyId)` or a reader that takes `agencyId` (`loadPortalStoreClients`, `getPortalMapGrids`, `listAgencyTasks`). Never raw `prisma` for client data. The two raw uses are the agency/feature read in `loadRunContext` (platform-only `Agency`) and the tool-call log (platform-only).

## The tools (`src/lib/agency-agents/mcp/`)

Read (`client-tools.ts`, `data-tools.ts`):
- `list_clients`: active clients (id, name, website, service area, services). A client-level token returns just that client.
- `get_client`: facts, the Brain sections this agent reads (`AGENT_BRAIN_SECTIONS`), the agency playbook, a ready-to-read context text, and what's missing. Never `credentials` or `legacy`.
- `get_client_analytics`: KPIs and trends for `7d`, `30d` or `mtd` from the `analytics_api` views under RLS. HighLevel data is left out. Output `{ state: "ok", window, kpis, trends }`: KPIs are portal cells (`toPortalKpis`: a number, or `not_connected` / `not_available` / `no_recent_data`, never a fake 0) and `trends.series` holds only metrics whose source is linked. Returns `state: "unavailable"` with a reason, without querying, when no source is connected. Agents report "not connected", never guess. `GET /api/agent-mcp` is 405 (no SSE stream); JSON-RPC batches are 400.
- `get_rankings`: map grid results (needs `tool:map-grids`, else `not_enabled`) plus Search Console top queries with positions from `readSearchAndProfile(...).gsc.topQueries`. Stored data only; never DataForSEO or any live paid rank check.
- `list_tasks`: open tasks (optionally recent done). Needs `tool:tasks`.
- `list_past_work`: earlier `AgentDeliverable` titles and published blog posts.

Propose (`propose-tools.ts`): each saves a row and changes nothing live.
- `propose_deliverable`: kind `blog_post|page|ad_copy|audit|plan|social|other`, title (200), body (150,000), optional `files` (up to 20 names from the run's `out/` folder; letters, numbers, `.`, `-`, `_`, no `..`). Writes `AgentDeliverable`.
- `propose_brain_update`: Brain section key, `replace` or `append`, text (8,000), reason (500). `credentials` and `legacy` are refused, unknown sections too. Writes `AgentProposal` kind `BRAIN_UPDATE`.
- `propose_task`: title, optional description and `YYYY-MM-DD` due date. Needs `tool:tasks`. Writes `AgentProposal` kind `TASK`.
- `propose_action` (`action-tools.ts`): `kind` + `payload`, checked by `parseActionPayload` (agent input). Order: client scope, payload, `ACTION_FEATURE[kind]` on the agency (`<label> is off for this agency.`), review is synced for `gbp_review_reply`, at most 25 ACTION rows with no `messageId` since the running reply started. Writes `AgentProposal` kind `ACTION`, status PENDING; nothing runs.

### Live reads (workbench W2)

`google-tools.ts`, `drive-tools.ts`, `keyword-tools.ts`; shared helpers in `tool-kit.ts` (`fileResult`, `fitRows`, `MAX_INLINE_CHARS`). Every tool is registered for every agent key (`seo`, `content`, `ads`); `server.ts` has no per-agent list.
- `gbp_read`: live Business Profile. `include` any of profile, reviews, posts, photos; `reviewsLimit` up to 50, `postsLimit` up to 20; optional `locationId`. Needs `tool:gbp`.
- `gsc_query`: live Search Console. Dimensions up to 4, up to 5 filters, `rowLimit` up to 250 inline with `startRow` paging, or `exportCsv` for up to 25,000 rows as a CSV file. Needs `tool:analytics`.
- `ga4_report`: live GA4. Up to 10 metrics, 9 dimensions, one filter, `limit` up to 250 with `offset`, or `exportCsv` for up to 10,000 rows. Needs `tool:analytics`.
- `ads_report` (`ads-tools.ts`, queries in `ads-report.ts`): live Google Ads, one of a fixed list of GAQL reports (account per day, campaigns with budget and impression share, ad groups, keywords, search terms, ads, conversions by action, change history for the last 30 days); the agent never sends GAQL. Money comes back converted from micros with the account currency; `limit` up to 250 inline (largest spend first) or `exportCsv` for up to 10,000. Optional `customerId` (one of the client's Ads sources, LSA account included). Needs `tool:analytics`; grey Ads only when `linkStatus` ACTIVE (`resolveFetchLogin`). Added after the 2026-12-12 parity review.
- `drive_list`: a folder inside the client's Drive folder, `pageSize` up to 100, `pageToken` paging.
- `drive_read`: one file. Docs as text, Sheets as CSV (first tab) or xlsx, text inline (page with `offset`), PDFs, images, xlsx and long text as files. Folders point to `drive_list`; shortcuts, forms and other non-downloadable types get a readable refusal. Over 25 MB is refused.
- `keyword_data`: mode `volume` (up to 50 keywords) or `ideas` (one seed, up to 100 results), location and language, optional CSV export.
- `serp_check`: one keyword, `organic` (with local pack) or `maps`, at a location name or a lat/lng point, device, depth 10 to 100.

Login order: Business Profile, Search Console, GA4 and Google Ads go through `resolveClientLogin` (client login, then agency, then grey), with Search Console, GA4 and Google Ads through `resolveFetchLogin` + `FetchSession`. Drive goes through `agencyDrive(agencyId)` (agency Drive, then grey). A BROKEN login fails and never falls to grey. No env login is read. The resolvers keep their own gates (`tool:gbp`, `tool:analytics`); `keyword_data` and `serp_check` need only `tool:agents` plus the cap.

Drive ancestry: one agency or grey login sees every client's files, so `client-drive-read.ts` walks every folder or file id up to the client's own Drive folder (`clientDriveRootFor`, read through `tenantDb`) before any read, at most 12 levels. Outside it, missing, trashed or not visible all return one error, so ids can't be probed. Drive reads trust the stored client Drive folder id: only the team and provisioning set it, and a mis-link to a parent folder would expose its siblings. With the `drive.file` scope, only files the platform created or saved for the client are visible; files the agency made itself need the file picker (later step).

Files and size: a file result is a one-line text summary, then C1 blocks `{ type: "resource", resource: { uri: "agent-file:///<name>", mimeType, blob } }`. Names are 1 to 100 characters of `[A-Za-z0-9._-]`, no leading dot, no `..`; at most 25 MB each and 5 files per result. The JSON text of any result is at most `MAX_INLINE_CHARS` (50,000); rows past that are cut with a next-page marker. Tool descriptions say "saved to ./in/".

Nothing reaches the agent that is a token, a raw API body, a vendor message or a dollar figure; a Google 400 may pass its `googleErrorReason` cut to 200 characters.

### Keyword data cap

`keyword_data` and `serp_check` are the only paid reads. Prices were checked on 2026-12-10: $0.09 per volume task; $0.012 per task + $0.00012 per item for related keywords and ideas; $0.002 per 10 SERP results (depth rounded up to the next 10). Estimates use these exact values.
- Columns: `SystemSettings.agentDefaultMonthlyDataCapUsd` (default 20), `Agency.agentMonthlyDataCapUsd` (null uses the default), `AgentUsage.dataSpendUsd` (per UTC month, `usageMonth`). The house agency (`kind` HOUSE) is uncapped but its spend is still recorded (`dataCapFor` in `usage.ts`).
- `data-spend.ts`: `reserveDataSpend` reserves the estimate in one conditional UPDATE before the call and returns its month; `settleDataSpend(agencyId, reserved, actual, month)` replaces it with the real cost after (no cap check on the difference). A provider error refunds (settles at 0); a timeout keeps the reservation (the provider may still have charged). Settling happens only after a successful reserve.
- Cache in `keyword-tools.ts`, per agency: keyword data 24 hours, SERP 1 hour. The cache key excludes `exportCsv` and `limit` (the full row set is cached), so a repeat call isn't paid twice.
- A refused reservation returns `DATA_CAP_REACHED` ("This month's keyword data limit for your agency has been reached."). Not configured (`isDataForSeoConfigured()` false) returns a readable "off" text. Allowed in any `OUTBOUND_MODE`, like map grids Run now, so in practice only while agents run.
- Team only: `AgentUsageCard` shows this month's data spend and the cap and edits it with `setAgencyAgentDataCap(agencyId, capUsd | null)` (`actions/agency-agents-admin.ts`). Agency viewers never see dollars. Follow-up not built: a near-cap alert in `ai-usage-alerts`.

Every tool takes a client id and refuses out-of-scope clients with the scope text. Errors come back as tool errors with a readable message. `server.ts` wraps every call: it writes one `AgentToolCall` row (agency, chat, agent, tool, client, ok, ms, a short error; never arguments or results), turns a thrown error into a generic tool error (never the thrown message), and a failed log write never fails the tool. `tool-kit.ts` holds the `ok`/`err` result helpers.

## Models (`prisma/schema.prisma`)

- `AgentDeliverable` and `AgentProposal` hang off `ClientAccount` (in `TENANT_MODELS`; no `agencyId` column, the agency comes from the client). `AgentProposal` replaces the spec's `BrainSuggestion` (kind `BRAIN_UPDATE | TASK`, status PENDING/ACCEPTED/DISMISSED).
- `AgentToolCall` is platform-only (`PLATFORM_ONLY_MODELS`), never read by portal code.
- `chatId` on deliverables and proposals is a plain string holding the `AgentChat` id (Plan 5, below), with no FK; `messageId` (also no FK) links them to the reply that produced them.
- Retention (`src/lib/retention/rules.ts`): `AgentToolCall` deleted after 180 days; decided `AgentProposal` after 365 days; `AgentDeliverable` is kept (it belongs to the client).
- Migrations `20261220000000_agent_mcp` and `20261220000001_agent_mcp_retention_indexes`.

## Rules

- **No tool changes live client data or sends anything.** Live reads use the resolvers above and never call a write helper or `assertOutboundAllowed`. DataForSEO only through `keyword_data` / `serp_check` under the cap (any `OUTBOUND_MODE`, like map grids Run now). No WordPress or email from a tool (WordPress and the rest only through an approved action, W3 below); `generate_image` is the one tool that makes something, and only a file. Tool text never names the data vendor.
- **No `@/lib/prisma` in `src/lib/agency-agents/mcp/*-tools.ts`:** an ESLint override in `eslint.config.mjs` enforces it (client data through `tenantDb` or helpers that take `agencyId`).
- **Credentials never reach a tool result.** Not the Brain's `credentials`/`legacy`, not `ProjectOverview.sectionData` credential rows.
- **No magnet DB** and none of the legacy `get_client_kpis` / `get_client_platform_report` paths in `/api/mcp`.
- Nothing an agency can read says "Magnet" or "MagnetOS" (tool descriptions and errors may show in Plan 5's tool-step UI).
- New tools: register in the matching `mcp/*-tools.ts`, call `assertClientInScope` first, add a two-agency test (agency B's token is refused agency A's client by id), update `docs/MCP-REFERENCE.md`.
- Feature keys `tool:agents` and `agent:seo|content|ads` reach new agencies through the launch switch (see Chat, below).

## Sidecar runner (Plan 3)

Plan: `docs/superpowers/plans/2026-12-09-agency-agents-3-sidecar-runner.md`. The sidecar side (`POST /platform/agent`) lives in the claude-sidecar repo; its env vars are in that repo's CLAUDE.md.

- `runAgencyAgent` (`sidecar-run.ts`) posts `{ runId, agencyId, chatId, agentKey, channel, prompt, resume?, model?, mcp: { url, token } }` through `sidecarPost('/agent')` and reads the SSE stream (`parseSseFrames`), calling `onFrame` for every frame. `runId` must be unique per attempt. Timeout defaults to `AGENT_SIDECAR_TIMEOUT_MS` (25 min, under the token's 30); a timeout throws `Sidecar call timed out`; an abort of the caller's own `signal` throws `Sidecar call cancelled`. The sidecar gets the prompt on `claude -p`'s stdin (never argv), skips `out/` files that contain a secret (`skipped` reason `contains a secret`), and frees the chat only after the killed run has exited.
- **Take the result and session id only from the `done` frame.** A resume that falls back to a fresh session forwards the failed attempt's own `system/init` and an error `result` frame before the retry's frames, so a Claude `result` frame never ends the run. An `error` frame throws its message; EOF without `done` throws `Sidecar stream ended without a result`. Returns `{ result, sessionId, files: [{name,size,base64}], skipped: [{name,reason}] }`.
- Refusals before the stream use `sidecarRefusal` (429 busy, 401/403 credentials, 409 `This chat is already running`, 503 `The agent runner isn't configured`).
- `agentChannelFor(agency)`: `kind` HOUSE gives `edge`, every other agency `stable`.
- `agentMcpUrl()` reads `AGENT_MCP_URL`: a valid URL, https (http only for localhost), else null; `runAgencyAgent` throws `Agent MCP URL not configured` before any POST. The URL's origin must also be in the sidecar's `AGENT_MCP_ORIGINS`.
- Nothing in the product calls it until Plan 5's worker.
- Dev: `npm run agent:try -- --agency <id> [--client <id>] --agent <seo|content|ads> --prompt "<text>" [--chat <id>] [--resume <sessionId>]` mints a run token, runs the agent and prints one short line per frame (never the token or database URL), then the session id, file names and skipped list. Files go to `./agent-try-out/` (gitignored). Team only; refuses unless `DATABASE_URL` is a `platform_*` database.

- **Skill library (Plan 4, sidecar repo):** skills live in the sidecar's `platform-agents/<agent>/.claude/skills/<name>/` (agents `seo`, `content`, `ads`) and, when several agents use one, `platform-agents/shared/<name>/` listed in the agent's `AGENT.md` `sharedSkills` (`prepareRunFolder` copies them into the run). Every skill has `status: draft` or `reviewed` (+ `reviewedBy`); drafts reach only the edge channel (house agency), and `bin/build-stable-agents.sh` drops anything not exactly `reviewed` from the stable export. A scanner (`npm run agents:scan`, in CI) fails on client names, domains, emails, phones, IDs, server paths and house/team names, and `npm run agents:check` enforces layout, provenance and test cases. `platform-agents/REVIEW.md` is the reviewer's checklist; `PORTING.md` the source record. Each AGENT.md `brainSections` must match `AGENT_BRAIN_SECTIONS` in `src/lib/agency-agents/brain-profile.ts` (it decides which Brain sections `get_client` returns); change both together. The sidecar test `test/agents-brain-sections.test.ts` holds a copy of the lists and checks each AGENT.md and every test-case fixture against it; `brain-profile.test.ts` pins the content list.

## Chat (Plan 5)

Plan: `docs/superpowers/plans/2026-12-09-agency-agents-5-chat.md`. Built on branch `feat/agency-agents-chat`, not merged or deployed.

**Models** (migrations `20261222000000_agent_chat`, `..000100_agent_file_message_chat`, `..000200_agent_chat_updated_at_index`)
- `AgentChat` is a third tenant carrier (like `Project`): it holds `agencyId` and an optional `clientAccountId` (composite FK `[clientAccountId, agencyId]` to `ClientAccount [id, agencyId]`); `tenantDb` forces `agencyId` on create and refuses changing it. A client chat can't be made agency-level. It stores `agentKey`, `title` and `sidecarSessionId`.
- `AgentChatMessage` (USER or ASSISTANT; the run state lives on the assistant row: `status` QUEUED/RUNNING/DONE/FAILED/STOPPED, `startedAt`, `finishedAt`, `error` = a public message only, `toolEvents`) and `AgentFile` (stored bytes, name, size) are tenant models. `AgentFile` has a composite FK `[messageId, chatId]` to the message, so a file can't point at another chat's message.
- `AgentUsage` (per agency per UTC month: `runs`, `runSeconds`) is platform-only, like `AgentToolCall`.
- `AgentDeliverable` / `AgentProposal` gained a nullable `messageId`; at the end of a run the worker sets it on that chat's rows with a null `messageId` and `createdAt >= startedAt`.
- Retention (`rules.ts`): `AgentChat` has an idle rule (730 days with no update and no message); messages and files cascade (`CASCADES_WITH`); `AgentUsage` is kept.

**Run flow** (`actions/agency-agent-chat.ts`, `queue.ts`, `worker.ts`, `chat-run.ts`)
- `sendAgentMessage` (`requirePortalWrite`, then `agentAccessBlock`, the run cap, one active run per chat) creates the USER message **before** the ASSISTANT one (USER `createdAt` <= ASSISTANT), then enqueues `{ messageId }` on the `agency-agent` BullMQ queue. Team MEMBER viewers can read, not send. `RUNNABLE_AGENT_KEYS` is `seo | content | ads`; Sonic is never accepted.
- `runChatMessage` marks the message RUNNING, builds the prompt, calls `runAgencyAgent` and streams frames to the chat channel (`chat-events.ts`, client-safe; the events route sends a snapshot first, subscribing before the read). **Final writes (DONE, FAILED, STOPPED, session id, file rows) are conditional on the message still being RUNNING**, so a Stop or the stale sweep can't be overwritten.
- Memory: with `chat.sidecarSessionId` it sends `resume: { sessionId, prompt: <new text> }` and the transcript (last 12 messages, 16,000 characters, oldest dropped) as fallback. Session id and result come only from the `done` frame.
- Errors shown to staff are fixed public messages (`publicAgentError`); the raw sidecar text and `AgentToolCall.error` never reach the browser. `done.files` base64 is never relayed: files go to `AgentFile` and the browser gets names, sizes and `GET /api/agency-agents/files/[fileId]`. Skipped files appear as a `File not saved: <name> (<reason>)` tool event.
- Stop: `stopAgentRun` aborts a RUNNING run (`run-registry.ts` AbortController) and marks QUEUED ones STOPPED; it skips the agent-enabled check on purpose. Reads (`loadChatView`) mark runs stale for more than 30 minutes FAILED.
- Concurrency: worker concurrency `AGENT_MAX_CONCURRENT` (2); per agency one run at a time, the house agency `AGENT_HOUSE_CONCURRENT` (3), in-process counters (`acquireAgencySlot`/`releaseAgencySlot`, released in `finally`); a busy agency's job is delayed 5 s (`moveToDelayed` + `DelayedError`). The house limit sits above the worker's, so house runs can take every worker slot and other agencies wait: raise `AGENT_MAX_CONCURRENT` in env when the house runs agents. Single instance only (one process; with more replicas Stop and the slots see only their own runs).
- **Module state lives on `globalThis`.** Next loads separate copies of a module for instrumentation (the worker), server actions and route handlers, so one process is not one module instance. The run registry (`run-registry.ts`: abort controllers and agency slots) and the run broadcaster (`run-broadcaster.ts`) keep their maps on `globalThis`, so Stop finds the worker's run and the SSE route gets the worker's events. Do the same for any new in-memory state shared between them.
- **No inline run in production.** If Redis is down or the job can't be queued, `failQueuedMessage` marks the message FAILED with a public message. The add goes through `addWithTimeout` (`src/lib/platform/queue-add.ts`, 4 s): BullMQ's `Queue.add` waits for the producer connection to be ready while it reconnects, so a plain add would hang the request. A late add after the timeout is harmless (the claim is QUEUED to RUNNING only). The chat panel re-reads a live chat every 12 s (`RUN_POLL_MS`) and reloads after Stop, so a missed event never leaves a spinner. The inline fallback exists for local development only; it is serial and slot-aware (takes the same agency slot and applies the cap).

**Safe-mode carve-out**
- `OUTBOUND_MODE` stays the guard. Outside `live` the agent worker starts only with `AGENTS=on` (no scheduler, no sender); without it a send is refused with `Agents are not running right now.` In live the worker always starts. `AGENT_MCP_URL` must be set.
- Drive writes under `off`/`test` pass only with `AGENTS=on` and `reason: "agent-deliverable"` (`outbound.ts`; `getClientDrive`/`ensureFolder`/`uploadReplace` take the `reason`). Every other Drive write stays refused. WordPress is refused under `off` and allowlist-only under `test`.
- Approved Business Profile actions (`actions/executors/gbp.ts`) send through the GBP helpers, so `off` refuses them in preflight (`gbpPreflight`: login, location, `outboundAllowed("gbp", location)`) before any row is made. A post image is saved to Drive first (`savePostImage`, `src/lib/platform/post-images.ts`, reason `agent-deliverable`), so an allowlisted test post with an image under `test` also needs `AGENTS=on`.

**Caps and usage** (`usage.ts`): a run counts when the worker starts it (`recordAgentRun(agencyId, 0)`), `addAgentRunSeconds` adds seconds on success. Default cap `SystemSettings.agentDefaultMonthlyRunCap` (200), override `Agency.agentMonthlyRunCap`; the house agency has no cap; unknown agency fails closed. The check and the count are not atomic (soft overshoot by the in-flight runs).
- **Brain fills count as runs.** Portal "Fill from website" (single and bulk) is gated by `tool:agents` and counts one run per sidecar call, whether or not the draft is usable or saved (`src/lib/clients/brain-fill.ts`, `portal-brain.ts`). No run is counted when nothing is sent: a single fill checks the website and the sidecar first, and a bulk fill skips clients not found, with a corrupt Brain, without a website or without the sidecar. A retried fill counts again. They still run inside a server action, not the queue.

**Feature keys and launch:** `tool:agents` plus `agent:seo|content|ads` (`features.ts`, `agentAccessBlock(agency, agentKey)` checked in every send, run, deliverable and proposal action, the worker, routes and MCP). The launch switch (`launch.ts`, `AgentsLaunchCard`) adds them to `defaultFeaturesForNewAgency` and backfills existing agencies; the team can still turn each key off. **Past chats and deliverables stay readable when agents are switched off** (reads are not gated).

**Work actions** (`actions/agency-agent-work.ts`, `deliver.ts`): copy, save to the client's Drive (`clientDriveRoot`: the agency's own login, then grey, else fail), create a WordPress draft (client's own Blog-settings login; a re-send returns the existing draft link), accept or dismiss a proposal. Accepted Brain updates are stamped source `agent` plus the accepter's name. Deliverable and proposal cards show the client name (no separate chip).

**Proxy fence:** `src/lib/platform/agency-routes.ts` allows `/api/agency-agents/*` for agency staff. The allow rule is a prefix: **each new route there must do `portalAuth()` + `tenantDb(agencyId)` itself and carry a cross-agency test.**

**UI:** `src/components/agency-agents/` (`AgentChatSheet`, `AgentChatPanel`, `chat-state.ts` pure helpers, `AgentUsageCard`, `ClientAgentsButton`, `ClientDeliverablesCard`, `AgencyAgentsWorkspace` for `/portal/agents`). The team uses the same screens through the portal as a team viewer; the all-agencies Clients table opens `/admin/agencies/<agencyId>/clients/<clientId>?agents=1`, which keeps `agents`.

**Sidecar token floor:** the platform's run tokens are 100+ characters; the sidecar branch `feat/agent-token-floor` (not yet merged or deployed) refuses run tokens under 32 characters. The sidecar runner deploy itself (Plan 3 Task 12) still needs Jom's go-ahead.

**Local runner** (`npm run agent:dev-runner`, `scripts/dev-agent-runner.ts`, pure helpers in `dev-runner-frames.ts`): a stand-in for `POST /platform/agent` because the sidecar doesn't run on Windows. Never for production: refuses `NODE_ENV=production`, binds `127.0.0.1`, refuses non-loopback callers, a non-local `Host` header and non-JSON bodies, and doesn't check the signature. Env: `DEV_AGENT_SIDECAR_DIR` (a claude-sidecar checkout holding `platform-agents/`), `DEV_AGENT_CLAUDE_TOKEN`, optional `DEV_AGENT_RUNNER_PORT` (8790), `DEV_AGENT_MAX_TURNS` (40); the platform side sets `CLAUDE_SIDECAR_URL=http://127.0.0.1:8790`, `AGENT_MCP_URL`, `AGENTS=on`. The token goes to the child only as `CLAUDE_CODE_OAUTH_TOKEN` and is redacted from frames and files; `ANTHROPIC_API_KEY` is removed. It loads `sharedSkills` from `platform-agents/shared/<name>` like the sidecar and refuses run tokens under 32 characters.

**Still open:** moving Brain fills onto the queue; a read action so the "Missing from Brain" hint shows before a chat exists.

## Actions, images and large files (W3, built, not merged)

Spec `docs/superpowers/specs/2026-12-10-agent-workbench-design.md` §6; plan `docs/superpowers/plans/2026-12-10-agent-workbench-w3-actions.md`. Payload detail: `docs/MCP-REFERENCE.md`.

**Kinds** (`actions/kinds.ts`, client-safe: zod only; `ACTION_FEATURE` is the key checked on propose and approve):
- `tool:gbp`: `gbp_post`, `gbp_review_reply`, `gbp_profile_update`. `tool:content`: `social_post`. `tool:seo-fixes`: `seo_fix`. `tool:agents`: `wp_draft`, `wp_update_draft`, `drive_save`, `google_doc`. `task` stays `propose_task`.
- `propose_action` (`mcp/action-tools.ts`) validates with `parseActionPayload` and saves `AgentProposal` kind `ACTION`, PENDING, at most 25 per reply (no `messageId`, since the running reply began; with no running reply the last 30 minutes). Its hand-written field hint lists every kind: update it with `kinds.ts`. File names are run `out/` files or `generate_image` names (C1: 100 characters of `[A-Za-z0-9._-]`).
- Pinned refusal texts (schedule window, "Instagram posts need an image.", "Propose at least one change.") reach staff bare, with no `field:` prefix; other validation errors keep it.

**Statuses and versions** (`actions/run.ts`): PENDING, RUNNING, DONE, FAILED, DISMISSED. Approve sends the `version` the card showed; another stored version refuses "This action changed. Look at it again before approving." before any claim. The claim is one `updateMany` PENDING|FAILED to RUNNING on that version; a lost claim returns the same text (version moved) or "Already approved." Edit bumps `version` and returns the row to PENDING. A RUNNING row older than 15 minutes reads FAILED ("This action stopped before finishing. Check the result before approving it again."; `failStaleActions`, run before each approve and chat read). Approve again after FAILED reuses the target.
- `targetId` is the feature row or external id an attempt made. `ctx.saveTarget` throws (`ClaimLostError`) once the claim is gone (stale sweep), so executors save it before the send wherever the id exists by then (GBP post, social post, review reply, profile update); WordPress and Drive ids exist only after the send. Edit with a target: the kind's `discardTarget` runs as the acting user first; a kind without one refuses "This action already created something. Dismiss it and ask again."; a target that went out or is going out (`discardTarget` returns `'kept'`: GBP PUBLISHED, social PUBLISHING/PUBLISHED) refuses "This action already went out. Dismiss it and ask again."; a social post with any PUBLISHED channel refuses "Some channels already posted. Dismiss this and ask again." Dismiss with a target that isn't discarded dismisses but keeps `targetId`. A platform social post stuck PUBLISHING reads "Some channels may have posted. Check them before asking again." `cancelActionSchedule` stops a DONE scheduled post (GBP `SCHEDULED`, social `SCHEDULED`) even with the agent or AI agents off (no agent switch, feature or ACTIVE check); HighLevel holds its own schedule and can't be cancelled from the card.
- Stored `error` is a fixed public text; raw provider text is `errorDetail` (500 characters, team viewers only) and the server log.

**Guard order on approve** (`approveAgentAction` in `agency-agent-work.ts`, then `approveAction`): `requirePortalWrite()` (a team MEMBER can read, not approve); the row through `tenantDb` (foreign and missing both "Not found."); `agentAccessBlock(agency, row.agentKey)`; `ACTION_FEATURE`; client ACTIVE; the stored payload still parses (schedule window 5 minutes to 90 days; a past time reads "The scheduled time has passed. Edit the time or clear it."); the approval options parse; the claim; the executor's `preflight` (connection, channel, `OUTBOUND_MODE`: a refused send makes no feature row); the executor.

**Executors** (`actions/executors/`, one per kind; each calls the feature's `*With(db, ...)` helper and never writes the feature's table or provider API itself):
- `gbp.ts`: post (now, or `SCHEDULED` for the 5-minute `scheduled-posts` job; `locationId` picks the profile, `pickGbpLocationName`, required when the client has several) and review reply; an image is saved to the client's Drive first (`savePostImage`, one file per action `<actionId>-<name>.jpg`).
- `social.ts`: `createClientSocialPostWith` then `publishClientSocialPost` (`src/lib/blog/social-posts.ts`): the client's own channels, or HighLevel Social Planner when the client has a linked location (see `highlevel.md`). Approving again posts only channels not yet PUBLISHED; never posts twice.
- `wordpress.ts`: a draft or a change to a draft that is still a draft (client's own Blog-settings login; never published). `drive.ts`: a run file or a Google Doc to the client's Drive; saving again replaces in place. `seo.ts`: adds an OPEN fix to the SEO Fixes queue only, never applied to a site (`seo-autopilot.md`).
- `gbp-profile.ts` (`gbp_profile_update`): payload is description (750, no links or phone numbers), categories, regular and special hours, services and `manualSteps` (products have no API, so they are always manual). `propose_action` reads the live profile and stores `current` (location, names, and each proposed field's `before`); an unchanged field is dropped, only one open update per client. Approve sends `{ fields[], confirmCategoryChange? }`: staff tick each field (per-field approval); ticking categories needs `confirmCategoryChange: true` (re-verification risk), special hours need regular hours. The executor re-reads the profile: a ticked field already live is skipped, a field whose live value differs from `before` stops everything with "The Business Profile changed since this was proposed. Ask the agent to propose it again." (the stale-`before` rule), then it PATCHes through `updateLocationProfile` and re-reads each field as applied, pending (Google review) or changed by Google (`fieldStatuses`, `profileResultNote`). Not undone from the card.
- `OUTBOUND_MODE` `off` refuses every send kind in preflight; `test` allows the allowlist. Drive saves under `off`/`test` need `AGENTS=on` and reason `agent-deliverable` (G7).

**UI** (`src/components/agency-agents/`): `ActionCard` (preview from `actions/preview.ts`, Approve, Edit, Dismiss, Cancel schedule), `ActionEditDialog`, `ProfileUpdateBody` (per-field ticks, category confirmation), `ClientActionsCard` on the client page (`listClientActions`, `getAgentAction`), `action-state.ts` pure helpers. Server actions: `approveAgentAction`, `editAgentAction`, `dismissAgentAction`, `cancelAgentActionSchedule`.

**`generate_image`** (`mcp/image-tools.ts`, `images.ts`): one image per call (OpenAI, the saved default model else `gpt-image-1`), returned as a file the runner saves to `./in/`, and stored as an `AgentFile` on the running reply. Cap: `SystemSettings.agentDefaultMonthlyImageCap` (100), override `Agency.agentMonthlyImageCap` (`setAgencyAgentImageCap`); the house agency is uncapped; counted in `AgentUsage.images` per UTC month by `reserveAgentImage` (one conditional UPDATE, so two calls can't both take the last slot) and given back by `releaseAgentImage` when the image isn't made. At the cap: "Your agency has used this month's images." Provider text goes to the log only. `AgentUsageCard` shows images.

**Large files** (`run-files.ts`, `deliver.ts` `saveLargeFileToDrive`): files up to 500 MB stay on the sidecar for 7 days and are listed on the reply's `largeFiles` (never in the database). `LargeFileRow` shows "Save to Drive" (`saveAgentLargeFileToDrive`): the bytes stream from the sidecar's signed GET to Drive (`uploadStream`, aborted on error or after 10 minutes); the Drive id and link are stored on the entry, so saving again replaces in place. Inline run files keep 5 MB per file, 10 MB per run, 20 files.

**Parity** (`parity.ts`, `npm run agent:try -- --parity <slug> [--discord <path>]`): writes `./agent-parity/<date>-<slug>/` (prompt, platform result and files, the saved work, the Discord output, a review checklist that names no agency or client) to compare a platform agent with the Discord agent. The sidecar side of the parity jobs is in the W1 branch.

**Deploy notes:** the HighLevel Marketplace app needs `socialplanner/post.write`, `socialplanner/account.readonly`, `medias.write` and `users.readonly`; existing installs must re-authorize (until then posts fail with "Reconnect HighLevel..." and never fall back). The Google Cloud project behind the platform's Business Profile login needs the My Business Verifications API enabled. Before the first real profile update, run a live `validateOnly` check of the `profile.description` mask on a team-owned listing (not yet done; a wrong mask fails safely with a 400).

## Token usage (`src/lib/ai-usage/`)

Every Claude call through the sidecar writes one `AiUsageEvent` (platform-only, no relations, kept 400 days by the nightly retention rule in `src/lib/retention/rules.ts`). Agent chat runs record in `chat-run.ts`; every other call goes through `runSidecarPrompt` (`src/lib/agents/skills/sidecar.ts`), which collects the run's usage and records after the stream ends or throws. Both use one collector, `createUsageAccumulator` (`usage.ts`).
- **Where tokens come from:** the per-model usage of each `result` frame (`model_usage_since_last_result`, else `modelUsage`), so subagent and helper-model calls count; the top-level `usage` covers only the main loop. A resumed chat's `modelUsage` and `total_cost_usd` are cumulative over the whole session, so a resumed reply counts only its own share (`model_usage_since_last_result`; without it, main-loop tokens and no dollar figure). A run that is stopped or times out has no `result` frame: it records a token estimate from the streamed assistant messages (deduped by message id) with no dollar figure.
- **What counts as tokens:** input + cache writes + output (`newTokens`). Cache reads are stored and shown separately, never added in.
- **Source:** `agent-chat`, `brain-fill`, or the automation's `skillName`. The call carries `clientAccountId` where the caller knows it (agency is looked up from the client); LSA, monthly highlights, email reply drafts and team-only tools log without a client. Attributing LSA calls to their client needs an `lsaCustomerId` to client lookup (not built).
- **`recordAiUsage` never throws:** measuring a call must not break it. A run with no usage at all records nothing.
- **Dollar estimate is team-only.** `costUsd` is Claude Code's API-equivalent figure, not what the Max subscription is billed. It is removed on the server (`withoutCost` in `report.ts`; `toUsageView` in `chat-read.ts` takes `showCost`), never hidden in the UI. Anything new that shows usage to an agency viewer must go through those.
- **Portal:** `AgentUsageCard` on `/portal/agents` shows this month's calls and tokens by agent and client for every viewer (`agencyUsageReport(agencyId, month)`, agency id from `portalAuth` in `actions/agency-agent-chat.ts`); each agent reply shows its tokens. The team viewer also sees the cost.
- **Team page:** `/admin/ai-usage` (ADMIN / MANAGER), `platformUsageReport(month, agencyId?)`: totals, by agency, by source, heaviest calls. Rows with no agency show as `Platform`, with no client as `Agency-wide`.
- **Alerts** (`alerts.ts`, scheduler job `ai-usage-alerts`, daily 14:00 UTC): one message on the platform-health Discord webhook through `notifyDiscordResult`, so `OUTBOUND_MODE=off` sends nothing and leaves everything due. It lists agencies at 80% or more of the monthly run cap (`AgentUsage.capWarnedAt`), single calls of at least `AI_USAGE_LARGE_CALL_USD` (default 5, zero or invalid uses 5; `AiUsageEvent.alertedAt`, last 48 hours, at most 10 listed, "…and N more" for the rest; at most 15 agencies listed, only listed rows are marked so the rest go out next day) and the last 7 days against `AI_USAGE_WEEKLY_BUDGET_USD` (unset = off; at most once per UTC day, `SystemSettings.aiUsageBudgetAlertedOn`).
- **Roadmap follow-ups:** a per-agency token budget (today only the run cap limits an agency); LSA calls attributed to their client.
