# Shared Client Projects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the single per-client agency board into the client's whole project, shared by the team and the agency: sub-projects with their own columns, a per-sub-project client report switch, and a portal Projects page.

**Architecture:** The agency-tasks lib (`src/lib/agency-tasks/`) stops scoping to the one `isAgencyBoard` sub-project. It scopes to "any sub-project of this agency's client project" (`project: { clientAccountId: { not: null } }` through `tenantDb(agencyId)`). Sub-project and column writes shared by team and portal move into one `src/lib/projects/structure.ts`. Report readers switch from `isAgencyBoard` to `Subproject.showOnReport`. `isAgencyBoard` is dropped last, once nothing reads it.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Prisma 7 + Postgres, Jest (node env, no jsdom), @dnd-kit, Zustand `useBoardStore`, shadcn/ui, sonner.

**Spec:** `docs/superpowers/specs/2026-12-07-shared-client-projects-design.md` (approved by Jom 2026-12-07). Builds on `docs/superpowers/plans/2026-12-07-agency-tasks.md` (all done on this branch) and its rules file `.claude/rules/agency-tasks.md`.

## Global Constraints

- Portal code reads and writes only through `tenantDb(agencyId)`. Every portal write calls `requirePortalWrite()` first ("Preview is read-only"). Only `src/lib/agency-tasks/people.ts` and `feature.ts` may import `@/lib/prisma` on the portal path (ESLint block in `eslint.config.mjs`). New portal lib files go under `src/lib/agency-tasks/`, so the block covers them.
- A portal-reachable project is one with `clientAccountId` set. House or internal projects with no client are never reachable from the portal. This matters for Magnet, which is a regular agency.
- Feature key stays `tool:tasks`; its label becomes "Projects". It is enforced in every portal action, the pages, the nav and the report readers.
- New sub-projects: default columns "To do", "Doing", "Done" (`isDone` on Done). The client's first sub-project is named "Agency tasks", with `showOnReport: true`. Other agency-made sub-projects also start with `showOnReport: true`. Team-made ones default to `false` (the column default).
- System sub-projects (`isClientRequests`, `isEmailTasks`, `isMeetingNotes`) can't be deleted from the portal. The message is "This group is used by client requests and can't be deleted" (Client requests), "…by email tasks…" or "…by meeting notes…".
- Columns in the portal: delete only when empty ("Move or delete its tasks first"); keep at least one Done column per sub-project ("Keep at least one Done column").
- A task moved to another sub-project of the same project lands at the end of the target's first column (by position).
- Titles shown in the portal (sub-project names, task titles) go through `sanitizeHouseName(text, brandName)` (`src/lib/platform/report-text.ts`). Saved text is what the user typed. Comments are shown as written.
- No email, push, WhatsApp, `Notification` or `Reminder` from portal project actions.
- UI: semantic tokens, light and dark, sentence case, `min-h-[44px]` tap targets, works at 375px. `<main className="app-canvas">` stays the only scroll container.
- Jest: `MSYS_NO_PATHCONV=1 npx jest <paths> --forceExit --testPathIgnorePatterns=/node_modules/`. Integration suites need `TENANT_TEST_DATABASE_URL` set to `.env`'s `DATABASE_URL` and run with `--runInBand`. New integration test prefix: `CANARY_SP_TEST_` (never reuse `CANARY_TASKS_TEST_`, `CANARY_T6_TEST_` or `CANARY_T12_TEST_`).
- Migrations: hand-written with the Write tool (never PowerShell `Set-Content`), applied with `npx prisma migrate deploy` to `platform_dev`, then `npx prisma generate`. A partial or raw index change updates `prisma/raw-objects.ts` in the same commit.
- Commits: stage specific files. Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Review Focus

1. **Magnet's portal users vs house projects:** a Magnet agency user must not reach a house project with no client (team-internal work). Every lookup filters `clientAccountId: { not: null }`. Test in Task 2.
2. **Stale ids after a delete:** a sub-project or column deleted in another tab. Actions on its id answer "Not found", never a 500 or a write elsewhere. Test in Task 4.
3. **Cross-project moves:** moving a task to a sub-project of another client, or of another agency, is refused ("Not found"). Test in Task 2.
4. **System sub-project delete by a direct action call** (not just a hidden button) is refused. Test in Task 4.
5. **Report switch:** turning a sub-project off removes its tasks from live and draft reports, but a published report is unchanged. A task hidden one by one stays hidden after the sub-project is turned back on. Test in Task 5.

