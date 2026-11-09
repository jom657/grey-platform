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

## External API (Automation / API Key Auth)

All external API endpoints live under `/api/ext/`. They require an API key in the `Authorization` header:

```
Authorization: Bearer <your-api-key>
```

API keys are managed at `/admin/settings` in the application. On failure, all endpoints return:
```json
{ "success": false, "error": "Invalid or missing API key" }  // HTTP 401
```

---

### Project Setup Workflow

The recommended order for programmatic project setup:

| Step | Action | Endpoint |
|------|--------|----------|
| **1** | Create project | `POST /api/ext/projects` |
| **2** | Create subproject(s) / board(s) | `POST /api/ext/projects/:projectId/subprojects` |
| **3** | Apply template *(optional)* | `POST /api/ext/projects/:projectId/apply-template` |
| **4** | Update Client Details tab | `PATCH /api/projects/:projectId/overview` (session auth) |
| **5** | Link Google Drive folder | `PUT /api/ext/projects/:projectId/drive-folder` |
| **Library** | Manage project templates | `POST /api/ext/templates` · `GET /api/ext/templates` · `GET /api/ext/templates/:templateId` |
| **Library** | Manage email templates | `POST /api/ext/email-templates` · `GET /api/ext/email-templates` · `GET /api/ext/email-templates/:id` |

---

### Step 1 — Create Project

**`POST /api/ext/projects`**

Creates a project with members, **or** — when the same `(clientEmail, name)` already has a project — merges the new services onto it instead of creating a duplicate. Does **not** create subprojects or apply templates.

**Request body:**
```json
{
  "agencyId": "agency_magnet",
  "name": "Acme Corp Website",
  "description": "Full website redesign",
  "ownerId": "clxyz123",
  "clientEmail": "owner@acmecorp.com",
  "memberIds": ["clxyz456", "clxyz789"],
  "departmentIds": ["dept_abc"],
  "services": [{ "code": "SEO", "package": "omni-presence" }, { "code": "WEB", "package": "web-design" }]
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | ✅ | Project name |
| `description` | string | — | Optional description |
| `ownerId` | string | ✅ | User ID of the project owner |
| `agencyId` | string | ✅ (client projects) | The agency the client belongs to. Magnet's own clients use `agency_magnet`. Missing → `400` (nothing defaults to Magnet, so a white-label client can't land under us by omission). Unknown → `400`. A repeat purchase whose existing client is under another agency → `409`. Contact email is optional for white-label clients, required for Magnet's. Not needed for `kind: "INTERNAL"`. |
| `clientEmail` | string | — | The paying client's email (normalized lowercase + trimmed). Combined with `name` into the compound dedup key `<email>::<business name>`. When that key matches an existing project (same client, **same** business name), the call is idempotent — the new `services` merge onto it and the **same** `projectId` returns with `created:false`. A **different** business name for the same client creates a separate project (one client may own many projects). Omit `clientEmail` for legacy create-always. |
| `memberIds` | string[] | — | Additional member user IDs (ignored on the returning-client path) |
| `departmentIds` | string[] | — | Department IDs — all active members are auto-added (ignored on the returning-client path) |
| `services` | (string \| {code, package})[] | — | Purchased services — drives the in-app onboarding wizard. Each entry is a bare code (`"SEO"`) or `{ code, package }`. Codes: `SEO`, `WEB`, `ADS`. Packages — SEO: `foundation`/`maps-domination`/`omni-presence`; WEB: `web-design`/`brand-story`/`brand-foundation`; ADS: `local-service-ads`/`pay-per-click`. Unknown code/package → `400`. |

**Response — new client (`201`):**
```json
{ "success": true, "data": { "projectId": "clxyz001", "created": true, "servicesAdded": 2, "services": ["SEO", "WEB"], "clientAccountId": "cla001", "agency": { "id": "agency_magnet", "name": "Magnet Marketing", "kind": "HOUSE" } } }
```

**Response — returning client, services merged (`200`):**
```json
{ "success": true, "data": { "projectId": "clxyz001", "created": false, "servicesAdded": 1, "services": ["SEO", "WEB", "ADS"] } }
```

> **Why the compound `(email, name)` key?** Email alone is too coarse — it would block a client's legitimate second business. Name alone is unreliable — two real clients can share a name, and one client types it differently each form. Keying on both means: same client + same business name = the duplicate to collapse (merge services); same client + a genuinely different business name = a separate project. The name is normalized (lowercase, whitespace-collapsed), so "Bloom Roofing LLC" vs "bloom  roofing llc" still dedup, while "Bloom Roofing" vs "Bloom Roofing LLC" stay separate. Pass `clientEmail` on every provisioning call for this to engage.

---

**`GET /api/ext/projects/:projectId/services`** — list a project's purchased service codes.

**`PUT /api/ext/projects/:projectId/services`** — set/add services after creation (idempotent; never removes). Used by the n8n provisioning automation.

**Request body:**
```json
{ "services": ["SEO", "GBP"] }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `services` | string[] | ✅ | Service codes (see valid list above). Unknown codes → `400`. |

