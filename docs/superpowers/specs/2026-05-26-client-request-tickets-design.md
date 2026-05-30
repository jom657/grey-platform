# Client Request Tickets — Design

**Status:** Draft
**Date:** 2026-05-26
**Author:** Jom + Claude

## Problem

CLIENT users have access to their project inside MagnetOS today, but they have no in-app way to ask the team for things — feature requests on their SEO website, content changes, bugs, concerns. They have to message the team out-of-band (email, WhatsApp, etc.), which means requests get lost, the team has nothing to triage on the board, and there's no audit trail of what was asked vs. what got built.

## Goal

Give CLIENT users a first-class "submit a request" surface inside their project. Submissions create a Task on a dedicated board the team can triage. Both sides see status; both sides can comment. Notifications happen automatically.

## Non-goals (v1)

- Auto-notify the client when a ticket moves columns (e.g. "your request is now In Progress")
- Client-visible Kanban — clients see status as a pill, not the team's board
- SLA timers / due-date enforcement on tickets
- Ticket reassignment between projects
- Tab badge counters (stretch goal)

## Decisions (summary)

| Decision | Choice |
|---|---|
| Ticket representation | Task in a dedicated subproject — no new top-level model |
| Board placement | Auto-created `Client Requests` subproject with 4 columns |
| Submission fields | Title + Description + Category + Urgency + Attachments |
| Notification audience | All project members + owner (excluding submitter); in-app + email |
| Client post-submit | Sees own tickets + can comment; team comments notify client |
| Entry point | New "Requests" tab in the project tabs bar |
| Edit window | Client can edit description/attachments until first team comment |
| Delete | Not allowed — preserves audit trail |
| Urgency "High" | Enabled (team can re-prioritize) |

## Data model

Two small additions to the existing schema. No new top-level model.

```prisma
model Subproject {
  // ...existing fields
  isClientRequests Boolean @default(false)
}

model Task {
  // ...existing fields
  requestCategory String?  // FEATURE | BUG | CONTENT | SEO_CONCERN | OTHER — null for non-tickets
}

enum EmailType {
  // ...existing
  CLIENT_REQUEST_SUBMITTED
}
```

**Why this shape:**
- A ticket *is* a Task — reusing the model gets assignees, subtasks, comments, attachments, due dates, the Kanban board, activity logs, and the existing task modal for free.
- `Subproject.isClientRequests` flags the dedicated bucket per project. Lets us (a) auto-resolve the destination on submission, (b) hide it from CLIENT users in the Board tab.
- `Task.requestCategory` carries the category dropdown value (string, validated client-side).
- Urgency reuses the existing `Priority` enum: Low → `LOW`, Medium → `MEDIUM`, High → `HIGH`.
- Submitter identity = `Task.creatorId` (existing field).

**Auto-creation:** On the first submission for a project, the action lazy-creates the "Client Requests" subproject with `isClientRequests=true` and four seed columns: **New** → **In Review** → **In Progress** → **Done**. Tickets land in "New". Subsequent submissions reuse the existing subproject.

## Server actions

New file `src/actions/client-tickets.ts`:

- **`submitClientTicket(projectId, formData)`**
  - Auth: any project member (CLIENT, member, owner, manager, admin).
  - Lazy-creates the `isClientRequests` subproject + 4 columns on first call (transaction).
  - Validates `title`, `description`, `category`, `priority` with Zod.
  - Handles file uploads through the existing attachment pipeline — Drive if `Project.googleDriveFolderId` set, else local.
  - Creates the Task in the "New" column with `creatorId=session.userId`, `requestCategory=...`, `priority=...`.
  - Fires notifications + email queue (see Notifications section).
  - Writes one `ActivityLog` row (`type="client_request_submitted"`).
  - Returns `{ taskId }`.

- **`listMyClientTickets(projectId)`** — CLIENT-scoped: tickets where `subproject.isClientRequests && creatorId == session.userId`, newest-first, with column name, comment count, attachment count.

- **`listProjectClientTickets(projectId)`** — team view: all tickets in the Client Requests subproject, grouped by column for both list and Kanban-style display.