---

### Task 1: Schema: `Subproject.showOnReport`, backfill, feature label

**Files:**
- Modify: `prisma/schema.prisma` (Subproject: `showOnReport Boolean @default(false)` with a comment)
- Create: `prisma/migrations/20261218000000_shared_client_projects/migration.sql`
- Modify: `src/lib/agencies/constants.ts` (`TOOL_FEATURE_LABELS["tool:tasks"] = "Projects"`), `src/components/admin/agencies/AgencyFeatures.tsx` (description "Shared client projects with sub-projects in the agency portal")
- Test: `src/lib/agencies/__tests__/agencies.test.ts` (or wherever labels are asserted; update)

**Interfaces:**
- Produces: `Subproject.showOnReport: boolean`.

- [ ] **Step 1: Write the migration.**

  ```sql
  ALTER TABLE "Subproject" ADD COLUMN "showOnReport" BOOLEAN NOT NULL DEFAULT false;
  UPDATE "Subproject" SET "showOnReport" = true WHERE "isAgencyBoard" = true;
  UPDATE "Subproject" SET "name" = 'Agency tasks' WHERE "isAgencyBoard" = true AND "name" = 'Tasks';
  ```

  The migration name must sort after every migration on staging. Check `ls prisma/migrations | tail`, and bump the timestamp if needed.
- [ ] **Step 2: Apply and generate:** `npx prisma migrate deploy`, then `npx prisma migrate status` (expect up to date), then `npx prisma generate`.
- [ ] **Step 3: Update the label test, then run it and `npx tsc --noEmit`.** Expect PASS.
- [ ] **Step 4: Commit:** `feat(agency-tasks): sub-project client report switch`.

---

### Task 2: Lib: the client project instead of the agency board

**Files:**
- Create: `src/lib/agency-tasks/project.ts`
- Modify: `src/lib/agency-tasks/board.ts` (keep `DEFAULT_COLUMNS`, `AgencyTaskNotFound` and the row/column types; remove `findAgencyBoard`, `ensureAgencyBoard`, `loadAgencyBoard`, `assertAgencyBoardTask` and `assertAgencyBoardColumn` once callers move), `src/lib/agency-tasks/tasks.ts`, `src/lib/agency-tasks/people.ts`, `src/lib/agency-tasks/detail.ts`
- Test: `src/lib/agency-tasks/__tests__/project.integration.test.ts` (new, prefix `CANARY_SP_TEST_`); update `tasks.integration.test.ts`, `move.integration.test.ts` and the people/board tests to the new names

**Interfaces:**
- Produces, in `project.ts`:
  - `type SystemKind = "client-requests" | "email-tasks" | "meeting-notes" | null`
  - `type PortalSubproject = { id: string; name: string; position: number; showOnReport: boolean; system: SystemKind }`
  - `type ClientProject = { projectId: string | null; subprojects: PortalSubproject[] }`. With no project yet, `subprojects` is one virtual entry `{ id: "virtual", name: "Agency tasks", position: 0, showOnReport: true, system: null }`.
  - `loadClientProject(agencyId, clientAccountId): Promise<ClientProject>`. Throws `AgencyTaskNotFound` when the client isn't this agency's.
  - `ensureClientProject(agencyId, clientAccountId, userId): Promise<{ projectId: string; firstSubprojectId: string }>`. Creates the project and the "Agency tasks" sub-project with default columns and `showOnReport: true` if missing. It keeps the P2002 retry loop. It uses `isAgencyBoard: true` on create only until Task 9 drops the column.
  - `loadSubprojectBoard(agencyId, subprojectId | "virtual", clientAccountId): Promise<AgencyBoard>` (AgencyBoard keeps its shape; "virtual" gives three `virtual:N` columns)
  - `assertProjectTask(agencyId, taskId): Promise<{ clientAccountId: string; projectId: string; subprojectId: string }>`
  - `assertProjectColumn(agencyId, columnId)` (same return shape)
  - `assertProjectSubproject(agencyId, subprojectId): Promise<{ clientAccountId: string; projectId: string; system: SystemKind }>`
  - All of these throw `AgencyTaskNotFound`, and all filter `project: { clientAccountId: { not: null } }`.