**Response `200`:**
```json
{ "success": true, "data": { "services": ["GBP", "SEO"], "added": 2 } }
```

---

#### Assign a client to a project

**`PUT /api/ext/projects/:projectId/client`** — assign a client to the project by email.

This is the call n8n makes right after creating the project: it stamps the project's `clientEmail` tag + compound `clientDedupKey` **and** finds-or-creates the CLIENT user account for that email, linking it so the client can see the project in their portal. Idempotent — re-running with the same email is a safe no-op. The user account password stays null (clients sign in via the magic-link portal). Pass `"notify": true` to also send the branded welcome email (the same one the admin "Invite client" button sends), with a button to `/client-login`. One client can be assigned to many projects, as long as each has a distinct business name.

**Request body:**
```json
{ "clientEmail": "owner@acmecorp.com", "name": "Acme Corp", "notify": true }
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `clientEmail` | string | ✅ | Client's email. Normalized (lowercase + trimmed). Becomes the project's `clientEmail` tag, feeds the compound `clientDedupKey` (with the project's name), and is the linked CLIENT account's login. |
| `name` | string | — | Display name used **only** when a brand-new CLIENT account is created for this email. (The dedup key uses the **project's** name, not this field.) |
| `notify` | boolean | — | When `true`, send the branded magic-link welcome email to the client (portal link prefilled with their email). Non-fatal — a send failure never fails the call. Silent no-op if Gmail OAuth env vars are unset. Defaults to `false` (no email). |

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "projectId": "clxyz001",
    "clientEmail": "owner@acmecorp.com",
    "clientUserId": "clu_abc",
    "accountCreated": true,
    "emailSent": true,
    "clientUsers": [{ "id": "clu_abc", "email": "owner@acmecorp.com", "name": "Acme Corp", "isActive": true }]
  }
}
```

**Conflicts (`409`):**
- this client **already has a different project with the same business name** — the response `data.projectId` points at that existing project; reuse it instead. (Assigning the client to a project with a *different* name is fine — one client, many projects.)
- the email belongs to a **non-CLIENT** account (a team member) — pick a different email.

**`GET /api/ext/projects/:projectId/client`** — read the project's assigned client email + linked CLIENT account(s).

**`DELETE /api/ext/projects/:projectId/client?email=owner@acmecorp.com`** — unassign a client: disconnects the CLIENT user from the project and clears the `clientEmail` tag + `clientDedupKey` if that client owned it. The user account itself is never deleted.

---

**`GET /api/ext/projects?q=Acme&limit=20`**

Search projects by exact name (case-insensitive).

| Query param | Description |
|-------------|-------------|
| `q` | *(required)* Exact project name to search |
| `limit` | Max results (1–100, default 20) |

