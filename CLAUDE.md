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
- In-app notifications, reminders, and browser push support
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
- **AI:** @anthropic-ai/sdk (Claude Haiku for task enrichment)
- **Scheduler:** node-cron (in-process cron for Railway deployment)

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
  - `api/` - API routes (NextAuth, email, WhatsApp SSE feeds)
  - `api/whatsapp/` - QR stream, status, groups, link/unlink, SSE feed
- **src/actions/** - Server actions for all data mutations
- **src/components/** - React components
  - `ui/` - shadcn/ui components
  - `board/` - Kanban board components
  - `task/` - Task modal, subtasks, comments
  - `project/` - Project cards and modals
  - `shared/` - Navbar, sidebar, avatar
  - `chat/` - Floating chat widget (team + WhatsApp tabs)
  - `admin/` - Admin settings components (WhatsApp pairing UI)
- **src/stores/** - Zustand stores (board-store.ts)
- **src/lib/** - Utilities (auth config, prisma client, helpers)
  - `whatsapp/` - baileys connection, message handler, SSE broadcaster, AI agent
  - `scheduler.ts` - node-cron jobs (email digests)
- **src/types/** - TypeScript type definitions
- **prisma/** - Schema, migrations, seed script
- **instrumentation.ts** - Server startup: WhatsApp auto-connect + scheduler boot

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
