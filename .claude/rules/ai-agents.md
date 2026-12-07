---
paths:
  - "src/lib/agents/**"
  - "src/actions/agents/**"
  - "src/components/agents/**"
  - "src/app/*/agents/**"
  - "src/app/api/agents/**"
  - "src/types/agents.ts"
  - "src/components/project/project-chat/**"
  - "src/components/project/project-ai-tab/**"
---

# AI Agents module

A first-class part of MagnetOS. Each `Client` is an isolated workspace; agents inside that client share a knowledge base, memory, and a linked project.

- **Routes (under `/agents`)**:
  - `/agents/clients/[clientId]` — client dashboard (stat cards w/ 7d deltas, usage summary, agents table, memory, activity)
  - `/agents/clients/[clientId]/agents/new` — per-client agent create form (`AgentForm`)
  - `/agents/clients/[clientId]/agents/[agentId]` — chat surface (`AgentChat.tsx`)
  - `/agents/clients/[clientId]/agents/[agentId]/settings` — per-agent config + attached skills (`AgentSkillsManager`)
  - `/agents/clients/[clientId]/conversations` — admin training conversations list (PM-tab convs are filtered out)
  - `/agents/clients/[clientId]/knowledge` — KB doc upload + granular processing status
  - `/agents/clients/[clientId]/content` — content library (artifacts + Add Content form)
  - `/agents/clients/[clientId]/settings` — client + project link settings
  - `/agents/global` — list of global agents (cross-client utilities). Each row carries an inline **Skills popover** (`GlobalAgentSkillsPopover`) for attach/detach against the global skill library — separate from per-client agents, which manage skills on their own settings page via `AgentSkillsManager`. Run-testing isn't surfaced here (no client context); use the skill edit page's Test Run panel instead.
  - `/agents/global/new` — create custom global agent (clientId=null)
  - `/agents/global/[agentId]/settings` — configure global agent (prompt/model only; skill attachment lives on `/agents/global`)
  - `/agents/skills`, `/agents/skills/new`, `/agents/skills/[id]/edit` — global skill library (used by all clients)
  - `/agents/settings` — unified AI Settings: API keys, model picker, **System Default LLM** (the one knob that governs all unattended runs)
  - `/agents/tasks`, `/agents/help` (in-app docs with the YouTube → social posts recipe)