**Response `200`:**
```json
{
  "success": true,
  "data": [
    {
      "id": "clxyz001",
      "name": "Acme Corp Website",
      "description": "Full website redesign",
      "status": "ACTIVE",
      "ownerId": "clxyz123",
      "ownerName": "Jane Smith",
      "createdAt": "2026-02-28T00:00:00.000Z"
    }
  ]
}
```

---

### Step 2 — Create Subproject(s)

**`POST /api/ext/projects/:projectId/subprojects`**

Creates a board (subproject) inside the project. Default columns (To Do, In Progress, Done) are added automatically unless a `templateId` is provided. If `templateId` is provided here, the template is applied immediately to this new subproject (a `templateId` that doesn't resolve returns `404 Template not found` rather than silently seeding default columns).

**Request body:**
```json
{
  "name": "Design Phase",
  "description": "UI/UX work",
  "departmentId": "dept_design",
  "memberIds": ["clxyz456"],
  "templateId": "tmpl_abc"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | ✅ | Board name |
| `description` | string | — | Optional description |
  | `departmentId` | string | — | Assign a department to this board |
| `memberIds` | string[] | — | Board-specific members |
| `templateId` | string | — | Apply a template to this board on creation |

**Response `201`:**
```json
{ "success": true, "data": { "subprojectId": "clxyz002", "name": "Design Phase" } }
```

---

**`GET /api/ext/projects/:projectId/subprojects`**

Lists all boards (subprojects) for the project.

**Response `200`:**
```json
{
  "success": true,
  "data": [
    {
      "id": "clxyz002",
      "name": "Design Phase",
      "description": null,
      "position": 0,
      "department": { "id": "dept_design", "name": "Design" },
      "members": [{ "id": "clxyz456", "name": "John Doe", "email": "john@example.com" }],
      "_count": { "tasks": 12, "columns": 3 }
    }
  ]
}
```

---

**`GET /api/ext/projects/:projectId/subprojects/:subprojectId`**

Returns a single subproject with its columns and task counts.

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "id": "clxyz002",
    "name": "Design Phase",
    "columns": [
      { "id": "col1", "name": "To Do", "position": 0, "color": "#6366f1", "_count": { "tasks": 5 } },
      { "id": "col2", "name": "In Progress", "position": 1, "color": "#f59e0b", "_count": { "tasks": 3 } },
      { "id": "col3", "name": "Done", "position": 2, "color": "#22c55e", "_count": { "tasks": 4 } }
    ],
    "_count": { "tasks": 12 }
  }
}
```

---

**`PATCH /api/ext/projects/:projectId/subprojects/:subprojectId`**

Update a subproject's name, description, department, or members.

**Request body (all fields optional):**
```json
{
  "name": "Design & Prototyping",
  "description": "Updated description",
  "departmentId": "dept_design",
  "memberIds": ["clxyz456", "clxyz789"]
}
```

**Response `200`:**
```json
{ "success": true, "data": { "subprojectId": "clxyz002", "name": "Design & Prototyping" } }
```

---

**`DELETE /api/ext/projects/:projectId/subprojects/:subprojectId`**

Deletes the subproject and all its columns and tasks (cascade).

**Response `200`:**
```json
{ "success": true, "data": { "deleted": "clxyz002" } }
```

---

### Step 3 — Apply Template *(optional)*

**`POST /api/ext/projects/:projectId/apply-template`**

Applies a template to a **specific subproject**. Columns are matched by name (case-insensitive) or created if missing. Tasks are cloned from the template with due dates calculated from `dueDays`. Template assignees are auto-added as project members.

**Request body:**
```json
{
  "templateId": "tmpl_abc",
  "subprojectId": "clxyz002"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `templateId` | string | ✅ | ID of the project template to apply |
| `subprojectId` | string | ✅ | ID of the target subproject/board |

**Response `200`:**
```json
{ "success": true, "data": { "projectId": "clxyz001", "subprojectId": "clxyz002", "tasksCreated": 8 } }
```

---

### Templates Library

Templates are reusable column + task scaffolds that can be applied to any subproject via **Step 3**. The endpoints below let automations create and look up templates without going through the UI.

**`POST /api/ext/templates`**

Creates a project template in a single nested call. Columns default to **To Do / In Progress / Done** when omitted. Tasks reference columns by `columnName` (case-insensitive); a task whose `columnName` does not match any column in this template causes a `400`.

**Request body:**
```json
{
  "name": "SEO Onboarding",
  "description": "Standard 30-day onboarding for new local SEO clients",
  "createdById": "clxyz123",
  "columns": [
    { "name": "Backlog", "color": "#6366f1" },
    { "name": "In Progress", "color": "#f59e0b" },
    { "name": "Done", "color": "#22c55e" }
  ],
  "tasks": [
    {
      "title": "Audit GMB profile",
      "description": "Check NAP, categories, services, photos.",
      "columnName": "Backlog",
      "priority": "HIGH",
      "dueDays": 3,
      "assigneeIds": ["clxyz456"],
      "departmentIds": ["dept_seo"],
      "defaultEmailTemplateId": "tmpl_email_audit_done",
      "subtasks": [
        {
          "title": "Verify NAP across listings",
          "description": "Use Advice Local report.",
          "assigneeId": "clxyz456",
          "links": [
            { "url": "https://app.advicelocal.com/...", "title": "Advice Local dashboard" }
          ]
        }
      ]
    }
  ]
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | ✅ | Template name |
| `description` | string | — | Optional description |
| `createdById` | string | ✅ | User ID that owns the template (must exist + be active) |
| `columns` | object[] | — | `{ name, color? }` — defaults to To Do / In Progress / Done if omitted |
| `tasks` | object[] | — | See Task fields below |

**Task fields (per item in `tasks`)**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `title` | string | ✅ | Task title |
| `columnName` | string | ✅ | Must match a column in this template (case-insensitive) |
| `description` | string | — | |
| `priority` | string | — | `LOW` \| `MEDIUM` \| `HIGH` \| `URGENT` (default `MEDIUM`) |
| `dueDays` | number | — | Days from apply-time when due date should land |
| `assigneeIds` | string[] | — | User IDs |
| `departmentIds` | string[] | — | Department IDs — members are folded in at apply-time |
| `defaultEmailTemplateId` | string | — | Per-task email template default |
| `subtasks` | object[] | — | `{ title, description?, assigneeId?, links?: [{ url, title? }] }` |

**Response `201`:**
```json
{
  "success": true,
  "data": {
    "templateId": "tmpl_abc",
    "name": "SEO Onboarding",
    "columnCount": 3,
    "taskCount": 1
  }
}
```

---

**`GET /api/ext/templates?q=&limit=20`**

Search templates by name (substring, case-insensitive). When `q` is empty, returns the most recently updated templates (capped at `limit`).

| Query param | Description |
|-------------|-------------|
| `q` | Substring match against template name (optional) |
| `limit` | Max results (1–100, default 20) |

**Response `200`:**
```json
{
  "success": true,
  "data": [
    {
      "id": "tmpl_abc",
      "name": "SEO Onboarding",
      "description": "Standard 30-day onboarding for new local SEO clients",
      "createdAt": "2026-06-01T00:00:00.000Z",
      "updatedAt": "2026-06-09T12:00:00.000Z",
      "createdBy": { "id": "clxyz123", "name": "Jane Smith", "email": "jane@example.com" },
      "columnCount": 3,
      "taskCount": 8
    }
  ]
}
```

---

**`GET /api/ext/templates/:templateId`**

Returns a single template with the full column + task + subtask + link tree (the same shape used by the `/templates/[id]/edit` page).

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "id": "tmpl_abc",
    "name": "SEO Onboarding",
    "description": "Standard 30-day onboarding for new local SEO clients",
    "createdAt": "2026-06-01T00:00:00.000Z",
    "updatedAt": "2026-06-09T12:00:00.000Z",
    "createdBy": { "id": "clxyz123", "name": "Jane Smith", "email": "jane@example.com" },
    "columns": [
      { "id": "tcol_1", "name": "Backlog", "color": "#6366f1", "position": 0 }
    ],
    "tasks": [
      {
        "id": "ttask_1",
        "title": "Audit GMB profile",
        "description": "Check NAP, categories, services, photos.",
        "priority": "HIGH",
        "dueDays": 3,
        "position": 0,
        "columnId": "tcol_1",
        "templateId": "tmpl_abc",
        "defaultEmailTemplateId": "tmpl_email_audit_done",
        "assignees": [{ "id": "clxyz456", "name": "John Doe", "email": "john@example.com" }],
        "departments": [{ "id": "dept_seo", "name": "SEO" }],
        "defaultEmailTemplate": { "id": "tmpl_email_audit_done", "name": "Audit complete" },
        "subtasks": [
          {
            "id": "tsub_1",
            "title": "Verify NAP across listings",
            "description": "Use Advice Local report.",
            "position": 0,
            "assigneeId": "clxyz456",
            "assignee": { "id": "clxyz456", "name": "John Doe", "email": "john@example.com" },
            "links": [
              { "id": "tlink_1", "url": "https://app.advicelocal.com/...", "title": "Advice Local dashboard", "position": 0 }
            ]
          }
        ]
      }
    ]
  }
}
```

---

### Email Templates Library

Reusable per-task email templates. The body is markdown with `{{variables}}` substituted per task at send-time. Templates can be pre-attached to a TemplateTask (or a real Task) via `defaultEmailTemplateId` so the **Email client** button on the TaskModal flips to **Send completion email** with this template pre-selected.

**Supported body variables:** `{{task_title}}`, `{{task_description}}`, `{{task_url}}`, `{{client_name}}`, `{{client_first_name}}`, `{{agency_name}}`. Unknown tokens are left as-is so authoring mistakes are visible.

**`POST /api/ext/email-templates`**

Creates an email template.

**Request body:**
```json
{
  "name": "Audit complete",
  "description": "Sent when a GMB audit task is closed",
  "subject": "Your {{task_title}} is done",
  "bodyMarkdown": "Hi {{client_first_name}},\n\nWe finished **{{task_title}}**.\n\n{{task_description}}\n\nView details: {{task_url}}\n\n— {{agency_name}}",
  "createdById": "clxyz123",
  "enabled": true
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | ✅ | Template name (1–120 chars) |
| `subject` | string | ✅ | Email subject (1–250 chars) |
| `bodyMarkdown` | string | ✅ | Markdown body, supports the variables listed above |
| `createdById` | string | ✅ | User ID that owns the template (must exist + be active) |
| `description` | string | — | Internal description shown in the picker |
| `enabled` | boolean | — | Whether the template appears in pickers (default `true`) |

**Response `201`:**
```json
{
  "success": true,
  "data": {
    "id": "etmpl_abc",
    "name": "Audit complete",
    "subject": "Your {{task_title}} is done",
    "enabled": true
  }
}
```

---

**`GET /api/ext/email-templates?q=&limit=20&enabled=true|false`**

Search email templates by name (substring, case-insensitive). Defaults to enabled-only; pass `enabled=false` to include disabled templates.

| Query param | Description |
|-------------|-------------|
| `q` | Substring match against template name |
| `limit` | Max results (1–100, default 20) |
| `enabled` | Defaults to `true`. Pass `false` to include disabled templates |

**Response `200`:**
```json
{
  "success": true,
  "data": [
    {
      "id": "etmpl_abc",
      "name": "Audit complete",
      "description": "Sent when a GMB audit task is closed",
      "subject": "Your {{task_title}} is done",
      "enabled": true,
      "createdAt": "2026-06-01T00:00:00.000Z",
      "updatedAt": "2026-06-09T12:00:00.000Z",
      "createdBy": { "id": "clxyz123", "name": "Jane Smith", "email": "jane@example.com" },
      "sendCount": 14
    }
  ]
}
```

---

**`GET /api/ext/email-templates/:id`**

Returns a single email template including the full `bodyMarkdown`.

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "id": "etmpl_abc",
    "name": "Audit complete",
    "description": "Sent when a GMB audit task is closed",
    "subject": "Your {{task_title}} is done",
    "bodyMarkdown": "Hi {{client_first_name}}, ...",
    "enabled": true,
    "createdAt": "2026-06-01T00:00:00.000Z",
    "updatedAt": "2026-06-09T12:00:00.000Z",
    "createdBy": { "id": "clxyz123", "name": "Jane Smith", "email": "jane@example.com" },
    "sendCount": 14
  }
}
```

---

### Step 5 — Google Drive Folder

**`PUT /api/ext/projects/:projectId/drive-folder`**

Links a Google Drive folder to the project. File uploads will go to this folder.

**Request body:**
```json
{ "folderUrl": "https://drive.google.com/drive/folders/1ABC..." }
```

**Response `200`:**
```json
{ "success": true, "data": { "projectId": "clxyz001", "folderId": "1ABC...", "folderName": "Acme Assets" } }
```

---

**`GET /api/ext/projects/:projectId/drive-folder`**

Returns the current Drive folder configuration.

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "projectId": "clxyz001",
    "folderId": "1ABC...",
    "folderUrl": "https://drive.google.com/drive/folders/1ABC..."
  }
}
```

