# Shared client projects: design

Status: approved by Jom (2026-12-07). It replaces the single per-client agency board from `2026-12-07-agency-tasks-design.md`, which is built on branch `claude/agency-kanban-2a339b` and not yet shipped.

## Why

With one flat board per client, Jom can't keep work that our team and an agency share apart from work only the agency cares about. MagnetOS already groups tasks into sub-projects. Agencies should work the same way, on a page of their own.

## What Jom decided

1. **Everything is shared.** Every sub-project in a client's project is visible to both our team and the agency. There is no private or hidden setting; a sub-project's name says what it's for ("Agency tasks", "SEO work", "Website fixes").
2. **The agency can do everything** in every sub-project, the same as our team: add, edit, move and delete tasks; add, rename and delete sub-projects; edit columns.
3. **Client report: a switch per sub-project.** Each sub-project has a "Show on client report" switch. Done tasks from sub-projects with it on appear under "What we did", and due-soon ones under "Coming up". Each task can still be hidden on its own (today's "Show on report" switch). New sub-projects the agency makes start with the switch on; our team's existing sub-projects start with it off.
4. **Its own page.** The portal gets a Projects page. The client page's Tasks tab becomes a link to it.
5. **Approach A:** grow the current agency-tasks code into a shared project page, behind the same portal safety layer (Approach B, opening the team's own project page to agency users, was rejected).

## Goals

- One project per client, the same rows for our team (`/projects/[id]`) and the agency (portal Projects page).
- The agency can organise work into sub-projects, with their own columns.
- The client report shows the right tasks with one decision per sub-project, not one per task.

## Non-goals

- No private sub-projects, and no per-sub-project member lists for agency staff.
- No file attachments, subtasks editing, departments, templates, reminders or per-task email templates in the portal. These stay team-side; see "Task panel" below.
- No new notifications. Portal actions still send nothing, and team channels still skip agency users.
- No change for end clients (CLIENT role): they see only the report.

## Anti-goals (would make this a failure even if it works)

- One agency reaching another agency's project, sub-project, task, comment or column by id.
- "Magnet" or "MagnetOS" showing in the portal or on a client report.
- Internal team tasks leaking onto client reports because nobody switched a sub-project off.

## How it works

### Data

- `Subproject.showOnReport Boolean @default(false)` (new).
- `Subproject.isAgencyBoard` goes away. Migration: existing agency boards are renamed "Agency tasks" (if still named "Tasks") and get `showOnReport = true`. Every other existing sub-project keeps `showOnReport = false`. Drop the partial unique index `Subproject_one_agency_board_per_project`, and its entry in `prisma/raw-objects.ts`.
- One project per client stays (`Project.clientAccountId` is unique). When the agency opens a client with no project, `ensureClientProject` creates a bare one (today's `ensureAgencyBoard`, minus the board), plus a first sub-project "Agency tasks" with To do / Doing / Done and the switch on. Provisioning still adopts that project and hands it to the team owner (commit c93876e8).
- System sub-projects (`isClientRequests`, `isEmailTasks`, `isMeetingNotes`) are shown like any other, since everything is shared. Their tasks come from team-side routines and keep working.

### Portal Projects page

- Nav: "Projects" (replaces "Tasks"), at `/portal/projects`. It lists the agency's clients that have a project, plus "Open" for any active client. Opening a client with no project creates it on the first write, not on view.
- `/portal/projects/[clientId]?sp=<subprojectId>`: the client name, a tab per sub-project (position order), "+ Sub-project", and a board for the chosen sub-project. Columns can be added, renamed, recoloured, reordered, deleted (only when empty) and marked as the Done column. The sub-project menu holds rename, delete (confirm; deletes its tasks), "Show on client report" and move left/right. Under 768px the board uses today's phone layout (stacked columns with "Move to").
- The cross-client `/portal/tasks` list stays, with a Sub-project filter added and each row labelled with its sub-project.
- The client page's Tasks tab becomes an "Open project" link to `/portal/projects/[clientId]`.

### Task panel

The panel is today's portal task sheet, for tasks in any sub-project: title, description, priority, due date, assignees, links, comments, and "Show on report". Team-side extras on a task (attachments, subtasks) appear only as a plain line, "Has 2 attachments and 3 subtasks", with no link (agency users can't open the team workspace), and are otherwise left alone. Deleting a task deletes its attachments and subtasks, as on the team side.

### Who can do what

- Agency OWNER and STAFF: everything above. Admin preview: read-only (`requirePortalWrite`).
- Our team: unchanged in `/projects`. The project page gets the "Show on client report" switch in the sub-project menu.
- Assignees: an agency user can assign its own active staff. Team assignees show read-only and are kept on save (as today).

### Client report

- `readWorkDone` and `readComingUpTasks` read tasks from sub-projects with `showOnReport = true` (instead of `isAgencyBoard`), minus tasks hidden one by one (`ClientWorkHidden`). Both still need `tool:tasks`. Titles still go through `sanitizeHouseName`.
- A published monthly report keeps its frozen content; the switch only changes live and newly drafted reports.

### "Magnet" in titles

The portal shows sub-project names and task titles through `sanitizeHouseName(text, brandName)`. When an agency saves one of these titles, the saved text is what it typed. Comments are shown as written. The rules file tells our team that comments on agency clients' projects are seen by the agency.

## White label

1. **Whose accounts?** None. This feature uses no Google, Gmail, WhatsApp or other logins.
2. **Sender:** none. Portal project actions send no email. Team-side notification paths keep skipping AGENCY users (`team-recipients.ts`, digests).
3. **Does it reach the client?** Only through the client report, by the per-sub-project switch and the per-task switch, in the agency's name with titles scrubbed. Nothing agency-facing shows "Magnet".
4. **Roles and tenant isolation:** portal reads and writes go through `tenantDb(agencyId)` (Project, Subproject, Column, Task, Comment, TaskLink and ActivityLog are already tenant models via `Project.agencyId`). Every write calls `requirePortalWrite()`. `people.ts` stays the only prisma importer for user names. Cross-agency tests: agency B can't read or write agency A's project, sub-project, column, task or comment by id.
5. **Per-agency feature:** `tool:tasks` stays the key (label "Projects"), on by default and enforced in actions, pages, nav and report readers.
6. **Data and analytics:** no analytics; no magnet DB.
7. **Agents and intake:** AI Agents stay team-only. MCP/REST task tools keep their team-only access and see the same rows.
8. **Tests:** two agencies (Canary A, Canary B) plus Magnet as a regular agency. Cross-agency by-id tests for every new action. Preview refusal for every write. A test that portal actions create no email, notification or reminder.

## Details settled after the builder check

Calls marked (my call) were made by Claude for Jom to check; the rest follow from the code.

- **Team visibility.** The team's project page shows every sub-project of a project, whatever its members or department (today's agency board already shows there). Agency-made sub-projects need no default members. Team-side read paths are out of scope.
- **Turning the report switch on later** (my call): the switch decides which done tasks count for any report not yet published, including drafts of past months. A published report never changes. No "switched on since" date is kept.
- **System sub-projects** (my call): the portal can't delete the Client requests, Email tasks or Meeting notes sub-projects ("This group is used by client requests and can't be deleted"). Renaming them and turning their report switch on or off is allowed. Tasks inside them can be edited and deleted like any other.
- **Deleting** (my call): the team's `deleteSubproject` is a plain database cascade with no Drive or WhatsApp cleanup, so the portal does the same. Per CLAUDE.md, the write logic shared by team and portal actions lives in one `src/lib/` helper per operation (create, rename, delete and reorder sub-projects; create, update, delete and reorder columns). Note that on the team side only managers and admins may delete or reorder sub-projects, while agency users may do both (Jom: "the agency can do everything").
- **Done columns** (my call): a sub-project may have several Done columns, as on the team side, but always at least one. The server refuses to delete or unmark the last one ("Keep at least one Done column"). A column can be deleted only when empty.
- **Moving a task to another sub-project** (my call): allowed from the task panel ("Sub-project" select, same project only). The task lands at the end of the target's first column, and the `completedAt` trigger follows that column. Dragging across sub-projects is not supported.
- **Feature key:** the key stays `tool:tasks`; only its label changes to "Projects". Agencies with it off need no migration and see no Projects page.
- **Projects list scope** (my call): `/portal/projects` lists the agency's ACTIVE clients, those with a project first. Project status and kind don't limit what the agency sees; it is always the client's one project.
- **Tenant coverage:** Project, Subproject, Column, Task, Comment, TaskLink and ActivityLog are in `TENANT_MODELS`. Portal writes set scalar fields only. They never write `Subproject.members` or `departments`, which `tenantDb` would refuse as nested relation writes.

## Left to the builder

- Exact component reuse between the portal board and `src/components/board/*` (the `BoardActions` prop from the agency-tasks work).
- How "+ Sub-project" picks its starting columns (default: To do / Doing / Done).
- Empty states and copy, following `docs/ui-patterns.md`, sentence case, light and dark, `min-h-[44px]` tap targets.
