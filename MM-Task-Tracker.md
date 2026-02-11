# MM Task Tracker - Project Documentation

A modern Kanban-style task management application built with Next.js 15, featuring drag-and-drop functionality, real-time updates, and comprehensive task management.

---

## Tech Stack

| Technology | Version | Purpose |
|------------|---------|---------|
| Next.js | 16.x | React framework with App Router |
| TypeScript | 5.x | Type safety |
| Prisma | 7.x | Database ORM |
| SQLite | - | Database (via libSQL adapter) |
| NextAuth.js | 5.x (beta) | Authentication |
| Tailwind CSS | 4.x | Styling |
| shadcn/ui | latest | UI components |
| @dnd-kit | 6.x | Drag and drop |
| Zustand | 5.x | State management |
| bcryptjs | 3.x | Password hashing |

---

## Features Implemented

### Authentication
- [x] User registration with email/password
- [x] User login with credentials
- [x] Password hashing with bcryptjs
- [x] JWT-based session management
- [x] Protected routes (dashboard requires authentication)
- [x] Automatic redirect to login for unauthenticated users
- [x] Email-based user invitations with pre-assigned roles

### Projects
- [x] Create new projects with name and description
- [x] Default columns created automatically (To Do, In Progress, Done)
- [x] Custom column configurations per project
- [x] Project list view with task counts
- [x] Project settings page (rename, delete)
- [x] Project ownership tracking

### Kanban Board
- [x] Visual column-based layout
- [x] Color-coded columns
- [x] Task count per column
- [x] Scrollable columns for many tasks
- [x] Responsive design

### Drag and Drop
- [x] Drag tasks between columns
- [x] Reorder tasks within columns
- [x] Optimistic updates (instant UI feedback)
- [x] Server persistence of task positions
- [x] Visual drag overlay

### Tasks
- [x] Create tasks with quick-add form
- [x] Task title and description
- [x] Priority levels (Low, Medium, High, Urgent)
- [x] Due date assignment
- [x] Assignee selection from project members
- [x] Task detail modal with full editing
- [x] Delete tasks

### Subtasks
- [x] Add subtasks to any task
- [x] Checkbox-style completion toggle
- [x] Progress bar showing completion percentage
- [x] Delete subtasks

### Comments
- [x] Add comments to tasks
- [x] Author attribution with avatar
- [x] Timestamp display (relative time)
- [x] Delete own comments

### UI/UX
- [x] Clean, modern design with shadcn/ui
- [x] Dark mode support (via CSS variables)
- [x] Responsive layout
- [x] Loading states with spinners
- [x] Error handling with user feedback
- [x] User avatars with initials fallback

---

## Database Schema

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│    User     │     │   Project   │     │   Column    │
├─────────────┤     ├─────────────┤     ├─────────────┤
│ id          │────<│ ownerId     │     │ id          │
│ email       │     │ id          │────<│ projectId   │
│ name        │     │ name        │     │ name        │
│ password    │     │ description │     │ position    │
│ image       │     │ createdAt   │     │ color       │
│ role        │     │ updatedAt   │     └─────────────┘
│ createdAt   │     └─────────────┘            │
│ updatedAt   │            │                   │
└─────────────┘            │                   ▼
       │                   │           ┌─────────────┐
       │                   └──────────>│    Task     │
       │                               ├─────────────┤
       └──────────────────────────────>│ id          │
                                       │ title       │
                                       │ description │
                                       │ position    │
                                       │ priority    │
                                       │ dueDate     │
                                       │ columnId    │
                                       │ projectId   │
                                       │ assigneeId  │
                                       │ creatorId   │
                                       └─────────────┘
                                              │
                          ┌───────────────────┴───────────────────┐
                          ▼                                       ▼
                   ┌─────────────┐                         ┌─────────────┐
                   │   Subtask   │                         │   Comment   │
                   ├─────────────┤                         ├─────────────┤
                   │ id          │                         │ id          │
                   │ title       │                         │ content     │
                   │ completed   │                         │ taskId      │
                   │ position    │                         │ authorId    │
                   │ taskId      │                         │ createdAt   │
                   └─────────────┘                         │ updatedAt   │
                                                           └─────────────┘