---

**`DELETE /api/ext/projects/:projectId/drive-folder`**

Removes the Drive folder link (files will fall back to local storage).

**Response `200`:**
```json
{ "success": true, "data": { "projectId": "clxyz001", "message": "Drive folder removed" } }
```

---

### Forms — onboarding answers

**`GET /api/ext/projects/:projectId/forms`**

Returns **all** of the project's onboarding answers — every step's fields with the submitted answer (`value`, `null` when unanswered) and a per-step `status` (`COMPLETED` / `SKIPPED` / `IN_PROGRESS` / `PENDING`), plus a `completion` summary. Grouped by origin: the shared **General** basics (business / goals / brand, `code: "GENERAL"`) first, then one group per purchased service (SEO / WEB / ADS). This is a superset of the in-app **Forms tab**, which shows the service groups only (the General basics render in the Client Details tab). Read-only.

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "projectId": "clxyz001",
    "projectName": "Acme Corp",
    "services": [
      { "code": "SEO", "label": "SEO Services", "packageKey": "omni-presence", "packageLabel": "Omni Presence" }
    ],
    "completion": { "completedSections": 6, "totalSections": 8, "pct": 75 },
    "groups": [
      {
        "code": "GENERAL",
        "label": "General",
        "packageKey": null,
        "packageLabel": null,
        "steps": [
          {
            "key": "business-basics",
            "title": "Business basics",
            "description": "The essentials so we can set up your account correctly.",
            "status": "COMPLETED",
            "fields": [
              { "key": "companyName", "label": "Business name", "type": "text", "value": "Acme Corp" },
              { "key": "website", "label": "Website", "type": "url", "value": "https://acme.com" }
            ]
          }
        ]
      },
      {
        "code": "SEO",
        "label": "SEO Services",
        "packageKey": "omni-presence",
        "packageLabel": "Omni Presence",
        "steps": [
          {
            "key": "seo-profile",
            "title": "Business profile",
            "description": "Helps us size the opportunity and prioritize.",
            "status": "COMPLETED",
            "fields": [
              { "key": "seoAnnualRevenue", "label": "Annual revenue", "type": "select", "value": "$1M–$5M" },
              { "key": "seoCurrentCrm", "label": "Current CRM", "type": "text", "value": "HighLevel" }
            ]
          }
        ]
      }
    ]
  }
}
```

Returns `404` when the project doesn't exist. A project with no linked client account (INTERNAL) still returns the General group but empty `services`; when no services are purchased, only the General group is present.

---

**`PATCH /api/ext/projects/:projectId/forms`**

Import / write onboarding answers from a flat `{ fieldKey: value }` map (under `answers`). Built for bulk-importing clients onboarded before the in-app forms existed: read the field keys via `GET` (or the `get_project_forms` MCP tool), map your source file onto them, then `PATCH`. Each field is routed to its step via the catalog and **merged** into that step's existing answers (a partial write never clobbers untouched fields); a touched step is marked `COMPLETED`, and the team's Overview tab + central client record re-sync exactly as an in-app save does. Pass proper JSON types — `true`/`false` for yes/no fields, arrays for multi-selects.

Unknown field keys **reject the whole batch** (`400`) with the offending keys listed, so a mapping typo surfaces instead of silently vanishing.

**Request body:**
```json
{
  "answers": {
    "companyName": "Acme Corp",
    "website": "https://acme.com",
    "seoCurrentCrm": "HighLevel",
    "seoCollectsContacts": true
  }
}
```

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "projectId": "clxyz001",
    "fieldsWritten": 4,
    "updatedSteps": [
      { "key": "business-basics", "title": "Business basics", "status": "COMPLETED" },
      { "key": "seo-profile", "title": "Business profile", "status": "COMPLETED" }
    ],
    "completion": { "completedSections": 7, "totalSections": 8, "pct": 88 }
  }
}
```

