# Agency tasks (per-client board in the portal)

Date: 2026-12-07. Status: approved by Jom 2026-12-07. Approach B, picked by Jom on 2026-12-07.

## Why

Agencies asked for tasks. Today the Kanban/Projects module is team-only. An agency running many local-service SEO clients needs to track who is doing what for which client, and the client report should show what got done without the agency typing it twice. Our team, which sees every agency, should be able to see that work too.

## Goals

- Every agency client gets a simple task board on its portal client page: To do / Doing / Done.
- One portal "Tasks" page lists the agency's open tasks across all clients.
- A finished task shows on the client report's "What we did"; an open task with a due date shows under "Coming up". There is still one work list, not two.
- Our team sees the same tasks in the existing Projects board.

## Non-goals (v1)

- The full Projects module for agencies (Drive, WhatsApp, team chat, overview, approvals, CRM, AI tab, send update).
- Departments for agencies.
- Project templates for agencies, and any template picker in the portal.
- File attachments in the portal (team attachments go to Google Drive; portal tasks get links instead).
- Email or WhatsApp notifications from portal tasks (no assignment, mention or due emails).
- Subtasks, reminders, email templates, "send task email", email replies and "move to project" in the portal.
- End clients seeing tasks (they keep seeing only the report).

## Anti-goals

- A second copy of the task tables, or a "client task" model next to `Task`.
- Any portal path that reads through `@/lib/prisma` or `auth()`.
- Team-only data (departments, templates, team chat, other subprojects) leaking into the portal.

## Approaches considered

- **A. Checklist only.** "Coming up" becomes planned items; ticking one moves it to "What we did". Cheapest and one list, but no assignees, statuses or comments, so it isn't the "tasks" agencies asked for.
- **B. Per-client board in the portal (picked).** Reuses `Project` / `Subproject` / `Column` / `Task` / `Comment` / `TaskLink` and the dnd-kit board, with portal actions through `tenantDb`. Team sees the same rows in `/projects`. Cost: a portal action set and splitting the board components from team actions.
- **C. Full Projects module in the portal.** Every action and tab would need rewriting around `tenantDb` and portal auth; biggest security surface, weeks of work, mostly features SEO agencies won't use.

## How it works today (what this builds on)

- `Task`, `Subproject`, `Column`, `Comment`, `TaskLink`, `Subtask`, `Attachment` are already in `TENANT_MODELS`, scoped through `Project.agencyId` (`src/lib/tenant/model-paths.ts`). `Department` and `ProjectTemplate` (+ `TemplateColumn`, `TemplateTask`, …) are `PLATFORM_ONLY_MODELS` and carry no agency.
- `Project.clientAccountId` is unique: one project per client. Clients created in the portal (`createClientRecord`) get no project.
- Team task actions (`src/actions/tasks.ts`, `columns.ts`, `comments.ts`, `subprojects.ts`) use `auth()` (null for AGENCY) and `@/lib/prisma`, and email managers/admins. Board components (`src/components/board/kanban-board.tsx`, `board-column.tsx`, `add-task-form.tsx`) import those actions directly. `src/components/task/task-modal.tsx` is team-heavy.
- `Column.isDone` drives `Task.completedAt` through database triggers.
- The live report's "What we did" is `readWorkDone` (`src/lib/reports/work-done.ts`): published work by `WorkKind` plus `ClientWorkItem` rows, minus `ClientWorkHidden`. "Coming up" is the free-text `ClientPlan`. The panel data is `loadWorkPanelData` (`work-panel-data.ts`).
- The team's `/projects` list is scoped by `projectScopeWhere(getAgencyScope())`: the team already sees every agency's projects.
- The portal client page (`src/app/(portal)/portal/clients/[clientId]/page.tsx`) has tabs This month / Results / Setup (`ClientPageTabs`, `pickClientTab`).

## Design

### Data

No new tables for tasks. Two small schema changes:

1. `Subproject.isAgencyBoard Boolean @default(false)`: marks the one board per client project that the agency sees. Partial unique index: one `isAgencyBoard` subproject per project.
2. `WorkKind` gains `TASK`, so a finished task can be hidden from the report through the existing `ClientWorkHidden` (`kind TASK`, `refId` = task id).

**The client's project is created lazily** by one helper, `ensureAgencyBoard(agencyId, clientAccountId, userId)` in `src/lib/agency-tasks/board.ts`, on the agency's first task, never by viewing (a client with no board shows the three empty default columns, rendered without database rows):
- If the client already has a project (team-made), reuse it; else create `Project { kind: CLIENT, status: ACTIVE, agencyId, clientAccountId, name: client business name, ownerId: userId }`. No Drive folder, WhatsApp, onboarding, overview or other side effects; this helper doesn't call the team's `createProject`.
- If the project has no `isAgencyBoard` subproject, create one named "Tasks" with columns To do, Doing, Done (`isDone: true` on Done).
- Runs in a transaction and is safe against two concurrent first tasks (unique constraints + retry read).

