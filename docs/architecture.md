# Architecture reference

Moved out of CLAUDE.md. Directory map and key components.

## Directory structure
- **src/app/** - Next.js App Router pages and API routes
  - `(auth)/` - Login and register pages
  - `(dashboard)/` - Protected dashboard, projects, kanban board
  - `(dashboard)/admin/whatsapp/` - WhatsApp QR pairing admin page
  - `(dashboard)/agents/` - AI Agents module (clients, agents, conversations, knowledge, skills, content, tasks, settings, help)
  - `(dashboard)/analytics/` - cross-client marketing analytics. Admin/manager portfolio; CLIENT users get the same UI scoped to their linked magnet client. KPIs, health scoring, per-platform breakdowns. See "Analytics Module" section below.
  - `(portal)/portal/tools/` - Agency portal tool pages: gbp, lsa (with per-account inbox and lead pages), content (plus `media/` route for post images), seo-fixes, map-grids
  - `(dashboard)/tools/` - Team tool pages. gbp, lsa, content and seo-fixes are cross-agency overviews (`gbp/unlinked`, `seo-fixes/all` are team-only views)
  - `(dashboard)/admin/agencies/[agencyId]/tools/[tool]/` - Route that opens an agency's portal tool page for the team
  - `api/` - API routes (NextAuth, email, WhatsApp SSE feeds)
  - `api/whatsapp/` - QR stream, status, groups, link/unlink, SSE feed
  - `api/agents/` - Agent chat (SSE), KB upload, queue events, tool approval
- **src/actions/** - Server actions for all data mutations
  - `portal-tools/` - Agency portal tool page actions (gbp, lsa, content, seo-fixes, map-grids): reads with `portalAuth`, writes with `requirePortalWrite`, then tenant ownership, feature, shared helper
  - `agents/` - Per-feature server actions for the AI Agents module (clients, agents, knowledge, conversations, memories, skills, content, queue, activity, assistant, agent-projects, api-keys)
- **src/components/** - React components
  - `ui/` - shadcn/ui components
  - `board/` - Kanban board components
  - `task/` - Task modal, subtasks, comments
  - `project/` - Project cards and modals
  - `tool-pages/` - Shared tool page kit (ToolPageShell, ToolClientsTable, ToolOverview, AddClientsDialog) and per-tool views in `gbp/`, `lsa/`, `content/`, `seo-fixes/`, `map-grids/`
  - `shared/` - Navbar, sidebar, brand-logo, avatar
  - `chat/` - Floating chat widget (team + WhatsApp tabs)
  - `admin/` - Admin settings components (WhatsApp pairing UI)
  - `agents/` - All AI Agents UI: AgentChat, ClientsTable, AgentsTable, ConversationsTable, MemoryList, ActivityFeed, KnowledgeUploadForm, ContentLibrary, SkillBuilder, ClientAssistantPanel (floating), ToolCallCard, etc.
  - `analytics/` - Cross-client marketing analytics: AnalyticsCard (with `elevated`/`container` variants), AnalyticsOverviewView (band + tabs + `overview/` screens), AnalyticsWindowToggle, ClientHealthSection, OverallAnalysisSection, DetailedSections, LeadsSparkline, charts, primitives (SUBCARD_CHROME / MetricTile / Tile / BarRow / AnalyticsDataTable), per-platform sections in `sections/`
- **src/stores/** - Zustand stores (board-store.ts)
- **src/lib/** - Utilities (auth config, prisma client, helpers)
  - `whatsapp/` - baileys connection, message handler, SSE broadcaster, AI agent
  - `agency-agents/` - Agency agents: run tokens and agent MCP tools (`mcp/`), sidecar client (`sidecar-run.ts`), chat run flow (`queue.ts`, `worker.ts`, `chat-run.ts`, `chat-events.ts`, `chat-read.ts`, `run-registry.ts`), caps (`usage.ts`), feature keys and launch (`features.ts`, `launch.ts`), deliverable actions (`deliver.ts`). See `.claude/rules/agency-agents.md`
  - `ai-usage/` - Token usage log for every sidecar Claude call (`usage.ts` recorder and result parser, `report.ts` portal and team reports, `alerts.ts` daily Discord alerts). See `.claude/rules/agency-agents.md`
  - `agents/` - AI Agents core: agent-loop, prompt-builder, providers (anthropic/openai/openrouter), tools (registry, project-tools, self-management, web-search), retrieval (RAG), memory (extractor, summarizer), skills (executor, sandbox), ingestion (chunker, extractors, pipeline), embeddings, queue, workers, cost-calculator, model-constants, security/crypto
  - `magnet/` - Analytics core: read-only Postgres pool (`db.ts`), window math + KPI queries (`queries.ts`), per-platform breakdown queries (`detailed-queries.ts`), SEO-weighted health scoring (`health-score.ts`), winners/losers narrative (`analysis.ts`), project↔client mapping (`mapping.ts`), types. **Read-only — never writes back.**
  - `client-access/` - Client access page (`/access/[token]`): link tokens, per-client access rows, targets (agency's own logins), verification, WordPress check, public mapper
  - `tool-pages/` - Tool page readers (`loadGbpPage` etc.), team `*Counts` and `loadToolOverview`, `takeAgencyRunNow` (PortalRunNow 24 h limit), `toolPageHref`
  - `scheduler.ts` - node-cron jobs (email digests)
- **src/types/** - TypeScript type definitions (`agents.ts` for the agents module)
- **prisma/** - Schema, migrations, seed script
- **instrumentation.ts** - Server startup: WhatsApp auto-connect + scheduler boot + BullMQ workers (ingestion / memory / skill)
- **docker-compose.yml** - Local Redis + pgvector-enabled Postgres for development

## Key components
- **KanbanBoard** (`src/components/board/kanban-board.tsx`) - Drag-and-drop orchestrator using @dnd-kit
- **TaskModal** (`src/components/task/task-modal.tsx`) - Full task editor with subtasks and comments
- **BoardStore** (`src/stores/board-store.ts`) - Zustand store for optimistic updates

## Project overview and tech stack (full)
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

### Key Commands

```bash
npm run dev          # Start development server (localhost:3000)
npm run build        # Build for production
npm run start        # Start production server
npm run lint         # Run ESLint
npm run db:seed      # Seed database with demo data
```

### Tech Stack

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


## Authentication

NextAuth.js with Credentials provider:
- Passwords hashed with bcryptjs
- JWT session strategy
- Protected routes check `auth()` and redirect to `/login` if unauthenticated. `auth()` reads the user row on every request, so a switched-off team member is out at once