**Unknown field keys `400`:**
```json
{
  "success": false,
  "error": "Unknown field key(s): foo. Call get_project_forms to see the valid field keys for this project.",
  "unknownFields": ["foo"]
}
```

Also exposed as the `set_project_form_answers` MCP tool (same behavior). Returns `404` when the project doesn't exist, `400` on an empty/missing `answers` object.

---

## Client Details Tab API (Session Auth)

The Client Details tab endpoints use **session-based authentication** (NextAuth cookie). They are intended for use by the web app frontend, not external automation. All routes require the user to be authenticated and a member/owner/admin of the project.

Base path: `/api/projects/:projectId/overview/`

### Client Details (Front Page)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/projects/:projectId/overview` | Get full overview; Client Details fields are in `data.sectionData.frontPage` |
| `PATCH` | `/api/projects/:projectId/overview` | Update Client Details fields |

**PATCH body (all fields optional — only provided keys are merged):**

_Client Info_
```json
{
  "clientName": "Acme Corp",
  "projectType": "Local SEO",
  "website": "https://acme.com",
  "companyName": "Acme Corporation",
  "businessAddress": "123 Main St, Springfield, IL",
  "startDate": "2026-01-15",
  "businessEmail": "owner@acme.com",
  "serviceArea": "Springfield metro",
  "businessPhone": "+1-555-000-0000",
  "services": "Plumbing, HVAC",
  "businessDescription": "Full-service home contractor."
}
```

_Resources_
```json
{
  "clientPhotos": "https://drive.google.com/drive/folders/abc",
  "customReviewUrl": "https://g.page/r/abc/review",
  "dashboardLink": "https://datastudio.google.com/report/xyz",
  "gmbUrl": "https://maps.google.com/?cid=123",
  "bingPlacesUrl": "https://www.bingplaces.com/...",
  "appleMapsUrl": "https://maps.apple.com/?id=...",
  "googleDriveUrl": "https://drive.google.com/drive/folders/xyz"
}
```

_Keywords & Competitors_
```json
{
  "topKeywords": "plumber springfield\nemergency plumber\npipe repair",
  "topCompetitors": "Bob's Plumbing\nSpringfield Pipes Co."
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "frontPage": {
      "clientName": "Acme Corp",
      "website": "https://acme.com"
    }
  }
}
```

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