```

### Enums

**Role:** `ADMIN`, `MANAGER`, `MEMBER`, `CLIENT`

**Priority:** `LOW`, `MEDIUM`, `HIGH`, `URGENT`

---

## Project Structure

```
mm_tasktracker/
├── prisma/
│   ├── schema.prisma          # Database schema
│   ├── seed.ts                # Seed data script
│   └── dev.db                 # SQLite database
├── src/
│   ├── app/
│   │   ├── (auth)/
│   │   │   ├── login/page.tsx
│   │   │   ├── register/page.tsx
│   │   │   └── layout.tsx
│   │   ├── (dashboard)/
│   │   │   ├── dashboard/page.tsx
│   │   │   ├── projects/
│   │   │   │   ├── page.tsx
│   │   │   │   └── [projectId]/
│   │   │   │       ├── page.tsx
│   │   │   │       └── settings/page.tsx
│   │   │   └── layout.tsx
│   │   ├── api/
│   │   │   ├── auth/[...nextauth]/route.ts
│   │   │   └── projects/[projectId]/route.ts
│   │   ├── layout.tsx
│   │   ├── page.tsx
│   │   └── globals.css
│   ├── components/
│   │   ├── ui/                # shadcn components
│   │   ├── auth/
│   │   │   ├── login-form.tsx
│   │   │   └── register-form.tsx
│   │   ├── board/
│   │   │   ├── kanban-board.tsx
│   │   │   ├── board-column.tsx
│   │   │   ├── task-card.tsx
│   │   │   └── add-task-form.tsx
│   │   ├── task/
│   │   │   ├── task-modal.tsx
│   │   │   ├── subtask-list.tsx
│   │   │   └── comment-section.tsx
│   │   ├── project/
│   │   │   ├── project-card.tsx
│   │   │   └── create-project-modal.tsx
│   │   ├── shared/
│   │   │   ├── navbar.tsx
│   │   │   ├── sidebar.tsx
│   │   │   └── user-avatar.tsx
│   │   └── providers.tsx
│   ├── actions/
│   │   ├── auth.ts
│   │   ├── projects.ts
│   │   ├── tasks.ts
│   │   ├── subtasks.ts
│   │   └── comments.ts
│   ├── stores/
│   │   └── board-store.ts
│   ├── lib/
│   │   ├── prisma.ts
│   │   ├── auth.ts
│   │   └── utils.ts
│   ├── types/
│   │   └── index.ts
│   └── generated/
│       └── prisma/            # Generated Prisma client
├── .env
├── package.json
└── tsconfig.json
```

---

## API Routes

| Route | Method | Description |
|-------|--------|-------------|
| `/api/auth/[...nextauth]` | GET/POST | NextAuth.js authentication |
| `/api/projects/[projectId]` | GET | Get project details |

---

## Server Actions

### Auth (`src/actions/auth.ts`)
- `registerUser` - Create new user account
- `loginUser` - Authenticate user

### Projects (`src/actions/projects.ts`)
- `createProject` - Create project with default columns
- `updateProject` - Update project name/description
- `deleteProject` - Delete project and all related data

### Tasks (`src/actions/tasks.ts`)
- `createTask` - Create task in column
- `updateTask` - Update task details
- `deleteTask` - Delete task
- `moveTask` - Move task between columns/positions
- `getTask` - Get task with all relations

### Subtasks (`src/actions/subtasks.ts`)
- `createSubtask` - Add subtask to task
- `toggleSubtask` - Toggle completion status
- `deleteSubtask` - Remove subtask

### Comments (`src/actions/comments.ts`)
- `createComment` - Add comment to task
- `updateComment` - Edit comment content
- `deleteComment` - Remove comment

### Users (`src/actions/users.ts`)
- `createUser` - Create user (admin only)
- `updateUserRole` - Change user role
- `deleteUser` - Delete user account
- `toggleUserActive` - Enable/disable user
- `resetUserPassword` - Reset user password
- `assignUserToProjects` - Assign user to projects

### Invitations (`src/actions/invitations.ts`)
- `sendInvitation` - Create and send invitation email
- `verifyInvitation` - Validate invitation token
- `useInvitation` - Mark invitation as used
- `getPendingInvitations` - List pending invitations
- `revokeInvitation` - Cancel pending invitation
- `resendInvitation` - Resend invitation email

---

## Getting Started

### Prerequisites
- Node.js 18+
- npm

### Installation

```bash
# Install dependencies
npm install

# Generate Prisma client
npx prisma generate

# Push schema to database
npx prisma db push

# Seed with demo data (optional)
npm run db:seed

# Start development server
npm run dev
```

### Demo Account
After running the seed script:
- **Email:** demo@example.com
- **Password:** password123

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start development server |
| `npm run build` | Build for production |
| `npm run start` | Start production server |
| `npm run lint` | Run ESLint |
| `npm run db:seed` | Seed database with demo data |

---

## Environment Variables

```env
# Database
DATABASE_URL="file:./dev.db"