The portal sees only the `isAgencyBoard` subproject. Team-made subprojects on the same project stay team-only.

### Portal UI

- **Client page:** a fourth tab, **Tasks** (`?tab=tasks`), after This month. Shows the board (desktop) or a grouped list by column (phones, < 768px), with an "Add task" form per column.
- **Task card:** title, assignee avatars, due date, comment count, link count. No department chip.
- **Task sheet** (portal-only component, not `task-modal.tsx`): title, description, column, assignees, due date, priority, links (`TaskLink`), comments (plain text, no mentions), and "Show on report" (on by default; maps to `ClientWorkHidden`). Delete for OWNER and STAFF alike (same rights, as elsewhere in the portal).
- **Columns:** fixed in v1: no add, rename, reorder or delete. Drag between columns and within a column.
- **Assignees:** active users with this `agencyId` (role AGENCY). A task the team assigned to a team user shows that user's name and avatar, read-only for the agency (the agency can't add or remove team users).
- **Portal "Tasks" page** (`/portal/tasks`, new `portalNav()` item): open tasks across the agency's clients, grouped by client, filters: client, assignee (incl. "Mine"), due (overdue / this week / no date). Clicking a task opens the same sheet. Done tasks behind a "Show done" toggle (last 30 days).
- **This month tab:** "Coming up" shows open tasks due in the next 30 days as a short list above the plan text, with a link to the Tasks tab. Finished tasks appear in the work list as automatic items (kind TASK) with the existing hide/show toggle.
- Semantic tokens, light and dark, sentence case, `min-h-[44px]` tap targets.

### Board component reuse

`KanbanBoard`, `BoardColumn`, `TaskCard`, `AddTaskForm` take an `actions` prop (`{ moveTask, createTask, … }`) with the team actions as default, the same host pattern as `ClientsAdminView host`. Portal mode passes the portal actions, hides column menus, bulk select, department chips and filters it doesn't support. The team board is unchanged in behaviour.

### Portal actions and write logic

- New `src/actions/portal-tasks.ts` ("use server"): `listPortalBoard(clientId)`, `listPortalTasks(filters)`, `createPortalTask`, `updatePortalTask`, `movePortalTask`, `deletePortalTask`, `addPortalTaskComment`, `deletePortalTaskComment` (own comments only), `addPortalTaskLink`, `removePortalTaskLink`, `setPortalTaskOnReport`.
- Reads via `portalAuth()`; every write calls `requirePortalWrite()` first (preview is read-only; the portal write-guard test enumerates these). Then `featureBlockFor` / `clientHasFeature` for `tool:tasks`.
- All database access via `tenantDb(agencyId)`, with one narrow exception for people (below). Every write checks the target belongs to an `isAgencyBoard` subproject of a project of this agency; a task id, column id or comment id from another agency or from a team-only subproject is "Forbidden"/not found.
- Write logic lives in `src/lib/agency-tasks/` (create, move with position rebalancing, update, delete), called by the portal actions. The team's existing actions are not rewritten in v1; the shared piece is the board helper and position logic where it can be extracted without changing team behaviour. (Future REST/MCP writes for agency tasks use these helpers.)
- **People (builder check, my call):** `tenantDb` refuses nested relation writes and `User` includes, and `User` is platform-only, so assignees, comment authors, the assignee picker and comment/link counts go through one small helper, `src/lib/agency-tasks/people.ts`, that uses `@/lib/prisma` (the same narrow pattern as `src/actions/portal-clients.ts`). Rules: every function first proves the task belongs to this agency's board through `tenantDb`; the picker lists only active users with `agencyId` = this agency; assigning connects only such users (a team user already on the task stays and is shown read-only); reads return only `id`, `name`, `image`. Counts come from separate `tenantDb` `count` queries. No other portal file imports `@/lib/prisma`.
- No `queueEmail*` calls. `ActivityLog` rows are written as the team's actions do, with the agency user as actor.

### Report

- `readWorkDone` adds kind `TASK`: tasks with `completedAt` in the month, only from the client project's `isAgencyBoard` subproject, so team-internal tasks never reach a client report from this path. Text is the task title, passed through `sanitizeHouseName` like other titles. Hidden via `ClientWorkHidden` (kind TASK).
- "Coming up" on the report (`/r/[token]`, `/my-report`) lists open agency-board tasks due within the next 30 days (title only, no assignee), then the plan text. Hidden tasks are not listed.
- **The older portal Reports panel is fixed (builder check, my call).** `getPortalReport` calls `workDone` (`src/lib/project-analytics/activity.ts`), which today lists every completed task in the client's project, team-only subprojects included, and ignores hiding. For the portal it is limited to the `isAgencyBoard` subproject and skips `ClientWorkHidden` TASK rows. Team callers of `workDone` are unchanged.

