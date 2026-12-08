# Agency agents — roadmap of plans

Spec: `docs/superpowers/specs/2026-12-08-agency-agents-design.md`.

The spec covers five subsystems in two repos. Each gets its own plan, written when the one before it is close to done (so it argues from real interfaces, not guesses). Each plan ships working, tested software on its own.

| # | Plan | Repo | Depends on | Ships |
|---|---|---|---|---|
| 1 | **Brain v2** (`2026-12-08-agency-agents-1-brain-v2.md`) | grey-platform | — | Structured Brain, agency playbook, per-agent profiles, portal Brain editor, fill from website. Useful to automations and agencies before any agent exists. |
| 2 | **Agent MCP** | grey-platform | 1 | `/api/agent-mcp`: run tokens, read and propose tools on `tenantDb`, cross-agency tests. |
| 3 | **Sidecar agent runner + Sonic container** | claude-sidecar | 2 (token format, MCP URL) | `/platform/agent`: sandboxed `claude -p` per run, env allowlist, allowed tools, channels (edge/stable), cross-caller priority queue, `AGENT_BILLING`; `agency-sonic` container on 31.220.63.80 with redaction filter and network limits. |
| 4 | **Skill library** | claude-sidecar | 3 (folder layout) | Scanner + CI gate, `platform-agents/{sonic,seo,content,ads}` with `AGENT.md`, ported first-wave skills with test cases, provenance check against Sonic's plugin, Magnet client knowledge collected for Magnet's Brains. Partly human work (review of each skill). |
| 5 | **Chat** | grey-platform | 1, 2, 3 | Chat models, `agency-agent` queue and worker, `AGENTS=on` carve-out, streaming, Clients table "Chat with AI" sheet, `/portal/agents` (with the portal playbook editor), team equivalents, deliverable cards (Copy, Drive, WordPress draft), Brain suggestions, caps, usage, feature keys, launch switch. |

Known modelling question for Plan 5: only `ClientAccount` and `Project` carry `agencyId` in the tenant layer (`src/lib/tenant/model-paths.ts`). Agency-level chats have no client, so chat models either add a third carrier or live in `PLATFORM_ONLY_MODELS` behind dedicated helpers that take `agencyId` from `agencyAuth()`. Decide in Plan 5.

All implementation happens in a fresh worktree off `staging`, not on `feat/reporting-sign-in-link`, which has unrelated uncommitted work.