- **Agent loop**: `src/lib/agents/agent-loop.ts` — multi-turn loop with tool use, RAG retrieval, memory injection, prompt caching, cost accounting per message
- **Providers**: `src/lib/agents/providers/{anthropic,openai,openrouter}.ts` — unified interface with fallback support
- **Tools**: `src/lib/agents/tools/registry.ts` collects: project-tools (read/write tasks for the linked project), self-management (memory CRUD), web-search, voice-examples (few-shot from Content Library), draft-client-update. Toolbox is gated by per-agent flags (`enableRag`, `enableMemory`, `enableToolUse`); built-in agents additionally get self-management + composer trigger. Attached skills are auto-registered as `skill__<name>` tools by `src/lib/agents/tools/skill-tools.ts` so the agent can call any attached skill mid-chat. Tool calls render in chat via `ToolCallCard`.
- **Skills**: created at `/agents/skills/new` with four types (PROMPT_ONLY / HTTP / CHAIN / CLAUDE_CODE). `inputSchema` supports typed fields including `url` (auto-fetched + HTML-stripped) and `file` (auto-extracted by MIME via the KB extractors). The skill edit page hosts a **Test Run** panel that auto-generates a form, supports file uploads via `/api/agents/skills/test-upload`, and lets admins save sample inputs for one-click reproduction. Chains use a small binding DSL: `$inputs.<field>`, `$prev`, `$steps[N].output`, or literal. The Description field carries an **✨ Improve with AI** button (`polishSkillDescription` server action) that runs a one-shot completion against the System Default LLM to rewrite the admin's draft into a verb-led, trigger-phrase-rich description. The button is gated — enabled only when both the description AND the type-specific implementation field (`promptTemplate` / `httpUrlTemplate` / at least one chain step) have content. This matters because the description IS the LLM's only basis for picking this skill out of many: `{displayName}: {description}` becomes the tool description in `skill-tools.ts`.
- **Claude Code skill sidecar** (`CLAUDE_CODE` skill type, live): lets internal team members trigger a **real Claude Code skill** from the MagnetOS UI, run headlessly on an **external sidecar** via the `claude` CLI. The CLI authenticates with `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) so it bills against the agency's **Max subscription's programmatic credit**, not the pay-per-token Anthropic API. **Team-facing only** — subscription OAuth tokens must not back a client-facing surface (Anthropic Consumer ToS); a client-facing version would need API-key billing.
  - **Flow**: `runSkill()` creates a `SkillRun` (QUEUED) → `skill-run` BullMQ worker → `executeSkill` branches on `skillType === CLAUDE_CODE` to `executeClaudeCodeSkill` (`src/lib/agents/skills/sidecar.ts`). That POSTs `{ runId, skillName, prompt }` through `sidecarPost` (`sidecar-request.ts`: https only, Bearer `CLAUDE_SIDECAR_TOKEN` = the platform's own caller secret, HMAC-signed with timestamp + one-time nonce; a 429 rate limit or 401 becomes a readable error) to `${CLAUDE_SIDECAR_URL}/run`, consumes the returned **SSE stream** (`parseSseFrames`), and relays each frame via `broadcastRunEvent` (`run-broadcaster.ts`, in-memory push, mirrors the WhatsApp broadcaster). The terminal `done` frame's `result` is returned + persisted to `SkillRun.output`; an `error` frame throws → `status=FAILED`. `costCents` stays null (no per-call $ under subscription billing).
  - **Live UI**: the run form (from `inputSchema`) opens `EventSource('/api/agents/skills/runs/[runId]/events')` and renders frames live in `SkillLiveRunPanel`. That SSE route (`dynamic = 'force-dynamic'`, ADMIN/MANAGER) subscribes to the run's broadcaster channel — works because the worker + route share one process (single-Railway-instance caveat, same as the cron scheduler). Distinct from the polling `/api/agents/queue/events` route that drives the runs table.
  - **Skill config**: `SkillBuilder` adds a `CLAUDE_CODE` type with one field — `claudeCodeSkillName` (the target skill folder on the sidecar, e.g. `gbp-post-writer`) — plus the shared prompt-template + input-schema editors. The `promptTemplate` is `{{var}}`-filled with the run input and sent as the CLI prompt. No in-builder Test Run for this type (it's async/streaming). Schema: `SkillType.CLAUDE_CODE` + `Skill.claudeCodeSkillName`, migration `20260728141522_claude_code_and_client_ai_context` (applied).
  - **The sidecar itself is a separate service** (not in this repo): a small Fastify app on a VPS (`api.magnetos.io`) that bearer-checks the caller, spawns `claude -p --output-format stream-json` in a repo checkout holding `.claude/skills/`, and streams the CLI's JSONL back as SSE. Env on MagnetOS: `CLAUDE_SIDECAR_URL` + `CLAUDE_SIDECAR_TOKEN` (missing → `CLAUDE_CODE` runs fail fast). Full design: `docs/superpowers/specs/2026-07-09-claude-code-skill-sidecar-design.md`. **Status: live** — the sidecar runs at `api.magnetos.io` and backs the Automations (`magnetos-runner`: blog, photos, forum mentions) and the blog video (`client-video-pack`).
- **RAG**: pgvector-backed retrieval. Ingestion pipeline chunks docs, embeds via OpenAI, stores in `KnowledgeChunk.embedding`. Retrieved chunks inject into the system prompt at chat time.
- **Memory**: After every conversation, a memory extractor (utility model) reads the transcript and emits typed memories (PREFERENCE/CORRECTION/FACT/STYLE_RULE/FORBIDDEN). Active memories are injected into every subsequent agent prompt for that client.
- **Built-in Client Assistant**: Every client has an auto-created `isBuiltIn: true` agent (✨, OpenRouter `moonshotai/kimi-k2.6`). Surfaced as a floating panel via `ClientAssistantPanel`. Its system prompt lives in `src/lib/agents/assistant-prompt.ts`.
- **Scheduling** (`src/lib/agents/skills/scheduler.ts`): per-minute `node-cron` tick registered alongside the email digest crons in `src/lib/scheduler.ts`. Picks `ScheduledSkill` rows where `nextRunAt <= now`, runs each via `executeSkill({ forceSystemDefault: true, viaSidecar: true })` (unattended runs are automations: prompt skills run on the Claude Code sidecar, no API fallback), advances `nextRunAt` via `cron-parser`. UI lives on the skill edit page (`SkillSchedulesPanel`) and lets admins pick from cron presets (hourly/daily/weekly/monthly) or enter a raw expr. Caveat: single Railway instance only — multi-replica needs DB locking or replicas=1.
- **Model resolution** (in `executor.ts`): `skill.providerOverride/modelOverride` → `run.agent.provider/model` → System Default. With `forceSystemDefault` (scheduler runs), only the System Default applies. With per-agent runs (chat-triggered), the agent's model wins.
- **Voice library** (Content Library doubles as voice reference): `getVoiceExamples({ contentType, limit })` agent tool returns past `ContentOutput` rows for the client (preferring `userEdits` over `body`). Registered for **every** agent (per-client or global) in `tools/registry.ts:170`; the prompt-builder injects a "Voice Library available for: social_post (4), email_copy (2)…" hint when the agent has `enableToolUse` AND the invoking client has saved content. **Global agents inherit the invoking client's Content Library automatically** — same `clientId` resolution used for RAG and memory (see "Global agents inherit invoking client context" below). Save-to-Library button on every assistant message; bulk Add via `ContentLibraryAddForm`.
- **Global agents inherit invoking client context**: a global agent (`Agent.clientId = null`) opened from a project linked to client Y reads client Y's KB, memory, and Content Library — not some shared global pool. The resolution happens because `pmCreateConversation` stamps `AgentConversation.clientId = currentProject.client.id` regardless of agent scope, and `prepareContext` in `agent-loop.ts` queries RAG/memory/voice-library off the **conversation's** clientId. So one global "Local SEO Auditor" definition serves every client without duplication — define once, attach skills once, ground per-client automatically. Memory writes from those conversations are also per-client (tied to the invoking client), not shared across all clients.
- **Image generation** (`src/lib/agents/image-gen/` + `tools/image-generation.ts`): opt-in per agent via the `enableImageGen` toggle (gated by `enableToolUse`). When ON, the `generate_image` agent tool is registered — agent calls it mid-chat with a prompt + optional aspect ratio, dispatcher hits the chosen provider (Google Gemini 2.5 Flash Image "Nano Banana" or OpenAI gpt-image-1 / dall-e-3), bytes are uploaded to a **per-project Drive subfolder** auto-created under a separate root from task attachments (`Project.aiImagesDriveFolderId` cache, parent is `SystemSettings.aiImagesDriveParentFolderId` or `GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID` env var). Uploaded file is set to anyone-with-link viewable so the returned `https://drive.google.com/uc?export=view&id=...` URL renders inline in chat via ReactMarkdown. Soft cap of 10 images per conversation. Provider/model resolution: `Agent.imageProviderOverride/imageModelOverride` → `SystemSettings.defaultImageProvider/defaultImageModel`. API key resolution: `ApiKey` table default for the provider → env var fallback (`GOOGLE_GEMINI_API_KEY`, `OPENAI_API_KEY`). Admins manage everything at `/agents/settings` (Image Generation section).
- **Background workers** (`src/lib/agents/workers/`): ingestion (chunk + embed docs), memory (extract after conversations — only AGENTS_TAB origin), skill (run no-code skills via BullMQ). Started from `instrumentation.ts`.
- **Costs**: `src/lib/agents/cost-calculator.ts` — per-model pricing. `formatCostCents()` for display. SkillRun + AgentMessage both carry `costCents` for per-row attribution.
- **Auth gate**: `requireAdminOrManager()` wraps every server action in `src/actions/agents/` — only ADMIN or MANAGER roles can manage agents. PM-side actions use `requireProjectMembership(projectId)` (looser — any project member can chat) and tag conversations `origin=PROJECT_TAB` for the isolation enforcement.

