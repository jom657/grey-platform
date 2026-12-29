---
paths:
  - "src/lib/agency-tasks/**"
  - "src/lib/projects/structure.ts"
  - "src/actions/portal-tasks.ts"
  - "src/actions/portal-projects.ts"
  - "src/components/portal/tasks/**"
  - "src/components/portal/projects/**"
  - "src/app/(portal)/portal/tasks/**"
  - "src/app/(portal)/portal/projects/**"
  - "src/components/board/board-actions.ts"
  - "src/components/board/subproject-overview.tsx"
  - "src/components/board/subproject-switcher.tsx"
  - "src/lib/projects/subproject-summary.ts"
  - "src/components/project/subproject-*.tsx"
---

# Agency projects (shared client projects, portal Projects page)

Specs: `docs/superpowers/specs/2026-12-07-agency-tasks-design.md` (original board) and `docs/superpowers/specs/2026-12-07-shared-client-projects-design.md` (shared projects, current). Migrations: `prisma/migrations/20261215000000_agency_tasks`, then the shared-projects one that adds `Subproject.showOnReport` and drops `isAgencyBoard`.

Each agency client has one `Project`. **All of its Subprojects are shared with the agency portal.** It is built on the existing `Project` / `Subproject` / `Column` / `Task` / `Comment` / `TaskLink` tables: no second task table, no "client task" model. Our team sees the same rows in `/projects`.

## The scope rule

- Portal reads and writes reach a task, column or sub-project only through `assertProjectTask`, `assertProjectColumn` and `assertProjectSubproject` (`src/lib/agency-tasks/project.ts`). Each goes through `tenantDb(agencyId)` and requires `project.clientAccountId` not null and the client in this agency. A house project with no client, another agency's record or a column on a different project throws `AgencyTaskNotFound` ("Not found"). House projects are never reachable.
- `Subproject.isAgencyBoard` and its partial unique index are gone. `Subproject.showOnReport` (default false) is the "Show on client report" switch. The migration renamed existing agency boards "Agency tasks" with the switch on.
- `ensureClientProject(agencyId, clientAccountId, userId)` creates the project (on the agency's first write, never on viewing) plus an "Agency tasks" sub-project (`FIRST_SUBPROJECT_NAME`; To Do / In Progress / Done from `DEFAULT_COLUMNS` (same names and colours as the team's), Done is `isDone`, switch on), but only when the project has no sub-projects at all. A team-made project is reused as is.
  - A client with no project shows three virtual columns (`virtual:0..2`); `createAgencyTask` turns a virtual ref into the real column after ensuring the project.
  - A new project is `kind: CLIENT`, status `IN_PROGRESS`, `ownerId` = the agency user, no Drive folder, no WhatsApp, no onboarding. It does not call the team's `createProject`. Parallel first writes retry up to 3 times by reading what the other call made. An AGENCY user as project owner is allowed; team pages must not break on it.
- `loadClientProject` returns the client's sub-projects (`PortalSubproject`: id, name, position, showOnReport, `system`). `loadSubprojectBoard` loads one board.
- Columns are shared with the team board, so positions can have gaps (team deletes leave them). `moveAgencyTask` reads the affected column(s) in order (position, createdAt, id), splices the task in at the requested index (clamped) and renumbers those columns 0..n-1, writing only rows that changed. Create appends after the highest position; the portal's delete closes the gap. `Task.completedAt` is kept by database triggers from `Column.isDone`; don't set it in code. The task panel's "Sub-project" select moves a task to the end of the target's first column.
- **Comments on agency clients' projects are seen by the agency.** Tell our team: anything written in a comment on such a project is visible in the portal.

## Structure helpers (shared by team and portal)

`src/lib/projects/structure.ts` holds the one copy of the write logic for sub-projects and columns: `createSubprojectWithColumns`, `renameSubproject`, `deleteSubprojectChecked`, `reorderSubprojectsIn`, `setShowOnReport`, `createColumnIn`, `updateColumnIn`, `deleteColumnChecked`, `setColumnDoneIn`, `reorderColumnsIn`, plus `StructureError`, `systemKindOf`, `cleanSubprojectName`. Never copy this logic.

