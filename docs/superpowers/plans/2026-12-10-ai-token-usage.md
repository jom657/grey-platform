# AI token usage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record the tokens every Claude call uses (agent chat runs, Brain fills, every Automation and Tool call), show them under each agent reply, and report them per agency, agent, client and source, with Discord alerts.

**Architecture:** Every `claude -p` run ends with a stream-json `result` frame (usage, `total_cost_usd`, `num_turns`, `modelUsage`). The sidecar already forwards every frame: `/platform/agent` to `runAgencyAgent`'s `onFrame`, `/platform/run` to `runSidecarPrompt`'s frame loop. We parse that frame at those two capture points, save it on the agent reply and as one `AiUsageEvent` row per call (a platform-only log that outlives chat deletion), and build the views and alerts on that log. No sidecar change.

**Tech Stack:** Next.js 16, Prisma 7, Jest, node-cron, Discord webhook helper.

**Spec:** this plan's Design section, approved by Jom in chat on 2026-12-10 ("Yes, build it"). Related: `docs/superpowers/specs/2026-12-08-agency-agents-design.md` §5.11 (caps, usage), Plan 5 (`2026-12-09-agency-agents-5-chat.md`).

## Design (approved)

- **Per reply:** each agent reply stores its usage and shows a muted line: `18.2k tokens · 9 steps · 1m 32s`. "Tokens" = new tokens = input + cache writes + output. Cache reads are counted separately (shown in the line's tooltip, never added to "tokens"). A resume fallback that runs twice adds both result frames.
- **One log:** one `AiUsageEvent` row per Claude call: agency (nullable), client (nullable), agent key (nullable), source (`agent-chat`, `brain-fill`, or the automation's `skillName`), the token fields, API-equivalent cost, steps, model, duration. Never cascaded away by chat retention; its own retention is 400 days.
- **Who sees what:** agency staff and the team see tokens. Only the team (ADMIN / MANAGER / MEMBER viewer) sees the dollar estimate. End clients see nothing.
- **Views:** portal `/portal/agents` usage card for every viewer: runs this month (and the cap), tokens by agent, tokens by client (top 10 + "Other"); team also sees cost and keeps the cap editor. Team page `/admin/ai-usage`: month picker (this or last month), totals, by agency, by source, heaviest 20 calls; filter by agency.
- **Alerts (Discord, `platform-health` webhook, daily):** an agency at ≥ 80% of its run cap (once per agency per month); a single call costing ≥ `AI_USAGE_LARGE_CALL_USD` (default 5; once per call); the last 7 days costing more than `AI_USAGE_WEEKLY_BUDGET_USD` (unset = off; at most once a day).
- **Caps stay on runs.** A token budget per agency is a later follow-up once there is data.
- **Reuse check (done):** `ccusage` reads local Claude Code logs and can't tag agency or client (and sandbox run folders are purged); Claude Code's OpenTelemetry export needs a collector and dashboards. The `result` frame we already receive is exact and needs no new infrastructure.

## White label

1. Whose accounts: none; this reads usage from our own sidecar calls. 2. Sender: no client email. 3. Reaches the client: no; end clients never see usage. Agency staff see token counts for their own agency only; nothing agency-facing shows "Magnet" or a dollar figure. 4. Tenant isolation: `AiUsageEvent` is platform-only; portal reads go through `src/lib/ai-usage/report.ts` helpers that take the agency id from `portalAuth()` (same pattern as `AgentUsage` and report links); a cross-agency test proves agency B's rows never appear in agency A's report. 5. Feature key: none new (the agents page is already behind `tool:agents`). 6. Data: no magnet DB. 7. Agents: team-facing reports stay team-only. 8. Tests: two agencies, cross-agency, and an `OUTBOUND_MODE=off` test that the alert job marks nothing as alerted when Discord refuses.

## Global Constraints

- Prisma models: every new model goes in `PLATFORM_ONLY_MODELS` (`src/lib/tenant/model-paths.ts`) and gets a retention line (`src/lib/retention/rules.ts`).
- Migration folder `prisma/migrations/20261223000000_ai_usage/migration.sql`, written with the Write tool (no BOM), applied only to `platform_dev`.
- Usage logging never breaks the call it measures: every write is wrapped and logs `[ai-usage] not saved:` on failure.
- Dollar figures are never sent to an agency user's browser (decide on the server; don't hide with CSS).
- Copy: plain words, no "Magnet", no "MagnetOS". Tokens format: `950`, `18.2k`, `1.2M`. Cost format: `≈ $0.41` (two decimals; `< $0.01` below a cent).
- Tests run with `npx jest <paths>` from the worktree root using `--testPathIgnorePatterns '\\node_modules\\'`; run `npx prisma generate` first (the client is shared with other worktrees).

## Review Focus

1. A `result` frame with missing or non-numeric usage fields (older CLI, error result): parse to zeros/null, never throw, and still record steps and cost when present.
2. A run that is stopped or fails after a `result` frame arrived (or a resume fallback with two frames): the tokens are still logged once per frame, summed, and the reply shows them.
3. The sidecar call throws after the `result` frame (`error` frame, timeout): the event is still recorded before the error propagates.
4. A portal viewer of agency A asking for usage: no agency B rows, and no `costUsd` in the props or action result for an agency user.
5. The alert job when Discord is off or fails: nothing is marked alerted, so the alert goes out on the next live run.

---

### Task 1: Usage model, parser and recorder

**Files:**
- Modify: `prisma/schema.prisma` (new `AiUsageEvent`; `AgentChatMessage` usage columns; `AgentUsage.capWarnedAt`; `SystemSettings.aiUsageBudgetAlertedOn`)
- Create: `prisma/migrations/20261223000000_ai_usage/migration.sql`
- Modify: `src/lib/tenant/model-paths.ts`, `src/lib/retention/rules.ts`
- Create: `src/lib/ai-usage/usage.ts`
- Test: `src/lib/ai-usage/__tests__/usage.test.ts`, plus the existing `model-paths` / retention rules tests stay green

**Interfaces:**
- Produces:
  - `type RunUsage = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number | null; numTurns: number | null; durationMs: number | null; model: string | null }`
  - `parseResultUsage(frame: unknown): RunUsage | null`: null unless `frame.type === 'result'`; reads `usage.input_tokens`, `usage.output_tokens`, `usage.cache_read_input_tokens`, `usage.cache_creation_input_tokens` (non-finite or missing → 0), `total_cost_usd`, `num_turns`, `duration_ms` (missing → null), `model` = the `modelUsage` key with the highest `costUSD` (none → null).
  - `addUsage(a: RunUsage | null, b: RunUsage): RunUsage`: sums tokens, cost (null + x = x), turns, duration; model = b.model ?? a.model.
  - `newTokens(u: Pick<RunUsage, 'inputTokens' | 'outputTokens' | 'cacheWriteTokens'>): number`
  - `type UsageContext = { source: string; agencyId?: string | null; clientAccountId?: string | null; agentKey?: string | null; chatMessageId?: string | null }`
  - `recordAiUsage(ctx: UsageContext, usage: RunUsage, now?: Date): Promise<void>`: one `AiUsageEvent` row; when `clientAccountId` is set and `agencyId` isn't, looks up the client's agency; never throws (catches, logs `[ai-usage] not saved:`).
  - Prisma: `AiUsageEvent { id, agencyId String?, clientAccountId String?, agentKey String?, source String, chatMessageId String?, inputTokens Int, outputTokens Int, cacheReadTokens Int, cacheWriteTokens Int, costUsd Float?, numTurns Int?, durationMs Int?, model String?, alertedAt DateTime?, createdAt DateTime @default(now()) }`, no relations (a log outlives deletions, like `AgentToolCall`), indexes `[agencyId, createdAt]`, `[createdAt]`, `[source, createdAt]`.
  - `AgentChatMessage` gains nullable `inputTokens Int?`, `outputTokens Int?`, `cacheReadTokens Int?`, `cacheWriteTokens Int?`, `costUsd Float?`, `numTurns Int?`.
  - `AgentUsage` gains `capWarnedAt DateTime?`; `SystemSettings` gains `aiUsageBudgetAlertedOn String?` (UTC `YYYY-MM-DD`, used by Task 5).

- [ ] **Step 1: Write the failing tests** in `usage.test.ts`:
  - `parseResultUsage` on a full frame `{ type: 'result', usage: { input_tokens: 12, output_tokens: 800, cache_read_input_tokens: 90000, cache_creation_input_tokens: 4000 }, total_cost_usd: 0.4123, num_turns: 9, duration_ms: 92000, modelUsage: { 'claude-haiku-x': { costUSD: 0.01 }, 'claude-opus-x': { costUSD: 0.40 } } }` → `{ inputTokens: 12, outputTokens: 800, cacheReadTokens: 90000, cacheWriteTokens: 4000, costUsd: 0.4123, numTurns: 9, durationMs: 92000, model: 'claude-opus-x' }`.
  - non-result frames (`{ type: 'assistant' }`, `null`, `'x'`) → null; a result frame with `usage: { input_tokens: 'a' }` and no cost → zeros and `costUsd: null`, `numTurns: null`, `model: null`.
  - `addUsage(null, u)` equals `u`; summing two frames adds tokens, turns, durations and costs; `addUsage({...costUsd: null}, {...costUsd: 0.2})` → `0.2`.
  - `newTokens({ inputTokens: 12, outputTokens: 800, cacheWriteTokens: 4000 })` → `4812`.
  - `recordAiUsage` (prisma mocked): writes one row with the context and usage; looks up `clientAccount.agencyId` when only `clientAccountId` is given; resolves (no throw) and logs when `create` rejects.
- [ ] **Step 2:** Run `npx jest src/lib/ai-usage` → FAIL (module missing).
- [ ] **Step 3:** Add the schema changes, write the migration SQL by hand matching Prisma's output (or `npx prisma migrate dev --create-only --name ai_usage` against `platform_shadow`, then rename the folder to `20261223000000_ai_usage`), add `AiUsageEvent` to `PLATFORM_ONLY_MODELS`, add retention: `AiUsageEvent` deleted 400 days after `createdAt` (follow the `AgentToolCall` rule's shape).
- [ ] **Step 4:** Implement `src/lib/ai-usage/usage.ts`.
- [ ] **Step 5:** `npx prisma migrate deploy` against `platform_dev` (the `.env` database; confirm `/platform_dev` first), `npx prisma generate`, run the new tests plus `src/lib/tenant` and `src/lib/retention` tests → PASS.
- [ ] **Step 6: Commit** `feat(ai-usage): usage log model, result-frame parser and recorder`.

