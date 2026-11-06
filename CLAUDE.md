# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**MagnetOS** — An all-in-one project operating system for Magnet Marketing built with Next.js 16, React 19, TypeScript, and Prisma. Designed to centralize client project management, team collaboration, and communication in a single platform.

**Core features:**
- Kanban-style task management with drag-and-drop, subtasks, comments, and file attachments
- Multi-subproject support with department-level organization
- WhatsApp group chat integration — surfaces client GC messages inside the app; team members can create tasks directly from WhatsApp by replying `/task` or reacting with 📌; an AI agent (Claude Haiku) automatically generates task titles, descriptions, and subtasks from message context
- Real-time team chat widget (floating, bottom-right) with Team and WhatsApp tabs
- Google Drive integration for task file storage per project
- Email notifications with instant and daily/weekly digest modes — digests proactively include overdue and due-soon tasks
- **AI Agents module** (`/agents`) — multi-tenant client workspaces with custom agents, knowledge base (RAG via pgvector), conversations, no-code skills, content library, and auto-extracted memories. Multi-provider (Anthropic / OpenAI / OpenRouter). See "AI Agents Module" section below.
- **Analytics module** (`/analytics`) — cross-client marketing performance. Admin/manager get full portfolio access; CLIENT users get the same dashboard chrome auto-scoped server-side to their own magnet client. Aggregates ad spend, leads, calls, organic surface from a read-only external "magnet" Postgres. In-page source switcher (Overview + per-platform tabs: FB Ads, Google Ads, LSA, GSC, Bing, GA, LLM, combined GHL, Local Presence), and an SEO-weighted **Client Health Score** (0–100, tier-classified: Star / Growing / Stable / At-risk / Critical / Tracking-issue / No-data). See "Analytics Module" section below.
- Admin controls for WhatsApp pairing, user management, and project templates
- JWT-based authentication with role-based access (ADMIN / MANAGER / MEMBER / CLIENT)

## Key Commands

```bash
npm run dev          # Start development server (localhost:3000)
npm run build        # Build for production
npm run start        # Start production server
npm run lint         # Run ESLint
npm run db:seed      # Seed database with demo data
```

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript
- **Database:** Prisma 7 + PostgreSQL (self-managed VPS at `145.79.0.25`; same DB powers dev and prod). pgvector extension installed in a separate `extensions` schema (so Prisma's shadow-reset doesn't drop it). Uses a dedicated `mm_shadow` DB on the same VPS for `prisma migrate dev`.
- **Auth:** NextAuth.js 5 (credentials provider, JWT sessions)
- **State:** Zustand (optimistic UI updates)
- **Forms:** React Hook Form + Zod validation
- **UI:** shadcn/ui (Radix-based), Tailwind CSS 4
- **DnD:** @dnd-kit (drag-and-drop)
- **WhatsApp:** @whiskeysockets/baileys v7 (WebSocket-based WA client)
- **AI:** @anthropic-ai/sdk, OpenAI SDK, OpenRouter (multi-provider for AI Agents module). Claude Haiku used for WhatsApp task enrichment and as utility model in agents.
- **Vector / RAG:** pgvector (`vector(1024)`) for knowledge base embeddings. Embedding provider preference is Voyage (`voyage-3`) → OpenAI fallback (`text-embedding-3-small` w/ `dimensions: 1024`). **Voyage is called via direct REST `fetch`**, not the `voyageai` SDK — the SDK ships a broken ESM build with unresolved directory imports that crashes Node. See `src/lib/agents/embeddings/index.ts`.
- **Transcription (audio/video KB docs):** prefers a self-hosted **faster-whisper** service on the sidecar VPS (`src/lib/agents/ingestion/extractors/transcribe.ts` → `TRANSCRIBE_SERVICE_URL`/`TRANSCRIBE_SERVICE_TOKEN`), falling back to the OpenAI `whisper-1` API when the service is unset or errors. ffmpeg (`ffmpeg-static`) extracts audio from video first. The service itself is a small FastAPI + faster-whisper app that lives in the **`magnetos-claude-sidecar`** repo (`transcribe-service/`, co-deployed with the Claude Code sidecar on the VPS via its `docker-compose.yml`) — no per-minute cost, no 25 MB cap. Gated by `AGENTS_VIDEO_INGESTION_ENABLED=true`. Deploy + usage runbook: `docs/self-hosted-transcription-runbook.md`.
- **Background jobs:** BullMQ + Redis (ingestion, memory extraction, skill execution workers booted from `instrumentation.ts`). Falls back to in-process synchronous execution when Redis is unavailable.
- **Scheduler:** node-cron (in-process cron for Railway deployment) — registers email digest crons + per-minute `tickScheduledSkills` for the skill scheduler. Single Railway instance only; multi-replica needs DB-level locking.
- **Theme:** next-themes (class-based dark mode), Tailwind CSS v4 `@theme inline` tokens in `oklch` color space, Plus Jakarta Sans (next/font)

## Architecture

### Data Flow
```
Pages (Server Components)
    ↓
Server Actions (src/actions/)
    ↓
Prisma ORM
    ↓
Supabase PostgreSQL Database
```