- Team actions (`src/actions/columns.ts`, `subprojects.ts`) pass `allowSystem: true`, `keepOneDone: false` and keep their own 80-char rename cap (`SUBPROJECT_NAME_MAX`).
- Portal actions pass `allowSystem: false`, `keepOneDone: true`.
- System sub-projects (client requests, email tasks, meeting notes; `systemKindOf`) can't be deleted from the portal. They are shown, but not removable.
- Portal columns: add, rename, recolour (preset swatches), reorder, delete only when empty, mark Done. At least one Done column is kept. Sub-projects can be added, renamed, reordered, deleted (non-system) and given the report switch.

## Data access rule

- Portal code reads and writes only through `tenantDb(agencyId)`. The agency id comes from the portal session, never from an argument or a form.
- Files in this area that import `@/lib/prisma`, enforced by ESLint (`eslint.config.mjs`, block for `src/lib/agency-tasks/**`, `src/actions/portal-tasks.ts`, `src/actions/portal-projects.ts`, with `ignores` for the listed files and `__tests__`):
  - `src/lib/agency-tasks/people.ts`: `User` is platform-only and `tenantDb` refuses nested relation writes and `User` includes.
  - `src/lib/agency-tasks/feature.ts`: `agencyHasTasks` reads `Agency`, which `tenantDb` refuses.
  - Exception: `getAgencyBrand` (uses prisma internally, reads only the session agency's row) is called on the portal path, as the portal layout already does.
- People helper rules (`people.ts`). Every function proves ownership through `tenantDb` first and selects only `id`, `name`, `image`.
  - `listAssignableStaff`: active users with role AGENCY and this `agencyId` only.
  - `setAgencyTaskAssignees`: new assignees must be active AGENCY users of this agency, otherwise `AgencyTaskNotFound`. A team user already on the task stays and is shown read-only (`fromAgency: false`). An already-assigned agency user stays even if deactivated.
  - `peopleForTasks` and `commentAuthors` return people for tasks and comments the agency owns.
- Counts (comments, links) and report flags come from separate `tenantDb` queries, not `User` joins.

## Portal actions

- `src/actions/portal-tasks.ts` ("use server"; never `export type { X }` from it without `from`). Reads (`listPortalTasks`, `getPortalTask`) use `portalAuth()`, so a team MEMBER may read. Writes (`createPortalTask`, `updatePortalTask`, `movePortalTask`, `deletePortalTask`, `setPortalTaskAssignees`, `addPortalTaskComment`, `deletePortalTaskComment` (own only), `addPortalTaskLink`, `removePortalTaskLink`, `setPortalTaskOnReport`) call `requirePortalWrite()` first: "Only admins and managers can change this".
- `src/actions/portal-projects.ts`: reads `listPortalProjects`, `getPortalProject`; writes `createPortalSubproject`, `renamePortalSubproject`, `deletePortalSubproject`, `reorderPortalSubprojects`, `setPortalSubprojectOnReport`, `createPortalColumn`, `updatePortalColumn`, `deletePortalColumn`, `setPortalColumnDone`, `reorderPortalColumns`, all behind `requirePortalWrite()`. They call the structure helpers above and return `StructureError` text as written.
- The portal write-guard test enumerates both files' writes.
- Then the `tool:tasks` check through `agencyHasTasks`: "Tasks aren't turned on for your agency."
- Results are `{ ok: true, ... } | { ok: false, error }`. Input errors (`AgencyTaskInputError`) show as written; anything else is "Something went wrong."
- Task write logic lives in `src/lib/agency-tasks/tasks.ts`. Future REST or MCP writes must use these helpers.
- OWNER and STAFF have the same rights, delete included.
- Titles trimmed, 1 to 200 characters; descriptions and comments up to 5000. Link URLs go through `normalizeWorkUrl`. Comments are plain text, no mentions.
- The task panel shows "Has N attachments and M subtasks" (read-only; the portal can't add either). Titles, descriptions and link titles are shown scrubbed (house names replaced by `sanitizeHouseName` in `getPortalTask`); comments are shown as written. Scrubbed text is never saved back: the form sends a title (`editedText`) or description (`descriptionPatch`) only once the user has typed in it and it changed.
- `ActivityLog` rows are written like the team's, with the agency user as actor. A logging failure never breaks the write.
- No email, push, WhatsApp, `Notification` or `Reminder` row is created. A test asserts the actions never call the email queue.
- No departments, templates, reminders or email templates in the portal.

## Feature key

- `tool:tasks`, label "Projects", in `TOOL_FEATURES` and `DEFAULT_AGENCY_FEATURES` (`src/lib/agencies/constants.ts`).
- Enforced server-side: every portal action, `readWorkDone` (no TASK items when off), `readComingUpTasks` (empty when off). The nav item, the client page link and the This month link are hidden when off.
- Every agency, HOUSE included, has exactly its stored `features` (`agencyHasFeature`); feature-off tests can use either kind.

## Portal UI

- Nav item "Projects" replaced "Tasks" (`portalNav({ tasks })`); it is also active on `/portal/tasks`.
- `/portal/projects` (`PortalProjectList`): the agency's clients with their projects.
- `/portal/projects/[clientId]` (`PortalProjectOverview`, data `getPortalProjectOverview` → `loadSubprojectSummaries`): the overview of the client's sub-projects, no board loaded. Each row (`SubprojectOverviewRow`, shared with the team) is a stretched link to that board and shows the board in miniature (a bar with one segment per column in its colour, column counts, Open / Overdue / Done figures; Overdue = open tasks due before today UTC, counted by column, always shown so bars line up) plus a "Not on report" marker and the `SubprojectMenu` (Rename, Show on client report, Move up / down, Delete). "New sub-project" lives here (`NewSubprojectForm`). Jom, 2026-12-08: no sub-project tab strip.
- `/portal/projects/[clientId]?sp=` (`PortalProjectView`): one board. `BoardBackLink` back to the overview (labelled with the client) and `SubprojectSwitcher` (the title opens a menu of the other sub-projects plus "All sub-projects"); the sub-project menu here has no Move up / down. Column colour uses preset swatches.
- The team project page uses the same pieces: `/projects/[id]` Board tab = `SubprojectList` (heading "Sub-projects", one-line summary `projectSummaryLine`) of `SubprojectCard` rows (team dropdown: Edit, Show on client report, Delete), `getSubprojectsForProject` adds column `color` and `overdue`; `/projects/[id]/[sub]` has the back link and switcher. Figures come from the columns (`buildSubprojectSummaries` / `summaryTotals` in `src/lib/projects/subproject-summary.ts`), so they always agree with the board.
- `/portal/tasks`: open tasks across the agency's clients, grouped by client, row labels "Client · Sub-project". Filters: client, sub-project (`sp`), assignee (including "Mine"), due (overdue, this week, no date). Done tasks behind a toggle, last 30 days.
- Client page (`src/app/(portal)/portal/clients/[clientId]/page.tsx`): the Tasks tab was replaced by an "Open project" link. The This month panel links to the project when the feature is on.
- Components in `src/components/portal/tasks/` (`PortalTaskBoard`, `PortalTaskList`, `PortalTaskSheet`, `portal-board-actions.ts`, `portal-board-model.ts`) and `src/components/portal/projects/` (`portal-project-model.ts`).
- The shared board components (`KanbanBoard`, `BoardColumn`, `TaskCard`, `AddTaskForm`) take an `actions: BoardActions` prop (`src/components/board/board-actions.ts`). No prop means `teamBoardActions`. Portal mode: `teamExtras: false`, no bulk select, no department chips.
- Semantic tokens, light and dark, sentence case, `min-h-[44px]` tap targets, works at 375px wide.

## Report tie-in

- "What we did": `readWorkDone` (`src/lib/reports/work-done.ts`) kind `TASK`: tasks completed in the month from sub-projects with `showOnReport`, minus per-task hides (`ClientWorkHidden`, `kind TASK`, `refId` = task id). `readWorkDone` returns raw titles; scrubbing (`sanitizeHouseName` with the agency brand) happens in `report-core.ts` for reports and in `loadWorkPanelData(..., { scrub: true })` for the portal's This month panel (TASK items and Coming up). The team page keeps raw titles. Published reports are frozen, so switching a sub-project off changes only unpublished reports.
- "Coming up": `readComingUpTasks` (`src/lib/reports/coming-up-tasks.ts`) lists open tasks (`completedAt` null) on `showOnReport` sub-projects, not hidden, due today (UTC date) through today + 30 days, title and date only, at most 20 (`COMING_UP_LIMIT`). Used by `live-report.ts`, `work-panel-data.ts` and `ComingUp.tsx`.
- `workDone` (`src/lib/project-analytics/activity.ts`) takes `{ reportGroupsOnly, hidden, skipTasks }`; `reportGroupsOnly` limits it to report-switched groups. Team callers pass no options and are unchanged.
- `ownsWorkRef` for kind TASK accepts any task in the client's project.
- "Show on report" per task writes or removes a `ClientWorkHidden` row (on by default).

## Team side

- Agency tasks show in `/projects` (the client's project, with every sub-project) on the existing board and task modal. No new limits. The team can turn "Show on client report" on or off per sub-project.
- Who on the team can act: the same rule as any project (`requireProjectMembership`). There are no automatic team members.
- **Notification filter.** AGENCY users are left out of every team-side channel: email, push, WhatsApp mentions, `Notification` and `Reminder` rows. One shared helper, `src/lib/notifications/team-recipients.ts` (`withoutAgencyUsers`). Used in `src/actions/` (`comments.ts`, `notifications.ts`, `chat.ts`, `client-tickets.ts`, `onboarding.ts`), `src/lib/approvals/notify.ts`, and the in-app notices in `src/lib/blog/notify.ts` and `src/lib/gbp/notify.ts`. `src/lib/notifications/email-queue.ts`, `src/actions/reminders.ts` and `src/actions/client-auth.ts` have their own `role === "AGENCY"` check. **Digests:** `sendDailyDigests` and `sendWeeklyDigests` exclude role AGENCY, and `digestGroupsForUser` returns no group for an AGENCY user. Any new team-side sender that loops over task owners, assignees, members or mentions must filter through the helper.
- **Lazy project and provisioning.** A client has at most one project (`clientAccountId` is unique), so `provisionProject` (`src/lib/projects/provision.ts`), after `ensureClientAccount`, adopts a project already linked to that client: it sets `clientEmail` / `clientDedupKey` when unset and free, hands it to the call's owner when its owner is an AGENCY user, connects the requested members and departments, and returns it as `adopted: true`. A `P2002` on `clientAccountId` at create adopts the same way. `createProject` in `src/actions/projects.ts` keeps its "That client already has a project linked" refusal.

## Tests

- Unit: `src/lib/agency-tasks/__tests__/board.test.ts`, `feature.test.ts`; `src/lib/projects/__tests__/structure.test.ts`; `src/actions/__tests__/portal-tasks.test.ts`, `portal-projects.test.ts`, `portal-write-guard.test.ts`, `structure-team-actions.test.ts`; `src/lib/agencies/__tests__/tool-tasks-feature.test.ts`; `src/lib/reports/__tests__/coming-up-tasks.test.ts`, `work-done.test.ts`; `src/lib/portal/__tests__/reports.test.ts`; `src/lib/notifications/__tests__/team-recipients.test.ts`; `src/actions/__tests__/agency-user-notifications.test.ts`; `src/components/board/__tests__/board-actions.test.ts`; `src/components/portal/tasks/__tests__/`, `src/components/portal/projects/__tests__/`.
- Integration (skip unless `TENANT_TEST_DATABASE_URL` is set; run with `--runInBand`): `src/lib/agency-tasks/__tests__/project.integration.test.ts`, `board.integration.test.ts`, `tasks.integration.test.ts`, `people.integration.test.ts`, `team-access.integration.test.ts`, `move.integration.test.ts`; `src/actions/__tests__/portal-projects.integration.test.ts`; `src/lib/reports/__tests__/work-done-tasks.integration.test.ts`. Rows are `CANARY_*_TEST_` prefixed and cleaned up; `board.integration.test.ts` cleans `CANARY_TASKS_TEST_` globally, so other tests use another prefix.
- Cross-agency tests use two WHITE_LABEL agencies (Canary A and B): B can't read, move, edit, delete or comment on A's task, column or sub-project by id, and a house project with no client is never reachable.

## Not in v1

End clients seeing tasks, AI Agents or REST/MCP access to agency tasks, templates, attachments or subtasks added from the portal, email notices to agency staff.