# NextAuth
AUTH_SECRET="your-secret-key"
NEXTAUTH_URL="http://localhost:3000"
```

---

## Key Components

### KanbanBoard (`src/components/board/kanban-board.tsx`)
Main board component that orchestrates drag-and-drop functionality using @dnd-kit. Manages column rendering and task movement with optimistic updates.

### TaskModal (`src/components/task/task-modal.tsx`)
Full-featured task detail view with inline editing for all fields, subtask management, and comment section.

### BoardStore (`src/stores/board-store.ts`)
Zustand store for managing board state with optimistic updates. Provides instant UI feedback while server actions persist changes.

---

## Notification System Specification

### Notification Principles

- **Users (employees)** should never miss work-related actions
- **Managers** are notified of all operational changes
- **Admins** receive oversight + system-critical alerts
- **Clients** receive only external-safe notifications (no internal chatter)

### Role-Based Notification Matrix

| Event | Admin | Manager | User (Employee) | Client |
|-------|-------|---------|-----------------|--------|
| Mentioned in chat | ✅ | ✅ | ✅ | ✅ (client-safe only) |
| Assigned to task | ✅ | ✅ | ✅ | ❌ |
| Assigned to project | ✅ | ✅ | ✅ | ✅ |
| Task created | ✅ | ✅ | ❌ | ❌ |
| Task updated (status, priority) | ✅ | ✅ | Assigned only | ❌ |
| Project updated | ✅ | ✅ | ❌ | ✅ |
| Deadline approaching | ✅ | ✅ | Assigned only | ❌ |
| Deadline overdue | ✅ | ✅ | Assigned only | ❌ |
| Comment added | ❌ | ❌ | Mentioned only | ❌ |
| System / permission changes | ✅ | ❌ | ❌ | ❌ |

### Notification Triggers

#### A. Mentions
- **Trigger:** `@user`, `@manager`, `@client`
- **Notify:** Mentioned role or user
- **Channel:** In-app (always), Email (default ON)
- **Client rule:** Clients only receive mentions in client-visible threads

#### B. Assignments

**Task Assignment:**
- Notify: Assigned User, Manager, Admin
- Email sent to: User, Manager

**Project Assignment:**
- Notify: Added user/client, Manager, Admin
- Email sent to: Added user/client

### Activity → Email Manager Rule

Any activity that creates, updates, or changes deadlines on a task or project sends an email to Manager.

**Included Activities:**
- Task created
- Task status changed
- Task reassigned
- Task deadline added/changed
- Project deadline changed

### Deadline Notification Logic

| Time | Notify |
|------|--------|
| 7 days before | User + Manager |
| 3 days before | User + Manager |
| 24 hours before | User + Manager |
| Overdue | User + Manager + Admin |

- Email sent at each stage
- In-app notification always

### Client Notification Rules

**Clients should NEVER receive:**
- Internal task comments
- Internal status changes
- Internal reassignment notices

**Clients CAN receive:**
- Project assignment
- Project status change (high-level)
- Mention in client-visible chat
- Deadline change (project-level only)

### Notification Channels

#### In-App (Primary)
Used for all roles and all events.

```json
{
  "type": "DEADLINE_WARNING",
  "title": "Deadline approaching",
  "message": "Task 'Prepare Invoice' is due in 24 hours",
  "entity_type": "task",
  "entity_id": "task_22",
  "read": false
}
```

#### Email (Secondary)
Email is sent for:
- Mention
- Assignment
- Deadline
- Task/project change (Manager only)

### Dashboard UI Behavior

**Notification Bell:**
- Badge count (unread)
- Filters: Mentions, Assignments, Deadlines
- Role-aware filtering

**Manager View (Special):**
- All task/project activity
- Deadline timeline
- Overdue escalation alerts

### Edge Rules

- No duplicate notifications
- Batch multiple task updates into 1 email (within 5–10 min)
- Archived projects → no notifications
- Client visibility flag required for all client messages

---

## Future Enhancements (Not Implemented)
- [ ] Google OAuth authentication
- [x] ~~Team collaboration / member invites~~ (Implemented: User Invitations)
- [x] ~~File attachments~~ (Implemented)
- [ ] Task labels/tags
- [x] ~~Due date notifications~~ (Implemented: Smart Reminders)
- [ ] Activity log
- [x] ~~Search and filtering~~ (Implemented: Task Filtering)
- [ ] Keyboard shortcuts
- [ ] Mobile app (React Native)
- [ ] Real-time collaboration (WebSockets)