### Directory Structure
- **src/app/** - Next.js App Router pages and API routes
  - `(auth)/` - Login and register pages
  - `(dashboard)/` - Protected dashboard, projects, kanban board
  - `(dashboard)/admin/whatsapp/` - WhatsApp QR pairing admin page
  - `(dashboard)/agents/` - AI Agents module (clients, agents, conversations, knowledge, skills, content, tasks, settings, help)
  - `(dashboard)/analytics/` - cross-client marketing analytics. Admin/manager portfolio; CLIENT users get the same UI scoped to their linked magnet client. KPIs, health scoring, per-platform breakdowns. See "Analytics Module" section below.
  - `api/` - API routes (NextAuth, email, WhatsApp SSE feeds)
  - `api/whatsapp/` - QR stream, status, groups, link/unlink, SSE feed
  - `api/agents/` - Agent chat (SSE), KB upload, queue events, tool approval
- **src/actions/** - Server actions for all data mutations
  - `agents/` - Per-feature server actions for the AI Agents module (clients, agents, knowledge, conversations, memories, skills, content, queue, activity, assistant, agent-projects, api-keys)
- **src/components/** - React components
  - `ui/` - shadcn/ui components
  - `board/` - Kanban board components
  - `task/` - Task modal, subtasks, comments
  - `project/` - Project cards and modals
  - `shared/` - Navbar, sidebar, brand-logo, avatar
  - `chat/` - Floating chat widget (team + WhatsApp tabs)
  - `admin/` - Admin settings components (WhatsApp pairing UI)
  - `agents/` - All AI Agents UI: AgentChat, ClientsTable, AgentsTable, ConversationsTable, MemoryList, ActivityFeed, KnowledgeUploadForm, ContentLibrary, SkillBuilder, ClientAssistantPanel (floating), ToolCallCard, etc.
  - `analytics/` - Cross-client marketing analytics: AnalyticsCard (with `elevated`/`container` variants), AnalyticsOverviewView, AnalyticsKpiGrid, AnalyticsWindowToggle, ClientHealthSection, OverallAnalysisSection, DetailedSections, LeadsSparkline, charts, primitives (SUBCARD_CHROME / MetricTile / Tile / BarRow / AnalyticsDataTable), per-platform sections in `sections/`
- **src/stores/** - Zustand stores (board-store.ts)
- **src/lib/** - Utilities (auth config, prisma client, helpers)
  - `whatsapp/` - baileys connection, message handler, SSE broadcaster, AI agent
  - `agents/` - AI Agents core: agent-loop, prompt-builder, providers (anthropic/openai/openrouter), tools (registry, project-tools, self-management, web-search), retrieval (RAG), memory (extractor, summarizer), skills (executor, sandbox), ingestion (chunker, extractors, pipeline), embeddings, queue, workers, cost-calculator, model-constants, security/crypto
  - `magnet/` - Analytics core: read-only Postgres pool (`db.ts`), window math + KPI queries (`queries.ts`), per-platform breakdown queries (`detailed-queries.ts`), SEO-weighted health scoring (`health-score.ts`), winners/losers narrative (`analysis.ts`), project↔client mapping (`mapping.ts`), types. **Read-only — never writes back.**
  - `scheduler.ts` - node-cron jobs (email digests)
- **src/types/** - TypeScript type definitions (`agents.ts` for the agents module)
- **prisma/** - Schema, migrations, seed script
- **instrumentation.ts** - Server startup: WhatsApp auto-connect + scheduler boot + BullMQ workers (ingestion / memory / skill)
- **docker-compose.yml** - Local Redis + pgvector-enabled Postgres for development

### Database Models
- **User** - id, email, name, password, role (ADMIN/MEMBER)
- **Project** - id, name, description, ownerId, googleDriveFolderId, **`magnetClientId` (nullable Int — FK-by-value into the external magnet DB's `clients.id`, used by Analytics)**
- **Column** - id, name, position, color, projectId
- **Task** - id, title, description, position, priority, dueDate, columnId, assigneeId
- **Subtask** - id, title, completed, position, taskId
- **Comment** - id, content, taskId, authorId
- **Notification** - id, type, title, message, isRead, taskId, userId
- **Reminder** - id, taskId, userId, type, triggerAt, status
- **UserNotificationPreference** - enableInApp, enableBrowserPush, enableEmail, emailFrequency, unsubscribeToken
- **EmailQueue** - id, userId, type, subject, taskId, projectId, status, metadata
- **Attachment** - id, filename, originalName, mimeType, size, url, driveFileId, storageType, taskId, uploadedById
- **WhatsappConnection** - singleton row (id="default"), status (DISCONNECTED/QR_PENDING/CONNECTED), phoneNumber
- **WhatsappGroup** - waGroupId (unique), name, projectId (unique), defaultSubprojectId — links a WA group to a project
- **WhatsappMessage** - waMessageId (dedup key), groupId, senderName, senderPhone, content, isTaskCreated, taskId, timestamp

**AI Agents Module models:**
- **Client** - tenant for the agents module (name, slug, slogan, websiteUrl, primaryColor, contactEmail, ccEmails, preferredChannel, etc.)
- **Agent** - name, role, systemPrompt, provider, model, temperature, maxTokens, enableMemory/Rag/ToolUse, isBuiltIn. `clientId` is **nullable**: per-client agents have it set; **global agents** (`clientId = null`) live at `/agents/global` and surface in every project's AI tab. The auto-created per-client built-in is the Client Assistant; the auto-created global built-in is the Client Update Composer.
- **AgentConversation** - clientId + agentId, title, summary, **`origin` (UsageOrigin: AGENTS_TAB | PROJECT_TAB)**, **`projectId` (nullable, set when origin=PROJECT_TAB)**. Strict isolation: PM-tab queries filter by `origin=PROJECT_TAB AND projectId=current` so admin training conversations never leak into the project chat surface. Capped at 5 newest per (project, agent) for PM-origin rows — older auto-prune on creation.
- **AgentMessage** - conversationId, role, content, toolCalls/toolResults, inputTokens/outputTokens/cachedTokens, costCents, modelUsed, `origin` (UsageOrigin)
- **AgentMemory** - per-client memory (PREFERENCE / CORRECTION / FACT / STYLE_RULE / FORBIDDEN), content, confidence, active flag — auto-extracted after AGENTS_TAB conversations only (PROJECT_TAB conversations skip memory writes), injected into every agent prompt for that client
- **KnowledgeDocument** - per-client doc (URL/PDF/DOCX/XLSX/TXT/VIDEO/AUDIO/IMAGE/PASTED), status (QUEUED/PROCESSING/READY/FAILED), **`processingStage` (DocProcessingStage: EXTRACTING/CHUNKING/EMBEDDING/STORING)**, **`chunksEmbedded` (Int? — granular embed-loop progress)**, processedAt. The DocumentList UI polls every 2.5s while non-terminal and shows e.g. *"Embedding 32/420"*.
- **KnowledgeChunk** - documentId, chunkIndex, content, embedding (`vector(1024)`), tokenCount, contentHash
- **AgentSkill / Skill / SkillRun** - no-code skills with sandboxed execution + run history. Four skillTypes: `PROMPT_ONLY` (one LLM call), `HTTP` (one outbound REST call with SSRF guard), `CHAIN` (sequence of sub-skills with input bindings), and `CLAUDE_CODE` (runs a real Claude Code skill on an external sidecar — see "Claude Code skill sidecar" below; carries `claudeCodeSkillName`). Skills carry `inputSchema` (typed fields incl. `string`/`number`/`boolean`/`url`/`file`), optional `sampleInput` for the in-builder Test Run panel, and optional `chainSteps` for `CHAIN` type. URL/file inputs are pre-extracted to text by the executor before template fill (uses the KB extractors: pdf-parse, mammoth, xlsx, ffmpeg + Whisper). Built-in seed skills include `client-update-generic`, `local_page_seo_audit`, `review_responder` — auto-created on first `/agents/skills` load.
- **ScheduledSkill** - cron-driven skill execution: `cronExpr`, `input` (saved sample), `enabled`, `lastRunAt/lastRunOk/lastRunError`, `nextRunAt`. Per-minute tick worker registered in `src/lib/scheduler.ts` claims due rows (capped at 50/tick), runs them via `executeSkill({ forceSystemDefault: true })` so unattended runs always use the admin-set System Default LLM, then advances `nextRunAt` via `cron-parser`.
- **ContentOutput** - artifacts produced by agents (writeups, social posts, etc.). Used as voice references via the `getVoiceExamples` agent tool. Save-to-Library button exists on every assistant message; admins can also paste past content via the Add Content form on `/agents/clients/[id]/content`.
- **AgentAccessKey / ApiKey** - encrypted API keys (AES-256-GCM) for external providers
- **ClientProjectLink** - one project per client, shared by all agents in that client (so the agents can read/write tasks)

### Key Components
- **KanbanBoard** (`src/components/board/kanban-board.tsx`) - Drag-and-drop orchestrator using @dnd-kit
- **TaskModal** (`src/components/task/task-modal.tsx`) - Full task editor with subtasks and comments
- **BoardStore** (`src/stores/board-store.ts`) - Zustand store for optimistic updates

### Server Actions
All mutations go through `src/actions/`:
- `auth.ts` - Sign up, login
- `projects.ts` - Project CRUD, addProjectMembers with invitation emails. **`createProject` auto-provisions client portal access**: for a CLIENT project with a client contact email (new-client email is required in the create modal; existing picked clients use their `contactEmail`), it calls `assignClientToProject` to find-or-create the passwordless CLIENT user + link it to `clientUsers`, then `sendClientWelcomeEmail` (magic-link `/client-login` invite). Best-effort (never fails creation); the welcome only sends on the client's first project link (no re-spam). Clients are passwordless — they sign in via a 6-digit emailed code, so there is no set-password step.
- `tasks.ts` - Task CRUD, moveTask with position handling, assignment emails
- `subtasks.ts` - Subtask CRUD
- `comments.ts` - Comment CRUD with @mention detection and email notifications
- `email.ts` - Email queue management, digest sending, unsubscribe handling
- `notifications.ts` - In-app notification CRUD
- `reminders.ts` - Task reminders and user preferences
- `attachments.ts` - File attachments with local/Google Drive storage
- `google-drive.ts` - Google Drive folder configuration per project
- `whatsapp.ts` - WA connection control, group listing, link/unlink project↔group, message fetching, subproject default
- `agents/agents.ts` - per-client + global agent CRUD (`createAgent` / `createGlobalAgent` / `updateAgent`); built-in agents have name/role/systemPrompt locked
- `agents/skills.ts` - skill CRUD, attach/detach to agent, manual `runSkill`, sync `testRunSkill` (used by Test Run panel), `saveSkillSampleInput`. Auto-seeds the generic + sample skills on first list.
- `agents/scheduled-skills.ts` - `listScheduledSkills` / `createScheduledSkill` / `toggleScheduledSkill` / `deleteScheduledSkill`. cron-expr validated via `cron-parser` before insert.
- `agents/project-invocation.ts` - the bridge from PM to AI: `pmLoadAgentChat` (one-shot loader for the floating sheet), `pmCreateConversation` (stamps origin=PROJECT_TAB + projectId, prunes overflow past 5), `pmListAgentConversations`, `pmGetConversation`, `pmGetFloatingAiState` (soft access check for the floating button — handles unlinked-project case), `getProjectAiTabData`, `draftClientUpdate`, `sendClientUpdate`.
- `agents/composer-config.ts` - `listGlobalAgents` (drives `/agents/global`), composer agent config helpers
- `agents/system-defaults.ts` (and `lib/agents/system-defaults.ts`) - admin-editable System Default LLM (provider + model) used by anything that has no agent context: Test Run, scheduled runs, fallback for skills with no override

Actions check auth via `auth()` or `requireAdminOrManager()` / `requireProjectMembership(projectId)`, validate inputs, and call `revalidatePath()` for ISR updates.

### Email Notifications
Email notifications are sent via the **Gmail API** (OAuth2) with React Email templates. The single send path is `sendEmail()` in `src/lib/email.ts` → `sendEmailViaGmail()` in `src/lib/gmail.ts`, which renders the React template to HTML, assembles a raw RFC 2822 MIME message (To/Cc/Reply-To, UTF-8 header encoding, text + HTML parts, attachments), and calls `gmail.users.messages.send`. Sends from `GMAIL_USER_EMAIL` with display name "MagnetOS". Reuses the same `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` / `GMAIL_REFRESH_TOKEN` OAuth credentials as Google Drive; when any are missing, sends are a silent no-op.
- **Instant emails**: Task assignments, due soon, overdue, comments, mentions, project invitations
- **Digest emails**: Daily and weekly summaries — proactively includes overdue tasks and tasks due within 48h, plus any queued reactive emails (comments, mentions)
- **Templates**: React Email components in `src/lib/email-templates/`
- **Queue + type switch**: `src/actions/email.ts` — `sendEmailNow()` maps `EmailType` → template, `sendDailyDigests()` / `sendWeeklyDigests()` build digests
- **API routes**: `/api/email/send` (process queue), `/api/email/digest` (send digests), `/api/email/unsubscribe`
- **Scheduler**: `src/lib/scheduler.ts` — node-cron runs digests at 9 AM PHT daily/weekly (started in `instrumentation.ts`). **Not** triggered by vercel.json — app is on Railway.
- **Settings**: Users can enable/disable emails and choose frequency (instant, daily, weekly) in notification settings

### WhatsApp Integration
One shared company WhatsApp account connects via QR code scan. Messages from linked GCs surface inside the floating chat widget's WhatsApp tab.

- **Admin pairing**: `/admin/whatsapp` — QR code displayed via SSE stream from `/api/whatsapp/qr`
- **Project linking**: Project Settings → WhatsApp — admin picks which GC links to the project and which subproject receives tasks
- **Real-time feed**: SSE at `/api/whatsapp/feed/[projectId]` pushes new messages to `WhatsappChatPanel`
- **Task creation**: Two triggers — reply `/task` to a message, or react with 📌
- **AI enrichment**: Before creating a task, Claude Haiku (`claude-haiku-4-5-20251001`) analyzes the flagged message plus ±5 surrounding messages and generates an English title, description, and subtasks (only if multiple steps implied). Falls back to raw message text if `ANTHROPIC_API_KEY` is not set.
- **Connection service**: `src/lib/whatsapp/connection.ts` — singleton baileys socket, auto-reconnects on server restart via saved auth in `.whatsapp-auth/`
- **Message handler**: `src/lib/whatsapp/message-handler.ts` — processes `messages.upsert` and `reactionMessage` events
- **Broadcaster**: `src/lib/whatsapp/broadcaster.ts` — in-memory SSE registry keyed by projectId
- **AI agent**: `src/lib/whatsapp/ai-task-agent.ts` — Anthropic SDK wrapper
- **next.config.ts**: `serverExternalPackages: ["@whiskeysockets/baileys", "pino", "pino-pretty"]` required
- **Agent send surface** (`src/lib/whatsapp/agent-send.ts` + `src/lib/whatsapp/agent-send-rate-limit.ts`): bearer-auth'd programmatic send path exposed as both an MCP tool (`send_whatsapp_message`) and a REST endpoint (`POST /api/ext/whatsapp/send-message`). Same underlying function calls the provider abstraction, writes a `WhatsappMessage` row with `isOutbound=true` and broadcasts via SSE — behaves identically to a composer send. Callers reference the target by `clientId` (resolves via `ClientProjectLink`) OR `projectId`; both accepted, but they must resolve to the same group or the call is rejected with `AMBIGUOUS`. Attribution is fixed to the key creator's user (`{keyCreator.name} (via Claude Code)`) — server-side, never spoofable. Rate-limited to **3 sends/min AND 20 sends/hour per (apiKey × client)** via a sliding-window counter with Redis primary + in-memory fallback (single-Railway-replica caveat documented in the code). Discovery: `list_clients_with_whatsapp` MCP tool + `GET /api/ext/whatsapp/clients` return every client whose linked project has a `WhatsappGroup` row. **Read:** the `read_whatsapp_messages` MCP tool (`src/lib/whatsapp/agent-read.ts` → `readViaAgentKey`, MCP only, no REST route) reads a group's `WhatsappMessage` log by `clientId` or `projectId` (same resolution + `AMBIGUOUS` rule as send): `since` / `before` / `search` filters, `limit` 1–200 (default 50), newest page returned oldest-first, `nextBefore` cursor to page back. Read-only (never calls WhatsApp); only messages MagnetOS has logged since the group was linked.

### HighLevel (CRM) Integration
OAuth-based integration with HighLevel (GHL) sub-accounts. Surfaces messages, calendar, and contacts inside MagnetOS projects.

- **Auth model**: OAuth Marketplace app (v2). Agency installs the MagnetOS app once on `marketplace.gohighlevel.com`; the install handler upserts a `GhlLocation` row per authorized sub-account. With `oauth.readonly` + `oauth.write` scopes, an agency-level install can mint sub-account tokens via `POST /oauth/locationToken` (Phase 2+).
- **Route paths use `/crm/` not `/ghl/`** — HighLevel's portal rejects redirect URLs containing `ghl`, `highlevel`, or `leadconnector` as brand-string violations. Internal model names + DB columns (`GhlLocation`, `ghlLocationId`) keep the brand since they never leave the database. Only public-facing URL paths get neutralized.
- **Token storage**: `GhlLocation.{accessToken, refreshToken}` are AES-256-GCM encrypted with `AGENT_ENCRYPTION_KEY` (reuses `src/lib/agents/security/crypto.ts`). `tokenExpiresAt` drives proactive refresh in `crmFetch()`.
- **API client** (`src/lib/crm/client.ts`): `crmFetch(locationId, path, init)` loads the row, refreshes the token if it's within 60s of expiry, attaches `Authorization: Bearer ...` + `Version: 2021-07-28`, and stamps `lastSyncAt` on every 2xx response. `crmFetchJson<T>()` adds JSON decoding + error-on-non-2xx.
- **Install flow**:
  1. Admin opens `/admin/integrations/crm` → clicks **Install on HighLevel** (opens `buildInstallUrl()` in a new tab)
  2. HighLevel consent screen → user authorizes scopes
  3. GHL redirects to `/api/integrations/crm/oauth/callback?code=...&locationId=...`
  4. Callback exchanges code for tokens (`exchangeCodeForToken`), fetches location name, upserts `GhlLocation`, redirects back to settings with `?status=success&message=...`
- **Linkage**: `Project.ghlLocationId` and `Client.ghlLocationId` are nullable FK-by-`locationId` references. `onDelete: SetNull` so disconnecting an installation doesn't cascade-delete projects.
- **Agency fan-out** (`src/lib/crm/fanout.ts`): one-click materialization of every sub-account from a Company-scoped token. Paginates `GET /oauth/installedLocations?appId=X&companyId=Y&limit=100&skip=N` (HighLevel silently caps at 100/page regardless of `limit`), mints a per-location token via `POST /oauth/locationToken` for each, encrypts + upserts as a `GhlLocation` row with `userType="Location"`. Drives the **Bulk sync from agency** card on `/admin/integrations/crm`. Idempotent. The `appId` is the prefix of `GHL_CLIENT_ID` before the dash.
- **Project / Client linkage UI**: `src/components/crm/CrmLocationPicker.tsx` — generic popover combobox with search + unlink. Mounted on Project Settings (new "HighLevel Sub-Account" card) and AI Agents Client Settings (new "Connected CRM" card in the right sidebar).
- **Reconcile → magnet DB** (Phase 5): the broken external ingest is replaced by `src/lib/crm/reconcile-{forms,calls}.ts`. Forms: walks `/forms/submissions` paginated, upserts into `ghl_forms_submitted` ON CONFLICT (`submission_id`). Calls: searches conversations with `lastMessageType=TYPE_CALL`, walks messages, filters call types, upserts into `ghl_calls_all_subaccounts` ON CONFLICT (`conversation_id`, `message_id`). MAX_PAGES capped at 5 (500 conversations/location) to bound runtime. The combined SSE route `POST /api/integrations/crm/reconcile` streams per-location progress events for the **Reconcile all (30d)** progress-bar card; each row in the connections table also has its own inline **Reconcile** button that calls `reconcileLocation(locationId, 30)` for granular control.
- **Nightly cron** (Phase 5c, `src/lib/scheduler.ts`): registers `cron.schedule("0 18 * * *", …)` (18:00 UTC = 2 AM PHT) that calls `reconcileFormsForAllLocations({ daysBack: 2 })` + `reconcileCallsForAllLocations({ daysBack: 2 })` in parallel. Logs `forms inserted / failures / calls inserted / failures / locations / elapsed` on completion. Per-location errors don't kill the job. Caveat: single Railway replica only — multi-replica needs DB locking.
- **GHL project tab** (Phase 3 + 4, `src/components/project/project-crm/`): single "GHL" tab on the project page (gated on `Project.ghlLocationId`) with sub-tabs Messages + Calendar. Messages = two-pane inbox (conversation list ↔ thread + composer); auto-linkifies URLs in message bodies (GHL emails dump huge inline links). Calendar = read-only agenda view with 7d/30d/90d window toggle, per-calendar filter, sticky day headers, status badges. All actions are project-scoped — `requireProjectLocationId(projectId)` resolves to the linked sub-account server-side and verifies caller is a project member; the locationId never crosses the wire to the client. Write surfaces in v2: scheduling appointments (Phase 4b), webhook-driven live messages (Phase 2 + 3b).
- **Files**: `src/lib/crm/{types,oauth,client,fanout,reconcile-forms,reconcile-calls,conversations,calendars}.ts`, `src/actions/crm.ts`, `src/app/api/integrations/crm/{oauth/callback,reconcile}/route.ts`, `src/app/(dashboard)/admin/integrations/crm/page.tsx`, `src/components/admin/CrmIntegrationView.tsx`, `src/components/crm/{CrmLocationPicker,ClientCrmLinkageCard}.tsx`, `src/components/project/project-crm/{ProjectCrmTab,ProjectMessagesPanel,ProjectCalendarPanel}.tsx`
- **Webhook ingestion** (Phase 2, `src/lib/crm/webhooks/*` + `src/app/api/integrations/crm/webhooks/route.ts`): inbound `POST` is HMAC-verified against `GHL_WEBHOOK_SECRET` (header lookup across `x-wh-signature`, `x-hl-signature`, `x-leadconnector-signature`, `x-ghl-signature`; hex or base64 encoding both accepted; `sha256=` prefix tolerated). Raw payload persists to `GhlWebhookEvent` (dedup keyed on the GHL-provided id or a content hash fallback) BEFORE the 200 ACK so audit + replay are durable. Then `crmWebhookQueue.add({ eventId })` enqueues to BullMQ; if Redis is unavailable the route falls back to inline `void dispatchWebhookEvent(...)` so events never drop. The worker (started from `instrumentation.ts`, concurrency 4) re-reads the row from Postgres and dispatches by type. `FormSubmitted` upserts into magnet `ghl_forms_submitted` for real-time gap-fill between nightly cron runs; message/appointment/contact/opportunity events persist to the audit log only (Phase 3b/4b will tap that log via SSE). Unknown event types are stored as audit rows without acting on them — safe forward-compat as HighLevel ships new types.
- **HighLevel Marketplace portal config**: webhook URL is `${NEXT_PUBLIC_APP_URL}/api/integrations/crm/webhooks` (not `/ghl/` — same brand-string filter as the OAuth redirect). Subscribe to the events you want delivered: at minimum `FormSubmitted` (for the analytics gap-fill); add `InboundMessage`, `OutboundMessage`, `AppointmentCreate`, `AppointmentUpdate`, `AppointmentDelete`, `ContactCreate`, `ContactUpdate`, `ContactDelete`, `OpportunityCreate`, `OpportunityStageUpdate` when Phase 3b/4b ship.
- **Live message refresh** (Phase 3b, `src/components/project/project-crm/ProjectMessagesPanel.tsx`): the inbox auto-polls — conversation list every 30s, active thread every 8s — with `document.visibilityState`-gated pausing so a background tab doesn't churn the GHL API. A small "Live / Paused" pill in both panel headers reflects the state. Auto-scroll only pin-scrolls when the user was already at the bottom (so reading history doesn't jerk back to latest every poll). True push-via-SSE-from-the-webhook-receiver is a future option if polling load becomes an issue at scale.
- **Calendar write** (Phase 4b, `src/components/project/project-crm/NewAppointmentDialog.tsx` + `src/lib/crm/contacts.ts`): "New appointment" button on the Calendar sub-tab opens a three-step modal: calendar picker (skipped when only one calendar) → debounced contact search (`searchProjectContacts`) → free-slot picker (`listProjectFreeSlots` with start-date + 7-day window) + title/notes inputs → `createProjectAppointment`. All inputs validated server-side; submit error surfaces inline above the submit button. Slots handle both modern (`slots`) and legacy (`_dates_`) GHL response shapes.
- **Phase status**: Phase 1 (OAuth + admin), 1.5 (linkage UI), 1.7 (agency fan-out), 2 (webhook receiver + HMAC + BullMQ router), 3 (Messages inbox), 3b (live refresh polling), 4 (Calendar read-only), 4b (appointment create), 5 (manual reconcile), 5c (nightly cron) all complete. Future: SSE-driven push updates from webhook receiver into the inbox; appointment reschedule/cancel; opportunity pipeline view.
- **GHL MCP tools** (`src/lib/crm/mcp-tools.ts` → `registerGhlTools(server)`): nine read-only `ghl_*` tools registered on the MagnetOS MCP server (`/api/mcp`) so agents can do real GHL work for **any connected client sub-account**. This exists because the external `prod-ghl-mcp` connector (HighLevel's hosted MCP + a single Private Integration Token) is permanently locked to one sub-account — the PIT is single-location-scoped by HighLevel's auth model. Our tools instead take an **explicit `locationId`** and route through the agency-OAuth-backed `crmFetch(locationId, …)` (per-location token minting via `/oauth/locationToken`, already used by the reconcile/fanout paths). Tools: `ghl_list_locations` (discovery — connected `GhlLocation` rows + their linked project/client), `ghl_get_location`, `ghl_search_contacts`, `ghl_get_contact`, `ghl_get_pipelines`, `ghl_search_opportunities`, `ghl_list_conversations`, `ghl_get_conversation_messages`, `ghl_list_calendar_events`. Resolution flow: agent calls `ghl_list_locations` (or `get_project`, which now returns `ghlLocationId`) → passes that `locationId` to any data tool. No ambient/default location — a missing or unconnected `locationId` returns a friendly "connect it at /admin/integrations/crm" error (detected off `crmFetch`'s `GhlLocation not found` throw). Thin lib helpers back the tools: `crm/locations.ts` (`getLocation`), `crm/pipelines.ts` (`getPipelines`), `crm/contacts.ts` (`getContact`), `crm/opportunities.ts` (`searchOpportunities` — lean, separate from the cached revenue `buildOpportunitiesSection`), plus reused `conversations.ts` / `calendars.ts`. **v1 is read-only** (no create/update/send/book) and **any valid `AgentAccessKey` can reach any connected location** (matches the existing cross-client tools; a per-key location allowlist is noted future hardening). Design spec: `docs/superpowers/specs/2026-07-21-ghl-mcp-tools-design.md`.

### Google Drive Integration
Task attachments can be stored in Google Drive instead of locally:
- **Admin Settings**: Configure Drive folder URLs per project at `/admin/settings`
- **Automatic Upload**: Files uploaded to tasks go to project's Drive folder if configured
- **Fallback**: If Drive not configured or upload fails, files save locally
- **Service**: `src/lib/google-drive.ts` handles OAuth and Drive API calls
- **Actions**: `src/actions/google-drive.ts` for folder validation and project settings

### AI Agents Module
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
  - **Flow**: `runSkill()` creates a `SkillRun` (QUEUED) → `skill-run` BullMQ worker → `executeSkill` branches on `skillType === CLAUDE_CODE` to `executeClaudeCodeSkill` (`src/lib/agents/skills/sidecar.ts`). That POSTs `{ runId, skillName, prompt }` (Bearer `CLAUDE_SIDECAR_TOKEN`) to `${CLAUDE_SIDECAR_URL}/run`, consumes the returned **SSE stream** (`parseSseFrames`), and relays each frame via `broadcastRunEvent` (`run-broadcaster.ts`, in-memory push, mirrors the WhatsApp broadcaster). The terminal `done` frame's `result` is returned + persisted to `SkillRun.output`; an `error` frame throws → `status=FAILED`. `costCents` stays null (no per-call $ under subscription billing).
  - **Live UI**: the run form (from `inputSchema`) opens `EventSource('/api/agents/skills/runs/[runId]/events')` and renders frames live in `SkillLiveRunPanel`. That SSE route (`dynamic = 'force-dynamic'`, ADMIN/MANAGER) subscribes to the run's broadcaster channel — works because the worker + route share one process (single-Railway-instance caveat, same as the cron scheduler). Distinct from the polling `/api/agents/queue/events` route that drives the runs table.
  - **Skill config**: `SkillBuilder` adds a `CLAUDE_CODE` type with one field — `claudeCodeSkillName` (the target skill folder on the sidecar, e.g. `gbp-post-writer`) — plus the shared prompt-template + input-schema editors. The `promptTemplate` is `{{var}}`-filled with the run input and sent as the CLI prompt. No in-builder Test Run for this type (it's async/streaming). Schema: `SkillType.CLAUDE_CODE` + `Skill.claudeCodeSkillName`, migration `20260728141522_claude_code_and_client_ai_context` (applied).
  - **The sidecar itself is a separate service** (not in this repo): a small Fastify app on a VPS (`api.magnetos.io`) that bearer-checks the caller, spawns `claude -p --output-format stream-json` in a repo checkout holding `.claude/skills/`, and streams the CLI's JSONL back as SSE. Env on MagnetOS: `CLAUDE_SIDECAR_URL` + `CLAUDE_SIDECAR_TOKEN` (missing → `CLAUDE_CODE` runs fail fast). Full design: `docs/superpowers/specs/2026-07-09-claude-code-skill-sidecar-design.md`. **Status: live** — the sidecar runs at `api.magnetos.io` and backs the Automations (`magnetos-runner`: blog, photos, forum mentions) and the blog video (`client-video-pack`).
- **RAG**: pgvector-backed retrieval. Ingestion pipeline chunks docs, embeds via OpenAI, stores in `KnowledgeChunk.embedding`. Retrieved chunks inject into the system prompt at chat time.
- **Memory**: After every conversation, a memory extractor (utility model) reads the transcript and emits typed memories (PREFERENCE/CORRECTION/FACT/STYLE_RULE/FORBIDDEN). Active memories are injected into every subsequent agent prompt for that client.
- **Built-in Client Assistant**: Every client has an auto-created `isBuiltIn: true` agent (✨, OpenRouter `moonshotai/kimi-k2.6`). Surfaced as a floating panel via `ClientAssistantPanel`. Its system prompt lives in `src/lib/agents/assistant-prompt.ts`.
- **Scheduling** (`src/lib/agents/skills/scheduler.ts`): per-minute `node-cron` tick registered alongside the email digest crons in `src/lib/scheduler.ts`. Picks `ScheduledSkill` rows where `nextRunAt <= now`, runs each via `executeSkill({ forceSystemDefault: true })`, advances `nextRunAt` via `cron-parser`. Runs use the System Default LLM regardless of skill/agent overrides — admins control all unattended cost/behavior from one knob. UI lives on the skill edit page (`SkillSchedulesPanel`) and lets admins pick from cron presets (hourly/daily/weekly/monthly) or enter a raw expr. Caveat: single Railway instance only — multi-replica needs DB locking or replicas=1.
- **Model resolution** (in `executor.ts`): `skill.providerOverride/modelOverride` → `run.agent.provider/model` → System Default. With `forceSystemDefault` (scheduler runs), only the System Default applies. With per-agent runs (chat-triggered), the agent's model wins.
- **Voice library** (Content Library doubles as voice reference): `getVoiceExamples({ contentType, limit })` agent tool returns past `ContentOutput` rows for the client (preferring `userEdits` over `body`). Registered for **every** agent (per-client or global) in `tools/registry.ts:170`; the prompt-builder injects a "Voice Library available for: social_post (4), email_copy (2)…" hint when the agent has `enableToolUse` AND the invoking client has saved content. **Global agents inherit the invoking client's Content Library automatically** — same `clientId` resolution used for RAG and memory (see "Global agents inherit invoking client context" below). Save-to-Library button on every assistant message; bulk Add via `ContentLibraryAddForm`.
- **Global agents inherit invoking client context**: a global agent (`Agent.clientId = null`) opened from a project linked to client Y reads client Y's KB, memory, and Content Library — not some shared global pool. The resolution happens because `pmCreateConversation` stamps `AgentConversation.clientId = currentProject.client.id` regardless of agent scope, and `prepareContext` in `agent-loop.ts` queries RAG/memory/voice-library off the **conversation's** clientId. So one global "Local SEO Auditor" definition serves every client without duplication — define once, attach skills once, ground per-client automatically. Memory writes from those conversations are also per-client (tied to the invoking client), not shared across all clients.
- **Image generation** (`src/lib/agents/image-gen/` + `tools/image-generation.ts`): opt-in per agent via the `enableImageGen` toggle (gated by `enableToolUse`). When ON, the `generate_image` agent tool is registered — agent calls it mid-chat with a prompt + optional aspect ratio, dispatcher hits the chosen provider (Google Gemini 2.5 Flash Image "Nano Banana" or OpenAI gpt-image-1 / dall-e-3), bytes are uploaded to a **per-project Drive subfolder** auto-created under a separate root from task attachments (`Project.aiImagesDriveFolderId` cache, parent is `SystemSettings.aiImagesDriveParentFolderId` or `GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID` env var). Uploaded file is set to anyone-with-link viewable so the returned `https://drive.google.com/uc?export=view&id=...` URL renders inline in chat via ReactMarkdown. Soft cap of 10 images per conversation. Provider/model resolution: `Agent.imageProviderOverride/imageModelOverride` → `SystemSettings.defaultImageProvider/defaultImageModel`. API key resolution: `ApiKey` table default for the provider → env var fallback (`GOOGLE_GEMINI_API_KEY`, `OPENAI_API_KEY`). Admins manage everything at `/agents/settings` (Image Generation section).
- **Background workers** (`src/lib/agents/workers/`): ingestion (chunk + embed docs), memory (extract after conversations — only AGENTS_TAB origin), skill (run no-code skills via BullMQ). Started from `instrumentation.ts`.
- **Costs**: `src/lib/agents/cost-calculator.ts` — per-model pricing. `formatCostCents()` for display. SkillRun + AgentMessage both carry `costCents` for per-row attribution.
- **Auth gate**: `requireAdminOrManager()` wraps every server action in `src/actions/agents/` — only ADMIN or MANAGER roles can manage agents. PM-side actions use `requireProjectMembership(projectId)` (looser — any project member can chat) and tag conversations `origin=PROJECT_TAB` for the isolation enforcement.

### Inbox → Email Tasks (Cowork)
A scheduled Cowork routine scans the shared company inbox `info@magnetmarketingseo.com` every 3 hours, identifies real client requests, matches them to a MagnetOS project, and POSTs them to a bearer-auth'd MagnetOS API that creates Tasks in a new per-project **Email Tasks** subproject. All LLM work lives in the Cowork routine (so it bills against the user's Max subscription, not the Anthropic API). MagnetOS is a dumb data plane for this feature.

- **Routes**: `GET /api/inbox/projects` (active projects + match signals — domains, CLIENT-user emails, primary contact) and `POST /api/inbox/tasks` (idempotent on `sourceThreadId`; follow-up messages on the same thread become comments). Both bearer-auth'd via `INBOX_API_TOKEN`.
- **Landing zone**: every inbox task (emails and meeting notes) now lands in the project's **Client Requests** subproject (`ensureClientRequestsSubproject`), which **CLIENT users can see, comments included**. (The older per-project `isEmailTasks` board, `src/lib/email-tasks/ensure-subproject.ts`, is no longer used by the route.) `Task.sourceKind` records the routine: `"email"`, or `"meeting-notes"` when `notifyChannel = "meeting-notes"`.
- **Email reply drafts** (`src/lib/email-replies/`, spec `docs/superpowers/specs/2026-10-19-email-reply-drafts-design.md`, migration `20261019010000_email_replies`): every `sourceKind = "email"` task (fresh, or a follow-up message on it) gets an agent-drafted reply via `requestDraft` → BullMQ `email-reply` queue (worker concurrency 1, booted in `instrumentation.ts`; inline one-at-a-time chain when Redis is down) → `runDraft`: `buildDraftContext` (Gmail thread via `readThread`, Client Brain via `buildClientContext`, the project's open + recently done tasks, earlier sent replies, the team's note) → one `claude -p` on the sidecar (`runSidecarPrompt`, skill name `email-reply`, Max subscription) → JSON `{subject, body, flags}` → `EmailReply` row `READY` (else `FAILED` "Couldn't draft yet, try again"). Recipients default to reply-all on the client's latest message minus our own addresses; the subject keeps the client's so it threads. **Never a Comment, never auto-sent**: the team-only **Reply** tab in the TaskModal (`EmailReplyPanel`, actions in `src/actions/email-replies.ts`, all `rejectIfClient`) edits To/CC/Subject/Body, **Send reply** / **Draft again** (with a note) / **Discard**. `sendEmailReply` (`send.ts`) claims the row atomically (sends once), re-reads the thread and warns if any message is newer than the draft (Send anyway = `force`), sends via Gmail as `GMAIL_USER_EMAIL` with `threadId` + `In-Reply-To` / `References` + our own `Message-ID` (`replyMessageId`), then moves the task New → In Review and logs `EMAIL_REPLY_SENT` (no addresses: clients can read the activity feed). Only a definite 4xx rejection returns the row to READY; an unknown outcome (timeout, 5xx) stays SENDING and `reconcileSending` (run when the panel loads, after 2 min) looks for our Message-ID in the thread → SENT, else READY with a note. A DRAFTING row older than 10 min becomes FAILED ("Drafting timed out"). Only `sourceKind = "email"` tasks are eligible (older tasks have no kind and could be meeting notes). Any `@<agency domain>` address (plus `AGENCY_EMAIL_DOMAINS`) counts as us for reply-all and the new-message check. **Gmail read scope:** full threads need `gmail.readonly` on the shared refresh token; without it drafts use the task description + follow-up comments and sending threads by `threadId` only.
- **Source tracking**: `Task.sourceThreadId` (unique), `sourceMessageId`, `sourceFromEmail`, `sourceUrl` — null for every non-email task.
- **Discord notifier** (`src/lib/notifications/discord.ts`): channel-keyed `notifyDiscord(channel, payload)`. Each channel resolves to a webhook URL via env var (`DISCORD_WEBHOOK_EMAIL_TASKS`, plus `DISCORD_WEBHOOK_CLIENT_REQUESTS` and `DISCORD_WEBHOOK_WHATSAPP_TASKS` reserved but unwired). Missing env = silent no-op. Failures are caught + logged, never block task creation. Embed sidebar color follows priority (URGENT red, HIGH orange, MEDIUM blue, LOW gray).
- **Cowork routine** (configured at `claude.ai/code/routines`, not in this repo): cron `0 */3 * * *` = 8 runs/day. Prompt + setup steps live in `docs/cowork-routines/inbox-to-email-tasks.md`. Uses Gmail label `magnetos/triaged` as the "what's processed" state store — no MagnetOS DB needed for that.

### Client Request Tickets
CLIENT users submit ticket-style requests (features, bugs, content changes, SEO concerns) directly from inside their project. Submissions become regular Tasks in an auto-created "Client Requests" subproject with 4 columns (New / In Review / In Progress / Done). **No dedicated tab** — the subproject lives inside the normal Board tab and is visible to everyone (team + linked CLIENT users) so a single Kanban serves both sides.

- **Schema**: `Subproject.isClientRequests` flags the bucket per project (lazy-created on first submission via `src/lib/client-tickets/ensure-subproject.ts` — uses the transactional `tx` client for the post-insert readback so it actually sees the just-inserted row). `Task.requestCategory` carries the category enum (FEATURE / BUG / CONTENT / SEO_CONCERN / OTHER) — urgency reuses `Priority`. `EmailType.CLIENT_REQUEST_SUBMITTED` is a new email type with its own React Email template (`client-request-submitted.tsx`).
- **Server actions** (`src/actions/client-tickets.ts`): `submitClientTicket` / `listMyClientTickets` / `listProjectClientTickets` / `getClientTicket` / `editClientTicket`. Access gated by `requireClientTicketAccess(projectId)` and `canModifyClientTicket(taskId, userId)` in `src/lib/role-guards.ts`. The edit window closes the moment any non-creator comment lands.
- **Submission UI**: a "New request" primary button lives in the project header (CLIENT users only) — mounted in `project-page-tabs.tsx`, always visible regardless of active sub-tab. It opens `ClientRequestForm` (modal with title / description / category / urgency / multi-file attachments). On submit, the new task lands in the Client Requests subproject's "New" column.
- **Viewing UI**: tickets show up as cards inside the regular Board tab. Both team and CLIENT users can navigate the Client Requests subproject like any other — team gets full drag/edit; CLIENT gets read access plus the carve-outs below. There's no parallel ticket-list surface.
- **Notifications on submission**: owner + members get an in-app `TASK_CREATED` notification + a `CLIENT_REQUEST_SUBMITTED` email (excludes the submitter and other `clientUsers[]`). Honors per-user email frequency (instant / digest / off). Digest mapper folds these into the "assigned" bucket — a dedicated digest section is deferred.
- **Notifications on comments**: ticket comments auto-notify the counter-party (client → team or team → client) regardless of `@mention`, scoped only to tasks inside `isClientRequests` subprojects. Implemented in the trailing block of `createComment`.
- **Guard relaxation**: `attachments.ts` `createAttachment` accepts CLIENT users only when `canModifyClientTicket(taskId, userId)` is true; everywhere else `rejectIfClient()` stays in place. `comments.ts` already let any authenticated user comment — the new code only adds the counter-party fan-out for ticket tasks.
- **Files**: `src/components/project/project-requests/{ClientRequestForm,ticket-shared}.tsx` are all that's left of the UI layer after the earlier list/detail/tab components were retired in favor of the Board-tab approach.
- **Out of scope**: auto-notify on column changes (drag to Done), client-side delete, SLA timers, dedicated "Client requests" section in the daily digest, CLIENT-friendly TaskModal styling (the team modal opens for them too — its edit controls are guarded server-side but the UI doesn't visually adapt).

### Per-Task Email Templates
Lean per-task client-comms path, distinct from the AI-composed bulk "Send Client Update". Static markdown templates with `{{variable}}` substitution — no LLM in send path.

- **Schema**: `EmailTemplate` table (global library, admin-curated). `Task.defaultEmailTemplateId` (nullable FK) for per-task pre-attachment. `ClientUpdate.kind` (`BULK_PROGRESS` | `TASK_EMAIL`) discriminator + `emailTemplateId` reference — single audit log for both kinds of comms.
- **Variables**: `{{task_title}}`, `{{task_description}}`, `{{task_url}}`, `{{client_name}}`, `{{client_first_name}}`, `{{agency_name}}`. Pure string substitution in `src/lib/email-templates/substitute.ts`; unknown tokens are left as-is so authoring mistakes are visible. Single canonical substitution point at template-pick time (`resolveTaskEmailTemplate` server action).
- **Management**: `/templates` page is tabbed — Project Templates + Email + **Service Setup** (`?tab=service-setup`). Admin/manager only. Create at `/templates/email/new`; edit at `/templates/email/[id]/edit`. Editor has a two-pane layout with live preview against synthetic data (renders the full `TaskEmailTemplate` chrome via `/api/email-templates/preview-synthetic`). The **Service Setup** tab maps each service package → ordered project templates (boards) + a Drive template folder, consumed by onboarding auto-provisioning (see "Onboarding auto-provisioning" below).

### Onboarding auto-provisioning
When a client finishes the onboarding wizard, MagnetOS auto-creates the project's boards and copies a Drive template per purchased package — no team action. Config lives in `ServicePackageConfig` (`(code, packageKey)` → ordered `templateIds` + `driveTemplateFolderId`), edited at `/templates` → Service Setup (`src/actions/service-config.ts` + `ServiceSetupPanel`). `completeOnboarding` fires `enqueueProvisioning(projectId)` (BullMQ `provisioning` queue/worker booted in `instrumentation.ts`; inline fallback when Redis is down) → `provisionProject` (`src/lib/provisioning/provision.ts`) creates each board via `createSubproject`, recursively copies the Drive tree via `copyDriveFolderTree` (`src/lib/google-drive.ts`) into `Project.googleDriveFolderId`, and stamps `ProjectService.provisionedAt` so each package provisions exactly once (a service added later provisions independently). Boards are name-deduped across packages + existing subprojects; Drive copy skipped when the project has no Drive folder. Discord is out of scope (wired in n8n). Migration `20260701000000_service_provisioning`. **Per-service trigger:** provisioning also fires per-service the moment a service's onboarding *section* is fully addressed (every step COMPLETED or SKIPPED) — `setStepStatus` calls `sectionServiceToProvision` (`src/lib/provisioning/section-complete.ts`) and enqueues `enqueueProvisioning(projectId, [code])`; `provisionProject(projectId, { codes })` scopes to that service. So SEO boards spin up when the SEO section is done without waiting for Brand/Ads. `completeOnboarding` remains the final full sweep. Both paths are idempotent via `provisionedAt`.
- **Trigger**: "Email client" button in `TaskModal` (hidden from CLIENT users — `readOnly` mode). When a task has `defaultEmailTemplateId` set, the button reads "Send completion email" and the modal opens with that template preselected. Otherwise the picker opens with no template selected.
- **Admin-only default-template field**: dropdown in `TaskModal`'s properties grid (gated on `currentUserRole === 'ADMIN' | 'MANAGER'`). Sets `Task.defaultEmailTemplateId` via `setTaskDefaultEmailTemplate` server action. Updates local task state so the button label flips to "Send completion email" without a refresh.
- **Modal**: `SendTaskEmailModal` — template picker (combobox), editable subject + body (substituted by `resolveTaskEmailTemplate`), CC override (pre-fills with `Client.ccEmails`), "Send a copy to me" checkbox, attachment picker scoped to the source task's attachments (inline vs file mode), collapsible live preview via `POST /api/task-emails/preview`. Send disabled until a template is picked.
- **Send action**: `sendTaskEmail` in `src/actions/task-emails.ts`. 30s idempotency window keyed on `(taskId, kind=TASK_EMAIL, status=SENT)`. Failure persists a `ClientUpdate { status: FAILED, errorMessage }` row — same pattern as the bulk send. Activity log entry typed `TASK_EMAIL_SENT`.
- **Rendering**: new lean `TaskEmailTemplate.tsx` React Email component (no completed/ongoing/issues sections — single warm intro → body → attachments → agency sign-off). Shares `AttachmentsBlock` via the new `src/lib/email-templates/_shared/` module.
- **Files**: `src/lib/email-templates/{substitute,task-email/task-email,_shared/attachments-block}.ts(x)`, `src/actions/{email-templates,task-emails}.ts`, `src/app/(dashboard)/templates/email/{new,[id]/edit}/page.tsx`, `src/app/api/{email-templates/preview-synthetic,task-emails/preview}/route.ts`, `src/components/{templates/email/{EmailTemplatesList,EmailTemplateEditor},templates/TemplatesTabs,task/send-task-email-modal/SendTaskEmailModal}.tsx`. `setTaskDefaultEmailTemplate` action appended to `src/actions/tasks.ts`.
- **Audit feed**: appears in `RecentUpdatesPanel` (project AI tab) alongside bulk updates. `TASK_EMAIL` rows render with a sky-500 mail icon and a `· task: <title>` suffix; bulk rows keep the existing emerald send icon + per-category counts.
- **Tests**: 23 new Jest tests — substitution helper (13), CRUD list (4), resolve actions (2), CC list helper (4).
- **Out of scope (v1)**: auto-trigger on column move, per-column / per-project default templates, AI polish, scheduled sends, subtask/project/date variables, free-form recipients, template versioning, template categories, silent-attachment-drop warning (gap shared with the bulk send — flagged for follow-up across both paths).

### Analytics Module
Cross-client marketing performance dashboard. Aggregates ad spend, leads, calls, and organic surface for every active client from a separate **read-only "magnet" Postgres DB** (the Magnet Marketing source-of-truth pipeline).

**Access model**: ADMIN/MANAGER get the full portfolio (any client, "All clients" view). CLIENT role users get the same `/analytics` chrome auto-scoped to their own magnet client(s) — derived from `Project.clientUsers ↔ Project.magnetClientId`. The filter chip is locked (no "All clients", no clear ×), portfolio-only widgets (HealthCountTrio, TopMoversTable, AiInsightBanner, KeyFindings, PerformanceScores) are hidden naturally because they're already gated on `!filteringByClient`. Other roles redirect to `/dashboard`.

- **Routes**:
  - `/analytics` — main view. Hero + `SourceTabsBar` (Overview + per-platform tabs) + body that switches based on `?source=` searchParam. Overview body: KPI grid + Leads-per-day sparkline + Conversion Funnel + By-Source 3×3 grid + (admin only) AiInsightBanner / PerformanceScores / KeyFindings / HealthCountTrio + TopMoversTable. Per-source body: dedicated view from `source-views/*` rendered inside a single `SourceHeader`.
  - `/analytics/clients` — admin-only list of every magnet `clients` row with inline edit (right-side sheet), create, and per-row project linking. Backed by `actions/analytics-clients.ts` and `lib/magnet/clients-admin.ts`. **This is the one place MagnetOS writes back to the magnet DB** — uses `magnetExecute` (the only write helper in `lib/magnet/db.ts`) and requires `MAGNET_DATABASE_URL_WRITE` (or an upgraded `MAGNET_DATABASE_URL` user). Editable columns are whitelisted in `lib/magnet/clients-admin-schema.ts`. Inverse project picker (`ProjectInlinePicker`) handles the reassign-confirm flow when the target project is already linked elsewhere.
  - **Project-level**: Project → **Analytics** tab (`src/components/project/project-analytics/`), a one-client summary for the team and the project's CLIENT users (clients see it once `magnetClientId` is set; the team sees an empty state with a link to settings). Week (last 7 days vs the 7 before) / Month (30 vs 30), same windows as `/analytics`; **Open full analytics** opens `/analytics?clientId=…&window=…` in a new tab. The header's Analytics icon button still deep-links there too. Actions in `src/actions/project-analytics-summary.ts`, each gated by `requireProjectAnalyticsAccess` (ADMIN/MANAGER, project owner/members, or the project's CLIENT users):
    - `getProjectAnalyticsSummary`: verdict from the Health Score ("Better / About the same / Worse than the previous N days" on a Worse ↔ Better scale, 50 = no change; health hints are team-only) + `computeClientHeadline` bullets, and a ledger of connected metrics (leads, calls, GBP profile actions/views, GSC clicks/impressions/avg position, GA sessions, ad spend) each with a 12-bucket trend from `src/lib/magnet/trend-queries.ts`. Buckets are rolling blocks ending at the window end, so the newest two equal `/analytics` current/prior (GBP buckets end at the lag-aligned GBP end). Ad spend is never colored; position: lower is better.
    - `getProjectActivity`: **Work done** (`src/lib/project-analytics/activity.ts`: tasks moved into a done-named column in the period and still there, from `ActivityLog` `TASK_MOVED`; published blog posts, photos, SEO fixes done, review replies posted), **Latest leads** (10 newest forms / LSA / inbound calls) + **cost per lead** for Facebook (its `leads`) and Google Ads (conversions) vs the prior period (`src/lib/magnet/lead-queries.ts`; no LSA cost in magnet; GHL calls have no answered/missed status), and **Google reviews** (count, average, replied, newest 3 from `GbpReviewRecord`; hidden when the client has no stored reviews).
    - `getProjectSearchAndProfile` (`computeSearchAndProfile` in `detailed-queries.ts`): feeds the **Search and profile highlights** card (top 10 keywords moved up / down, positions 4–20, GBP search terms). Slow (~14 s, the GSC keyword reports), so it loads after the rest of the summary.
    - **Monthly highlights** (`HighlightsSection.tsx`, actions `src/actions/highlights.ts`, lib `src/lib/highlights/`; spec `docs/superpowers/specs/2026-10-30-monthly-highlights-design.md`, migration `20261031000000_monthly_highlights`): the team-written **Our plan** (`ClientReportBrief`: goal / strategy / roadblocks / notes, keyed by `magnetClientId`; clients see non-empty fields) above one report per finished **calendar month** vs the previous calendar month (`MonthlyHighlight`, unique per client + month, `HighlightStatus` DRAFTING / READY / FAILED / APPROVED). `buildMonthFacts` (`facts.ts`) reads GA (organic sessions = `ga_sessions_by_channel` `Organic Search`; users / new / returning from `ga_key_metrics`; **no** engaged sessions / engagement rate / events: `ga_source_medium_data` rows are split by `page_title` so sums overcount), GSC + keyword movement (`gscSection` on the month window; `bucketKeywordMovement` adds positions gained / lost), today's Local Pack from the rank-tracker snapshot, and GBP per calendar month (prior month not compared when the backfill starts after its 1st). `factsToLines` turns facts into sentences; a sidecar `claude -p` run (`draft.ts`, skill label `monthly-highlights`) writes one paragraph per block, and `validateParagraphs` rejects any number not in the facts, dashes, `BANNED_WORDS` and UK spelling (one retry, then FAILED; DRAFTING > 10 min → FAILED). Facts are frozen on the row. The team edits, approves, unapproves or drafts again (with a note); **clients only ever get APPROVED months** (filtered in the query and again in code; no drafts, errors or team notes). Shared **Google news this month** (`IndustryUpdate`, one per month, ADMIN/MANAGER) shows in every client's report. Drafting on a schedule runs through **Automations → Monthly highlights** (key `monthly-highlights`, `src/lib/highlights/automation.ts`, seeded **disabled** by `scripts/seed-monthly-highlights.ts`, cron `0 18 4 * *`): branched from `runAutomation` by key like SEO Autopilot; opt-in per client on the Clients tab, where eligible = linked to analytics (`ClientAccount.magnetClientId`), not AI Context; one client at a time; expires stuck drafts first; skips a month already DRAFTING / READY / APPROVED (team edits are never overwritten), retries FAILED; each client run is a `SkillRun` (COMPLETED drafted / skipped, FAILED with the reason) so Runs and per-client logs show it; optional end-of-run Discord digest (`DISCORD_WEBHOOK_MONTHLY_HIGHLIGHTS`, channel `monthly-highlights`). Its **Review** tab (`HighlightsReviewPanel`, `listHighlightReview`) lists every enrolled client's status for a month with links to `/projects/<id>?tab=analytics&month=YYYY-MM`, which opens and scrolls to that month.
  - The project page's only scroll area is the tab content div (`relative min-h-0 flex-1 overflow-y-auto`); `relative` keeps absolutely positioned descendants (sr-only labels) from stretching `<main>` (`.app-canvas` is `position: relative`) into a second scrollbar. `ProjectAnalyticsTab.tsx` (the old per-source switcher) still exists but is not mounted.
- **Data source**: external Postgres at `MAGNET_DATABASE_URL`. Accessed via a singleton `pg.Pool` in `src/lib/magnet/db.ts` (max 5 conns). **Read queries** (everything in `lib/magnet/queries.ts`, `detailed-queries.ts`, etc.) go through `magnetQuery`. **The only write surface** is `magnetExecute`, used exclusively by `lib/magnet/clients-admin.ts` for the `/analytics/clients` admin page. If `MAGNET_DATABASE_URL` is unset, the page renders a "not configured" banner and skips queries.
- **Magnet schema (read-only tables we consume)**: `clients` (id, business_name, ga_id, ghl_location_id, fb_account_id, google_ads_id, lsa_customer_id, client_status), `gsc_by_date`, `ga_key_metrics`, `lsa_leads`, `google_ads`, `facebook_ads`, `ghl_forms`, `ghl_calls`, plus GBP: `gbp_daily_metrics`, `gbp_search_keywords`, `gbp_ingest_state` and `clients.gbp_location_ids`. Plus per-platform breakdown tables (`google_ads_*`, `gsc_by_query`, `gsc_by_page`, `gsc_by_device`, `gsc_by_country`, `ga_by_*`, `ghl_forms_*`).
- **Window toggle** (`AnalyticsWindowToggle`): four modes — `7d` / `30d` / `mtd` / `custom`. `resolveWindow()` in `lib/magnet/queries.ts` returns `{ currentStart, currentEnd, priorStart, priorEnd, days }` where current is **inclusive start, exclusive end** so periods compose cleanly. Prior period always matches current's length for like-for-like delta math. Custom range falls back to 30d if start/end are malformed.

#### SEO reports & single-client features (added 2026-06)
- **GSC single-client SEO reports** (in `GscView`, computed in `gscSection` only when `clientIds.length === 1`, else the field is `null` and the section is omitted in portfolio view): **Striking distance** (positions 4–20 by impressions + dominant page), **Branded vs non-branded** split (brand terms derived from business_name + domain via `deriveBrandTerms`), **Keyword movement** (gained/lost/improved/declined, `FULL OUTER JOIN` per-query, bucketed in TS), **CTR opportunities** (under-clicked vs an expected-CTR-by-position curve, with est. click upside), **Keyword cannibalization** (≥2 pages competing per query, grouped table). All read-only off `google_search_console`; thresholds are module constants in `detailed-queries.ts`.
- **GA engagement by source/medium** (in `GaView`): renders `GaSection.sourceMedium` (already fetched) — sessions, engaged sessions, engagement rate, events + deltas. Works portfolio + single-client.
- **GHL Revenue / ROI** (`GhlView` third section, single-client only): live opportunity fetch via `crmFetch` (reuses wired GHL OAuth) in `src/lib/crm/opportunities.ts` (`buildOpportunitiesSection`, 15-min cache, 5-page cap). `computeDetailedAnalytics` attaches `ghlOpportunities` only when `clients.length === 1` and the client has a `ghl_location_id`, passing paid spend for ROAS. Won attribution by `createdAt` in window. Graceful `connected:false` when no GHL token.
- **Site Health tab** (`source-views/SiteHealthView.tsx`): single-client-only source (`SourceMeta` with **no `detailedKey`**, like `local` — hidden in portfolio via `hiddenIds` in `AnalyticsOverviewView`). Client-side on-demand fetch (PageSpeed is slow) via `getSiteHealth(magnetClientId, strategy)` → `src/lib/pagespeed/{api,types}.ts` (Core Web Vitals from CrUX + Lighthouse score, mobile/desktop toggle, 12h cache). Gated on `PAGESPEED_API_KEY` (graceful "not configured").
- **Single-client-only source tabs**: omit `detailedKey` in the registry entry and add the id to the `hiddenIds` set in `AnalyticsOverviewView` when `!filteringByClient`. Client-side panels (slow/live APIs) follow the `LsaKpiPanel` pattern (useEffect → server action → useTransition).
- **Magnet warehouse gaps (verified 2026-06-22):** `google_ads` has only `search_impression_share` (no budget/rank lost-IS columns — blocks a Lost-IS budget-vs-rank report); GA tables have **no conversions column** anywhere. Both need the external magnet pipeline to ingest more columns. To introspect the live magnet schema, a standalone script can use `@next/env` (default import: `import nextEnv from "@next/env"; nextEnv.loadEnvConfig(cwd)`) + `pg`.

#### GBP performance (added 2026-10)
Google Business Profile views / calls / directions / website clicks / search keywords per client. Spec: `docs/superpowers/specs/2026-10-30-gbp-performance-analytics-design.md`.

- **Loader** (single self-contained file `tools/gbp-ingest/gbp_ingest.py`; setup, env, cron and flags are in its module docstring; it creates the three `gbp_*` tables itself and prints the one `ALTER TABLE clients` for you to run if the column is missing) is a Python job deployed on the external loader vendor, not on Railway. Nightly cron; CLI `--backfill` / `--location` / `--dry-run`. Env: `MAGNET_DATABASE_URL` + `GOOGLE_GBP_CLIENT_ID/SECRET/REFRESH_TOKEN`. No alerting (owner's decision).
- **Magnet tables**: `gbp_daily_metrics`, `gbp_search_keywords`, `gbp_ingest_state`, and `clients.gbp_location_ids`. The ids are pushed from `ClientAccount.gbpLocationIds` via the hub write-through; `applyGbpBackfill` pushes narrowly; one-time `scripts/backfill-magnet-gbp-ids.ts`.
- **Queries** (`src/lib/magnet/gbp-queries.ts`: `gbpSection`, `gbpPortfolioTotals`, `gbpByClient`): aligns the window for GBP's reporting lag; a location whose data is stale (> 7 days) is excluded and warned (staleness is per location, not per client).
- **UI**: GBP source tab (`source-views/GbpView.tsx`, hidden for unlinked clients via `LINKED_KEY_BY_ID`) + By-Source tile. Overview KPI **"Profile actions"** = calls + website clicks + directions. GBP calls are never added to the Calls KPI (that stays GHL).
- **Health Score**: Rank = 0.45 GSC position / 0.30 GSC impressions / 0.25 `gbpViews`; Leads = 0.32 LSA / 0.28 Ads conversions / 0.20 Ads phone calls / 0.20 `gbpCallsDirections`. Volume floors: views 200, calls + directions 5. Clients with no GBP data keep identical scores.
- **Rollout order**: `gbp_*` tables + `clients.gbp_location_ids` on magnet (done 2026-10-30; the loader creates the tables itself) -> `npx tsx scripts/backfill-magnet-gbp-ids.ts` -> loader `--backfill` once, then cron -> deploy MagnetOS.

#### Client ↔ project mapping
- **Authoritative**: `Project.magnetClientId` (set via Project Settings → "Link analytics client"). Resolved by `setProjectMagnetClient` server action.
- **Auto-resolve fallback** (`lib/magnet/mapping.ts` → `resolveMagnetClient`): if a project has no explicit magnetClientId, it falls back to fuzzy-match against `business_name`/`website` — only when a single magnet client matches confidently. Otherwise the project shows the "no analytics linked" CTA.
- **Unlinked client banner**: `getAnalyticsOverview` counts magnet clients that have NO matching project (`unlinkedClientCount`) and surfaces a banner pointing admins to link them. Migration `20260512120523_add_project_magnet_client_id` added the column.

#### Server actions (`src/actions/analytics.ts`)
Gated by a new `requireAnalyticsAccess()` helper that returns `{ kind: "admin" } | { kind: "client", magnetClientIds }`. Read actions then run `effectiveClientId(access, requested)` to coerce any caller-supplied `magnetClientId` to one the user is allowed to see — CLIENT users can never escape their scope even by crafting URLs. Cross-client narrative endpoints return empty for CLIENT users instead of throwing.

- `getAnalyticsOverview(window, custom?, magnetClientId?)` — returns `AnalyticsOverview`: KPIs + ClientRow[] + windowLabel + unlinkedClientCount. CLIENT users always get a single-client result.
- `getDetailedOverview(window, custom?, magnetClientId?)` — returns the per-platform `DetailedAnalytics` blocks (FB Ads, Google Ads, LSA, GHL Forms, GHL Calls, GSC, Bing, GA, GBP, LLM).
- `getOverallAnalysis(window, custom?)` — narrative bullets + winners + needs-attention. **Empty for CLIENT users** (portfolio-only).
- `getClientHealth(window, custom?)` — per-client tier classification + portfolio score. **Empty for CLIENT users**.
- `getClientLocalPresence(magnetClientId)` — geogrid + AdviceLocal embed URLs + `PlatformLinks` flags. 403s if a CLIENT user requests a client outside their scope.
- `listMagnetClientsForPicker()` — clients for the filter chip. For CLIENT users, returns only their own clients.
- `getProjectAnalytics(projectId, window, custom?)` — project-scoped variant; auto-resolves the project's magnet client and includes `links: PlatformLinks` derived inline from the magnet row.
- `setProjectMagnetClient(projectId, magnetClientId | null)` / `linkProjectToMagnetClient` — admin actions to wire a project to a magnet client. Still `requireAdminOrManager()`.

#### KPIs (`computeKpis` in `lib/magnet/queries.ts`)
Six headline metrics, each carrying `{ current, prior, deltaPct }`:
- **Paid spend** (FB Ads + Google Ads, with per-channel breakdown)
- **Leads** (GHL forms + LSA, with per-source breakdown)
- **Calls** (GHL call log)
- **GA sessions** (all channels)
- **GSC clicks** (organic)
- **GSC impressions** (organic surface)

Plus `leadsByDay`: one row per day in the current window for the floating sparkline.

#### Health Score system (`lib/magnet/health-score.ts`)
A **0–100 SEO-weighted composite score** per client, where **50 = no change** vs the equal-length prior period.

**Group weights** (sum to 1.0):
- Rank — `0.35` (GSC avg position 60% + GSC impressions 40%)
- Traffic — `0.30` (GSC clicks 50% + GA total users 50%)
- Leads — `0.25` (LSA leads 40% + Ads conversions 35% + Ads phone calls 25%)
- Ads — `0.10` (conv rate 50% + interactions 30% + clicks 20%)

**Math**: each sub-metric becomes a `deltaPctOrNew(current, prior, smoothing)` (capped ±100), grouped into a `-100..+100` per-group score via weighted average, then composited and mapped to `0..100` via `50 + raw / 2`. Missing groups are excluded and remaining weights renormalized — so a client without Google Ads isn't penalized.

**Bayesian smoothing**: each call site passes a per-metric `smoothing` constant (≈ the volume floor for that metric — `0.05` for ad conv rate). The delta divides by `prior + smoothing` instead of bare `prior`, so a small-volume site can't snap to ±100 just because it crossed a zero boundary. Real big movers still saturate; e.g. GSC clicks 0→3 now scores ~+11 (was +100), 0→250 scores +91 (still strong), 500→0 scores ~−95 (genuine drop preserved). This kills the bimodal "everyone is either Star/100 or Critical/0" artifact that low-data clients used to exhibit.

**Volume floors** (current + prior combined must clear these or the metric is excluded entirely):
- GSC impressions ≥ 100, GSC clicks ≥ 25, GA users ≥ 50
- LSA leads ≥ 3, Ads conversions ≥ 3, Ads phone calls ≥ 3
- Ads interactions ≥ 100, Ads clicks ≥ 100

**Tier classification** (in priority order):
1. **Tracking issue** — paid traffic flowing (≥100 interactions current) but 0 conversions logged both periods → likely broken Google Ads conversion tag. Hint: "audit Google Ads conversion tag."
2. **No data** — all four sub-scores null. Excluded from portfolio score.
3. **Critical override** — rank drop ≤ −50 OR traffic drop ≤ −50 AND composite < 50 → forced Critical regardless of score.
4. **Standard thresholds** — `≥70 Star` / `≥58 Growing` / `≥42 Stable` / `≥30 At-risk` / `< 30 Critical`.

**Portfolio score** = mean of rated rows (excludes `no-data` and `tracking-issue`). Surfaced top-right of the Client Health card.

#### Overall Analysis (`lib/magnet/analysis.ts`)
Narrative summary card. `pickHeadline()` picks each client's biggest-absolute sub-score movement (e.g. "Traffic +100" vs "Rank -64") so the winners/losers list answers *what's driving each client this period*. Bullets describe portfolio-level moves in organic surface, clicks, rank, conversions. Driven entirely off the same SEO-weighted sub-scores as Client Health, so the two cards always agree.

#### Source switcher (`SourceTabsBar` + `source-registry.ts` + `source-views/`)
The analytics layout is built around an **in-page source switcher** instead of stacked sections. One Overview view + one dedicated per-source view; switching is local state + `?source=` URL sync.

- **Registry** (`source-registry.ts`): single source of truth for every tab. Each `SourceMeta` carries `id`, `label`, `short` (compact label rendered in the navbar — Overview / Facebook / GADS / LSA / GSC / Bing / GA / LLM / GHL / Presence; full name on hover tooltip), `subtitle`, `iconUrl` or `Icon`, identity `color`, optional `badge`, and `detailedKey` mapping to `DetailedAnalytics`. **Notable**: `ghl` is one tab combining Forms + Calls; `local` is hidden everywhere except single-client view where presence data exists.
- **Navbar** (`SourceTabsBar.tsx` + CSS in `globals.css` under `.analytics-stage .src-nav*`): flat row (Stripe / Linear style) — no card chrome, single hairline border at the bottom. Active tab gets a glowing 2px underline in the source's identity color + bold text via inline `--tab-accent` CSS variable. "JUMP TO" eyebrow + vertical hairline divider on the left. Responsive: horizontal scroll with right-edge fade mask, scroll-snap, eyebrow drops below 640px, and active tab auto-scrolls into view via `useEffect` so phone users aren't stranded.
- **Per-source views** (`source-views/{FacebookAds,GoogleAds,Lsa,Gsc,Bing,Ga,Llm,Ghl,Forms,Calls,LocalPresence}View.tsx`): each renders its own `SourceHeader` + body composed from the shared primitives. `FormsView` and `CallsView` accept `hideHeader` so `GhlView` can embed both under one combined header + "FORMS" / "CALLS" section eyebrows.
- **By-Source grid** (`BySourceGrid.tsx`): the Overview's discoverability strip. Built from a custom `GridTile` array decoupled from `SOURCES` — drops Local Presence (no headline metric), **splits the single GHL tab into two tiles** (GHL Forms purple + GHL Calls green) that both jump to the combined `ghl` tab on click. Tile icons render naked (no chip background), 32px square in the source's color.
- **Tabs / tiles per-platform link state**: when filtering to a single client, the view receives `links: PlatformLinks` (from `getClientLocalPresence` for the overview, inline on `ProjectAnalytics` for the project tab). `SourceTabsBar` hides tabs for unlinked platforms (active tab always renders); `BySourceGrid` renders unlinked tiles with grayscale icon + **"Not connected — No account linked for this client."** copy + disabled click. Linkage keys: fb_account_id, google_ads_id, lsa_customer_id, ghl_location_id, ga_id, website (GSC). Bing / LLM have no per-client signal and always render.

#### Files
- **Lib (DB-facing)**: `src/lib/magnet/{db,types,queries,detailed-queries,detailed-types,health-score,analysis,analysis-types,mapping,funnel}.ts`
- **Lib (LSA live API)**: `src/lib/lsa/{oauth,api,types}.ts` — OAuth-authenticated client for Google Local Services `accountReports:search` + `detailedLeadReports:search`, with a 15-min in-memory cache. Read-only.
- **LSA actions**: `src/actions/lsa.ts` — `getLsaKpis()` server action. Fans out per LSA customer ID, optionally aggregates across multiple accounts per client. Returns `{ configured: false }` when env vars are missing.
- **LSA panel** (`src/components/analytics/LsaKpiPanel.tsx`): rendered at the top of `LsaView` when the client has ≥1 customer ID. Owns its own date range (default last 30 days, independent of the global window) and account picker (when client has multiple comma-separated `lsa_customer_id` values). Multiple LSA IDs per client are stored as a comma-separated string in the existing `clients.lsa_customer_id` column.
- **Server actions**: `src/actions/analytics.ts`
- **Pages**: `src/app/(dashboard)/analytics/{page,loading}.tsx`
- **Source registry / views**: `src/components/analytics/source-registry.ts`, `source-primitives.tsx` (`SourceKpiCard`, `ChartCard`, `TableCard`, `BreakdownCard`, `SectionTitle`, `DataTable`, `DeltaPill`, `Chip`, `ProgressBar`, `HourHeat`, `fmtNum`/`fmtMoney`/`fmtDuration`/`fmtPct`), and `source-views/*.tsx`.
- **Orchestration**: `AnalyticsOverviewView.tsx` (main `/analytics`), `project/project-analytics/ProjectAnalyticsSummaryTab.tsx` (+ `ActivityCards.tsx`, `summary-format.ts`: the project Analytics tab), `ProjectAnalyticsTab.tsx` (old per-source project tab, unmounted), `SourceTabsBar.tsx`, `SourceHeader.tsx`, `BySourceGrid.tsx`.
- **Overview widgets**: `AnalyticsKpiGrid.tsx` + `FeatureKpi.tsx`, `LeadsDailyCard`, `ConversionFunnel.tsx`, `AiInsightBanner.tsx`, `HeadlineReadCard.tsx`, `PerformanceScoresCard.tsx`, `KeyFindingsCard.tsx`, `HealthCountTrio.tsx`, `TopMoversTable.tsx`.
- **Shared**: `AnalyticsCard.tsx`, `AnalyticsWindowToggle.tsx`, `AnalyticsClientsTable.tsx`, `ClientFilterChip.tsx` (with `locked` prop for CLIENT users), `MagnetClientPicker.tsx`, `UnlinkedAnalyticsState.tsx`, `MiniSparkline.tsx`, `kpi-sparklines.ts`, `charts.tsx`.

#### Design system (analytics-specific)
The dashboard lives under a `.analytics-stage` wrapper that overrides global card chrome to the **flat handoff recipe** (`rgba(24, 34, 48, 0.88)`, 12px radius, hairline border, soft ambient drop, 14px backdrop blur) — replaces the teal-tinted glass used elsewhere. Fonts inside the scope swap to Geist Sans + Geist Mono (mono reserved for `.mono`, `.font-mono`, `.pill` — tabular figures use Geist Sans + `font-variant-numeric: tabular-nums` to avoid the period-spacing artifact monospaced numerals produce).

- **`AnalyticsCard` variants** (still used inside the stage for back-compat where it composes well): `variant="elevated"` for standalone cards, `variant="container"` for cards that *contain* sub-cards — outline frame on canvas, no bg fill, prevents "card-in-card" stacking.
- **Source-view primitives** (in `source-primitives.tsx`): `ChartCard` (subtitle + right slot for chips/CTAs + heightClass-bounded body), `TableCard` (sticky `<thead>` + max-height scroll via `.analytics-table-scroll`), `SourceKpiCard` (28px tabular value + delta pill + optional context line), `SectionTitle` (eyebrow icon + uppercase tracked label + gradient hairline separator + right slot). Eyebrow pattern is applied to every cross-section divider in the source views.
- **Per-source identity color**: registered once on the `SourceMeta.color` field — used by the navbar (active underline + glow), the by-source tile icon + sparkline, the `SourceHeader` icon plate, and any inner accents. Mapping: FB → `#5b8def`, Google Ads → `--c-spend` (#d1b46f), LSA → `--c-organic` (#36d399), GSC → `--accent` (#18cfe3), Bing → `#b794f6`, GA → `#fb7185`, LLM → `--c-llm` (#f59e0b), GHL → `#c084fc` (Forms) / `--c-organic` (Calls split tile only), Local Presence → `--c-organic`.
- **Charts** (`charts.tsx`): SVG with smooth Catmull-Rom curves + Gaussian-blur glow + dashed gridlines (non-baseline rows use `strokeDasharray="2 4"`). `AreaSparkline` / `DualLineChart` use a `ResizeObserver` to render with `width={containerW}` instead of `viewBox + preserveAspectRatio="none"` so labels don't horizontally stretch on wide containers.
- **Tokens added inside `.dark` for the stage**: layered text hierarchy (`--text-0..4`), categorical brand (`--c-spend/leads/calls/organic/llm`), semantic deltas (`--pos`/`--neg`/`--warn` + `-soft` variants), accent extensions (`--accent-soft`/`--accent-line`).

### Photo Optimization Automation
Monthly per-client automation (Bryce roadmap #2): picks the best **new** photos a client dropped in Drive, optimizes + geotags them, and publishes to **GBP** + the **WordPress gallery** — auto or after approval, per client. Spec: `docs/superpowers/specs/2026-09-28-photo-optimization-automation-design.md`.

- **Runs through Automations** (`/automations/photo-optimization`, key `photo-optimization`, seeded disabled by `scripts/seed-photo-optimization-skill.ts`): per-client enrollment, cron, Run now, run history, Discord digest (`DISCORD_WEBHOOK_PHOTO_OPTIMIZATION`). The sidecar agent (`photo_optimization` skill, `magnetos-runner`) **only judges** via three MCP tools in `src/lib/photos/mcp-tools.ts`: `photo_run_context` (services, locations, new candidates), `photo_preview` (image content block ≤1024/2048px from Drive's rendition — HEIC-safe — plus dHash near-duplicate check vs live GBP media + already-picked photos), `photo_submit` (picked/held/rejected with reason codes IDENTIFYING/NOT_WORK/LOW_QUALITY/DUPLICATE).
- **MagnetOS does all file work** (`src/lib/photos/`): Drive listing + find-or-create "Optimized Photos" (`drive.ts`), sharp resize 2048/q85 + strip all camera EXIF + write service-area GPS via piexifjs + dHash (`image.ts`), `[client]_[service]_[city-st]_[NN].jpg` naming (`naming.ts`), validate/dedupe/store/auto-publish (`submit.ts`), GBP `uploadMedia` + WordPress media + first Gutenberg gallery block (`publish.ts`, `src/lib/wordpress/client.ts`). Status matrix PUBLISHED/PARTIAL/FAILED with per-target retry.
- **Models**: `PhotoAutomationConfig` (per client: autoPublish, maxPerRun 1–10, photos folder, geoPoints geocoded via Nominatim — when empty, the first run fills them from `ClientAccount.serviceArea` (`src/lib/photos/service-area.ts`, state from the client address as fallback, ≤ 8 cities) and saves them back, encrypted WP app password, gallery page id) + `PhotoCandidate` (one row per judged source photo; HELD rows carry `runsHeld` so good photos can't starve). Migration `20260928000000_photo_automation`.
- **UI**: **Tools → Photos** (`/tools/photos`, every team role; `src/components/tools/photos/`): an overview of every active client (on/off, setup checklist from `src/lib/photos/checklist.ts` that mirrors `buildRunContext`'s blocks, last run, pending count, Photo settings gear, Run now) and a per-client detail (status bar, Run now via `runPhotoClientNow` → `runAutomationClientNow`, the results table `PhotoResultsTable`: approve/reject/retry/restore, usage checkboxes, notes, CSV; last 10 runs). The per-client **Photo settings** sheet is also on Automations → Clients. Tools → GBP → Photos now links here. Members can edit every photo setting (the actions use `requireAdminOrManager`, which allows MEMBER); the global schedule stays in Automations (admin/manager).
- **Reject notes + Approve anyway**: the judge sends a one-line `note` with each reject ("house number 28 above the garage"), stored as `PhotoCandidate.rejectNote` (migration `20261016000000_photo_reject_note`) and shown under the status. Rejected rows have **Approve anyway** (`ApproveAnywayDialog` → `approvePhotoAnyway` → `src/lib/photos/override.ts`): the team picks a listed service + location and checks the alt text; MagnetOS processes it like a pick (resize, strip EXIF, geotag, name, upload), notes the override on the row, then publishes. IDENTIFYING rejects need an explicit "I checked" first.
- **Manual runs are fire-and-forget**: a photo run takes 5–15 min, longer than an HTTP request lives, so Run now (Tools → Photos `startPhotoRun` and Automations → Clients `startAutomationClientRun`) calls `startAutomationForClient` (`src/lib/automations/run-client.ts`): checks the client, refuses a second run while one is QUEUED/RUNNING (< 20 min old), starts `runAutomationForClient` without awaiting and returns; the pages poll (`lastRun.running` / `runningSince`) and toast the result. A BLOCKED result counts as failed. Each photo run judges at most 15 candidates (`MAX_CANDIDATES`), and `photo_preview` reuses the run's context for 10 min (`contextForPreview`) instead of re-walking Drive per photo.
- **Services = the client's trade, not our packages**: runs use the Client Brain's `serviceList` ("Services we perform", `src/lib/clients/service-list.ts`), never `ClientAccount.services` (agency packages like "Omni channel seo"). Filled ONCE: an empty list is taken from the onboarding form's service questions (`localMoneyServices`, `webServices`, `lsaServices`, `ppcPromote`, `adsPromote`) when they hold clean names (no AI); otherwise the run blocks (`NO_SERVICES_BLOCK`) and Tools → Photos shows **Find with AI** (form first, free; then one `claude -p` on the sidecar via `runSidecarPrompt` (skill `client-services`) that reads the website itself and falls back to typical services for the business; the System Default LLM is used only when no sidecar is configured) / **Enter manually** (`ClientServicesCard`). Editable in the Brain sheet. The agent picks one listed service per photo; alt text is one descriptive sentence (service, city, business); a photo whose folder/filename names no city gets `defaultCity` (business address city if it's a location, else the first), never a rotated city. Re-run `scripts/seed-photo-optimization-skill.ts` after changing the prompt.
- **Independent** of GBP Posts (no shared state). Enrollment still needs the client's AI Context (the Automations fan-out skips clients without it).

### White-label agencies
Our team runs other agencies' clients inside MagnetOS while those clients only ever see the agency's name. Spec: `docs/superpowers/specs/2026-11-07-white-label-agencies-design.md`; plan: `docs/superpowers/plans/2026-11-07-white-label-agencies.md`. Migration `20261107000000_white_label_agencies`. Agencies and their clients don't log in yet.

- **Models:** `Agency` (kind `HOUSE` | `WHITE_LABEL`; the house row is `agency_magnet`, `HOUSE_AGENCY_ID`), `AgencyConnection` (one encrypted login per agency + service; `src/lib/agencies/connections.ts`), `ClientAccount.agencyId` (required, defaults to house; projects, automations and tools find their agency through the client). `getAgencyForClient` / `getAgencyForProject` in `src/lib/agencies/agency.ts`.
- **The rule:** house clients use today's env vars and `WhatsappConnection`. A white-label client uses only its agency's connection; if that's missing or broken the action fails with `AgencyConnectionError` and **never falls back to ours**.
- **Client-facing silence:** nothing automatic reaches a white-label client except CallRail leads. No CLIENT users (`assignClientToProject`, `inviteClient`, `createProject`); `sendEmail` (`src/lib/email.ts`) drops white-label addresses (`findWhiteLabelRecipients`) and sends nothing if the check fails; `sendEmailReply` / `requestDraft` refuse them, since replies skip `sendEmail`; Send Client Update, task emails and `addProjectClient` refuse them too. The guard also covers the AI Agents `Client` addresses and exempts active team users; an address shared with a house client stays blocked on purpose. **Any new path that reaches a client must go through one of these.**
- **Our Google logins:** until agency Google logins ship, `listActiveLsaCustomerIds` and `getClientGbpLocations` leave white-label clients out, which stops every LSA and GBP path for them. `clientAccountToMagnetPatch` withholds their Ads, GA, Facebook, LSA and GBP ids so the data vendor and GBP loader don't try them with our credentials.
- **Admin:** `/admin/agencies` (`src/actions/agencies.ts`): brand, connect WhatsApp (Whapi token) and CallRail (API key), copy webhook URLs. Webhook URLs carry a derived token (`webhookTokenFor`). The route is ADMIN-only through the admin layout.
- **Switcher:** `AgencySwitcher` in the sidebar, hidden until a second agency exists. `getAgencyScope()` + `clientScopeWhere` / `projectScopeWhere` / `viaClientScope` in `src/lib/agencies/scope.ts`. **Display only, not access control**, and always null outside a request, so schedulers, workers, MCP and REST ignore it. Analytics portfolio totals aren't scoped, only the client picker.
- **WhatsApp:** `getProviderForProject` / `getProviderForAgency` resolve the number; `getProvider()` stays the house number. White-label groups are read only (`src/lib/whatsapp/group-policy.ts`): no manual sends, system messages, `/task` or 📌 (the numbers are the agency's own). Agency webhook: `/api/whatsapp/webhook/agency/[connectionId]?t=`. A group only accepts events from its own number.
- **CallRail leads** (`src/lib/callrail/`): `ClientAccount.callrailAccountId` + `callrailCompanyId` + `callrailLeadsEnabledAt` (on when set; only later calls are sent), set in the client edit sheet. `/api/integrations/callrail/webhooks/[connectionId]?t=` always answers 200 and only reads a call id; the call is fetched from CallRail with the agency's key (`processWebhookCall`), so a forged request can't invent a lead. `tickCallrailLeads` runs every 5 minutes for missed webhooks, since CallRail doesn't retry. `handleCall` waits up to 30 minutes for a recording, then claims a `CallrailLead` (unique `callId`) and sends through `sendAgencyLeadMessage`, so each call goes out at most once. A row stuck in SENDING is failed, not resent. With the agency's number down, leads stay PENDING and send after reconnecting (within the 2-hour poll window). Problems show on the agency's page. Failures alert `DISCORD_WEBHOOK_AGENCY_LEADS` with the client's name, never the caller's details.
- **Not built yet:** CSV import + Set up now, agency Google logins (GBP, LSA, loader), CallRail in reporting, branded reports, agency logins. Facebook and the agent UI have their own designs to come.

### Blog & Social Automation
Per-client cadence (weekly / biweekly / monthly) automation (Bryce roadmap #5, in-house replacement for Fooch/SoMePoster): writes an SEO blog post, publishes it to the client's WordPress, and posts it to GBP; other channels (Facebook, Instagram, LinkedIn, X, Pinterest) are stored as copy-ready **Manual** drafts until their connector ships. Spec: `docs/superpowers/specs/2026-09-30-blog-social-automation-design.md`; plan: `docs/superpowers/plans/2026-09-30-blog-social-automation.md`.

- **Runs through Automations** (`/automations/blog-social`, key `blog-social`, seeded disabled by `scripts/seed-blog-social-skill.ts`, cron `0 18 * * 1,4`, Mondays + Thursdays 6 PM PHT; the seed moves an untouched `0 18 * * 1` row to it): before the fan-out, the scheduler drops enrolled clients that aren't due (`filterDueBlogClients` in `src/lib/blog/due.ts`, gated on the `blog-social` key, so no sidecar run is spent on NOT_DUE; the digest says "N not due"); `blog_run_context` still returns `blocked: "NOT_DUE"` for clients whose `BlogAutomationConfig.nextDueAt` is in the future (Run now, races). `blog_submit` claims the period atomically (`updateMany` on `nextDueAt`, 12h grace), so one post per client per period; the due date is restored if storing fails. The agent (`blog_syndication` skill, `magnetos-runner`) only writes; MCP tools in `src/lib/blog/mcp-tools.ts`.
- **Topics:** team queue (`BlogTopic`, Blog settings sheet) first; otherwise GSC striking-distance queries (positions 4–20, 90 days, ≥ 10 impressions, via `magnetQuery`) minus already-covered posts; fallback service × city (`src/lib/blog/topics.ts`). Voice comes from the client's AI Context (injected into every Automations run).
- **MagnetOS validates + publishes** (`src/lib/blog/`): `validate.ts` (`sanitize-html` **pinned to 2.17.1** — later versions depend on an ESM-only htmlparser2 that Jest can't load; the strict allowlist (text tags + tables + `a[href]` only) is not affected by the advisories on ≤ 2.17.6); rules mirror the agency's own Claude Code skills (blog-pipeline, kw-weakness-finder, shorts-titles-captions): 800–2200 words, opens with a `<p><strong>Short answer:</strong>` block, ≥ 3 H2, FAQ with ≥ 3 `<h3>` questions, meta 120–160, ≥ 2 internal links that must exist in the site's public page/post list (`wpPublicList`, when readable; relative paths count), banned AI buzzwords + generic hashtags, GBP text without hashtags/links/phone, channel limits, no em/en dashes). The agent also submits `notes` for the reviewer (cannibalization check, facts + sources, claims left out) → `BlogPost.reviewNotes`, shown on the panel's Blog tab, never published), `publish.ts` (WordPress first via `wpCreatePost`; `wpPostId` saved immediately so retries never duplicate; featured image converted to JPEG; meta description as excerpt + Yoast/RankMath meta, warning when it doesn't stick; then each connector), `channels/` (one `ChannelConnector` per network; only `gbp.ts` today, via `createLocalPost` + LEARN_MORE, recorded only in `SocialPost` — keep `CONNECTED_CHANNELS` in `constants.ts` in sync). Status PUBLISHED / PARTIAL / FAILED (WordPress failure = no social attempts).
- **Images:** a photo from the client's Photo Optimization "Optimized Photos" folder (read-only), or an AI image via the image-gen system defaults (uploaded to the project's AI-images folder); image failures never block a post (warning on the row).
- **In-body media** (`src/lib/blog/media.ts`, migration `20261003010000_blog_media`): the writer never emits `<img>`/`<iframe>`. It puts `<p>[media:N]</p>` markers in the HTML and submits `media` (≤ 4 photos + graphics, ≤ 1 video; checked with the draft in one error list):
  - **photo**: one of `blog_run_context.photos`: the optimized folder first (vetted), then the newest 20 from the client's own photo folder (`source: "client"`, NOT vetted; the agent must look with `blog_photo_preview` and skip faces / house numbers / plates).
  - **graphic**: `cost_range` / `checklist` / `steps` / `comparison`, drawn by MagnetOS (`src/lib/blog/graphics.tsx`, `next/og` → 1200×675 JPEG in the brand color = first of the project Overview's `brandColors`, navy fallback) at submit time, stored in the project's AI-images Drive folder. Text is exact (no AI image text).
  - **video**: one of the client's own YouTube uploads (`blog_run_context.videos`, from Blog settings → **YouTube channel** + `YOUTUBE_API_KEY`; `src/lib/youtube/channel.ts`, uploads playlist, 6h cache). Embedded as a Gutenberg embed block.
  - Stored as `BlogPost.media` (Json). `renderBlogHtml` swaps markers per target: **preview** (panels, via the auth'd `GET /api/blog/posts/[id]/media/[n]`, team or the client on a shared draft), **wordpress** (at publish, each photo/graphic is resized to 2048 JPEG with all camera metadata dropped, uploaded to the media library and its `wpMediaId`/`wpUrl` saved at once so retries never re-upload; a failed one is left out with a warning), **text** (downloads: `[Image: alt]` placeholders). A graphic that fails to render is dropped with a warning; media never blocks a post.
- **Models:** `BlogAutomationConfig` (own WordPress creds, pre-filled once from Photo settings), `BlogTopic`, `BlogPost`, `SocialPost`. Migration `20260930000000_blog_social`.
- **UI:** Blog settings sheet (gear) on Automations → Blog & Social → Clients (cadence, **Make due now**, auto-publish, channels, WordPress + Test connection + category, topic queue); **Tools → Content** (`/tools/content`) — the day-to-day page, one list where every row has one button for its next step (see "Content list" below), plus the same **Blog settings** sheet and the post side panel (edit title / meta / social texts before approval, Approve & publish, Reject → re-queues a queued topic, per-channel Retry, Copy for Manual). Discord digest → `DISCORD_WEBHOOK_BLOG_SYNDICATION`.
- **Content list (spec `docs/superpowers/specs/2026-11-05-content-simple-workflow-design.md`, migration `20261105000000_blog_content_run`):** replaced the Tracker / Keywords / Blog posts tabs. `ContentView` (`src/components/tools/content/`, also the team's project Content tab with `fixedClient`) shows filters Needs you / Ideas / In progress / Published / Videos / Rejected; `buildContentRows` (`src/lib/blog/content-row.ts`, pure) decides each row's plain status line and its one button. **Videos** lists posts with a video in any state and swaps the row to the video's own status and next step (`videoFields`, `asVideoRow`); a post with no video that isn't live or publishing also gets a secondary **Make video** button (`canMakeVideo`, `makePostQaVideo`, the same Q&A video flow as the post panel). Standalone Video editor projects aren't listed. Show details (localStorage) adds the SEO facts and the grey no-video icon; the menu has Download CSV and Keyword history. **Runs start in the background** (`src/actions/blog-content.ts`: `writeTopicNow`, `startNewPost`, `findNewIdeas`, `retryRun`; `startBlogRun` in `src/lib/blog/content-runs.ts`): a `BlogContentRun` row tracks each one (partial unique index = one RUNNING per client; 3 at once overall; RUNNING older than 20 min becomes FAILED), the list polls every 15 s, and the starter gets an in-app notification. **Write this post** pins the exact topic through `BlogAutomationConfig.manualTopicId` (read by `blog_run_context`; a topic that's gone stops the run with `TOPIC_GONE_BLOCK`). Tier 2 ideas can be written; a failed run returns them to PARKED, and rejecting a research draft with a score below 60 or no score returns its topic to PARKED (`topicStatusAfterReject`) so the schedule can't rewrite it. A new typed topic matching an unwritten one reuses it. The scheduled fan-out skips clients with a RUNNING row (`filterDueBlogClients`) and the list shows scheduled runs only as a busy state; scheduled failures stay in Automations and Discord. Same manual flag as ever: `manualRequestedAt` makes `blog_run_context` treat the client as due, and `blog_submit` clears it instead of advancing `nextDueAt`, marks `BlogPost.manual`, and never auto-publishes (migration `20260930010000_blog_manual`). Choose ideas (`ChooseIdeasDialog`) also lets the team keep keywords that couldn't be scored, saved PARKED.
- **Local posts + twice weekly (Fooch Brain parity, phase 1)** (spec `docs/superpowers/specs/2026-10-29-blog-local-posts-design.md`, plan `docs/superpowers/plans/2026-10-29-blog-local-posts.md`, migration `20261029000000_blog_local_posts`): cadence `TWICE_WEEKLY` (+3 days per claim, Mon + Thu runs). `BlogPost.kind` is `AUTHORITY` (the keyword post) or `LOCAL` (one neighborhood / town, `BlogPost.localArea`); scheduled runs alternate on the last non-rejected, non-manual post (`nextPostKind`). Areas: `BlogAutomationConfig.localAreas` (Blog settings → **Local post areas**), else the client's `serviceArea`. **Real local facts or no local post** (Google's doorway / scaled content rules): `planLocalPost` (`src/lib/blog/local-context.ts`) collects every 5-star review, the run's photos (folder + filename, slugs count) and 90-day GSC queries (`fetchAreaQueries`) that mention an area (`mentionsArea`: whole word, "City, ST" → city), picks the least recently used area with ≥ 1 fact and the least used service there (pairs reuse the oldest once all are used; the service is read back from `BlogPost.topic` = "<service> in <area>"). No area with facts → that turn writes the keyword post and the reviewer notes say "Local post skipped…". A LOCAL turn is decided before the queue / research logic (writes with nothing queued, ignores Approve topics first) and is `WRITE` mode with `topic: null`, `postKind: "LOCAL"`, `local: { area, service, facts, requireDataFact, reusedPair, recentLocalPosts }`. `blog_submit` needs `localFacts` (≥ 2, ≥ 1 review / photo / gsc whose `ref` is in `local.facts`; research facts need an https `sourceUrl`; `validateLocalFacts` in `src/lib/blog/local.ts`), the area in the title and a section heading, and a keyword no other non-rejected post has (exact, normalized; skipped for a reused pair). Facts go into `reviewNotes`. **LOCAL posts never auto-publish.** New post has a Keyword post / Local post switch (`createBlogPostNow(id, { kind: "LOCAL", area })` → `manualMode: "LOCAL"`, `manualSeedTopic` = the picked area; a hand-picked area with no data facts may rest on 2 sourced research facts; "Pick for me" with no qualifying area stops with guidance). **Map footer**: LOCAL posts get a Maps Embed iframe + "Find us on Google" link before the CTA (`src/lib/blog/template/map.ts`, `RenderOptions.beforeCta`), from the client's GBP location `metadata.placeId` / `mapsUri` (readMask now includes `metadata` in `listLocations`); no `GOOGLE_MAPS_EMBED_API_KEY` → link only; no linked location → nothing + a warning; WordPress stripping the iframe (no `unfiltered_html`) → a warning (`wpCreatePost` returns the stored `content`). **Two images**: every post must send a featured image and ≥ 1 in-body photo or graphic (checked on the submission; render failures still only warn). Tools → Content shows a "Local · <area>" chip (`LocalChip`).
- **Choose where it goes:** `publishBlogTargets(id, { wordpress, channels })` in `publish.ts` publishes to exactly the chosen targets (the panel's "Publish to" checklist + per-item **Post now**). WordPress is optional per client and per publish: without it social posts go out with no link (GBP without the Learn more button). If WordPress is chosen and fails, the chosen socials wait. Untried targets never count as failures (`rollupStatus`). Auto-publish uses `publishBlogPostEverywhere`. Title/meta are editable until the post is on WordPress; each social text until that channel is posted; Reject only while nothing is live.
- **Keyword research (kw-weakness-finder, Stage 0):** each run has a mode set by `blog_run_context`. With no approved keyword queued (RESEARCH), the agent proposes 10–15 long-tail candidates through `blog_research_submit`. MagnetOS scores each against the live DataForSEO top 10 at the client's city (`location_name`, US fallback): per result its site signal (forum 20 / social 15 / directory 10 / small site 5, at most one) + weak title 10 (title misses more than a third of the keyword's words), top 3 weighted double, as a share of the best possible top 10 (`scoreSerp`; the old plain sum capped at 100 put every keyword at 100) → Tier 1 ≥ 60, Tier 2 30–59, Skip. **Relevance:** every candidate names the client service it supports (`service`, one of `blog_run_context.services` = the Client Brain's "Services we perform", the same list Photos uses, filled once from the onboarding form or via Find with AI / Enter manually, which the New post and Find new ideas dialogs show via `ClientServicesCard` when it's empty; never `ClientAccount.services`, our packages); `blog_research_submit` refuses any other, and the service shows in the Keywords list and the topic notes. **Approve topics before writing** (`BlogAutomationConfig.approveTopicsFirst`, Blog settings, migration `20261019000000_blog_approve_topics_first`): on, a blog run with nothing queued researches with `autoPick = false` and stops; the list waits on the Keywords tab (`AWAITING_KEYWORD_APPROVAL` while pending) and the period isn't consumed; New post without a typed topic says to research/approve instead of running. It adds mcpscraper People Also Ask / AI Overview and the GSC current rank (`src/lib/blog/research/`), then stores a `BlogKeywordResearch` for the team to **Approve** in Tools → Content (**Choose ideas**), or on the project's Content tab (Discord points there). Approve → Tier 1 → `BlogTopic` QUEUED (source `RESEARCH`, with angle / score / PAA), Tier 2 → `BlogTopic` **PARKED** (entity-stack idea, tracked, never written), plus a Done task on the client's SEO board (`src/lib/blog/board.ts`). **A blog run never waits for approval** (blog-pipeline Step 2): with a queued topic it WRITEs; with none (scheduled or New post) it is RESEARCH with `research.autoPick = true`. `blog_research_submit` then stores the list already APPROVED (`steps.auto`). It picks the best Tier 1, else the best Tier 2, else the agent's first candidate when nothing could be scored (no DataForSEO → "picked without DataForSEO scoring"). The pick goes to the top of the queue and the rest are queued or parked (`src/lib/blog/research/queue.ts`). The agent then calls `blog_run_context` again and writes in the same run. Standalone **Find new ideas** (`manualMode = RESEARCH`, `autoPick = false`) keeps the skill's APPROVE step, and a pending list blocks only another standalone run (`AWAITING_KEYWORD_APPROVAL`). Research never consumes the cadence period; the write does. **Social is on** (`SOCIAL_ENABLED = true` in `constants.ts`: the writer drafts one text per channel in Blog settings → channels; GBP, Facebook and Instagram publish, the rest are Manual drafts). Migrations `20261001010000_blog_keyword_research`, `20261001020000_blog_topic_parked`.
- **Tracker (replaces the SEO sheet "Blogs" tab; no Google Sheets):** `buildTrackerRows` (`src/lib/blog/tracker.ts`) gives one row per topic joined to its latest post, plus posts that predate research. Columns follow the skill: Title / Topic, keyword, Angle, SERP score, Current rank, Status (Draft / Publish failed / Queued / Idea Tier 1 / Idea Tier 2 / Published / Rejected), Live URL, Published date, Word count, Notes. Team rows feed the Content list (`loadTrackerRows` in `src/lib/blog/tracker-load.ts`) and the CSV keeps these columns; the **project page → Content** tab (`getProjectBlog`) shows when the project has a `clientAccountId`. Team can remove a topic that isn't written yet (queued / Tier 1 / Tier 2 idea) with the row's trash button (`deleteBlogTopic`, behind a confirmation dialog), so nobody has to go to Automations to prune the queue. The next blog run writes the first queued row (lowest `position`), which is the first "Idea"/"Queued" row in the tracker. **CLIENT users** of the linked, non-archived project get a read-only list (`clientTrackerRows`): title, Planned / In review / Published, published date, live link. No scores, notes, drafts or Tier 2 rows; the server enforces it. (`BlogAutomationConfig.seoSheetId` and `BlogTopic.sheetRow` columns exist but are unused.)
- **Downloads (team only):** a post as Word / Markdown / HTML from the post panel's **Download** menu (`GET /api/blog/posts/[id]/download?format=docx|md|html`; converters in `src/lib/blog/export.ts` via `htmlparser2@8.0.2` + `docx`, both pinned). Markdown follows the agent's sample files (SEO block + reviewer notes, then the article). Word has the SEO block but no notes, since it may go to the client. HTML is the exact WordPress body. Tracker and keyword research tables download as CSV in the browser (`components/tools/content/csv.ts`).
- **Who does what:** every team role (ADMIN / MANAGER / MEMBER) can find ideas, write posts and choose keyword lists (Tools → Content is in every team member's sidebar). Blog settings (WordPress login, channels, design, and the YouTube / Facebook / Instagram connections) are open to every team role too (`requireSettingsAccess` = `requireAdminOrManager`; the connect routes use `signedInTeamUser`); the WordPress password is never returned. **Clients never run the agent.** In their project's Content tab (`ClientBlogView`, actions in `src/actions/blog-client.ts`, each scoped by `requireProjectClient` to the linked, non-archived project and its own posts and lists) they can:
  - approve or reject keyword lists awaiting approval;
  - review drafts the team chose to show them. The team uses **Share with client** in the post panel (`shareBlogPostWithClient`), and the draft goes to `CLIENT_REVIEW`. The client can **Approve** (→ `APPROVED`, the team publishes), **Post now** (WordPress only, when set up) or **Request changes** with a note (→ `CHANGES_REQUESTED`, the team edits and clicks Share again).

  Decisions notify the project owner and members in-app plus Discord; sharing notifies the client's portal users (`src/lib/blog/notify.ts`). **No auto-publish on silence** (the 7-day timeout is deferred, maybe behind auto-post). Migration `20261002000000_blog_client_review`. Spec `docs/superpowers/specs/2026-10-01-blog-pipeline-alignment-design.md`; plan `docs/superpowers/plans/2026-10-01-blog-pipeline-stage0-keyword-research.md`.
- **Agency blog template (wp-blog-template), the default for new posts** (migration `20261008000000_blog_template`): the writer no longer sends raw HTML. It fills the template config `doc` (`src/lib/blog/doc.ts`): `promise` + `dek` (intro panel), `blocks` (section · h3 · prose · list · table · callout key/note · steps · faq · review · media · also_read), topic-specific `disclaimer`, `cta` {headline, body}, `relatedServices`, `relatedPosts`. `validateDoc` enforces the freelancer blueprint behind Bryce's favorite posts (sample teardown: sulfur-smell / toilet / creosote posts): ≥ 3 sections, last one "Bottom Line", exactly 3 also_read to real posts, ≥ 2 service links in sentences, ≤ 1 outbound authority link (no social / forums / directories, https), ≤ 1 dark "key" callout, ≤ 3 notes, optional FAQ (3-6), ≤ 2 real reviews, 800-2200 words, buzzwords, US spelling (`us-english.ts`), dashes stripped. **The old "Short answer first" + mandatory FAQ rules apply only to legacy `html` posts** (`validateDraft(..., { bodyChecks: false })` for doc posts). Submit stores the resolved doc (`BlogPost.doc`: review quotes, post titles + thumbnails, service names, contact page) and its plain semantic version in `html` (word counts, `[media:N]` checks, Markdown/Word). Rendering is a TypeScript port of the agency's `build.py` (`src/lib/blog/template/render.ts`, same inline-styled markup, type scale and guards: no H1, no dash, no empty heading), wrapped in one `<!-- wp:html -->` block at publish (no wpautop damage), with the blog video before the 2nd section. Preview (`DesignedPreview`, white page in both themes), client drafts and the HTML download use the same render (`template/post.ts`). Context adds `reviews` (real 5★ `GbpReviewRecord` with text, "First L."), `recentPosts[].image` (`wpRecentPostCards`). **Design per client** (`BlogAutomationConfig.design`, Blog settings → **Blog design**, `BlogDesignSection`): accent + dark (Detect from site reads Elementor `--e-global-color-*` / WP presets / theme-color, `template/detect.ts`; fallback = project Overview brandColors, then navy/blue), CTA micro lines, button labels, trust pills (real claims only), contact page, wrapper class (`mm-post`), and the one-time site CSS to copy (`template/site-css.ts`, Inter font). `buildPalette` (`template/brand.ts`) derives tints and refuses palettes that fail contrast (build.py rules; a very light accent like yellow uses the dark colour for text). Elementor-built posts are out of scope (the template is for posts written over REST). Video card: **Copy YouTube description** adds the live post URL.
- **Blog Q&A video (current)** (`src/lib/blog/qa-video.ts`, actions `src/actions/blog-qa-video.ts`, spec `docs/superpowers/specs/2026-10-25-blog-qa-video-design.md`, migration `20261025000000_blog_qa_video`): the post panel's **Video** card (`BlogVideoCard`) has **Make Q&A video** (team only, a click, never automatic, only while the post isn't on WordPress; live posts use Tools → Video editor). `startPostQaVideo` creates a video editor project linked by `VideoProject.blogPostId` (unique: one per post, a double click returns the same one): preset **"Blog → Q&A short"** by name, the post's client (Drive search), the post's photos (`postPhotoIds`: in-body photo items + featured image) as sources, and the post itself as the REFERENCE (`readBlogPostReference`, no URL needed). The card shows the latest version (player) + **Open in video editor**; the editor's version panel shows **Use for post** and the header links back. **Use this version** works on the latest version only: a FINAL is adopted at once, a draft gets a FINAL run whose id waits in `BlogVideo.pendingRunId`; when that version registers (`/api/video/runs/[runId]/version` → `adoptIfPending`, not awaited) `adoptVersion` copies MP4 + thumbnail to `<client folder>/Media/Edited Videos/` (or keeps the editor's files when the client has no Drive folder), fills `BlogVideo` (`template: "video-editor"`, `videoVersionId`, WordPress upload cache cleared) and publish embeds it unchanged. Skipped if the post went to WordPress meanwhile; a failed final clears the wait and keeps any earlier video.
- **Blog video (older, client-video-pack)** (`src/lib/blog/video/`, `BlogVideo` model, migration `20261004000000_blog_video`): no longer started from the UI; its rows still show and embed. It made ONE 9:16 short for the post with the agency's **client-video-pack** skill, run on the same sidecar (`skillName: "client-video-pack"`, its own `VIDEO_RUN_TIMEOUT_MS`, one render at a time; the skill + `shorts-titles-captions` + rebuilt `bin/shorts_lint.py` / `bin/us_english.py` live in the sidecar repo, see its `MAGNETOS.md`). `startBlogVideo` checks (not on WordPress yet, ≥ 3 client photos, a client Drive folder, a public https `NEXT_PUBLIC_APP_URL`: **localhost can't run it**), picks the template from the post angle (`suggestTemplate`), creates a job with a hashed token (3h) and the allowed photo ids, and starts the run in the background (10-20 min; a `RENDERING` job older than 45 min counts as failed). The agent downloads photos from `GET /api/blog/video-jobs/[id]/photos/[fileId]?t=` (EXIF dropped) and uploads `video` + `thumbnail` + `meta` to `POST /api/blog/video-jobs/[id]/upload?t=`; MagnetOS lints the caption (`lintVideoMeta`), then delivers per VIDEO-RULES to `<client folder>/Media/Edited Videos/<Topic> - <Client>.mp4` (+ `Thumbnails/`), replacing a same-named file so the link stays the same, never public. Music comes from the sidecar's `/music` mount (approved upbeat tracks). No Video Marketing sheet row and no GBP/GHL posting (deferred). At publish, the MP4 + poster are uploaded to the client's WordPress media library (ids saved on the job, retry-safe) and a Gutenberg video block goes before the post's 2nd H2; a failed video upload only warns.
- **House rules (how the team lead refines the writer):** the seeded prompt is the code-owned **process** (tool steps, research, structure); re-running the seed always replaces it, and it's read-only in Automations → Blog & Social → Settings ("Process (managed by MagnetOS)"; `updateAutomationInstructions` refuses this automation). The team's own rules live in `AutomationRuleVersion` (keyed by automation key; one row per save, newest = current; migration `20261003000000_automation_rule_versions`) via `src/lib/blog/rules.ts`. `blog_run_context` returns them as `houseRules`, and the process says they override its writing guidance but never the tool steps, allowed tags, hard rules or MagnetOS's checks. Edited in the **House rules** card on that Settings tab (`BlogHouseRulesCard`, actions in `src/actions/blog-rules.ts`, ADMIN/MANAGER to change, every team role to read): direct edit, **Improve with AI** (`improveBlogRules` → `runSidecarPrompt` in `src/lib/agents/skills/sidecar.ts`, a one-off `claude -p` on the sidecar that merges a plain-words idea into the rules; shows a line diff, nothing saved until Save), and **Version history** with Restore. Also from Discord / Claude via the `blog_rules_get` / `blog_rules_update` MCP tools (attributed to the API key's owner, source `MCP`). Test loop: change the rules → Tools → Content → New post on a test client (always a draft).
- **YouTube upload (Fooch parity phase 3)** (spec `docs/superpowers/specs/2026-10-30-blog-youtube-upload-design.md`, migration `20261030000000_blog_youtube_upload`): Blog settings → **Connect YouTube** (`YoutubeConnectRow`, every team role): per-client `YoutubeConnection` (encrypted refresh token, channel id/title/handle) via `/api/integrations/youtube/connect` → Google → `/api/integrations/youtube/oauth/callback` (HMAC-signed state bound to client + user, `src/lib/youtube/oauth.ts`; scopes `youtube.upload` + `youtube.readonly`; own OAuth client `GOOGLE_YOUTUBE_CLIENT_ID/SECRET`). Post panel → Video card → **Upload to YouTube** (`BlogYoutubeUpload`, every team role, actions `src/actions/blog-youtube.ts`): the click is the approval, never automatic. `src/lib/youtube/upload.ts` gates (finished video, connection not broken, live on WordPress when WordPress is set up), claims `BlogVideo.youtubeStatus` atomically (stale after 30 min), downloads the MP4 from Drive and sends a resumable upload: public, Howto & Style, not for kids; title + `#Shorts`, description = caption + name / phone / city + post link + "Find us on Google" + hashtags (`meta.ts`). `invalid_grant` marks the connection "Reconnect YouTube"; `quotaExceeded` → "try again tomorrow" (~6 uploads/day on the default quota). **Unaudited Google Cloud projects created after 2020-07-28 force every upload private** until YouTube's API audit passes; the card shows that when YouTube stores it private.
- **Facebook & Instagram (Fooch parity phases 3b + 4)** (spec `docs/superpowers/specs/2026-11-03-shorts-and-meta-social-design.md`, plan `docs/superpowers/plans/2026-11-03-shorts-and-meta-social.md`, migration `20261103000000_meta_social`):
  - **Connect:** Blog settings → **Facebook & Instagram** (`MetaConnectRow`, every team role) → `/api/integrations/meta/connect` → Facebook Login → `/api/integrations/meta/oauth/callback` (purpose-bound HMAC state, `src/lib/oauth-state.ts`). The code becomes a long-lived user token, then a never-expiring Page token, stored AES-encrypted on a per-client `MetaConnection` together with the Page's linked Instagram professional account. One Page saves at once; several Pages keep the user token until the team picks one in the row (`pickMetaPage`). Graph client `src/lib/meta/graph.ts` (`appsecret_proof`, timeouts, `META_GRAPH_VERSION`, default v24.0). Errors are mapped in `errors.ts`: 190/102 → "Reconnect Facebook" (connection marked broken), 4/17/32/613 → limit, 10/2xx → permission.
  - **Reels (Shorts first):** the Video card's `BlogReelShare` adds **Share as Facebook Reel** / **Share as Instagram Reel**, one click each (every team role, `src/actions/blog-meta.ts`). `src/lib/meta/share.ts` uses the same gate as YouTube plus a Page / Instagram check. It claims a `BlogVideoShare` row per channel atomically (stale after 30 min).
    - Facebook = `video_reels` start → rupload `file_url` → finish.
    - Instagram = REELS container → poll 2 min → `media_publish`. Still processing → `PROCESSING`, finished on the next card load (`reconcileInstagramShares`, no cron).
    - Captions (`captions.ts`): Facebook gets NAP + post link + maps link; Instagram never gets a URL; at most 5 hashtags, no #Shorts.
    - A newly adopted video resets the shares.
  - **Public media:** Meta downloads files itself from `GET /api/blog/public-media/[token]`, a 1-hour HMAC token naming exactly one file (a READY `BlogVideo` MP4, Range-aware, or a post's featured image as a ≤ 1440 px JPEG padded to 4:5–1.91:1). This needs a public https `NEXT_PUBLIC_APP_URL`. Connectors (GBP too) get this image URL, falling back to the Drive link on localhost.
  - **Connectors:** `channels/facebook.ts`: a link post when live on WordPress, else a photo post, else text. `channels/instagram.ts`: an image post, which needs a featured image. Shared helpers are in `meta-common.ts`. Both follow the client's existing auto-publish switch, like GBP.
  - **Meta app:** a Business-type app with `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`, `instagram_basic` and `instagram_content_publish`. Standard access works for people with a role on the app (add team members as testers) who also have a Page role; otherwise App Review is needed.
- **Placements** (spec `docs/superpowers/specs/2026-11-04-content-placements-design.md`, plan `docs/superpowers/plans/2026-11-04-content-placements.md`, migration `20261104000000_social_marked_posted`): every place a post went shows as a colored icon in the Tracker's **Placements** column (replaced Live URL) and on the client's project **Content** tab (renamed from Blog; `?tab=blog` still resolves via `resolveTabParam` in `src/lib/project-tabs.ts`). `buildPlacements` (`src/lib/blog/placements.ts`, pure) derives one icon per destination (Website, Google, YouTube, Facebook, Instagram, LinkedIn, X, Pinterest; Facebook / Instagram post + Reel share one icon with a "2") from `BlogPost` + `SocialPost` + `BlogVideo` + `BlogVideoShare` + per-client connections; states NEEDS_APPROVAL (amber) / GOING_OUT (sky) / LIVE (emerald) / FAILED + REJECTED (rose) / MANUAL + NOT_MADE (dashed muted), each with a badge glyph; icon state = worst part. Clicking an icon opens a menu from `teamActions` (`placement-actions.ts`, client-safe): approve / retry posts that one target only (`publishBlogPostTo`, `uploadPostToYoutube`, `sharePostReel`), others open the post panel at `focus` (blog / social / video card). **Mark as posted** (`src/lib/blog/mark-posted.ts`, `markSocialPostedAction` / `unmarkSocialPostedAction`, team only, https links) turns a MANUAL channel live and counts it; undo only for rows a person marked (`SocialPost.markedPostedById`). Rows waiting on someone go to the list's **Needs you** filter. Clients (`clientPlacements`, server-side) never see failed / rejected / manual / not-made parts or errors (a failure reads "going out"), see amber only while the draft is `CLIENT_REVIEW`, and get This month (Manila calendar month) / All time live counts (`countLive`) plus Review / Approve / Request changes on a shared draft's icons. Tracker CSV adds one live-URL column per destination.
- **Independent** of GBP Posts and Photo Optimization (no shared state).

### Video Editor (Tools → Video editor)
A general, team-only video studio: a team member pastes Drive links (folders or files of photos, clips, audio), picks a **preset**, adds instructions, and Claude (`claude -p` on the sidecar) edits the video with **herk-edit-kit** skills rendered by **HyperFrames**. Then they keep asking for changes in a thread; every turn makes a new numbered version. No Remotion (duplicate engine, paid company license). Spec: `docs/superpowers/specs/2026-10-19-video-editor-design.md`; plan: `docs/superpowers/plans/2026-10-19-video-editor.md`.

- **Turns** (`src/lib/video-editor/run.ts`): `submitTurn` stores the USER message and starts a run unless one is active (then the message is **pending**: `VideoMessage.runId = null`; all pending messages run together as the next turn, started by `finishRun`). `startRun` checks `checkRunAllowed`, mints a run token (sha256, 90 min, extended on the sidecar's `dequeued` frame), builds the prompt (`prompt.ts`: process rules → preset → project instructions → thread digest (last 10 verbatim) → this turn) and calls `runSidecarPrompt({ skillName: "video-editor", workspace: "video-editor", projectId })` without awaiting. Each run is a fresh CLI call; continuity is the sidecar project folder + its `JOURNAL.md` + the thread digest. An `OK` reply without a registered version counts as FAILED. `sweepStaleRuns` fails runs past `STUDIO_RUN_TIMEOUT_MS` + 10 min since `renderStartedAt` (or 3 h still queued). Discord: `DISCORD_WEBHOOK_VIDEO_EDITOR`.
- **Sidecar side** (`magnetos-claude-sidecar`): the CLI runs in `/opt/herk-edit-kit` (kit at `video-editor/KIT_COMMIT`, AIS brand files removed, HyperFrames skills added, HyperFrames pinned to the kit's version) with `video-projects/` on the `./video-work` volume (idle folders purged daily). Headless rules: `video-editor/MAGNETOS.md` (never ask; list "Decisions I made"; transcribe via `scripts/transcribe-magnetos.mjs` → our faster-whisper with `?words=1`; voiceovers free via `scripts/voiceover-magnetos.mjs` → the internal Kokoro-82M `tts` container (`tts-service/`, CPU, ~3x real time, default voice `af_heart`); paid services only when the prompt says `Paid services: allowed`). Video runs share one queue; **blog videos start before waiting editor runs**, and every queued run gets a `dequeued` frame (blog-video staleness now counts from `BlogVideo.renderStartedAt` too).
- **Token routes the agent calls** (`/api/video/runs/[runId]/…?t=`): `sources/[fileId]` (included sources only; images re-encoded without EXIF, video/audio streamed with Range), `upload-url` (opens a Drive **resumable upload** in the output folder → the agent PUTs bytes straight to Google, nothing large passes through Railway), `version` (`registerVersion`: every file must be in the project's output folder), `backup` (latest composition zip, for restoring a purged folder).
- **Blog-linked projects**: a project with `blogPostId` (made by Make Q&A video on a blog post) takes its REFERENCE from that post (`readBlogPostReference`, works before WordPress) instead of `referenceUrl`; see Blog Q&A video above.
- **Reference pages** (`src/lib/video-editor/reference.ts`): client sites (SiteGround, Cloudflare) show a captcha to the sidecar's datacenter IP, so MagnetOS reads `referenceUrl` itself at each turn and puts the text (≤ 15k chars, "## " headings) plus image URLs in the prompt's REFERENCE section: our own `BlogPost` by `wpUrl` first (no network), then `/wp-json/wp/v2/{posts,pages}?slug=` (with the client's Blog WordPress login when the host matches), then the page with a browser UA unless it's a bot check (`looksBlocked`), then Jina Reader (`r.jina.ai/<url>`, fetches from its own servers, free; `JINA_API_KEY` optional for higher limits) since Railway can get the captcha too. Unreadable → a SYSTEM note in the thread, the prompt says so and the agent tries once itself.
- **Client Drive search** (`src/lib/video-editor/client-drive.ts`, migration `20261020000000_video_editor_client_drive`): picking a client in New video stores `VideoProject.clientDriveFolderId` (`clientDriveRoot`: the client's project Drive folder, else `ClientAccount.clientDrive`), and Drive links become optional. The prompt then gets a CLIENT DRIVE section with run-scoped routes `drive/list` (starts in the client's `Media*` folder), `drive/search?q=` (Drive name search, hits kept only if inside the client's folder), `drive/preview/[fileId]` (≤ 640px JPEG; video = Drive thumbnail only, never the file) and `POST drive/pick {fileId}` (adds a `VideoSource` with `pickedByAgent`, same 200 / 4 GB / 2 GB caps, answers the normal `sources/` URL). Every id is checked to sit under the client folder (parent walk, cached), only image/video/audio are listed or picked, and each run is capped at `DRIVE_CALL_CAP` (300) calls (`VideoRun.driveCalls`). Shared guard: `client-drive-route.ts`. Rules for the agent: MAGNETOS.md "Client Drive" (team files first, search where the request points, preview before picking, skip faces / house numbers / plates).
- **Output**: every project gets a NEW folder `<Video Editor folder>/<title>/` in the agency's fixed "Video Editor" Drive folder (`153xKEN33PwW56HStflpKBl99CLwAYhf-`, `resultsFolderId()` in `src/lib/video-editor/sources.ts`; `VIDEO_EDITOR_DRIVE_ROOT` overrides it). Not a setting. `SystemSettings.videoEditorDriveFolderId` is unused. Source folders are never written to. Names `<title> vN (draft).mp4` / `<title> vN.mp4` / `.jpg` / ` sheet.jpg` / ` backup.zip`. Team preview/download proxy: `/api/video/versions/[id]/stream?f=video|thumb|sheet[&download=1]`. Live status: `/api/video/runs/[runId]/events` (in-memory broadcaster; page also polls).
- **Guards**: `SystemSettings.videoEditorEnabled` (admin switch) + `videoEditorDailyRunCap` (default 20 runs per PHT day, all users, edit or final) in `src/lib/video-editor/limits.ts`; automations take priority on the Max subscription. Sources capped by `VIDEO_EDITOR_MAX_FILES` / `_MAX_TOTAL_BYTES` / `_MAX_FILE_BYTES` (200 / 4 GB / 2 GB). Needs a public https `NEXT_PUBLIC_APP_URL` (`src/lib/app-url.ts`): localhost can't run it.
- **Roles**: ADMIN/MANAGER/MEMBER use it (`rejectIfClient`); presets ADMIN/MANAGER (`src/actions/video-presets.ts`, constants client-safe in `presets-shared.ts`, 9 seeds incl. "Blog → Q&A short"; seeds fill an empty table only, so a seed added later goes into a live DB with `npx tsx scripts/add-video-presets.ts "<name>"`); "Allow paid services" per project ADMIN/MANAGER; switch + cap ADMIN (`src/actions/video-editor-settings.ts`). CLIENT never.
- **Models**: `VideoPreset`, `VideoProject`, `VideoSource`, `VideoRun`, `VideoMessage`, `VideoVersion`. Migrations `20261019020000_blog_video_render_started`, `20261019030000_video_editor`, `20261019040000_video_editor_drive_folder`, `20261020000000_video_editor_client_drive`.
- **UI**: `src/components/tools/video/` (`VideoEditorView` tabs Projects / Presets / Settings, `NewVideoDialog`, `VideoProjectView` = `VideoThread` + `VersionPanel`, `useRunProgress` → `condenseFrame`).
- **Not built (phase 2+)**: direct browser uploads, `<hyperframes-player>` live preview before render, HyperFrames Studio, Lambda rendering.

### SEO Autopilot (Tools → SEO Fixes)
Weekly + on-demand per-client scan that finds fixes for a client's **existing** pages and gets them ready to paste; the team applies them by hand (v1 never writes to a client site). Spec: `docs/superpowers/specs/2026-10-27-seo-autopilot-v1-design.md`; plan: `docs/superpowers/plans/2026-10-27-seo-autopilot-v1.md`. Migration `20261027000000_seo_autopilot`.

- **Detection is plain code** (`src/lib/seo-autopilot/`): `gsc.ts` over the magnet `google_search_console` table (read-only) — **title/meta** = page × query pairs at position ≤ 10 under the expected-CTR curve (`src/lib/magnet/ctr-curve.ts`, shared with the GSC tab); **decay** = clicks down ≥ 20% over 3 months vs the same months a year earlier (previous 3 months when < 15 months of data), ≥ 50 prior clicks; **schema** = top pages classified home/contact/service/location (`urls.ts`) and checked by `schema-audit.ts`. `page-reader.ts` reads the live page (HTML only, ≤ 2 MB; bot check → the client's Blog WordPress login, only for a slugged page whose SEO plugin head (`yoast_head`) comes back → else "blocked"; a blocked page never becomes a fix, the client row shows "N pages couldn't be read"). Reads through the WordPress fallback (`source: "wp"`) are used for title/meta only, never to judge schema or decay. Decay pages that are noindex / non-200 / canonicalized elsewhere become **Check indexing** fixes (instructions only). URLs are normalized (`normalizePageUrl`) for dedupe.
- **Selection** (`select.ts`): top N per client by expected gain (`SeoFixConfig.cap`, default 5, 1–20); no new fix of the same type on a page for 60 days after Done; skipped (page, type) suppressed 90 days. The **weekly** scan skips a client with ≥ 10 open fixes ("Paused: N open"); **Scan now** doesn't.
- **Drafting**: one sidecar run per client per scan (`scan.ts` → `runClientOnce`, skill `seo_autopilot` → `magnetos-runner`, prompt seeded by `scripts/seed-seo-autopilot-skill.ts`) using the **`seo-autopilot` Claude Code skill in the `claude-sidecar` repo** (`.claude/skills/seo-autopilot/`, adapted from open-source packs: aaron-marketing-skills Apache-2.0, claude-seo + marketingskills MIT; pinned SHAs + licenses in its `ATTRIBUTION.md` / `LICENSES/`). MCP tools `seo_fix_run_context` / `seo_fix_submit` (`mcp-tools.ts`, `submit.ts`): only candidate keys stored on the scan are accepted; `validate.ts` checks every draft (title ≤ 60, meta 120–160, the top query's words, no dashes / banned words / UK spelling; schema: `@context`, no `aggregateRating`/`review`, no retired types or FAQPage, phone = client phone, hours only when the Brain states them, business name exact, absolute URLs, no placeholders). First submit with errors is rejected; the second stores the valid drafts and drops the rest. Empty Brain → fix marked "Thin client context".
- **Weekly run**: automation key `seo-autopilot` (cron `0 18 * * 1`, seeded **disabled**). `runAutomation` branches by key to `fanout.ts`, which uses Autopilot's own enrollment (`SeoFixConfig.enabled`, on by default; magnet-active clients only) and does **not** require AI Context. Clients run one at a time. Daily cap on sidecar runs (scans that ran the agent + regenerates): `SystemSettings.seoAutopilotDailyRunCap` (default 40 per PHT day, `limits.ts`; ADMIN edits it from the page's "runs today" line). Stale RUNNING scans (> 30 min) are marked failed. Every scan has a `SeoScan` row from the start (Scan now creates it before returning; paused / no GSC data / failures show on the client's row); the weekly fan-out skips a client already being scanned; a partial unique index (one OPEN fix per client + page + type, migration `20261027010000_seo_fix_open_unique`) + `skipDuplicates` stop overlapping scans from queueing a fix twice. The generic Automations "Run now" for this key routes to a scan (`run-client.ts`).
- **Regenerate** (`regenerate.ts`): a one-off `runSidecarPrompt` for one open fix with an optional team note; the new draft goes through the same checks, the old one is kept in `history`.
- **Follow-ups** (`followups.ts`, daily 19:30 UTC tick in `src/lib/scheduler.ts`): Mark done stores a 28-day baseline and checks the page is updated (Live / Not found on page yet, daily for up to 7 tries); 34 days after Done it records before [done−28d, done) vs after [done+3d, done+31d) clicks/CTR/position (query-level for title/meta) → the **Results** tab.
- **UI**: `/tools/seo-fixes` (sidebar → Tools → SEO Fixes; `src/components/tools/seo-fixes/`): Fixes | Results; **Queue / By client** switch (remembered in localStorage), client/type/status filters, Scan now (choose fix types), settings gear (cap + weekly on/off, ADMIN/MANAGER only), fix panel with reason, now vs new + copy buttons + character counts, JSON-LD copy/download + Schema Markup Validator link (not the Rich Results Test: it skips Service schema), honest impact labels (`gainLabelFor` in `instructions.ts`: title/meta = est. clicks/mo, refresh = clicks lost over 3 months, schema = 90-day impressions; only title/meta counts toward "clicks/mo est."), refresh downloads (Word / Markdown / HTML via `GET /api/seo-fixes/[id]/download`), "How to apply" steps per SEO plugin (`instructions.ts`), Mark done / Skip (reason required, fed back to the agent) / Regenerate / Reopen. Actions in `src/actions/seo-fixes.ts`; every team role except the cap/enrollment settings. CLIENT never.
- **v2 (not built)**: SEO Bridge WordPress plugin + one-click apply/undo, IndexNow, internal links + cannibalization fixes, Discord digest.

### Vault Credentials (Vaultwarden)
Every client + agency login lives in the self-hosted **Vaultwarden** on `srv1176248`; MagnetOS saves, reveals (audited, rate-limited) and migrates them but **never stores or returns a password**. Spec: `docs/superpowers/specs/2026-09-28-vault-credentials-design.md`; plan: `docs/superpowers/plans/2026-09-28-vault-credentials.md`.

- **Where client passwords live:** rows in `ProjectOverview.sectionData` credential sections (`allLogins`, `socialMediaAudit`, `social`, `web20` — `CREDENTIAL_SECTIONS` in `src/lib/vault/redact.ts`). A vaulted row has `password: ""` + `vaultItemId`. `OverviewCredential` (unused table) gets `vaultItemId` the same way.
- **Redaction everywhere:** `getProjectOverview`, `GET /api/projects/[id]/overview(+/credentials)`, `GET /api/ext/projects/[id]/overview`, `GET .../social-media-audit` and the `get_project_overview` MCP tool all run through `redactSectionDataString` / `redactCredential` → `password: ""` + `passwordSet`. Never add a read path that returns raw `sectionData`.
- **Save path:** `updateSectionData` (+ the credential routes/actions) → `vaultCredentialRows` (`src/lib/vault/rows.ts`): new/changed passwords → client collection `Clients/<Business>` via the bridge; legacy plaintext moves on the next save; removed rows are only unlinked (audited). Projects without `clientAccountId` can't store passwords ("Link this project to a client first").
- **Reveal:** `revealRowPassword` / `revealCredentialPassword` / `revealAgencyCredential` / `revealVaultEntry` in `src/actions/vault.ts`. Team → any client; CLIENT → only their linked project; `Agency/Tools` → team; `Agency/Company` → ADMIN/MANAGER; `Agency/Restricted` never reachable. 20 reveals/hour/user (in-memory, single replica). `VaultAudit` row written before every reveal.
- **Collections:** `ensureClientVaultCollection` (linked by Vaultwarden id in `VaultCollection`). New clients get theirs at creation via the BullMQ `vault` queue (`enqueueVaultCollection`, called from the 5 `clientAccount.create` sites; worker booted in `instrumentation.ts`); existing clients on demand.
- **UI:** Credentials tab cell (`credential-password-cell.tsx`: 🔒 badge, Reveal 30 s, copy, Open in Vaultwarden for team) + admin "Move to vault" note; **Tools → Vault** (`/tools/vault`, team) with Company / Client logins / Audit (admin) tabs and "Move all to vault".
- **Bridge:** `vault-bridge/` in the `magnetos-claude-sidecar` repo, deployed on `srv1176248` (31.220.63.80, same box as Vaultwarden + claude-sidecar) at `https://vault-bridge.srv1176248.hstgr.cloud` via host-mode Traefik. One localhost `bw serve` unlocked as the service account `seo@magnetmarketingseo.com` (org **Admin** — this Vaultwarden has no Manager role), two bearer tokens (client / agency), create + client-update + reveal routes only, no delete. Code lives in a detached git worktree `/root/magnetos/vault-bridge-src` pinned to `origin/main`; secrets in `/etc/vault-bridge/bridge.env`. Client lib: `src/lib/vault/bridge.ts`. **Setup / recovery runbook: `docs/vault-bridge-setup-runbook.md`.**
- **Not configured** (`VAULT_BRIDGE_URL`/token unset): writes keep plaintext (legacy), reveal reads legacy values, collection jobs no-op — responses are still redacted.

### LSA Auto-Reply
Auto-replies to Google Local Services message leads and follows up until the consumer responds — separate from the read-only LSA reporting above. Writes go through the Google Ads API v22 client (`src/lib/lsa/ads-api.ts`): GAQL reads of `local_services_lead` / `local_services_lead_conversation`, plus `appendLeadConversation` (send) and `provideLeadFeedback` (rate a lead good/bad), all authenticated with `developer-token` + `login-customer-id=<MCC>` headers.

- **Unified ingestion** (`src/lib/lsa/sync.ts` → `syncClientLeads`): the single **read-only** writer of `LsaLead` rows + inbound (consumer) `LsaMessage` rows for **every active** client with an LSA id. Deduped by `googleConversationId`; derives lead state (NEW↔RESPONDED) from Google's conversation; **never sends**. Ingestion is decoupled from replying so messages are viewable whether or not auto-reply is on.
- **Scheduling**: three node-cron ticks registered in `src/lib/scheduler.ts`, implemented in `src/lib/lsa/scheduler.ts` — `tickLsaSync` (`*/10 * * * *`) read-only ingestion for active, **not-enabled** clients (view-only); `tickLsaReply` (`*/2 * * * *`) syncs enabled+active clients then sends the first auto-reply to un-replied NEW leads; `tickLsaFollowups` (`* * * * *`) sends due follow-up steps. (Replaced the old single `tickLsaPoller`.)
- **Models**: `LsaAutomationConfig` (per-`lsaCustomerId` settings), `LsaLead` (one row per Google lead — `status` NEW/RESPONDED/BOOKED/ARCHIVED, follow-up state, `firstAutoReplyAt` = the auto-reply idempotency claim, `lastSyncedAt` = sync/quota bookkeeping), `LsaMessage` (message log; inbound deduped by unique `googleConversationId`).
- **Reply drafter** (`src/lib/lsa/reply-drafter.ts`): Claude Haiku personalizes the configured template against the lead's message + business info, falling back to the raw template on failure or missing API key.
- **UI**: admin/manager config page `/tools/lsa` (`src/components/tools/lsa/LsaAutomationView.tsx`) — enable per client, edit templates/follow-ups/business-hours/alerts, and a per-client **read-only message viewer** (`src/components/lsa/LsaInboxView.tsx`, reusable) with a Refresh button. A per-project **LSA** tab (`ProjectLsaTab.tsx`) shows the inbox, manual replies, and BOOKED/ARCHIVED marking.
- **Guardrails**: **active clients only** (`client_status IS DISTINCT FROM false`; cancelled clients drop out of sync + viewer); off by default per client; `MESSAGE` leads only; a consumer/manual reply stops the follow-up sequence; the first auto-reply is claimed atomically via `firstAutoReplyAt` (`updateMany` count check) so overlapping ticks can't double-send.
- **Honest scope**: `BOOKED`/`ARCHIVED` are MagnetOS-internal statuses only — Google's `lead_status` is read-only and never written. The only writes to Google are `appendLeadConversation` (replies) and `provideLeadFeedback` (rating). MESSAGE leads only; call-lead analysis/auto-rating, missed-call SMS, the project-tab adopting `LsaInboxView`, and actions in the Tools viewer are deferred, not built.

### Project ↔ AI Integration
Members interact with AI from inside the project (PM tool) without ever leaving the project context.

- **Floating ✨ AI button** (`src/components/project/project-chat/FloatingProjectAi.tsx`) — circular FAB stacked above the existing team-chat FAB at `bottom-24 right-6`. Mounted by `src/app/(dashboard)/projects/[projectId]/layout.tsx` so it appears on **every** project sub-page (Board, Settings, subprojects, etc.). On click, opens `ProjectChatSheet` (right slide-over up to `min(960px, 90vw)` wide).
- **Soft access state**: button always shows for project members. If no AI client is linked yet, the sheet opens to an `UnlinkedCta` panel with a link for admins to wire it up. If linked, it lazy-loads the Client Assistant chat.
- **Sheet-based chat**: `ProjectChatSheet` calls `pmLoadAgentChat` server action which returns `{ agent, conversationId, messages, conversations }` for the built-in Client Assistant. Renders `ProjectChatPanel` inside.
- **`ProjectChatPanel`** uses **local-state conversation switching** (no `router.push` / `<Link>`). New conversations and switching between past ones happen in-place — embedded contexts (sheet, dedicated page) all behave the same. The "Back to project" link is conditional on a `backHref` prop the sheet doesn't pass.
- **AI tab redesign** (`ProjectAiTab.tsx`): slim header with hint about the floating button, full-width SendUpdateCard (composer trigger), optional grid of other custom per-client agents, RecentUpdatesPanel, admin-only fold-out for usage + configure links. Recent Conversations panel was removed — chat history lives in the floating sheet's sidebar now.
- **Conversation isolation** is the critical guarantee: `pmListAgentConversations`, `listProjectConversations`, and `requireConversationAccess` ALL filter by `origin=PROJECT_TAB AND projectId=current`. Members never see admin training conversations even when querying with the right agentId. The AGENTS_TAB conversations remain admin-only at `/agents/clients/[id]/conversations`.

#### Recipe: YouTube / video → multi-platform social posts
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

### External API (`/api/ext/*`)
Bearer-auth'd REST surface for automations (Cowork routines, external scripts, etc.). Every route runs through `validateApiKey` in `src/lib/api-auth.ts`, which validates against the `AgentAccessKey` table and stamps `lastUsedAt`. Standard response shape: `{ success: true, data }` / `{ success: false, error }`. All routes documented in detail in `MM-Task-Tracker.md` (markdown) and `src/components/admin/api-docs-content.tsx` (in-app at `/admin/settings` → API Docs).

- **Project setup workflow**: `POST /api/ext/projects` → `POST /api/ext/projects/[projectId]/subprojects` → `POST /api/ext/projects/[projectId]/apply-template` → `PATCH .../overview` → `PUT .../drive-folder`. Each step returns the IDs needed for the next.
- **Tasks / subtasks / attachments / progress / chat-files / drive-files**: full CRUD + read surface scoped to a project → subproject → task.
- **Templates Library** (`src/lib/templates/create.ts` + `src/app/api/ext/templates/`): `POST /api/ext/templates` accepts a fully nested `{ name, createdById, columns?, tasks? }` payload (tasks reference columns by `columnName` — case-insensitive; unknown name → `400`). One Prisma `$transaction`. `GET` list (substring search) and `GET /[templateId]` (full tree) also available.
- **Email Templates Library** (`src/lib/email-templates/create.ts` + `src/app/api/ext/email-templates/`): `POST` creates reusable per-task email templates; body is markdown supporting `{{task_title}}`, `{{task_description}}`, `{{task_url}}`, `{{client_name}}`, `{{client_first_name}}`, `{{agency_name}}` (unknown tokens preserved). Defaults to enabled-only on list; pass `?enabled=false` to include disabled.
- **WhatsApp Send + Discovery** (`src/app/api/ext/whatsapp/`): `POST /api/ext/whatsapp/send-message` sends a text to a client's linked WA group via `sendViaAgentKey` (shared with the MCP tool — see WhatsApp Integration section). `GET /api/ext/whatsapp/clients` returns linked-with-WA clients for discovery. Rate-limited 3/min + 20/hour per (key × client); error codes map to `400` (validation/target), `429` (rate limit, with `retryAfterSec`), `502` (Whapi upstream failure).
- **`validateApiKeyDetails`**: alongside the existing boolean `validateApiKey`, `src/lib/api-auth.ts` also exports `validateApiKeyDetails` which returns `{ id, createdBy: { id, name, email } }` — used by callers that need attribution or rate-limit bucketing.
- **Shared write helpers**: both library endpoints extract the validate-and-write path into `src/lib/{templates,email-templates}/create.ts` so the REST route + MCP tool can never drift. They throw typed `*ValidationError` subclasses with a `statusCode` (`400` / `404`) the route maps to HTTP and the MCP tool maps to `err()`. The WhatsApp send surface follows the same pattern — `sendViaAgentKey` returns a discriminated `AgentSendResult` with a `code` enum; the REST route maps codes to HTTP status, the MCP tool maps codes to `err()`.

### Muse connector (`/api/muse/v1/*`)
Per-client REST API for a client's **Muse** (Meta's personal agent, branded "MagBot"), added as a Muse custom connector (OpenAPI URL + bearer key). Separate from `/api/ext` and the global `AgentAccessKey`. Spec: `docs/superpowers/specs/2026-10-08-muse-connector-design.md`.
- **Keys** (`MuseKey`): one project each; `mmk_live_…` token shown once, stored only as sha256; Bearer header only (no `?api_key=`). Revoke = immediate; Rotate = new key + old one expires in 24h; ≤ 5 active per project. Managed by ADMIN/MANAGER in Project Settings → **Muse connector** (`MuseConnectorCard`, `src/actions/muse-keys.ts`).
- **Pipeline** (`src/lib/muse/pipeline.ts` `withMuse(kind, handler)`): key → project, per-project rate limit (reads 120/min; writes 10/min + 60/h, Redis + memory fallback), optional `Idempotency-Key` replay, 16 KB body cap, `MuseAuditLog` row for every call (incl. 401/429), `no-store` + `nosniff`, errors `{ error: { code, message } }`.
- **Reads** (`reads.ts`): `/me`, `/tasks` (all boards; status derived from column), `/tasks/{id}` (drops `[INTERNAL]` comments), `/client-details` (credential sections removed entirely, `OverviewCredential` never selected), `/forms`, `/knowledge` (`buildClientContext`, never the Brain credentials field). Public `/openapi.json`.
- **Writes** (`writes.ts`): `complete` (moves to the board's Done column + summary/files comment; idempotent; 409 without a Done column), `note`, `stalled` (comment + in-app notification to owner + assignees). Author is the inactive system user `MagBot (Muse)` (`bot-user.ts`). Nothing else is writable.
- Phase 2 (not built): `/skills` served from a separate GitHub skills repo synced into MagnetOS, `/events`, MCP wrapper.

### MCP server (`/api/mcp`)
Single MCP endpoint exposing all the read + write surface above to Claude.ai / Claude Desktop / Claude Code. Same `validateApiKey` check as the REST routes, plus a `?api_key=` query fallback for Claude.ai's connector UI (which doesn't support custom headers). Built with `@modelcontextprotocol/sdk` + `WebStandardStreamableHTTPServerTransport` (stateless, JSON responses).

50 tools (kept in sync with `api-docs-content.tsx`'s visible grid + count badge): `search_projects`, `get_project`, `list_subprojects`, `list_tasks`, `get_task`, `create_task`, `update_task`, `create_subtask`, `update_subtask`, `get_project_progress`, `get_subproject_progress`, `list_completed_tasks`, `list_task_attachments`, `list_chat_files`, `list_drive_files`, `search_drive_files`, `get_project_overview`, `get_project_forms`, `create_template`, `create_email_template`, `create_subproject`, `apply_template`, `assign_project_client`, `set_project_services`, `list_project_services`, `search_analytics_clients`, `get_client_kpis`, `get_client_platform_report`, `send_whatsapp_message`, `list_clients_with_whatsapp`, `read_whatsapp_messages`, `ghl_list_locations`, `ghl_get_location`, `ghl_search_contacts`, `ghl_get_contact`, `ghl_get_pipelines`, `ghl_search_opportunities`, `ghl_list_conversations`, `ghl_get_conversation_messages`, `ghl_list_calendar_events`, `photo_run_context`, `photo_preview`, `photo_submit`, `blog_run_context`, `blog_research_submit`, `blog_photo_preview`, `blog_submit`, `blog_rules_get`, `blog_rules_update`, `seo_fix_run_context`, `seo_fix_submit`, `get_client_ai_context`, `update_client_ai_context`, `set_project_status`. `set_project_status` shares `src/lib/projects/status.ts` (`setProjectStatus`) with the Projects UI's `updateProjectStatus` (CANCELED = cancel; status only, nothing else touched). The two AI Context tools (`src/lib/clients/brain-api.ts`) read/edit the Client Brain from Project Management → Clients (same storage as `updateClientBrain`: `ClientAccount.brain` + the `aiContext` mirror the sidecar reads); per-section `append`/`replace` on fixed or custom sections, optional `expectedUpdatedAt` stale-write check, credentials + imported text never readable/writable. `get_project` returns `ghlLocationId` so an agent can resolve a project → its GHL sub-account. The nine `ghl_*` tools (read-only) are registered by `registerGhlTools(server)` from `src/lib/crm/mcp-tools.ts` — each takes an explicit `locationId` and routes through `crmFetch(locationId, …)` for a per-location OAuth token, so agents can target any connected client sub-account (not just the agency account, unlike HighLevel's hosted MCP + single Private Integration Token). Unconnected location → a friendly "connect it at /admin/integrations/crm" error. See "GHL MCP tools" under the HighLevel section. `create_subproject` + `apply_template` share their write path with the REST routes via `src/lib/subprojects/create.ts` (`createSubproject` / `applyTemplateToSubproject`); `assign_project_client` shares `src/lib/onboarding/assign-client.ts` (`assignClientToProject`) with the `PUT /api/ext/projects/[id]/client` route; `set_project_services` reuses `src/lib/onboarding/services.ts` (`parseServiceSelections` / `addProjectServices`), shared with the `PUT /api/ext/projects/[id]/services` route. `send_whatsapp_message` + `list_clients_with_whatsapp` share `src/lib/whatsapp/agent-send.ts` (`sendViaAgentKey` / `listClientsWithWhatsapp`) with the REST endpoints — the MCP `buildServer(apiKey)` factory now closes over the resolved API key so tool handlers can attribute + rate-limit correctly. Services mirror the marketing-site taxonomy (à-la-carte): a `ServiceCode` is a GROUP (`PACKAGES` = Marketing Packages bundles, `SEO`, `ADS` = Paid Ads, `WEB` = Web & Content, `AUTOMATION` = Automation & CRM, `WEB_OWEN` = internal whitelabel), and each group's `SERVICE_PACKAGES` entries are the individual **offerings** a client can buy. A client holds a SET of offerings — `ClientService` is unique on `(clientAccountId, code, packageKey)`, so several offerings per group are allowed. Onboarding steps live on each offering and are unioned + deduped by `resolveSteps`; cadence/price live per offering (`PackageDef.cadence`, `offeringCadence`). Provisioning payloads accept `{ code, package }` (bare codes still parse to a keyless selection). Adding a new MCP tool: register in `src/app/api/mcp/route.ts`, bump the count + grid in `api-docs-content.tsx`, document in `MM-Task-Tracker.md`. If it's a writer, extract the core write to a shared helper in `src/lib/` and reuse it from both the REST route and the MCP tool (the templates pattern).

## Environment Variables

```env
AUTH_SECRET="your-secret-key"
DATABASE_URL="postgresql://..."
NEXTAUTH_URL="http://localhost:3000"
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# Email — sent via Gmail API (OAuth2). Reuses the Gmail/Drive OAuth
# credentials below (GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET /
# GMAIL_REFRESH_TOKEN / GMAIL_USER_EMAIL). When those are unset, email
# sending is a silent no-op. No Resend / EMAIL_FROM env vars are used.

# Cron security - optional (used by /api/email/digest route auth)
CRON_SECRET="your-cron-secret"

# AI task enrichment - optional, falls back to raw message text if not set
ANTHROPIC_API_KEY="sk-ant-..."

# AI Agents — embeddings (one of these required for KB ingestion)
VOYAGE_API_KEY="pa-..."        # preferred — voyage-3
OPENAI_API_KEY="sk-..."        # fallback — text-embedding-3-small @ 1024 dim

# AI Agents — self-hosted transcription (faster-whisper on the sidecar VPS).
# When BOTH are set, KB audio/video is transcribed there instead of the OpenAI
# Whisper API (no per-minute cost, no 25 MB cap). Unset → falls back to the
# OpenAI whisper-1 path (needs OPENAI_API_KEY). URL is the origin only (no
# /transcribe suffix). Service lives in the magnetos-claude-sidecar repo
# (transcribe-service/, co-deployed with the Claude Code sidecar).
TRANSCRIBE_SERVICE_URL="https://transcribe.magnetos.io"
TRANSCRIBE_SERVICE_TOKEN="..."

# AI Agents — agency identity, used in client update emails
AGENCY_NAME="Magnet Marketing SEO"   # appears as the email sign-off

# Analytics — read connection to the magnet source-of-truth Postgres.
# When unset, the /analytics page renders a "not configured" banner and skips queries.
MAGNET_DATABASE_URL="postgresql://reader:***@host:5432/magnet"

# Analytics admin writes — optional. When set, /analytics/clients edits/inserts use this
# write-capable role. Falls back to MAGNET_DATABASE_URL if unset (so upgrading the
# existing user's role works with no extra config).
MAGNET_DATABASE_URL_WRITE="postgresql://writer:***@host:5432/magnet"

# Analytics — Google Local Services API (LSA) live KPIs.
# When any of these are missing, the LSA KPI panel renders a
# "Not configured" notice; the magnet-DB-driven LSA sub-cards still work.
GOOGLE_ADS_CLIENT_ID="..."
GOOGLE_ADS_CLIENT_SECRET="..."
GOOGLE_ADS_REFRESH_TOKEN="..."       # must include adwords scope
GOOGLE_LSA_MANAGER_CUSTOMER_ID="6530692280"
# Required for LSA Auto-Reply (the Google Ads API v22 write path —
# appendLeadConversation / provideLeadFeedback — used by src/lib/lsa/ads-api.ts).
# NOT required for the read-only Local Services API report above, which only
# needs OAuth2. Confirmed working against the live account.
GOOGLE_ADS_DEVELOPER_TOKEN="..."

# Analytics — Bing Webmaster Tools (Bing Search Console section).
# When unset, the Bing section renders a "not configured" notice and skips
# the network call. Get a key at https://www.bing.com/webmasters → Settings
# → API Access. Cached for 1 hour per site in-process.
BING_WEBMASTER_API_KEY="..."

# Analytics — Site Health (Core Web Vitals via PageSpeed Insights). Free key
# from Google Cloud → enable "PageSpeed Insights API" → Credentials → API key.
# When unset, the Site Health tab renders "not configured". Cached 12h per
# (site, strategy: mobile/desktop).
PAGESPEED_API_KEY="AIza..."

# HighLevel (GHL) integration — OAuth Marketplace app credentials.
# When CLIENT_ID / CLIENT_SECRET are unset, /admin/integrations/crm renders
# a setup checklist instead of an install button. Create the app at
# https://marketplace.gohighlevel.com/ → Manage → Secrets. The Redirect
# URL whitelist in the portal must include
# ${NEXT_PUBLIC_APP_URL}/api/integrations/crm/oauth/callback — HighLevel
# rejects any redirect URL containing "ghl", "highlevel", or
# "leadconnector", which is why every public route path uses "crm".
GHL_CLIENT_ID="..."
GHL_CLIENT_SECRET="..."
# HMAC shared secret for verifying inbound webhooks. Generate on the same
# Secrets page (Shared secret → Generate key). Required only when wiring
# webhooks (Phase 2) — leave unset until then.
GHL_WEBHOOK_SECRET="..."

# Prisma migrations — separate shadow DB on the same VPS
SHADOW_DATABASE_URL="postgresql://magnet:***@145.79.0.25:5432/mm_shadow"

# Gmail OAuth (also used for Google Drive)
GMAIL_CLIENT_ID="..."
GMAIL_CLIENT_SECRET="..."
GMAIL_REFRESH_TOKEN="..."
GMAIL_USER_EMAIL="..."

# AI Image Generation — optional. Keys are usually managed in-app at
# /agents/settings (encrypted in the ApiKey table); these env vars are only
# fallbacks for the very first boot before any key is configured.
GOOGLE_GEMINI_API_KEY="..."          # for Gemini 2.5 Flash Image (Nano Banana)
# OPENAI_API_KEY is reused for gpt-image-1 / DALL·E 3 — same key as the LLM.

# Drive root where AI-generated images live. Per-project subfolders are
# auto-created inside this folder on first generation. INTENTIONALLY
# separate from the attachment root so visual-asset libraries don't mix
# with task files. Falls back to Drive root when unset. Admin can also
# override at /agents/settings (Image Generation section).
GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID="..."

# Inbox → Email Tasks (Cowork routine + Discord)
# The bearer token Cowork uses to call /api/inbox/*. Generate with
# `openssl rand -hex 32`. Required for the inbox routine to work.
INBOX_API_TOKEN="..."

# Discord webhook for new email-task notifications. Missing = silent
# no-op (Discord notifications skip; task creation still works).
DISCORD_WEBHOOK_EMAIL_TASKS="https://discord.com/api/webhooks/..."

# Discord webhook for meeting-notes routine. POSTs to /api/inbox/tasks
# from that routine include notifyChannel="meeting-notes" so they route
# here instead of the email-tasks channel. Missing = silent no-op.
DISCORD_WEBHOOK_MEETING_NOTES="https://discord.com/api/webhooks/..."

# Discord webhook for new/replied LSA leads. Missing = silent no-op.
DISCORD_WEBHOOK_LSA_LEADS="https://discord.com/api/webhooks/..."

# Discord webhook for new GBP reviews (Reputation Manager alerts, negatives
# first). Missing = silent no-op.
DISCORD_WEBHOOK_GBP_REVIEWS="https://discord.com/api/webhooks/..."

# Blog local posts: Google Maps Embed API key (free) for the map on LOCAL posts.
# Visible in page HTML: restrict it to the Maps Embed API. Unset → the "Find us on
# Google" link only.
GOOGLE_MAPS_EMBED_API_KEY="AIza..."

# Blog & Social video embeds: YouTube Data API v3 key (read-only; lists a client's
# uploads). Falls back to GOOGLE_API_KEY. Unset → the writer gets no videos.
YOUTUBE_API_KEY="AIza..."

# Blog YouTube upload: a separate Google OAuth web client (YouTube Data API v3
# enabled). Redirect URI: ${NEXT_PUBLIC_APP_URL}/api/integrations/youtube/oauth/callback.
# Unset → Connect YouTube is disabled. A project created after 2020-07-28 needs
# YouTube's API audit, else uploads are forced private.
GOOGLE_YOUTUBE_CLIENT_ID="..."
GOOGLE_YOUTUBE_CLIENT_SECRET="..."

# Blog Facebook & Instagram (Reels + posts): a Meta app (Business type) with
# Facebook Login for Business + Instagram. Redirect URI:
# ${NEXT_PUBLIC_APP_URL}/api/integrations/meta/oauth/callback. Unset → Connect
# Facebook is disabled. Team members who connect clients must be app testers
# (standard access) unless the app passed App Review.
META_APP_ID="..."
META_APP_SECRET="..."          # also signs appsecret_proof on every Graph call
META_GRAPH_VERSION="v24.0"     # optional

# Discord webhook for white-label call lead failures. Missing = no-op.
DISCORD_WEBHOOK_AGENCY_LEADS="https://discord.com/api/webhooks/..."

# Discord webhook for the Monthly highlights automation's end-of-run summary
# (set the automation's Discord channel to "monthly-highlights"). Missing = no-op.
DISCORD_WEBHOOK_MONTHLY_HIGHLIGHTS="https://discord.com/api/webhooks/..."

# Discord webhook for the Blog & Social automation run digest. Missing = no-op.
DISCORD_WEBHOOK_BLOG_SYNDICATION="https://discord.com/api/webhooks/..."

# Video editor (Tools → Video editor). Optional override of the fixed "Video Editor"
# Drive folder where edited videos are saved. Source caps + the sidecar run timeout
# (keep STUDIO_RUN_TIMEOUT_MS equal to the sidecar's). Discord run digest optional.
VIDEO_EDITOR_DRIVE_ROOT="<drive folder id>"
VIDEO_EDITOR_MAX_FILES=200
VIDEO_EDITOR_MAX_TOTAL_BYTES=4294967296
VIDEO_EDITOR_MAX_FILE_BYTES=2147483648
STUDIO_RUN_TIMEOUT_MS=3600000
DISCORD_WEBHOOK_VIDEO_EDITOR="https://discord.com/api/webhooks/..."

# Reserved for future wiring — not used in v1. The notifier supports
# these channels but the call sites aren't built yet.
# DISCORD_WEBHOOK_CLIENT_REQUESTS="..."
# DISCORD_WEBHOOK_WHATSAPP_TASKS="..."

# Vault (Vaultwarden via vault-bridge on srv1176248). Unset → legacy plaintext
# writes, reveal reads legacy values, no collections created. Responses are
# always redacted regardless.
VAULT_BRIDGE_URL="https://vault-bridge.srv1176248.hstgr.cloud"
VAULT_BRIDGE_TOKEN="..."          # collections, client logins, client reveal
VAULT_BRIDGE_AGENCY_TOKEN="..."   # company list + reveal only (different secret)
VAULTWARDEN_WEB_URL="https://vaultwarden-g3bj.srv1176248.hstgr.cloud"

# Stripe — live billing status on the Clients Page (/analytics/clients).
# When unset, the Clients Page falls back to manually-entered billing pills
# (silent no-op). Read-only usage: subscriptions + invoices + customer
# delinquency, batched and cached ~10 min.
STRIPE_SECRET_KEY="sk_live_..."
# Reserved for the future webhook phase (real-time push) — unused today.
# STRIPE_WEBHOOK_SECRET="whsec_..."
```

**Deployment:** App runs on **Railway** (Docker). `vercel.json` crons do **not** run — email digests are scheduled via `node-cron` inside `instrumentation.ts`.

**Note:** Google Drive integration reuses the Gmail OAuth credentials (`GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`). The refresh token must include the `https://www.googleapis.com/auth/drive.file` scope in addition to Gmail scopes.

## Conventions

- **Path alias:** `@/*` maps to `src/*`
- **TypeScript:** Strict mode enabled
- **Components:** PascalCase filenames
- **Functions/variables:** camelCase
- **Other files:** kebab-case
- **Prisma:** Generated client in `src/generated/prisma/`

## Authentication

NextAuth.js with Credentials provider:
- Passwords hashed with bcryptjs
- JWT session strategy
- Protected routes check `auth()` and redirect to `/login` if unauthenticated

## UI / Theming Conventions

The app supports both **dark mode** (primary aesthetic) and **light mode** (neutral whites). Always design and verify in both.

> **For new UI work, read [`docs/ui-patterns.md`](docs/ui-patterns.md) first.** It documents the full design system. **Match these patterns when adding any new surface so the app stays cohesive.**

### App canvas theme (dark mode — applies to every dashboard page)

The dashboard `<main>` carries an `app-canvas` class (`src/app/(dashboard)/layout.tsx`). In dark mode this class:
1. Paints the **SEO Command Dashboard atmosphere** — corner radial glows (teal top-left, navy top-right, soft amber center) + a faint grid texture, both painted on `body::before` / `body::after` with `position: fixed` so they stay anchored to the viewport as you scroll. (Painted on body pseudos, not on `<main>`, so they never create a containing block for `position: fixed` descendants — which would break the floating AI button's right-side anchor.)
2. **Redefines the shadcn design tokens** (`--background`, `--card`, `--foreground`, `--primary`, `--border`, etc.) to the reference's exact hex values: `#05070b` canvas, `#0b1118` card, `#18cfe3` teal primary, `#173d73` navy secondary, `rgba(220,226,222,0.12)` hairline border. **Every Tailwind utility used by child components (`bg-card`, `border-border/60`, `text-foreground/[0.08]`) automatically inherits the palette.**
3. Provides component class hooks (all rules live in `globals.css` under `.dark .app-canvas` or `.dark .sidebar-panel`):
   - `.analytics-card-elevated` — full lifted panel (KPI tiles, hero cards). Reference's `.metric-card` recipe: 150° teal→white gradient over translucent navy, 8px radius, hairline border, 22px backdrop blur, deep shadow.
   - `.analytics-card-container` — same chrome as `elevated`, used for cards that contain sub-cards.
   - `.analytics-subcard` — inner sub-card (metric tiles, chart wraps, breakdown boxes). Reference's `.data-card` recipe.
   - `[data-slot="card"]` — every shadcn `<Card>` inside scope picks up the panel chrome automatically.
   - `table` / `thead` / `tbody` — reference's uppercase headers + hairline row dividers + `rgba(255,255,255,0.04)` hover.
   - `input` / `select` / `textarea` — reference's translucent panel inputs.
   - `.sidebar-panel` — left-rail chrome (see "Sidebar / left rail" below).
   - `.sidebar-active-highlight` — active nav item highlight (teal→navy gradient + inset glow + teal hairline border).
   - `.brand-mark` — glowing logo plate (teal radial backdrop + outer halo + inner highlight ring).

**New features / pages get the theme for free** — they're mounted inside `(dashboard)/layout.tsx` which already wraps `<main>` with `app-canvas`. To make a card lift like the reference, use `AnalyticsCard` (`src/components/analytics/AnalyticsCard.tsx`) or any shadcn `<Card>` and it inherits automatically. For inner sub-cards (metric tiles, breakdown boxes), apply the `analytics-subcard` class.

Light mode is **untouched** — the override only fires inside `.dark .app-canvas` / `.dark .sidebar-panel`. Existing light-mode card chrome (PulseCard, etc.) continues to work as documented in `docs/ui-patterns.md`.

**Charts**: `AreaSparkline` and `DualLineChart` in `src/components/analytics/charts.tsx` ship smooth Catmull-Rom curves + an SVG Gaussian-blur glow filter for the reference's luminous line look. Default `height` is 380px for area charts so the 3:1 reference aspect ratio holds on wide containers.

### Sidebar / left rail

The dashboard layout (`src/app/(dashboard)/layout.tsx`) places the `<Sidebar />` as a **full-viewport-height left rail** — sibling of `(Navbar + main)`, not stacked below the navbar. The sidebar's own header (brand + collapse button) sits flush with the top of the screen at `h-14`, matching the navbar's height to its right.

- **Brand lives in the sidebar header.** Expanded: glowing 44px logo plate + "MagnetOS" wordmark + collapse button. Collapsed (52px wide rail): 34px logo plate stays visible (clickable → `/dashboard`), with the expand button on a short row beneath it. The mobile drawer mirrors the expanded brand at the top. **The navbar no longer carries the brand** — moving it preserves visual hierarchy and lets the sidebar own the chrome.
- **Panel chrome** (`.dark .sidebar-panel`): near-black `#05070b` base + 180° gradient `linear-gradient(rgba(5,9,14,.95), rgba(8,13,17,.92))`, `blur(20px)` backdrop, and `inset -1px 0 0 rgba(24,207,227,.08)` teal inner edge on the right.
- **Active nav highlight** (`.dark .sidebar-panel .sidebar-active-highlight`): teal→navy gradient `linear-gradient(90deg, rgba(24,207,227,.14), rgba(23,61,115,.22))` + `inset 0 0 16px rgba(24,207,227,.10)` glow + `rgba(24,207,227,.28)` 1px border. Every nav row carries `border border-transparent` as a base so the highlight border paints without layout shift. Hover on non-active rows gets a softer version of the same gradient.
- **Brand mark glow** (`.dark .sidebar-panel .brand-mark`): teal radial backdrop `radial-gradient(circle at 50% 50%, rgba(24,207,227,.22), rgba(5,7,11,.94) 70%)` + outer `0 0 20px rgba(24,207,227,.22)` halo + inner `inset 0 0 14px rgba(220,226,222,.08)` highlight. Scoped to `.dark .sidebar-panel` — landing/auth surfaces stay unaffected. The `BrandLogo` component takes a `markPx` prop so callers can size the mark independently of the wordmark.

### Color tokens (Tailwind v4 `@theme inline` in `src/app/globals.css`)
- All theme colors are `oklch`. CSS variable-based — never hardcode hex / `rgb` / `rgba` values for theme-aware UI.
- Dark `--background`: `oklch(0.115 0.045 248)` (deep navy). Light `--background`: `oklch(0.99 0 0)` (pure neutral white, zero chroma).
- Use semantic tokens: `text-foreground`, `text-muted-foreground`, `bg-background`, `bg-card`, `bg-muted`, `border-border`, `text-primary`, `text-accent`, `text-destructive`.
- For relative colors / opacity: `oklch(from var(--primary) l c h / 0.16)` is the pattern, or Tailwind's slash syntax `bg-primary/12`.
- **NEVER** use `rgba(255, 255, 255, X)` — it disappears in light mode. Use `text-foreground/X` or `bg-card/X` instead.

### Brand & gradient
- `.bg-brand-gradient`, `.text-brand-gradient`, `.border-brand-gradient` are defined in `globals.css` for primary CTAs and accent text.
- Sparkles icon (`Sparkles` from lucide) signals AI / agents context — used as eyebrow before titles and on built-in assistant indicators.

### Typography
- **Plus Jakarta Sans** (`next/font/local`, weights 400-800). Loaded in `src/app/layout.tsx` from the files in `src/app/fonts/`. Don't go back to `next/font/google`: a failed font download fails the whole Railway build.
- Body: 13–14 px. Section headers: 15–16 px, `font-semibold tracking-tight`. Page titles: 24–30 px `font-bold`.
- Tabular numbers (`tabular-nums`) on all numeric stats / counters.

### Component patterns
- **Cards**: `rounded-2xl border border-border/60 py-6 shadow-xs` (default in `src/components/ui/card.tsx`). Use `!py-0` when controlling padding inside the card body.
- **Header pattern**: icon chip (`h-9 w-9 sm:h-11 sm:w-11 rounded-xl bg-X/12 ring-1 ring-inset ring-X/20`) + sparkles-eyebrow uppercase tracking-wide label + title + subtitle.
- **Stat cards**: corner glow (`pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-50 bg-X/15`) + ArrowRight on hover when card is a link.
- **Chips / pills / badges**: `bg-X/12 text-X ring-1 ring-inset ring-X/25`. Semantic color map:
  - `primary` (electric blue) — neutral / agent / RAG
  - `emerald` — success / active / conversations / cost
  - `amber` — warnings / tools / tokens
  - `rose` — destructive / memory / forbidden
  - `accent` — knowledge base / RAG / docs
  - `sky` — preferences
- **Section header pattern (cards w/ inner header)**: small icon chip + title + optional pill (e.g. "6 active") + secondary muted-foreground description on the right.
- **Empty states**: centered icon chip + bold "No X yet" + muted explainer + primary CTA.

### Layout / scroll
- Dashboard shell (`src/app/(dashboard)/layout.tsx`): `<Sidebar>` is a **full-viewport-height left rail** (sibling of navbar+main, not below navbar). `<Navbar>` is `h-14` and sits to the right of the sidebar, above `<main>`. The brand lives **only in the sidebar header** — don't reintroduce it in the navbar.
- `globals.css` has a global `html, body { height: 100%; overflow: hidden; }` rule. The dashboard's `<main className="app-canvas flex-1 overflow-auto">` is the **only** scroll container. Don't add `overflow-auto` on outer page wrappers — anything that needs its own scroll must be a fixed-height sub-container with explicit `min-h-0`.
- Atmosphere (radial glows + grid texture) is painted on `body::before` / `body::after` with `position: fixed`. **Do not paint atmosphere on `<main>`** — `background-attachment: fixed` on a scroll container creates a Chrome compositing context that contains `position: fixed` descendants, which breaks anchored floating elements (FAB, modals).
- Uploads (`/uploads/`) are gitignored. KB docs and skill-test files persist on the Railway container's disk; they're not synced anywhere yet.

### Light vs dark guardrails
- Light-mode atmosphere (`body::before` blue radial) is set to `transparent`. Don't reintroduce.
- Light-mode dims corner blobs via `:root:not(.dark) .pointer-events-none[class*="blur-3xl"] { filter: saturate(0.55) brightness(1.04); }` — keep that rule.
- Sidebar in light mode matches the canvas (`oklch(0.985 0.002 250)`) — Linear-style, not contrasty.
- Logo uses `mix-blend-mode: multiply` + `filter: brightness(0.7) contrast(1.15)` in light, `screen` in dark (`src/components/shared/brand-logo.tsx`). Don't change unless asked.
- For utility pills that should stand off the canvas, use `bg-muted/85 dark:bg-card/40` (different surface per theme).

## Dev Workflow

### Reuse before building
Before designing or planning any new feature, skill, prompt or integration, **search GitHub (and the web) for open-source projects and Claude Code skills that already do it**. Check our own skills too (`.claude/skills/` here and in the `claude-sidecar` repo). Compare the options (fit for local-service SEO clients, license, stars and activity, how much would need trimming) against building it ourselves, and say which you recommend and why. Prefer adapting a proven project or skill: vendor a pinned snapshot, keep its LICENSE/NOTICE + attribution, and trim it to our use. Write from scratch only when nothing suitable exists or adapting would cost more than building.

### Branches
- `main` — production / PR target.
- `staging` — pre-production gate. Feature branches merge here first (fast-forward when possible).
- `ai_feature` — current working branch for AI Agents module + UI polish work.

### Commits
- Lowercase prefixes: `feat:`, `feat(scope):`, `fix:`, `design:`, `refine:`, `chore:`, `docs:`. Match the recent log when in doubt.
- Keep messages short; explain *why* in the body when helpful.
- Always include the trailer: `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>` (when Claude is paired).
- **Never commit unless explicitly asked.** Prefer staging specific files (`git add path/to/file`) over `git add .`.

### Pushing
- Local merges to `staging` are fine without confirmation. **Never push to `origin/staging` or `origin/main` without explicit user approval** — pushing is observable to others.
- Never force-push (`--force`, `--force-with-lease`) without explicit instruction.

### Verification
- For UI changes: open the page in a browser (npm run dev → localhost:3000) and visually verify in **both** light and dark modes before reporting done.
- For type-safety: `npx tsc --noEmit` is the cheap check.
- For lint: `npm run lint`.