## Project ↔ AI integration
Members interact with AI from inside the project (PM tool) without ever leaving the project context.

- **Floating ✨ AI button** (`src/components/project/project-chat/FloatingProjectAi.tsx`) — circular FAB stacked above the existing team-chat FAB at `bottom-24 right-6`. Mounted by `src/app/(dashboard)/projects/[projectId]/layout.tsx` so it appears on **every** project sub-page (Board, Settings, subprojects, etc.). On click, opens `ProjectChatSheet` (right slide-over up to `min(960px, 90vw)` wide).
- **Soft access state**: button always shows for project members. If no AI client is linked yet, the sheet opens to an `UnlinkedCta` panel with a link for admins to wire it up. If linked, it lazy-loads the Client Assistant chat.
- **Sheet-based chat**: `ProjectChatSheet` calls `pmLoadAgentChat` server action which returns `{ agent, conversationId, messages, conversations }` for the built-in Client Assistant. Renders `ProjectChatPanel` inside.
- **`ProjectChatPanel`** uses **local-state conversation switching** (no `router.push` / `<Link>`). New conversations and switching between past ones happen in-place — embedded contexts (sheet, dedicated page) all behave the same. The "Back to project" link is conditional on a `backHref` prop the sheet doesn't pass.
- **AI tab redesign** (`ProjectAiTab.tsx`): slim header with hint about the floating button, full-width SendUpdateCard (composer trigger), optional grid of other custom per-client agents, RecentUpdatesPanel, admin-only fold-out for usage + configure links. Recent Conversations panel was removed — chat history lives in the floating sheet's sidebar now.
- **Conversation isolation** is the critical guarantee: `pmListAgentConversations`, `listProjectConversations`, and `requireConversationAccess` ALL filter by `origin=PROJECT_TAB AND projectId=current`. Members never see admin training conversations even when querying with the right agentId. The AGENTS_TAB conversations remain admin-only at `/agents/clients/[id]/conversations`.

