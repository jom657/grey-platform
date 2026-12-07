---
paths:
  - "src/lib/agency-tasks/**"
  - "src/actions/portal-tasks.ts"
  - "src/components/portal/tasks/**"
  - "src/app/(portal)/portal/tasks/**"
  - "src/components/board/board-actions.ts"
---

# Agency tasks (portal task board)

Spec: `docs/superpowers/specs/2026-12-07-agency-tasks-design.md`. Migration: `prisma/migrations/20261215000000_agency_tasks`.

Each agency client has a simple task board in the portal: To do, Doing, Done. It is built on the existing `Project` / `Subproject` / `Column` / `Task` / `Comment` / `TaskLink` tables. There is no second task table and no "client task" model. Our team sees the same rows in `/projects`.

## The board rule

- `Subproject.isAgencyBoard` marks the one board per client project that the agency sees. A partial unique index (`Subproject_one_agency_board_per_project`) allows one per project.
- The portal sees only that subproject. Team-made subprojects on the same project stay team-only. Every portal read and write filters on `isAgencyBoard: true`, so a task in a team-only subproject is "not found" to the agency.
- The board is named "Tasks". Default columns, in order: "To do", "Doing", "Done" (`isDone: true` on Done). `DEFAULT_COLUMNS` in `board.ts`. Columns are fixed in the portal: no add, rename, reorder or delete.
- `ensureAgencyBoard(agencyId, clientAccountId, userId)` (`board.ts`) creates the project and board on the agency's first task, never on viewing.
  - A client with no board shows three virtual columns (`virtual:0..2`) with no database rows. `createAgencyTask` turns a virtual column ref into the real column after ensuring the board.
  - A team-made project for the client is reused.
  - A new project is `kind: CLIENT`, status `IN_PROGRESS` (the spec said ACTIVE; the code is right), `ownerId` = the agency user, no Drive folder, no WhatsApp, no onboarding. It does not call the team's `createProject`.
  - The board and its columns are created in one transaction. Unique clashes from two parallel first tasks are retried (up to 3 times) by reading what the other call made.
  - An AGENCY user as project owner is allowed. Team pages must not break on it.
