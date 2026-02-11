# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

MM Task Tracker - A Kanban-style task management application built with Next.js 16, React 19, TypeScript, and Prisma. Features drag-and-drop task management, team collaboration, subtasks, comments, and JWT-based authentication.

**Demo accounts:** (all use password: `password123`)
| Email | Role | Description |
|-------|------|-------------|
| admin@example.com | Admin | Full system access, owns Mobile App project |
| manager@example.com | Manager | Owns Website Redesign project |
| client@example.com | Client | Owns Marketing Campaign project |
| employee1@example.com | Member | John Employee - assigned to multiple projects |
| employee2@example.com | Member | Jane Employee - assigned to multiple projects |

Legacy accounts (still work):
- demo@example.com / password123 (Admin)
- test@example.com / password123 (Member)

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
- **Database:** Prisma 7 + Supabase (PostgreSQL)
- **Auth:** NextAuth.js 5 (credentials provider, JWT sessions)
- **State:** Zustand (optimistic UI updates)
- **Forms:** React Hook Form + Zod validation
- **UI:** shadcn/ui (Radix-based), Tailwind CSS 4
- **DnD:** @dnd-kit (drag-and-drop)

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
  - `api/` - API routes (NextAuth)
- **src/actions/** - Server actions for all data mutations
- **src/components/** - React components
  - `ui/` - shadcn/ui components
  - `board/` - Kanban board components
  - `task/` - Task modal, subtasks, comments
  - `project/` - Project cards and modals
  - `shared/` - Navbar, sidebar, avatar
- **src/stores/** - Zustand stores (board-store.ts)
- **src/lib/** - Utilities (auth config, prisma client, helpers)
- **src/types/** - TypeScript type definitions
- **prisma/** - Schema, migrations, seed script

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

Actions check auth via `auth()`, validate inputs, and call `revalidatePath()` for ISR updates.

### Email Notifications
Email notifications are powered by Resend with React Email templates:
- **Instant emails**: Task assignments, due soon, overdue, comments, mentions, project invitations
- **Digest emails**: Daily and weekly summaries of activity
- **Templates**: Located in `src/lib/email-templates/`
- **API routes**: `/api/email/send` (process queue), `/api/email/digest` (send digests), `/api/email/unsubscribe`
- **Settings**: Users can enable/disable emails and choose frequency (instant, daily, weekly) in notification settings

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
DATABASE_URL="postgresql://postgres:[PASSWORD]@db.[PROJECT-REF].supabase.co:5432/postgres"
NEXTAUTH_URL="http://localhost:3000"
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# Email (Resend) - optional, emails disabled if not set
RESEND_API_KEY="re_..."
EMAIL_FROM="MM Tracker <notifications@yourdomain.com>"

# Cron security - optional
CRON_SECRET="your-cron-secret"
```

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
