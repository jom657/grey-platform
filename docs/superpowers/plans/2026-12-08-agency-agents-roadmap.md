# Agency agents — roadmap of plans

Spec: `docs/superpowers/specs/2026-12-08-agency-agents-design.md`.

The spec covers five subsystems in two repos. Each gets its own plan, written when the one before it is close to done (so it argues from real interfaces, not guesses). Each plan ships working, tested software on its own.

| # | Plan | Repo | Depends on | Ships |
|---|---|---|---|---|
| 1 | **Brain v2** (`2026-12-08-agency-agents-1-brain-v2.md`) | grey-platform | — | Structured Brain, agency playbook, per-agent profiles, portal Brain editor, fill from website. Useful to automations and agencies before any agent exists. |
| 2 | **Agent MCP** | grey-platform | 1 | `/api/agent-mcp`: run tokens, read and propose tools on `tenantDb`, cross-agency tests. **Status: built** (branch `feat/agency-agents-mcp`, plan `2026-12-09-agency-agents-2-agent-mcp.md`); `generate_image` (with its image cap) moved from Plan 5 to a follow-up. |
| 3 | **Sidecar agent runner** | claude-sidecar | 2 (token format, MCP URL) | `/platform/agent`: sandboxed `claude -p` per run, env allowlist, allowed tools, channels (edge/stable), cross-caller priority queue, `AGENT_BILLING`. The Sonic container moved to 3b. **Status: built** (sidecar branch `feat/agent-runner`, platform branch `feat/agency-agents-runner`); live checks (Task 12) pending. |
| 3b | **Sonic container** | claude-sidecar | 3 | `agency-sonic` container on 31.220.63.80 (§5.4.1), written after on-server discovery. |
| 4 | **Skill library** | claude-sidecar | 3 (folder layout) | Scanner + CI gate, `platform-agents/{sonic,seo,content,ads}` with `AGENT.md`, ported first-wave skills with test cases, provenance check against Sonic's plugin, Magnet client knowledge collected for Magnet's Brains. Partly human work (review of each skill). **Status: built, drafts awaiting review** (sidecar branch `feat/skill-library`, plan `2026-12-09-agency-agents-4-skill-library.md`): scanner, CI gate, 40 draft skills (SEO 20, Content 10, Ads 9, shared `client-voice-rules`), test cases, offline eval. A person reviews each skill using `platform-agents/REVIEW.md`. The Sonic layer's skills move to 3b. |
| 5 | **Chat** | grey-platform | 1, 2, 3 | Chat models, `agency-agent` queue and worker, `AGENTS=on` carve-out, streaming, Clients table "Chat with AI" sheet, `/portal/agents` (with the portal playbook editor), team equivalents, deliverable cards (Copy, Drive, WordPress draft), Brain suggestions, caps, usage, feature keys, launch switch. **Status: built, not merged or deployed** (branch `feat/agency-agents-chat`, plan `2026-12-09-agency-agents-5-chat.md`). Open: the sidecar runner deploy (Plan 3 Task 12) needs Jom's go-ahead; sidecar branch `feat/agent-token-floor` needs merging; `generate_image` with its image cap and moving Brain fills onto the queue are follow-ups. |

Carried from Plan 1's final review (branch `feat/agency-agents-brain-v2`):
- ~~**Plan 3:** `sidecarPost` has no timeout. Add a per-call timeout for agent and Brain-fill calls without capping long automation runs such as video.~~ Done (Plan 3 Task 10).
- **Plan 5 (done in the build, except where noted):**
  - Take the session id and result only from the runner's `done` frame (a resume fallback forwards the failed attempt's frames first).
  - "Fill from website" (single and bulk) runs one `claude -p` call inside a server action. Move it onto the agent job queue with polling (**moved to a follow-up**; Plan 5 gates and counts it instead). While a fill runs, the tab's other server actions wait behind it.
  - Gate the portal fills behind a feature key and per-agency caps (`tool:agents` / the caps in spec §5.11). They spend the shared Max subscription. **Done**: Brain fills count as runs.