### Recipe: YouTube / video → multi-platform social posts
A reference workflow showing how Skills + Chains compose end-to-end without code changes:

1. **Build `transcribe_audio` skill** at `/agents/skills/new`:
   - Type: PROMPT_ONLY
   - `inputSchema`: one field `audio` of type `file`, `acceptedMimeTypes: audio/*,video/*`
   - Prompt template: `Return the following transcript verbatim:\n\n{{audio}}`
     (the `file` field is auto-routed through Whisper by the executor before fill, so `{{audio}}` ends up as the transcript text)
2. **Build `generate_social_post` skill**:
   - Type: PROMPT_ONLY
   - `inputSchema`: `transcript` (string), `platform` (string)
   - Prompt template includes the agency's voice rules, the transcript, and the target platform's tone
3. **Build `youtube_to_social` chain**:
   - Type: CHAIN
   - Chain `inputSchema`: `audio` (file), `platform` (string)
   - Step 1: `transcribe_audio` with bindings `{ audio: "$inputs.audio" }`
   - Step 2: `generate_social_post` with bindings `{ transcript: "$prev", platform: "$inputs.platform" }`
4. **Test** — open the chain's edit page, upload a sample MP4 in the Test Run panel, pick a platform, run; output is the final post. Save sample for repeat runs.
5. **Attach to a per-client "Content Creator" agent** (Settings → Skills → +) so the agent can invoke `skill__youtube_to_social` mid-chat. Optionally save the result to the Content Library so future drafts have voice examples.