- **`getClientTicket(projectId, taskId)`** — single ticket detail (Task + comments + attachments). CLIENT can read only their own; team can read all.

- **`editClientTicket(taskId, patch)`** — CLIENT-only. Allowed only when:
  - The task is in an `isClientRequests` subproject.
  - `creatorId === session.userId`.
  - **No team comments exist yet on the task.** Once any non-creator user has commented, the ticket is locked from client edits.
  - Allowed fields: `description`, `requestCategory`, `priority`, attachments (add/remove uploads the client owns).
  - Title is intentionally not editable post-submission to avoid breaking notification trails.

**Comment guard relaxation** (`src/actions/comments.ts`):
- CLIENT users gain permission to comment on tasks where `subproject.isClientRequests && creatorId == session.userId`.
- Every other comment path keeps its existing guard (`rejectIfClient` or equivalent).

**Attachment guard relaxation** (`src/actions/attachments.ts`):
- CLIENT users can upload attachments to tasks where `subproject.isClientRequests && creatorId == session.userId`.
- Otherwise unchanged.

## Notifications & email

### On ticket submission

- Recipient set: `Project.owner` + `Project.members[]`. **Excludes** the submitter AND **excludes** other CLIENT users in `Project.clientUsers[]` — a client's request is the team's problem, not other clients'.
- For each recipient:
  - Enqueue an in-app `Notification` with `type=TASK_CREATED`, title `"New client request: {title}"`, message preview, `taskId` pointing at the new ticket.
  - Enqueue an email via `queueEmailWithRoleCheck()` using new `EmailType.CLIENT_REQUEST_SUBMITTED`.
- New email template `src/lib/email-templates/client-request-submitted.tsx`:
  - Client name (submitter), project name
  - Category badge + urgency pill
  - Title + description preview (truncated)
  - "Open ticket" CTA → `/projects/[projectId]?tab=requests&ticket=[id]`
- Digest summarizer (`src/lib/email-templates/digest.tsx` or wherever it lives) includes `CLIENT_REQUEST_SUBMITTED` rows under a new "Client requests" section.

### On ticket comments

- If a **CLIENT** commented on their own ticket → notify owner + `members[]` (in-app + email) with `"{client} replied on '{ticket}'"`. Other `clientUsers[]` are not notified.
- If a **team member** commented on a client ticket → notify the submitting CLIENT (in-app + email) with `"{teammate} replied on your request '{ticket}'"`.
- Both bypass the `@mention` gate — these auto-notifications are scoped to client-request tasks only. Regular task commenting behavior is untouched.

## UI

### "Requests" tab in `project-page-tabs.tsx`

- Slot: between "Activity" and "Analytics".
- Icon: `Inbox` (lucide).
- Label: "Requests".
- Visible to all roles with project access; content branches on role.

### CLIENT user view

- Hero row: title "My Requests" + primary `New request` button (top-right).
- List/cards of the user's own tickets, newest-first. Each card:
  - Category badge
  - Urgency pill
  - Title (truncated)
  - Submitted-at relative date
  - Current column as a status pill (color-coded: New / In Review / In Progress / Done)
  - Comment count, attachment count
- Empty state: "Submit your first request" CTA mirroring the header button.
- Clicking a ticket opens a **dedicated client ticket detail view** (`ClientTicketDetail`):
  - Title, description, category, urgency, status pill
  - Attachment list (download)
  - Comments thread — client can post replies
  - If `editable` (no team comments yet): an Edit button surfaces an inline form for description/category/urgency/attachments. Disappears once any team comment lands.
  - **Not** the team's `TaskModal` — that exposes assignee picker, drag handles, column move, etc. that clients shouldn't see.

### Team view (ADMIN / MANAGER / MEMBER / owner)

- Title "Client Requests" + count pill.
- View toggle: **List** (default) and **Board** (4-column Kanban using existing `KanbanBoard` scoped to the Client Requests subproject).
- List rows: submitter avatar, title, category badge, urgency pill, current column, submitted-at, comment count.
- Clicking a row opens the existing team `TaskModal` — assignees, comments, subtasks, drag-to-move, the works.
- Header has an "Open in Board tab" link for users who prefer the full Kanban surface inside the regular Board tab.

