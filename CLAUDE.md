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
- **Database:** Prisma 7 + PostgreSQL (hosted on Railway)
- **Auth:** NextAuth.js 5 (credentials provider, JWT sessions)
- **State:** Zustand (optimistic UI updates)
- **Forms:** React Hook Form + Zod validation
- **UI:** shadcn/ui (Radix-based), Tailwind CSS 4
- **DnD:** @dnd-kit (drag-and-drop)
- **WhatsApp:** @whiskeysockets/baileys v7 (WebSocket-based WA client)
- **AI:** @anthropic-ai/sdk, OpenAI SDK, OpenRouter (multi-provider for AI Agents module). Claude Haiku used for WhatsApp task enrichment and as utility model in agents.
- **Vector / RAG:** pgvector (`vector(1024)`) for knowledge base embeddings
- **Background jobs:** BullMQ + Redis (ingestion, memory extraction, skill execution workers booted from `instrumentation.ts`)
- **Scheduler:** node-cron (in-process cron for Railway deployment)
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
- **src/stores/** - Zustand stores (board-store.ts)
- **src/lib/** - Utilities (auth config, prisma client, helpers)
  - `whatsapp/` - baileys connection, message handler, SSE broadcaster, AI agent
  - `agents/` - AI Agents core: agent-loop, prompt-builder, providers (anthropic/openai/openrouter), tools (registry, project-tools, self-management, web-search), retrieval (RAG), memory (extractor, summarizer), skills (executor, sandbox), ingestion (chunker, extractors, pipeline), embeddings, queue, workers, cost-calculator, model-constants, security/crypto
  - `scheduler.ts` - node-cron jobs (email digests)
- **src/types/** - TypeScript type definitions (`agents.ts` for the agents module)
- **prisma/** - Schema, migrations, seed script
- **instrumentation.ts** - Server startup: WhatsApp auto-connect + scheduler boot + BullMQ workers (ingestion / memory / skill)
- **docker-compose.yml** - Local Redis + pgvector-enabled Postgres for development

### Database Models
- **User** - id, email, name, password, role (ADMIN/MEMBER)
- **Project** - id, name, description, ownerId, googleDriveFolderId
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
- **Client** - tenant for the agents module (name, slug, slogan, websiteUrl, primaryColor, etc.)
- **Agent** - per-client agent: name, role, systemPrompt, provider, model, temperature, maxTokens, enableMemory/Rag/ToolUse, isBuiltIn (the always-on Client Assistant)
- **AgentConversation** - clientId + agentId, title, summary; tracks chat sessions
- **AgentMessage** - conversationId, role, content, toolCalls/toolResults, inputTokens/outputTokens/cachedTokens, costCents, modelUsed
- **AgentMemory** - per-client memory (PREFERENCE / CORRECTION / FACT / STYLE_RULE / FORBIDDEN), content, confidence, active flag — auto-extracted after conversations and injected into every agent's context
- **KnowledgeDocument** - per-client doc (URL/PDF/DOCX/XLSX/TXT/VIDEO/AUDIO/IMAGE/PASTED), status (QUEUED/PROCESSING/READY/FAILED), processedAt
- **KnowledgeChunk** - documentId, chunkIndex, content, embedding (`vector(1024)`), tokenCount, contentHash
- **AgentSkill / Skill / SkillRun** - no-code skills with sandboxed execution + run history. Three skillTypes: `PROMPT_ONLY` (one LLM call), `HTTP` (one outbound REST call with SSRF guard), `CHAIN` (sequence of sub-skills with input bindings). Skills carry `inputSchema` (typed fields incl. `string`/`number`/`boolean`/`url`/`file`), optional `sampleInput` for the in-builder Test Run panel, and optional `chainSteps` for `CHAIN` type. URL/file inputs are pre-extracted to text by the executor before template fill (uses the KB extractors: pdf-parse, mammoth, xlsx, ffmpeg + Whisper).
- **ContentOutput** - artifacts produced by agents (writeups, social posts, etc.)
- **AgentAccessKey** - encrypted API keys (AES-256-GCM) for external providers
- **ClientProjectLink** - one project per client, shared by all agents in that client (so the agents can read/write tasks)

### Key Components
- **KanbanBoard** (`src/components/board/kanban-board.tsx`) - Drag-and-drop orchestrator using @dnd-kit
- **TaskModal** (`src/components/task/task-modal.tsx`) - Full task editor with subtasks and comments
- **BoardStore** (`src/stores/board-store.ts`) - Zustand store for optimistic updates

### Server Actions
All mutations go through `src/actions/`:
- `auth.ts` - Sign up, login
- `projects.ts` - Project CRUD, addProjectMembers with invitation emails
- `tasks.ts` - Task CRUD, moveTask with position handling, assignment emails
- `subtasks.ts` - Subtask CRUD
- `comments.ts` - Comment CRUD with @mention detection and email notifications
- `email.ts` - Email queue management, digest sending, unsubscribe handling
- `notifications.ts` - In-app notification CRUD
- `reminders.ts` - Task reminders and user preferences
- `attachments.ts` - File attachments with local/Google Drive storage
- `google-drive.ts` - Google Drive folder configuration per project
- `whatsapp.ts` - WA connection control, group listing, link/unlink project↔group, message fetching, subproject default

Actions check auth via `auth()`, validate inputs, and call `revalidatePath()` for ISR updates.

### Email Notifications
Email notifications are powered by Resend with React Email templates:
- **Instant emails**: Task assignments, due soon, overdue, comments, mentions, project invitations
- **Digest emails**: Daily and weekly summaries — proactively includes overdue tasks and tasks due within 48h, plus any queued reactive emails (comments, mentions)
- **Templates**: Located in `src/lib/email-templates/`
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
  - `/agents/clients/[clientId]/agents/[agentId]` — chat surface (`AgentChat.tsx`)
  - `/agents/clients/[clientId]/agents/[agentId]/settings` — per-agent config
  - `/agents/clients/[clientId]/conversations` — list of all conversations
  - `/agents/clients/[clientId]/knowledge` — KB doc upload + status
  - `/agents/clients/[clientId]/content` — content library
  - `/agents/clients/[clientId]/settings` — client + project link settings
  - `/agents/skills`, `/agents/tasks`, `/agents/settings/api-keys`, `/agents/settings/models`, `/agents/help`
- **Agent loop**: `src/lib/agents/agent-loop.ts` — multi-turn loop with tool use, RAG retrieval, memory injection, prompt caching, cost accounting per message
- **Providers**: `src/lib/agents/providers/{anthropic,openai,openrouter}.ts` — unified interface with fallback support
- **Tools**: `src/lib/agents/tools/registry.ts` collects: project-tools (read/write tasks for the linked project), self-management (memory CRUD), web-search, voice-examples (few-shot from Content Library), draft-client-update. Toolbox is gated by per-agent flags (`enableRag`, `enableMemory`, `enableToolUse`); built-in agents additionally get self-management + composer trigger. Attached skills are auto-registered as `skill__<name>` tools by `src/lib/agents/tools/skill-tools.ts` so the agent can call any attached skill mid-chat. Tool calls render in chat via `ToolCallCard`.
- **Skills**: created at `/agents/skills/new` with three types (PROMPT_ONLY / HTTP / CHAIN). `inputSchema` supports typed fields including `url` (auto-fetched + HTML-stripped) and `file` (auto-extracted by MIME via the KB extractors). The skill edit page hosts a **Test Run** panel that auto-generates a form, supports file uploads via `/api/agents/skills/test-upload`, and lets admins save sample inputs for one-click reproduction. Chains use a small binding DSL: `$inputs.<field>`, `$prev`, `$steps[N].output`, or literal.
- **RAG**: pgvector-backed retrieval. Ingestion pipeline chunks docs, embeds via OpenAI, stores in `KnowledgeChunk.embedding`. Retrieved chunks inject into the system prompt at chat time.
- **Memory**: After every conversation, a memory extractor (utility model) reads the transcript and emits typed memories (PREFERENCE/CORRECTION/FACT/STYLE_RULE/FORBIDDEN). Active memories are injected into every subsequent agent prompt for that client.
- **Built-in Client Assistant**: Every client has an auto-created `isBuiltIn: true` agent (✨, OpenRouter `moonshotai/kimi-k2.6`). Surfaced as a floating panel via `ClientAssistantPanel`. Its system prompt lives in `src/lib/agents/assistant-prompt.ts`.
- **Background workers** (`src/lib/agents/workers/`): ingestion (chunk + embed docs), memory (extract after conversations), skill (run no-code skills). Started from `instrumentation.ts`.
- **Costs**: `src/lib/agents/cost-calculator.ts` — per-model pricing. `formatCostCents()` for display.
- **Auth gate**: `requireAdminOrManager()` wraps every server action in `src/actions/agents/` — only ADMIN or MANAGER roles can manage agents.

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

## Environment Variables

```env
AUTH_SECRET="your-secret-key"
DATABASE_URL="postgresql://..."
NEXTAUTH_URL="http://localhost:3000"
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# Email (Resend) - optional, emails disabled if not set
RESEND_API_KEY="re_..."
EMAIL_FROM="MM Tracker <notifications@yourdomain.com>"

# Cron security - optional (used by /api/email/digest route auth)
CRON_SECRET="your-cron-secret"

# AI task enrichment - optional, falls back to raw message text if not set
ANTHROPIC_API_KEY="sk-ant-..."

# Gmail OAuth (also used for Google Drive)
GMAIL_CLIENT_ID="..."
GMAIL_CLIENT_SECRET="..."
GMAIL_REFRESH_TOKEN="..."
GMAIL_USER_EMAIL="..."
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

The app supports both **dark mode** (primary aesthetic — deep navy + electric blue) and **light mode** (neutral whites). Always design and verify in both.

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
- **Plus Jakarta Sans** (next/font, weights 400-800). Loaded in `src/app/layout.tsx`.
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

### Light vs dark guardrails
- Light-mode atmosphere (`body::before` blue radial) is set to `transparent`. Don't reintroduce.
- Light-mode dims corner blobs via `:root:not(.dark) .pointer-events-none[class*="blur-3xl"] { filter: saturate(0.55) brightness(1.04); }` — keep that rule.
- Sidebar in light mode matches the canvas (`oklch(0.985 0.002 250)`) — Linear-style, not contrasty.
- Logo uses `mix-blend-mode: multiply` + `filter: brightness(0.7) contrast(1.15)` in light, `screen` in dark (`src/components/shared/brand-logo.tsx`). Don't change unless asked.
- For utility pills that should stand off the canvas, use `bg-muted/85 dark:bg-card/40` (different surface per theme).

## Dev Workflow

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