- Changes, in `tasks.ts`:
  - `createAgencyTask(agencyId, clientAccountId, columnRef, input, userId)` keeps its signature. `columnRef` is a real column id or `virtual:N`, and `virtual:N` calls `ensureClientProject` first.
  - New `moveAgencyTaskToSubproject(agencyId, taskId, toSubprojectId, userId): Promise<void>`: same project only, lands at the end of the target's first column, closes the gap left in the source column.
  - Every `isAgencyBoard` filter becomes the client-project filter.
  - `listAgencyTasks` filters gain `subprojectId?: string`, and rows gain `subprojectId` and `subprojectName`.
- Changes, in `detail.ts`: `AgencyTaskDetail` gains `subproject: { id; name }`, `siblings: { id; name }[]` (the project's sub-projects, for the move select) and `extras: { attachments: number; subtasks: number }`.

- [ ] **Step 1: Write the failing integration tests** in `project.integration.test.ts`:
  - `loadClientProject` with no project returns the virtual "Agency tasks".
  - `ensureClientProject` twice in parallel creates one project and one "Agency tasks" sub-project with To do/Doing/Done and `showOnReport` true.
  - A team-made sub-project in the same project is listed and reachable: `assertProjectTask` accepts a task in it.
  - A house project with no client (`agencyId` = `agency_magnet`, `clientAccountId` null) isn't reachable: `assertProjectTask(MAGNET, houseTaskId)` throws `AgencyTaskNotFound`.
  - Canary B can't reach Canary A's sub-project, column or task by id.
  - `moveAgencyTaskToSubproject`: same project, the task lands last in the target's first column and the source positions stay contiguous. Another client's sub-project throws `AgencyTaskNotFound`.
  - `system` is set for `isClientRequests`, `isEmailTasks` and `isMeetingNotes` sub-projects.
- [ ] **Step 2: Run; expect FAIL** (module missing).
- [ ] **Step 3: Implement.** Point the existing callers (`portal-tasks.ts` actions, `people.ts`, `detail.ts`) at the new asserts, so `tsc` stays clean. `listPortalBoard(clientId)` keeps working by loading the first sub-project, until Task 4 replaces it.
- [ ] **Step 4: Run** the new and updated agency-tasks suites in band with the integration env, plus `src/actions/__tests__/portal-tasks.test.ts`, `npx tsc --noEmit` and eslint on changed files. Expect PASS.
- [ ] **Step 5: Commit:** `refactor(agency-tasks): scope to the client's project, not one board`.

---

### Task 3: Shared structure helpers; team side uses them and gets the report switch

**Files:**
- Create: `src/lib/projects/structure.ts`
- Modify: `src/actions/columns.ts` (create/update/delete/setDone/reorder use the helpers), `src/actions/subprojects.ts` (`updateSubproject` rename part, `deleteSubproject`, `reorderSubprojects` use the helpers; new `setSubprojectShowOnReport(subprojectId, on)` with the same auth as `updateSubproject`), the team sub-project menu in `src/components/project/subproject-card.tsx` (a "Show on client report" switch, shown only when the project has a client)
- Test: `src/lib/projects/__tests__/structure.test.ts` (unit, with a fake db); extend existing column/subproject action tests if present

**Interfaces:**
- Produces, in `structure.ts`. Every function takes `db: StructureDb`, a minimal structural type covering the `subproject`, `column` and `task` delegates and `$transaction` that both `prisma` and `TenantDb` satisfy. Each returns plain data or throws `StructureError(message)`:
  - `createSubprojectWithColumns(db, { projectId, name, showOnReport }): Promise<{ id: string }>`. Position max+1, default columns, one transaction.
  - `renameSubproject(db, id, name)`. Name trimmed, 1–80 chars, else "Give the sub-project a name".
  - `deleteSubprojectChecked(db, id, { allowSystem: boolean })`. With `allowSystem` false, refuses the system kinds with the Global Constraints messages.
  - `reorderSubprojectsIn(db, projectId, orderedIds)`. The ids must be exactly the project's sub-projects.
  - `setShowOnReport(db, id, on)`
  - `createColumnIn(db, subprojectId, name)`. Inserted before the first Done column, else last.
  - `updateColumnIn(db, columnId, { name?, color? })`
  - `deleteColumnChecked(db, columnId, { keepOneDone: boolean })`. Refuses non-empty columns always. With `keepOneDone`, refuses the last Done column.
  - `setColumnDoneIn(db, columnId, isDone, { keepOneDone })`
  - `reorderColumnsIn(db, subprojectId, orderedIds)`
- Team actions keep their auth and messages. They pass `prisma`, `allowSystem: true` and `keepOneDone: false`, so team behaviour is unchanged, except that non-empty column deletes follow the team action's current rule (read it, and keep whichever rule it has today via an option).

- [ ] **Step 1: Write failing unit tests** for each helper's rule:
  - system delete refused or allowed;
  - last Done kept or not;
  - non-empty column refused;
  - reorder with a foreign or missing id refused;
  - a blank name refused;
  - a new column inserted before Done.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement the helpers and switch the team actions to them.** Add the team switch UI.
- [ ] **Step 4: Run** the structure tests, the existing column/subproject tests, `tsc` and eslint. Expect PASS.
- [ ] **Step 5: Commit:** `refactor(projects): shared sub-project and column helpers; report switch on the team side`.

---

### Task 4: Portal project actions

**Files:**
- Create: `src/actions/portal-projects.ts` ("use server")
- Modify: `src/actions/portal-tasks.ts` (`listPortalBoard` is removed; `getPortalTask` returns the new detail fields; new `movePortalTaskToSubproject(taskId, subprojectId)`), `src/actions/__tests__/portal-write-guard.test.ts` (new reads in `PORTAL_READS`), `eslint.config.mjs` (add `src/actions/portal-projects.ts` to the agency-tasks block)
- Test: `src/actions/__tests__/portal-projects.test.ts` (unit, mocked lib); `src/lib/agency-tasks/__tests__/project.integration.test.ts` (extend with action-level cross-agency cases if it's cheaper there)

**Interfaces:**
- Produces, in `portal-projects.ts`, all `{ ok: true, ... } | { ok: false; error: string }` like `portal-tasks.ts`:
  - Reads: `listPortalProjects(): { ok: true; clients: { id; name; hasProject: boolean; subprojectCount: number }[] }`. Active clients, those with a project first, then by name.
  - Reads: `getPortalProject(clientId, subprojectId?: string): { ok: true; client: { id; name }; project: ClientProject; selected: string; board: AgencyBoard; people: PortalPeople }`. `selected` = the given id if it's in the project, else the first.
  - Writes: `createPortalSubproject(clientId, name): { ok: true; id }`. Calls `ensureClientProject` first, so the first real sub-project is still "Agency tasks"; then `showOnReport: true`.
  - Writes: `renamePortalSubproject(id, name)`, `deletePortalSubproject(id)` (`allowSystem: false`), `reorderPortalSubprojects(clientId, orderedIds)`, `setPortalSubprojectOnReport(id, on)`
  - Writes: `createPortalColumn(subprojectId, name)`, `updatePortalColumn(id, { name?, color? })`, `deletePortalColumn(id)` (`keepOneDone: true`), `setPortalColumnDone(id, isDone)` (`keepOneDone: true`), `reorderPortalColumns(subprojectId, orderedIds)`
- Every write:
  - checks `requirePortalWrite()`, then `agencyHasTasks`;
  - then calls `assertProject*` through `tenantDb`;
  - then the structure helper with `tenantDb(agencyId)`;
  - maps `AgencyTaskNotFound` to "Not found", `StructureError` to its message and anything else to "Something went wrong.";
  - then `revalidatePath("/portal/projects/" + clientId)` and `revalidatePath("/portal/tasks")`.
- Sub-project and column names in read results go through `sanitizeHouseName` with the agency's brand name.

- [ ] **Step 1: Write failing tests:**
  - every write refuses in preview with "Preview is read-only", and with `tool:tasks` off;
  - a foreign id gives "Not found";
  - a stale (deleted) sub-project or column id gives "Not found";
  - `deletePortalSubproject` on a system sub-project returns its message even when called directly;
  - `deletePortalColumn` on the last Done column returns "Keep at least one Done column";
  - `getPortalProject` with a foreign `subprojectId` falls back to the first;
  - a "Magnet" sub-project name is shown with the agency's brand;
  - no `sendEmail`, `Notification` or `Reminder` calls (mock and assert not called).
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the action tests, the write-guard test, the integration suites in band, `tsc` and eslint. Expect PASS.
- [ ] **Step 5: Commit:** `feat(agency-tasks): portal actions for sub-projects and columns`.

---

### Task 5: Report readers use `showOnReport`

**Files:**
- Modify: `src/lib/reports/work-done.ts`, `src/lib/reports/coming-up-tasks.ts`, `src/actions/agency-workspace.ts` (`ownsWorkRef` case TASK: client project + `showOnReport`), `src/lib/project-analytics/activity.ts` (rename option `agencyBoardOnly` to `reportGroupsOnly`, filter `subproject: { showOnReport: true }`; keep no-options behaviour)
- Test: update `src/lib/reports/__tests__/work-done-tasks.integration.test.ts` and the coming-up tests, plus unit tests that mock the filter

**Interfaces:**
- Consumes: `Subproject.showOnReport`.
- Unchanged signatures.

- [ ] **Step 1: Write failing tests:**
  - a done task in a `showOnReport` sub-project appears; one in an off sub-project doesn't;
  - turning the sub-project off removes it from `readWorkDone` and `readComingUpTasks`;
  - a task hidden one by one (`ClientWorkHidden`) stays hidden after the sub-project is turned back on;
  - `loadClientLinkReport` for a published month returns its frozen content regardless of the switch (assert that `readWorkDone` isn't consulted for a published month, or that the output is unchanged);
  - tasks from a house project with no client never appear.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the report suites (unit and integration in band), `tsc` and eslint. Expect PASS.
- [ ] **Step 5: Commit:** `feat(agency-tasks): client report reads sub-projects with the report switch on`.

---

### Task 6: Portal Projects list page, nav, client page link

**Files:**
- Create: `src/app/(portal)/portal/projects/page.tsx`, `src/components/portal/projects/PortalProjectList.tsx`
- Modify: `src/components/portal/portal-nav.ts` (the `tasks` option adds `{ title: "Projects", href: "/portal/projects", icon: FolderKanban }` in place of the Tasks item; `isPortalNavActive` makes `/portal/tasks` count as Projects), `src/components/portal/PortalSidebar.tsx` (prop name unchanged), `src/app/(portal)/portal/clients/[clientId]/page.tsx` (the Tasks tab is removed; an "Open project" link goes to `/portal/projects/<clientId>` beside "See what the client sees", shown when `tasksOn`), `src/lib/agency-workspace/client-setup.ts` (`ClientTab` drops "tasks"; an old `?tab=tasks` falls back like any unknown tab)
- Test: `src/components/portal/__tests__/portal-sidebar.test.ts`, `src/components/portal/projects/__tests__/PortalProjectList.test.ts`, `src/app/(portal)/portal/__tests__/client-page-tabs.test.ts`, `src/lib/agency-workspace/__tests__/client-setup.test.ts`

**Interfaces:**
- Consumes: `listPortalProjects`.

- [ ] **Step 1: Write failing tests:**
  - the nav shows "Projects" only with `{ tasks: true }`, and is active on `/portal/projects/x` and `/portal/tasks`;
  - the list shows clients with a project first, each with its sub-project count ("3 sub-projects"), linking to `/portal/projects/<id>`; a client with no project shows "Start project";
  - the list has an "All open tasks" link to `/portal/tasks`;
  - the client page has no Tasks tab and shows "Open project" only when the feature is on;
  - the tab order is This month, Report, Results, Setup.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** The page calls `portalAuth()` and returns `notFound()` when the feature is off.
- [ ] **Step 4: Run** the tests, `tsc` and eslint. Expect PASS.
- [ ] **Step 5: Commit:** `feat(agency-tasks): portal Projects page and nav`.

---

### Task 7: Portal project page (sub-project tabs, board, column editing, task panel)

**Files:**
- Create: `src/app/(portal)/portal/projects/[clientId]/page.tsx`, `src/components/portal/projects/PortalProjectView.tsx` (tabs, menu, board), `src/components/portal/projects/SubprojectMenu.tsx`, `src/components/portal/projects/portal-project-model.ts` (pure helpers: tab hrefs, `canDeleteSubproject(system)`, menu items)
- Modify: `src/components/portal/tasks/PortalTaskBoard.tsx` (takes `subprojectId` and column-edit callbacks; the "virtual" sub-project keeps today's virtual columns), `src/components/portal/tasks/portal-board-actions.ts` (column add/rename/delete/reorder/done wired to the portal actions through `BoardActions`, extending `BoardActions` only with optional members, so the team board is unchanged), `src/components/portal/tasks/PortalTaskSheet.tsx` (a "Sub-project" select from `detail.siblings` calling `movePortalTaskToSubproject` with the same revert-on-refusal rule (`settleSave`), and an extras line "Has N attachments and M subtasks" when either count is above 0)
- Test: `src/components/portal/projects/__tests__/PortalProjectView.test.ts`, `src/components/portal/tasks/__tests__/PortalTaskBoard.test.ts` (extend)

**Interfaces:**
- Consumes: `getPortalProject`, the Task 4 writes, `movePortalTaskToSubproject`.
- URL: `/portal/projects/<clientId>?sp=<subprojectId>`.

- [ ] **Step 1: Write failing tests** (renderToStaticMarkup plus pure helpers):
  - one tab per sub-project in position order, the selected one marked `aria-current`;
  - a "+ Sub-project" control;
  - the menu shows Rename, Show on client report (a switch), Move left/right and Delete. Delete is absent for system sub-projects, with the reason shown;
  - the board renders the selected sub-project's columns;
  - a column header menu offers Rename, Mark as Done or Not done, and Delete (disabled with "Move or delete its tasks first" when it has tasks);
  - the sheet shows the Sub-project select with siblings and the extras line;
  - nothing renders "Magnet".
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Under 768px, keep the stacked-column layout with "Move to". Confirm dialogs (AlertDialog) for deleting a sub-project ("Delete <name> and its N tasks? This can't be undone.") and a column. Errors toast through `reportResult`.
- [ ] **Step 4: Run** the tests, `tsc` and eslint. Expect PASS.
- [ ] **Step 5: Commit:** `feat(agency-tasks): portal project page with sub-projects and column editing`.

---

### Task 8: Tasks list: sub-project filter and label

**Files:**
- Modify: `src/actions/portal-tasks.ts` (`listPortalTasks` passes `subprojectId`), `src/components/portal/tasks/portal-task-filters.ts` (`sp` param, validated against the returned sub-projects), `src/components/portal/tasks/PortalTaskList.tsx` (a Sub-project select, shown when a client is selected, and each row labelled "Client · Sub-project"), `src/app/(portal)/portal/tasks/page.tsx`
- Test: `src/components/portal/tasks/__tests__/PortalTaskList.test.ts`, `portal-task-filters` tests

- [ ] **Step 1: Write failing tests:**
  - `?sp=` round-trips through `parseTaskFilters` and `filtersToQuery`;
  - an unknown sub-project is treated as unset;
  - rows show the sub-project name;
  - the Sub-project select is hidden until a client is chosen.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, `tsc` and eslint. Expect PASS.
- [ ] **Step 5: Commit:** `feat(agency-tasks): sub-project filter on the Tasks list`.

---

### Task 9: Drop `isAgencyBoard`

**Files:**
- Create: `prisma/migrations/20261218000001_drop_agency_board_flag/migration.sql`
- Modify: `prisma/schema.prisma`, `prisma/raw-objects.ts` (remove `Subproject_one_agency_board_per_project`), `src/lib/agency-tasks/project.ts` (no `isAgencyBoard` on create), any remaining references (`git grep -n isAgencyBoard -- src prisma/schema.prisma` must be empty)
- Test: existing suites

- [ ] **Step 1: Write the migration:**

  ```sql
  DROP INDEX IF EXISTS "Subproject_one_agency_board_per_project";
  ALTER TABLE "Subproject" DROP COLUMN "isAgencyBoard";
  ```

- [ ] **Step 2: Apply, check status and generate** (as in Task 1). Then remove the references.
- [ ] **Step 3: Run** `git grep -n isAgencyBoard -- src prisma/schema.prisma prisma/raw-objects.ts` (expect nothing), `npx tsc --noEmit`, and Jest over `src/lib/agency-tasks src/actions/__tests__ src/lib/reports src/components/portal src/components/board src/lib/projects`. Then run the agency-tasks and report integration suites in band. Expect PASS.
- [ ] **Step 4: Commit:** `refactor(agency-tasks): drop the agency board flag`.

---

### Task 10: Docs and full check

**Files:**
- Modify: `.claude/rules/agency-tasks.md` (rewrite for shared projects: scope rule, structure helpers, report switch, system sub-projects, Projects page, "comments on agency clients' projects are seen by the agency"), `CLAUDE.md` (feature index row text "Agency projects (shared client projects, portal Projects page)"), `.claude/rules/database.md` (`Subproject.showOnReport`; `isAgencyBoard` removed), `.claude/rules/agency-workspace.md` (the client page "Open project" link replaces the Tasks tab)

- [ ] **Step 1: Write the docs.** Keep each rules file under 40,000 chars.
- [ ] **Step 2: Full check:**
  - `npx tsc --noEmit`;
  - eslint on files changed since the plan commit (0 errors);
  - the full `npx jest` (no integration env), then the full suite with the integration env, `--runInBand`.
  - Expect all pass.
- [ ] **Step 3: Commit:** `docs(agency-tasks): shared client projects`.