- `assertAgencyBoardTask` and `assertAgencyBoardColumn` prove a task or column sits on an agency board of this agency. A foreign id, a team-only subproject id or a column on a different board throws `AgencyTaskNotFound`, which the actions return as "Not found".
- Moving a task keeps positions dense (`moveAgencyTask` rewrites positions in the target and source columns). `Task.completedAt` is kept by database triggers from `Column.isDone`, so moving to Done sets it and moving out clears it. Don't set it in code.
- Moving a task out of the "Tasks" subproject (team's choice) removes it from the agency's view.

## Data access rule

- Portal task code reads and writes only through `tenantDb(agencyId)`. The agency id comes from the portal session, never from an argument or a form.
- Exactly two files in this area import `@/lib/prisma`, enforced by ESLint (`eslint.config.mjs`, block for `src/lib/agency-tasks/**` and `src/actions/portal-tasks.ts`, with `ignores` for these two and for `__tests__`):
  - `src/lib/agency-tasks/people.ts`: `User` is platform-only and `tenantDb` refuses nested relation writes and `User` includes.
  - `src/lib/agency-tasks/feature.ts`: `agencyHasTasks` reads `Agency`, which `tenantDb` refuses.
- People helper rules (`people.ts`). Every function proves ownership through `tenantDb` first and selects only `id`, `name`, `image`.
  - `listAssignableStaff`: active users with role AGENCY and this `agencyId` only. Never team users, never another agency's.
  - `setAgencyTaskAssignees`: new assignees must be active AGENCY users of this agency, otherwise `AgencyTaskNotFound`. A team user already on the task stays and is shown read-only (`fromAgency: false`). The agency can't add or remove team users. An already-assigned agency user stays even if deactivated.
  - `peopleForTasks` and `commentAuthors` return people for tasks and comments the agency owns.
- Counts (comments, links) and "Show on report" flags come from separate `tenantDb` queries, not from `User` joins.

## Portal actions

`src/actions/portal-tasks.ts` ("use server"). Never `export type { X }` from it without `from`.

- Reads (`listPortalBoard`, `listPortalTasks`, `getPortalTask`) use `portalAuth()`, so a previewing admin may read. Writes (`createPortalTask`, `updatePortalTask`, `movePortalTask`, `deletePortalTask`, `setPortalTaskAssignees`, `addPortalTaskComment`, `deletePortalTaskComment` (own comments only), `addPortalTaskLink`, `removePortalTaskLink`, `setPortalTaskOnReport`) call `requirePortalWrite()` first: "Preview is read-only". The portal write-guard test enumerates them.
- Then the `tool:tasks` check through `agencyHasTasks`: "Tasks aren't turned on for your agency."
- Results are `{ ok: true, ... } | { ok: false, error }`. Input errors (`AgencyTaskInputError`) show as written; anything else is "Something went wrong."
- Write logic lives in `src/lib/agency-tasks/tasks.ts` (create, update, move, delete, comments, links, `listAgencyTasks`). Future REST or MCP writes for agency tasks must use these helpers, not copy them.
- OWNER and STAFF have the same rights, delete included.
- Titles are trimmed, 1 to 200 characters; descriptions and comments up to 5000. Link URLs go through `normalizeWorkUrl`. Comments are plain text, no mentions.
- `ActivityLog` rows are written like the team's, with the agency user as actor. A logging failure never breaks the write.
- No email, push, WhatsApp, `Notification` or `Reminder` row is created. A test asserts the actions never call the email queue.
- No attachments, subtasks, departments, templates, reminders or email templates in the portal.

## Feature key

- `tool:tasks`, label "Tasks", in `TOOL_FEATURES` and `DEFAULT_AGENCY_FEATURES` (`src/lib/agencies/constants.ts`). The migration adds it to existing agencies.
- Enforced server-side: every portal action, `readWorkDone` (no TASK items when off), `readComingUpTasks` (empty when off) and the older portal Reports panel. The nav item and the client page tab are hidden when off.
- HOUSE agencies have every feature (`agencyHasFeature`), so feature-off tests must use a WHITE_LABEL agency.

## Portal UI

- Client page (`src/app/(portal)/portal/clients/[clientId]/page.tsx`): tabs This month, Tasks, Results, Setup (`?tab=tasks`, `TABS_WITH_TASKS`). The tab is second, not fourth as the spec said.
- `/portal/tasks` (`src/app/(portal)/portal/tasks/page.tsx`, `portalNav({ tasks })`): open tasks across the agency's clients, grouped by client. Filters: client, assignee (including "Mine"), due (overdue, this week, no date). Done tasks show behind a toggle, last 30 days. "This week" means today through today + 7.
- Components in `src/components/portal/tasks/`: `PortalTaskBoard` (desktop board, phone grouped list), `PortalTaskList`, `PortalTaskSheet` (title, description, column, assignees, due date, priority, links, comments, "Show on report"), `portal-board-actions.ts` (the portal's `BoardActions`), `portal-board-model.ts`.
- The shared board components (`KanbanBoard`, `BoardColumn`, `TaskCard`, `AddTaskForm`) take an `actions: BoardActions` prop (`src/components/board/board-actions.ts`). No prop means `teamBoardActions`, so the team board behaves as before. Portal mode has no `columns` and `teamExtras: false`: no column menu, no add column, no bulk select, no department chips.
- Semantic tokens, light and dark, sentence case, `min-h-[44px]` tap targets, works at 375px wide.

## Report tie-in

- "What we did": `readWorkDone` (`src/lib/reports/work-done.ts`) has kind `TASK`: tasks completed in the month, only from the `isAgencyBoard` subproject, title through `sanitizeHouseName(title, brandName)`. Hidden through `ClientWorkHidden` (`kind TASK`, `refId` = task id). `WorkKind.TASK` was added for this.
- "Coming up": `readComingUpTasks` (`src/lib/reports/coming-up-tasks.ts`) lists tasks on the agency board that are open (`completedAt` null), not hidden, and due from today (UTC date) through today + 30 days inclusive. Title and date only, no assignee, at most 20 (`COMING_UP_LIMIT`), shown above the plan text. Used by the live report (`live-report.ts`), the work panel (`work-panel-data.ts`) and the report components (`ComingUp.tsx`).
- Older portal Reports panel: `getPortalReport` calls `workDone(..., { agencyBoardOnly: true, hidden, skipTasks: !tasksOn })`, so it lists only agency-board tasks and skips hidden ones. Team callers of `workDone` pass no options and are unchanged.
- "Show on report" is on by default and writes or removes a `ClientWorkHidden` row.

## Team side

- Agency tasks show in `/projects` (the client's project, "Tasks" subproject) with the existing board and task modal. No new limits: team-only extras work as on any task and just don't show in the portal.
- Who on the team can act: the same rule as any project (`requireProjectMembership`). There are no automatic team members.
- **Notification filter.** AGENCY users are left out of every team-side channel: email, push, WhatsApp mentions, `Notification` and `Reminder` rows. One shared helper, `src/lib/notifications/team-recipients.ts` (`isAgencyUser`, `withoutAgencyUsers`). Used in `src/actions/` (`comments.ts`, `notifications.ts`, `email.ts`, `chat.ts`, `client-tickets.ts`, `onboarding.ts`), `src/lib/approvals/notify.ts`, and the in-app notices in `src/lib/blog/notify.ts` and `src/lib/gbp/notify.ts` (the owner of a lazily created project is the portal user who added the first task). `src/actions/reminders.ts` and `src/actions/client-auth.ts` don't use the helper: each has its own `role === "AGENCY"` check. **Digests:** `sendDailyDigests` and `sendWeeklyDigests` (`src/actions/email.ts`) exclude role AGENCY from their recipient queries, and `digestGroupsForUser` returns no group for an AGENCY user, since the overdue and due-soon queries match tasks by assignee. Any new team-side sender that loops over task owners, assignees, members or mentions must filter through the helper.

- **Lazy project and provisioning.** A client's project is created lazily by `ensureAgencyBoard` on the first task (bare: no email, no dedup key, owner is the creating user). A client has at most one project (`clientAccountId` is unique), so `provisionProject` (`src/lib/projects/provision.ts`), after `ensureClientAccount`, adopts a project already linked to that client: it sets `clientEmail` / `clientDedupKey` when unset and the key is free, hands it to the call's owner when its owner is an AGENCY user, connects the requested members and departments (so the team can open it), and returns it as `adopted: true` through `mergeInto`. A `P2002` on `clientAccountId` at create (a race) adopts the same way. `createProject` in `src/actions/projects.ts` keeps its "That client already has a project linked" refusal.
- **Positions.** Task positions in a column are contiguous from 0: create appends, `deleteAgencyTask` closes the gap, `moveAgencyTask` shifts ranges with `updateMany` (constant number of queries).

## Tests

- Unit: `src/lib/agency-tasks/__tests__/board.test.ts`, `feature.test.ts`; `src/actions/__tests__/portal-tasks.test.ts`, `portal-write-guard.test.ts`; `src/lib/agencies/__tests__/tool-tasks-feature.test.ts`; `src/lib/reports/__tests__/coming-up-tasks.test.ts`, `work-done.test.ts`; `src/lib/portal/__tests__/reports.test.ts`; `src/lib/notifications/__tests__/team-recipients.test.ts`; `src/actions/__tests__/agency-user-notifications.test.ts`; `src/components/board/__tests__/board-actions.test.ts`; `src/components/portal/tasks/__tests__/`.
- Integration (skip unless `TENANT_TEST_DATABASE_URL` is set; run with `--runInBand`): `src/lib/agency-tasks/__tests__/board.integration.test.ts`, `tasks.integration.test.ts`, `people.integration.test.ts`, `team-access.integration.test.ts`; `src/lib/reports/__tests__/work-done-tasks.integration.test.ts` (rows prefixed `CANARY_T6_TEST_`), `src/lib/agency-tasks/__tests__/move.integration.test.ts` (`CANARY_T12_TEST_`). They use `CANARY_*_TEST_` prefixed rows and clean up. `board.integration.test.ts` cleans `CANARY_TASKS_TEST_` globally, so other tests must use another prefix.
- Cross-agency tests use two WHITE_LABEL agencies (Canary A and B): B can't read, move, edit, delete or comment on A's task, column or board by id.

## Not in v1

End clients seeing tasks, AI Agents or REST/MCP access to agency tasks, templates, attachments, email notices to agency staff, custom columns.