### Submission form (modal)

- Title (required, max ~120 chars)
- Description (required, multi-line, no hard cap)
- Category dropdown: Feature request / Bug / Content change / SEO concern / Other
- Urgency radio: Low / Medium / High
- File attachments: drag-drop + click-to-upload, multiple files, existing pipeline
- Submit button with spinner; on success → toast + close + refresh list. On error → inline message.

### Board tab guardrail

- The Client Requests subproject is filtered out of the `subprojects[]` array passed to `SubprojectList` when the viewing user is a CLIENT. Their entry point is the Requests tab.
- Team sees the subproject normally in the Board tab.

## Access control

New helpers in `src/lib/role-guards.ts`:

- **`requireClientTicketAccess(projectId)`** — returns `{ kind: "client", userId }` for a CLIENT user linked to the project (via `Project.clientUsers`), `{ kind: "team" }` for ADMIN/MANAGER/owner/member, throws otherwise.

- **`canModifyClientTicket(taskId, userId)`** — returns true only when:
  - The task's subproject has `isClientRequests=true`
  - `task.creatorId === userId`
  - (For edits specifically) no comments exist from users other than the creator.

**Existing `rejectIfClient()` guards stay in place** on `createTask`, `updateTask`, `moveTask`, etc. Clients can only hit:
- The new `client-tickets.ts` actions
- The relaxed comment path for their own tickets
- The relaxed attachment path for their own tickets

No path lets a CLIENT modify a non-ticket task, another CLIENT's ticket, or anything outside the Client Requests subproject they belong to.

## Files

### New

- `prisma/migrations/<timestamp>_add_client_request_tickets/migration.sql`
- `src/actions/client-tickets.ts`
- `src/lib/email-templates/client-request-submitted.tsx`
- `src/components/project/project-requests/RequestsTab.tsx`
- `src/components/project/project-requests/ClientRequestForm.tsx`
- `src/components/project/project-requests/ClientTicketList.tsx`
- `src/components/project/project-requests/ClientTicketDetail.tsx`
- `src/components/project/project-requests/TeamTicketList.tsx`

### Modified

- `prisma/schema.prisma` — add `Subproject.isClientRequests`, `Task.requestCategory`, `EmailType.CLIENT_REQUEST_SUBMITTED`
- `src/components/project/project-page-tabs.tsx` — add "Requests" tab + role-aware content branch
- `src/components/project/subproject-list.tsx` — filter `isClientRequests` for CLIENT users
- `src/actions/comments.ts` — relaxed guard for client-on-own-ticket + auto-notify counter-party for ticket comments
- `src/actions/attachments.ts` — relaxed guard for client-on-own-ticket
- `src/lib/role-guards.ts` — add `requireClientTicketAccess`, `canModifyClientTicket`
- Digest email template — include `CLIENT_REQUEST_SUBMITTED` rows
- `src/app/(dashboard)/projects/[projectId]/page.tsx` — pass current user role/id to the tabs component so Requests tab can render correctly
- `CLAUDE.md` — short section documenting the feature

## Verification plan

- `npx prisma migrate dev` succeeds against the dev DB.
- `npx tsc --noEmit` clean.
- `npm run lint` clean.
- Manual checks in `npm run dev` against both light and dark mode:
  - CLIENT user logs in, opens a linked project, sees the Requests tab, submits a ticket with all four field types + an attachment.
  - Team member receives in-app notification and (if `INSTANT` frequency) email.
  - Team member opens the ticket in the team list, drags it through the columns.
  - CLIENT user sees the column change reflected as a status pill on their list.
  - Team member comments — CLIENT gets notified, sees it in their detail view, replies; team gets notified back.
  - Edit window: client edits description before any team comment lands; after the first team comment, the Edit button disappears.
  - Verify CLIENT can NOT see the Client Requests subproject in the Board tab.
  - Verify CLIENT can NOT call `createTask`, `moveTask`, or comment on a non-ticket task (existing guards still hold).