### Task 2: Capture at both call paths

**Files:**
- Modify: `src/lib/agency-agents/chat-run.ts`, `src/lib/agents/skills/sidecar.ts`, `src/lib/agents/skills/sidecar-text.ts`
- Modify (thread context where a client is in scope): `src/lib/clients/brain-fill.ts`, `src/lib/clients/service-list.ts`, `src/lib/blog/video/run.ts`, `src/lib/gbp/content/drafter.ts`, `src/lib/gbp/reply-drafter.ts`, `src/lib/gbp/voice-learner.ts`, `src/lib/highlights/draft.ts`, `src/lib/lsa/auto-rate.ts`, `src/lib/lsa/call-intel.ts`, `src/lib/lsa/reply-drafter.ts`, `src/lib/reports/monthly/draft.ts`, `src/lib/seo-autopilot/regenerate.ts`, `src/lib/email-replies/draft.ts`, `src/actions/blog-rules.ts`, `src/actions/clients.ts`; leave team-only callers (skills polish, memory, client updates, WhatsApp task agent, video editor, executor) without a client
- Check: `scripts/dev-agent-runner.ts` forwards the CLI's `result` frame (add forwarding if it filters it)
- Test: `src/lib/agency-agents/__tests__/chat-run*.test.ts`, `src/lib/agents/skills/__tests__/sidecar*.test.ts`