- **Token usage: built** (branch `feat/ai-token-usage`, not merged or deployed): `AiUsageEvent` per sidecar call, portal usage card, team page `/admin/ai-usage`, daily Discord alerts. Follow-ups: a per-agency token budget; attribute LSA calls to their client (needs an `lsaCustomerId` to client lookup).
- **Small follow-ups:**
  - Service-area lines over 80 characters still fail the save with a generic error; reuse `checkPairListLines`.
  - An MCP `append` dedupes by keyword, so changing a URL needs `replace`. Say so in the tool text.
  - Team saves and MCP edits over a Brain that fails the schema fall back to `aiContext` and drop credentials. Portal and bulk saves refuse instead; make these match.
  - `saveServiceList` writes without `stampBrainChanges`.

Carried from Plan 2's final review (branch `feat/agency-agents-mcp`):
- **Plan 5 (done):** never show `AgentToolCall.error` from thrown failures in the agency UI (it holds only `Unhandled error: <name>`, but still internal), and always filter the call log by `agencyId`.
- ~~**Before Plan 3 ships:** run a real `claude -p --mcp-config` session (not curl) and watch for repeated GETs or 429s.~~ Done (Plan 3 Task 1, 2026-12-09).
- **Small follow-ups:**
  - `get_rankings` payload size against the agent's context window.
  - A `truncated` flag on `list_clients` past 200 clients.

Carried from Plan 3's final review (branches `feat/agency-agents-runner`, sidecar `feat/agent-runner`):
- **Plan 5:**
  - `runAgencyAgent` throws untyped Errors whose message can carry sidecar text (CLI stderr tails, internal paths). Map them to a safe public message (or a typed error with one) and never show the raw message to agency staff; log it for the team.
  - Never relay `done.files` base64 to the browser in `onFrame` broadcasts. Store deliverables server-side and send names and sizes only.
  - Require the run token (`mcp.token`) to be at least 32 characters on the sidecar when Plan 5 lands. **Done on sidecar branch `feat/agent-token-floor`, not yet merged or deployed.**

Known modelling question for Plan 5: only `ClientAccount` and `Project` carry `agencyId` in the tenant layer (`src/lib/tenant/model-paths.ts`). Agency-level chats have no client, so chat models either add a third carrier or live in `PLATFORM_ONLY_MODELS` behind dedicated helpers that take `agencyId` from `agencyAuth()`. **Decided in Plan 5:** `AgentChat` is a third carrier.

All implementation happens in a fresh worktree off `staging`, not on `feat/reporting-sign-in-link`, which has unrelated uncommitted work.

Carried from Plan 4's final review (sidecar branch `feat/skill-library`):
- (a) The Sonic layer's first-wave skills move to Plan 3b.
- (b) Bryce's `~/brain-notes/` notes stay on the Discord side and are not imported into platform Brains (Jom, 2026-12-09). Replaces the earlier import step.
- (c) Bryce's `~/clients/<slug>/` notes also stay on the Discord side and are not swept or imported (Jom, 2026-12-09).
- Plan 4b: Content plugin and Discord bridge installed on the Discord Content agent on 2026-12-09, opt-in (the new skills run only when a team member names one), from sidecar feat/discord-plugins at 8852c17. Trial results go in platform-agents/REVIEW.md; a skill becomes the default for its job only after it proves better. The client registry lists 8 clients twice; for 3 the first row says cancelled, so the bridge treats them as cancelled until the registry is tidied.
- Next: SEO and Ads plugins after the Content trial.
- (d) Promote `agents-stable` only after review and the house agency's use of the drafts.
- (e) Merge the list of client display names and team names into the scanner's deny-list (the build reads `~/clients` folder names only).
- (f) Each AGENT.md `brainSections` must match `AGENT_BRAIN_SECTIONS` (`brain-profile.ts`); change both together.