### Team side

- Agency tasks show in `/projects` (the client's project, "Tasks" subproject) with the existing board and task modal, no new UI.
- **Who on the team can act (builder check, my call):** the same rule as any project: `requireProjectMembership` lets ADMIN act, and others once added as members through the existing members settings. The lazily created project's owner is the agency user who created the first task; that is allowed (`ownerId` is any `User`), and team pages must not break on an AGENCY owner (test). No automatic team members in v1.
- **Team modal on agency-board tasks (my call):** no new limits in v1. Team-only extras (attachments, subtasks, departments, email templates, send task email) work as on any task and simply don't show in the portal. Moving a task out of the "Tasks" subproject removes it from the agency's view, which is the team's choice.
- **Team notifications skip agency users (my call):** in the team task, comment and mention actions, AGENCY users are left out of every outbound channel (email, push, WhatsApp mentions) and get no `Notification` or `Reminder` rows, since they can't open team pages. One shared filter, one test.
- The project shows on the team's projects list like any other; the agency switcher narrows it.

### Feature key and rollout

- New `tool:tasks` in `TOOL_FEATURES` (label "Tasks"). On by default for new agencies (`DEFAULT_AGENCY_FEATURES`) and turned on for existing agencies in the migration. Enforced server-side in every portal task action and in the report reader (`TASK` items only when the feature is on); the nav item and tab are hidden when off.

## White label

1. **Whose accounts?** None. Tasks use no external login (no Google, Ads, WhatsApp). Attachments, which would need Drive, are out of v1.
2. **Sender:** no email is sent by portal tasks. Team-side task emails keep going only to team users; AGENCY users are excluded from every team-side notification channel (see Team side; covered by a test).
3. **Does it reach the client?** Only through the report: finished agency-board tasks in "What we did", open dated ones in "Coming up", in the agency's name, scrubbed by `sanitizeHouseName`, hideable per task. No automatic mail. Nothing agency-facing says "Magnet" or "MagnetOS"; the board labels are neutral.
4. **Roles and tenant isolation:** portal code uses `portalAuth()` / `requirePortalWrite()` and `tenantDb(agencyId)` only. OWNER and STAFF have the same rights. No new models; the touched models are already in `TENANT_MODELS` (`Project`, `Subproject`, `Column`, `Task`, `Comment`, `TaskLink`, `ActivityLog`, `ClientWorkHidden`). Team-only subprojects are filtered out by `isAgencyBoard`. The agency switcher stays display-only.
5. **Per-agency feature:** `tool:tasks`, on by default, enforced in actions and the report reader, not just by hiding UI. `agencyHasFeature` treats a HOUSE agency as having every feature, so feature-off tests use a WHITE_LABEL agency.
6. **Data and analytics:** no analytics involved; nothing touches the magnet DB.
7. **Agents and intake:** AI Agents don't read or write agency tasks in v1 (agent project tools stay team-only). Lazy project creation always takes `agencyId` from the portal session, never a form body.
8. **Tests:** two agencies (one may be Magnet). Cross-agency: agency B can't read, move, edit, delete or comment on agency A's task, column or board by id, and can't create a task in agency A's column. Team-only subproject: an agency can't read or write a task in a non-`isAgencyBoard` subproject of its own client's project. Preview: every write refused. Feature off: actions refused and no TASK items on the report. `OUTBOUND_MODE=off` refusal test isn't needed (no sends); instead a test asserts portal task actions never call the email queue.

## Tests (beyond the white-label list)

- `ensureAgencyBoard`: creates project + board once; reuses a team-made project; concurrent calls create one board.
- Move: positions stay dense; moving to Done sets `completedAt` (trigger) and out of Done clears it.
- Older portal Reports panel: lists only agency-board tasks, not team-only subproject tasks, and skips hidden ones.
- People helper: the picker never returns another agency's users or team users; assigning another agency's user or a team user is refused.
- Report: completed agency-board task appears in `readWorkDone` for its month; hidden task doesn't; team-only subproject task doesn't; "Coming up" lists only open, dated, non-hidden agency tasks within 30 days.
- Board components: team mode unchanged (existing tests pass); portal mode hides column menus and departments.

## Left to the builder

- Exact phone layout of the board (grouped list vs horizontal scroll), within the rules above.
- Which pieces of the team's move/position logic can be extracted into `src/lib/agency-tasks/` without changing team behaviour.
- Migration name and the backfill for `tool:tasks` on existing agencies.
- Updating `.claude/rules/agency-workspace.md` (or a new rules file) and the CLAUDE.md feature index row.

## Later (not v1)

- Agency task templates (e.g. a "new client checklist" run on Add clients).
- Attachments via the agency's own Drive.
- Assignment and due-date emails to agency staff (team mail from the grey sender).
- Custom columns per agency.