**Interfaces:**
- Consumes: Task 1's `parseResultUsage`, `addUsage`, `recordAiUsage`, `UsageContext`.
- Produces:
  - `runSidecarPrompt(opts & { usage?: Omit<UsageContext, 'source'> & { source?: string } })`: every `result` frame in the stream is parsed and summed; after the stream ends **or throws** (error frame, timeout, abort), if any usage was seen it calls `recordAiUsage({ source: opts.usage?.source ?? opts.skillName, ...opts.usage }, total)` once, then returns or rethrows as before.
  - `sidecarText(opts & { usage?: ... })` passes `usage` through.
  - chat-run: sums every `result` frame from `onFrame`; on DONE writes the six usage columns in the same `updateMany` as `status: 'DONE'`; on STOPPED/FAILED writes them in the same update when any usage was seen; in every case where usage was seen, calls `recordAiUsage({ source: 'agent-chat', agencyId, clientAccountId: chat.clientAccountId, agentKey, chatMessageId: message.id }, total)` once.

- [ ] **Step 1: Write the failing tests:**
  - sidecar: a stream with an `assistant` frame, a `result` frame (usage as in Task 1) and `done` → returns the result and `recordAiUsage` called once with `source: skillName` and the parsed usage; with `usage: { clientAccountId: 'c1', source: 'gbp-review-reply' }` the context is passed; a stream with `result` then `error` → rejects with the error **and** records usage; a stream with no `result` frame → no record; `recordAiUsage` rejecting never changes the return value (it doesn't reject by contract, but mock it to and assert the call still resolves).
  - chat-run: a run whose frames include two `result` frames (resume fallback) → the DONE update carries the summed columns and one `recordAiUsage` call with `source: 'agent-chat'`, the chat's agency, client, agent key and message id; a run stopped after a `result` frame → STOPPED update carries the usage and the event is recorded; a run with no `result` frame → usage columns untouched, no event.
- [ ] **Step 2:** Run them → FAIL.
- [ ] **Step 3:** Implement in `sidecar.ts`, `sidecar-text.ts`, `chat-run.ts`.
- [ ] **Step 4:** Thread `usage: { clientAccountId, agencyId? }` into the listed callers where the client (or agency) id is already in scope; no new queries just to find one. Brain fill passes `{ source: 'brain-fill', clientAccountId, agencyId }`.
- [ ] **Step 5:** Run the new tests and every existing test file of the touched modules → PASS; `npx tsc --noEmit` clean.
- [ ] **Step 6: Commit** `feat(ai-usage): record tokens for agent runs and every sidecar call`.

### Task 3: Tokens under each agent reply

**Files:**
- Modify: `src/lib/agency-agents/chat-read.ts` (view), `src/actions/agency-agent-chat.ts` (pass the viewer), `src/components/agency-agents/AgentChatPanel.tsx`
- Create: `src/lib/ai-usage/format.ts`
- Test: `src/lib/ai-usage/__tests__/format.test.ts`, `src/lib/agency-agents/__tests__/chat-read*.test.ts`

**Interfaces:**
- Consumes: Task 1 columns, `newTokens`.
- Produces:
  - `formatTokens(n: number): string` → `0`, `950`, `18.2k` (one decimal below 100k, none at/above: `184k`), `1.2M`.
  - `formatCost(usd: number): string` → `≈ $0.41`, `< $0.01` below 0.005, `≈ $12.30`.
  - `formatDuration(seconds: number): string` → `45s`, `1m 32s`, `1h 5m`.
  - `ChatMessageView.usage: { tokens: number; cacheReads: number; inputTokens: number; outputTokens: number; cacheWrites: number; steps: number | null; seconds: number | null; costUsd?: number } | null` (null when the reply has no usage; `costUsd` present only when the viewer is the team). `seconds` from `startedAt`/`finishedAt`.
  - `getAgentChat` passes `{ showCost: me.viewer === 'team' }` into the view builder.
- UI: under a DONE/STOPPED/FAILED assistant reply with usage, one muted `text-xs text-muted-foreground` line `{formatTokens(tokens)} tokens · {steps} steps · {formatDuration(seconds)}` (omit missing parts), plus `· {formatCost(costUsd)}` for the team; its `title` shows `Input {n} · Output {n} · Cache writes {n} · Cache reads {n}`. Works in light and dark mode (semantic tokens only).

- [ ] **Step 1: Write the failing tests:** the format cases above; view builder: a reply with usage columns → `usage.tokens` = input + output + cache writes, `cacheReads` separate, `seconds` from the timestamps; `showCost: false` → no `costUsd` key at all; `showCost: true` → `costUsd` present; a reply without usage → `usage: null`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement format helpers, the view field, the action wiring, the panel line.
- [ ] **Step 4:** Run the tests and the existing agency-agents tests → PASS; tsc clean.
- [ ] **Step 5: Commit** `feat(ai-usage): show tokens under each agent reply`.

### Task 4: Usage reports, portal card and team page

**Files:**
- Create: `src/lib/ai-usage/report.ts`, `src/app/(dashboard)/admin/ai-usage/page.tsx`, `src/components/ai-usage/UsageTables.tsx` (shared table pieces)
- Modify: `src/components/agency-agents/AgentUsageCard.tsx`, `src/app/(portal)/portal/agents/page.tsx`, `src/actions/agency-agents-admin.ts` (or the action that serves `getAgentUsage`), `src/components/shared/sidebar-nav.ts` (team nav entry "AI usage" in the Settings group, ADMIN / MANAGER)
- Test: `src/lib/ai-usage/__tests__/report.test.ts` (unit, mocked prisma) and `src/lib/ai-usage/__tests__/report.integration.test.ts` (real `platform_dev`, two agencies, cleaned up after), `src/components/shared/__tests__/sidebar-nav.test.ts`

**Interfaces:**
- Consumes: `AiUsageEvent`, `usageMonth()` from `src/lib/agency-agents/usage.ts`, `agentUsageSummary`, format helpers, `AGENT_LABELS`.
- Produces:
  - `type UsageTotals = { calls: number; tokens: number; cacheReads: number; costUsd: number }`
  - `agencyUsageReport(agencyId: string, month: string): Promise<{ totals: UsageTotals; byAgent: Array<{ agentKey: string; label: string } & UsageTotals>; byClient: Array<{ clientAccountId: string | null; name: string } & UsageTotals>; bySource: Array<{ source: string } & UsageTotals> }>`: only rows with that `agencyId` in that UTC month; `byClient` top 10 by tokens plus one "Other" row; client names read with `agencyId` in the where (never another agency's client); null client → "Agency-wide".
  - `platformUsageReport(month: string, agencyId?: string): Promise<{ totals: UsageTotals; byAgency: Array<{ agencyId: string | null; name: string } & UsageTotals>; bySource: Array<{ source: string } & UsageTotals>; heaviest: Array<{ id: string; createdAt: string; agencyName: string; source: string; agentKey: string | null; clientName: string | null } & UsageTotals> }>`: null agency → "Platform".
  - Aggregation with Prisma `groupBy` (no raw SQL in portal-reachable code).
  - `getAgentUsage()` returns `{ runs, cap, report }` for every portal viewer; for an agency user every `costUsd` is stripped (removed, not zeroed) server-side.
- UI:
  - `AgentUsageCard` shown to every viewer: runs this month / cap, total tokens, by-agent table, by-client table; cost column and cap editor only for the team.
  - `/admin/ai-usage` (`requireAdminOrManager`; MEMBER → redirect like other admin pages): `?month=YYYY-MM` (this or last month buttons), `?agency=<id>` filter, totals row, by agency (rows link to `?agency=`), by source, heaviest 20.
  - Page wrappers follow `docs/ui-patterns.md`; no `overflow-auto` on wrappers.

- [ ] **Step 1: Write the failing tests:** unit: grouping and "Other" bucketing, "Agency-wide" / "Platform" labels, cost stripping for an agency viewer; integration (real DB, two agencies, own fixture rows prefixed `TEST_AIU_`): agency A's report never contains agency B's rows or client names, month boundaries use UTC; sidebar nav shows "AI usage" for ADMIN and MANAGER only.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `report.ts`, the action change, the card, the page, the nav entry.
- [ ] **Step 4:** Run the new and existing related tests (portal agents page, team-viewer pages, sidebar nav) → PASS; tsc clean; lint clean on touched files.
- [ ] **Step 5: Commit** `feat(ai-usage): usage by agent, client and agency for the portal and the team`.

### Task 5: Daily Discord usage alerts

**Files:**
- Create: `src/lib/ai-usage/alerts.ts`
- Modify: `src/lib/scheduler.ts` (daily `0 14 * * *` UTC), `docs/environment-variables.md` (`AI_USAGE_LARGE_CALL_USD`, `AI_USAGE_WEEKLY_BUDGET_USD`)
- Test: `src/lib/ai-usage/__tests__/alerts.test.ts`

**Interfaces:**
- Consumes: `AiUsageEvent`, `AgentUsage.capWarnedAt`, `agentUsageSummary`, `notifyDiscordResult('platform-health', …)` from `src/lib/notifications/discord.ts`, `formatCost`, `formatTokens`.
- Produces: `sendAiUsageAlerts(now?: Date): Promise<{ sent: boolean; nearCap: number; largeCalls: number; overBudget: boolean }>`:
  - near cap: agencies whose `runs / cap >= 0.8` this month with `capWarnedAt` null (house agency, no cap, skipped);
  - large calls: events in the last 48 h with `costUsd >= AI_USAGE_LARGE_CALL_USD` (default `5`, parsed as a number; invalid → default) and `alertedAt` null, at most 10 listed;
  - over budget: `AI_USAGE_WEEKLY_BUDGET_USD` set and the last 7 days' total cost above it, at most once per UTC day (remember the day in `SystemSettings.aiUsageBudgetAlertedOn`, added in Task 1);
  - nothing due → no message; otherwise one message (≤ 1900 chars) titled `**AI usage**` with a section per kind (agency names, `formatCost`, `formatTokens`);
  - only after `notifyDiscordResult` returns true: set `capWarnedAt` on those `AgentUsage` rows, `alertedAt` on those events, and the budget day.

- [ ] **Step 1: Write the failing tests** (prisma and Discord mocked): each kind alone; nothing due → no send; Discord returns false (`OUTBOUND_MODE=off` or no webhook) → nothing marked; once marked, a second run sends nothing; house agency skipped; invalid `AI_USAGE_LARGE_CALL_USD` falls back to 5; budget unset → no budget check.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement, schedule it next to `sendHealthDigest` in `scheduler.ts` (wrapped in try/catch with a `[ai-usage]` log), document the env vars.
- [ ] **Step 4:** Run the tests → PASS; tsc clean.
- [ ] **Step 5: Commit** `feat(ai-usage): daily Discord alerts for caps, large calls and the weekly budget`.

### Task 6: Docs and full check

**Files:**
- Modify: `.claude/rules/agency-agents.md` (new "Token usage" section; add `src/lib/ai-usage/**`, `src/app/(dashboard)/admin/ai-usage/**`, `src/components/ai-usage/**` to `paths:`; keep under 40,000 characters), `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md` (status line; follow-up: per-agency token budget), `docs/architecture.md` (one line for `src/lib/ai-usage/`), `CLAUDE.md` feature index row only if a new rules file was created (it isn't).

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2:** `npx prisma generate`, then the full suite `npx jest --testPathIgnorePatterns '\\node_modules\\'`, `npx tsc --noEmit`, `npm run lint` (baseline 41 errors on staging; none new in touched files) → record counts.
- [ ] **Step 3: Commit** `docs(ai-usage): rules, roadmap and architecture`.
