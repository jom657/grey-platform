# Agency Tasks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every agency a per-client task board (To do / Doing / Done) in the portal, plus an agency-wide Tasks page, feeding the client report's "What we did" and "Coming up", on the existing task tables.

**Architecture:** Each client's existing-or-lazily-created `Project` gets one `Subproject` flagged `isAgencyBoard`; the portal sees only that board. Portal reads and writes go through `src/actions/portal-tasks.ts` → `src/lib/agency-tasks/*` → `tenantDb(agencyId)`, with one prisma-backed people helper. The dnd-kit board components take an `actions` prop so the portal reuses them. The report reads finished and upcoming agency-board tasks.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Prisma 7 + PostgreSQL, @dnd-kit, Zustand (`useBoardStore`), Jest, shadcn/ui + Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-07-agency-tasks-design.md`

## Global Constraints

- Portal code reads only through `tenantDb(agencyId)`; every portal write calls `requirePortalWrite()` first ("Preview is read-only").
- The only portal-path file that imports `@/lib/prisma` is `src/lib/agency-tasks/people.ts`; ESLint enforces it (Task 3).
- Feature key `tool:tasks`, label "Tasks", in `DEFAULT_AGENCY_FEATURES`, backfilled onto existing agencies; enforced in actions and report readers. HOUSE agencies have every feature (`agencyHasFeature`), so feature-off tests use a WHITE_LABEL agency.
- Default columns, in order: "To do", "Doing", "Done" (`isDone: true` on Done). Board name "Tasks". Columns are fixed in the portal.
- "Coming up" tasks: open (`completedAt` null), on the agency board, not hidden, due from today (UTC date) through today + 30 days inclusive.
- No email, push, WhatsApp or `Notification`/`Reminder` row is created by portal task actions; team-side channels skip users with role AGENCY.
- Task titles on client surfaces pass through `sanitizeHouseName(title, brandName)`. Nothing agency-facing says "Magnet" or "MagnetOS".
- Portal attachments, subtasks, departments, templates, reminders, email templates: none.
- UI: semantic tokens, light and dark, sentence case, `min-h-[44px]` tap targets, works at 375px wide. `<main className="app-canvas">` stays the only scroll container.
- Commands only with `.env` on `platform_dev` and `OUTBOUND_MODE=off`. Jest: `npx jest <paths> --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/`. Integration tests run when `TENANT_TEST_DATABASE_URL` is set (Canary A / Canary B agencies), skipped otherwise.
- Migrations: write `migration.sql` with the Write tool (never PowerShell `Set-Content`). Never stage `prisma/migrations/migration_lock.toml` or `.claude/rules/.impeccable/`. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Review Focus

1. **A task the team moved off the agency board, or a board subproject the team deleted:** the portal shows "not found" for that task, never a crash; the next portal "Add task" makes a fresh board. (Test in Task 2.)
2. **A finished task moved back out of Done:** it leaves "What we did" (the trigger clears `completedAt`). (Test in Task 6.)
3. **An open task with no due date, or overdue:** not listed under "Coming up" on the report or This month; still on the board and on the Tasks page ("No date" / "Overdue" filters). (Tests in Tasks 6 and 10.)
4. **A task title naming the house agency:** scrubbed by `sanitizeHouseName` on the report. (Test in Task 6.)
5. **An agency user who was deactivated while still assigned:** still shown on the task, not offered in the picker, and can't be newly assigned. (Test in Task 3.)

---

### Task 1: Schema, migration and feature key

**Files:**
- Modify: `prisma/schema.prisma` (`Subproject`, `enum WorkKind`)
- Create: `prisma/migrations/20261215000000_agency_tasks/migration.sql`
- Modify: `src/lib/agencies/constants.ts` (`TOOL_FEATURES`, `TOOL_FEATURE_LABELS`, `DEFAULT_AGENCY_FEATURES`)
- Test: `src/lib/agencies/__tests__/tool-tasks-feature.test.ts`

**Interfaces:**
- Produces: `Subproject.isAgencyBoard: boolean`; `WorkKind.TASK`; `ToolFeature` includes `"tool:tasks"`.

- [ ] **Step 1: Write the failing test**

```ts
import { TOOL_FEATURES, TOOL_FEATURE_LABELS, DEFAULT_AGENCY_FEATURES } from "@/lib/agencies/constants";
it("tool:tasks is a feature, labelled Tasks, on by default", () => {
  expect(TOOL_FEATURES).toContain("tool:tasks");
  expect(TOOL_FEATURE_LABELS["tool:tasks"]).toBe("Tasks");
  expect(DEFAULT_AGENCY_FEATURES).toContain("tool:tasks");
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx jest src/lib/agencies/__tests__/tool-tasks-feature.test.ts --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/`
Expected: FAIL (`tool:tasks` missing).

- [ ] **Step 3: Add the feature key** to the three constants in `src/lib/agencies/constants.ts`.

- [ ] **Step 4: Schema.** Add `isAgencyBoard Boolean @default(false)` to `Subproject` (with a comment: the one board per client project the agency portal sees). Add `TASK` to `enum WorkKind`.

- [ ] **Step 5: Create the migration** with `npx prisma migrate dev --create-only --name agency_tasks`, then replace its `migration.sql` (Write tool) with:

```sql
ALTER TYPE "WorkKind" ADD VALUE IF NOT EXISTS 'TASK';
ALTER TABLE "Subproject" ADD COLUMN "isAgencyBoard" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Subproject_one_agency_board_per_project" ON "Subproject"("projectId") WHERE "isAgencyBoard";
UPDATE "Agency" SET "features" = array_append("features", 'tool:tasks') WHERE NOT ('tool:tasks' = ANY("features"));
```

(Rename the folder to `20261215000000_agency_tasks` if Prisma picked another timestamp, so it sorts after `20261214000000_client_goals`.)

- [ ] **Step 6: Apply and generate.** Run `npx prisma migrate dev` then `npx prisma generate`. Expected: migration applied to `platform_dev`, no drift.

- [ ] **Step 7: Run the test and `npx tsc --noEmit`.** Expected: PASS; tsc clean (a `switch` over `WorkKind` without `TASK` is fixed in Task 6; if tsc flags one now, add `case "TASK": break;` as a placeholder there).

- [ ] **Step 8: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261215000000_agency_tasks/migration.sql src/lib/agencies/constants.ts src/lib/agencies/__tests__/tool-tasks-feature.test.ts
git commit -m "feat(agency-tasks): agency board flag, TASK work kind, tool:tasks feature"
```

---

### Task 2: Agency board core (`ensureAgencyBoard`, board reads, ownership)

**Files:**
- Create: `src/lib/agency-tasks/board.ts`, `src/lib/agency-tasks/feature.ts`
- Test: `src/lib/agency-tasks/__tests__/board.integration.test.ts`, `src/lib/agency-tasks/__tests__/feature.test.ts`

**Interfaces:**
- Produces:
  - `DEFAULT_COLUMNS: readonly { name: "To do" | "Doing" | "Done"; isDone: boolean }[]`
  - `ensureAgencyBoard(agencyId: string, clientAccountId: string, userId: string): Promise<{ projectId: string; subprojectId: string }>`
  - `findAgencyBoard(agencyId: string, clientAccountId: string): Promise<{ projectId: string; subprojectId: string } | null>`
  - `loadAgencyBoard(agencyId: string, clientAccountId: string): Promise<AgencyBoard>` where `AgencyBoard = { projectId: string | null; subprojectId: string | null; columns: AgencyColumn[] }`, `AgencyColumn = { id: string; name: string; position: number; isDone: boolean; tasks: AgencyTaskRow[] }` (virtual ids `virtual:0|1|2` when no board exists), `AgencyTaskRow = { id; title; description: string | null; priority: Priority; dueDate: Date | null; position; columnId; completedAt: Date | null; commentCount: number; linkCount: number; onReport: boolean }`
  - `assertAgencyBoardTask(agencyId: string, taskId: string): Promise<{ taskId; projectId; subprojectId; clientAccountId; columnId }>` — throws `AgencyTaskNotFound` (exported class) when the task isn't on an `isAgencyBoard` subproject of this agency's project.
  - `assertAgencyBoardColumn(agencyId: string, columnId: string): Promise<{ columnId; projectId; subprojectId; clientAccountId }>` — same rule.
  - `agencyHasTasks(agencyId: string): Promise<boolean>` in `feature.ts` (reads `Agency.kind/features` through `@/lib/prisma`, uses `agencyHasFeature(…, "tool:tasks")`).

- [ ] **Step 1: Write the failing tests** (integration, Canary A / B; clean up rows by a `CANARY_TASKS_TEST_` title prefix and drop boards created on the canary clients in `afterAll`):
  - `"creates project and Tasks board with To do, Doing, Done once"`: two parallel `ensureAgencyBoard(A, aClient, user)` calls return the same ids; `columns.map(c => [c.name, c.isDone])` equals `[["To do", false], ["Doing", false], ["Done", true]]`; project has `status: "ACTIVE"`, `kind: "CLIENT"`, `agencyId: A`.
  - `"reuses a team-made project and adds only the board"`: pre-create a project for a client with a team subproject; after `ensureAgencyBoard`, the project id is the same and there are two subprojects, one `isAgencyBoard`.
  - `"loadAgencyBoard shows three virtual columns before any task"`: ids `virtual:0..2`, `projectId: null`, no rows created.
  - `"agency B can't reach agency A's board, column or task"`: `assertAgencyBoardTask(B, aTask)` and `assertAgencyBoardColumn(B, aColumn)` reject with `AgencyTaskNotFound`; `ensureAgencyBoard(B, aClient, u)` rejects.
  - `"a task on a team-only subproject is not reachable"`: `assertAgencyBoardTask(A, teamTask)` rejects.
  - `"a board the team deleted is recreated on the next ensure"` (Review Focus 1): delete the board subproject; `assertAgencyBoardTask` rejects for its old task; `ensureAgencyBoard` returns a new `subprojectId`.
  - `feature.test.ts` (mock prisma): HOUSE → true; WHITE_LABEL with/without `tool:tasks` → true/false.

- [ ] **Step 2: Run them; expect FAIL** (module missing). Integration needs `TENANT_TEST_DATABASE_URL`; without it they skip, so also confirm the unit test fails.

- [ ] **Step 3: Implement `board.ts`.** All reads/writes via `tenantDb(agencyId)`. `ensureAgencyBoard`: find the client (tenant), find its project by `clientAccountId`; else create `Project { name: client.businessName, kind: "CLIENT", status: "ACTIVE", agencyId, clientAccountId, ownerId: userId }`; then find the `isAgencyBoard` subproject; else create `Subproject { name: "Tasks", projectId, isAgencyBoard: true, position: 0 }` and its three columns (`color` default). On a unique clash (P2002 on project `clientAccountId` or the partial index), re-read and return the existing ids. No Drive, WhatsApp, onboarding, overview or team `createProject`. Counts via separate tenant `count`/`groupBy` on `Comment` and `TaskLink` (no `_count`). `onReport` = no `ClientWorkHidden` row `{ kind: "TASK", refId: task.id }`.

- [ ] **Step 4: Implement `feature.ts`.**

- [ ] **Step 5: Run the tests; expect PASS.**

- [ ] **Step 6: Commit**

```bash
git add src/lib/agency-tasks/board.ts src/lib/agency-tasks/feature.ts src/lib/agency-tasks/__tests__/board.integration.test.ts src/lib/agency-tasks/__tests__/feature.test.ts
git commit -m "feat(agency-tasks): per-client agency board, created on first task"
```

---

### Task 3: Task writes and the people helper

**Files:**
- Create: `src/lib/agency-tasks/tasks.ts`, `src/lib/agency-tasks/people.ts`
- Modify: `eslint.config.mjs` (ban `@/lib/prisma` / `@prisma/client` in `src/lib/agency-tasks/**` and `src/actions/portal-tasks.ts`, with `ignores` for `src/lib/agency-tasks/people.ts` and `src/lib/agency-tasks/feature.ts`)
- Test: `src/lib/agency-tasks/__tests__/tasks.integration.test.ts`, `src/lib/agency-tasks/__tests__/people.integration.test.ts`

**Interfaces:**
- Consumes: Task 2's `ensureAgencyBoard`, `assertAgencyBoardTask`, `assertAgencyBoardColumn`, `AgencyTaskNotFound`.
- Produces (all take `agencyId` first, `userId` where they write; all throw `AgencyTaskNotFound` for foreign ids):
  - `createAgencyTask(agencyId, clientAccountId, columnRef: string, input: { title: string }, userId): Promise<{ id: string }>` — `columnRef` is a real column id or `virtual:0|1|2` (index into the board's columns after `ensureAgencyBoard`). Title trimmed, 1–200 chars.
  - `updateAgencyTask(agencyId, taskId, patch: { title?: string; description?: string | null; priority?: Priority; dueDate?: Date | null }, userId): Promise<void>` — description ≤ 5000 chars.
  - `moveAgencyTask(agencyId, taskId, toColumnId: string, toIndex: number, userId): Promise<void>` — target column must be on the same board; in one transaction, renumber the target column's tasks `0..n-1` with the moved task at `clamp(toIndex)`, and the source column's remaining tasks densely.
  - `deleteAgencyTask(agencyId, taskId): Promise<void>` — also deletes its `ClientWorkHidden` TASK row.
  - `addAgencyTaskComment(agencyId, taskId, body: string, userId): Promise<{ id: string }>` (plain text, 1–5000 chars); `deleteAgencyTaskComment(agencyId, commentId, userId): Promise<void>` (only the author's own; else `AgencyTaskNotFound`).
  - `addAgencyTaskLink(agencyId, taskId, url: string, title: string | null): Promise<{ id: string }>` (http/https only, ≤ 2000 chars; reuse `normalizeWorkUrl` from `src/lib/reports/work-items.ts`); `removeAgencyTaskLink(agencyId, linkId): Promise<void>`.
  - `listAgencyTasks(agencyId, filters: { clientAccountId?: string; assigneeId?: string; due?: "overdue" | "week" | "none"; includeDone?: boolean }, now?: Date): Promise<AgencyTaskListRow[]>` where `AgencyTaskListRow = AgencyTaskRow & { clientAccountId: string; clientName: string; columnName: string; isDone: boolean }`. Open tasks only unless `includeDone` (then also done in the last 30 days). "week" = due today through today + 7 (UTC).
  - `people.ts`: `listAssignableStaff(agencyId): Promise<Person[]>` (active `role: "AGENCY"` users with this `agencyId`), `peopleForTasks(agencyId, taskIds: string[]): Promise<Record<string, (Person & { fromAgency: boolean })[]>>` (assignees per task; `fromAgency` false for team users, shown read-only), `commentAuthors(agencyId, commentIds: string[]): Promise<Record<string, Person>>`; `setAgencyTaskAssignees(agencyId, taskId, userIds: string[]): Promise<void>` — every id must be an active AGENCY user of this agency; team users already on the task are kept; others removed. `Person = { id: string; name: string | null; image: string | null }`. Every function first calls `assertAgencyBoardTask` (or a tenant read of the comment) before using `@/lib/prisma`.
  - `ActivityLog` rows written like the team's actions (create, move, update, delete), actor = `userId`.

- [ ] **Step 1: Write the failing tests** (Canary A / B):
  - `"creates on a virtual column, making the board"`: `createAgencyTask(A, aClient, "virtual:0", { title: P+"one" }, u)` → task is in "To do".
  - `"moves keep positions dense and Done sets completedAt"`: three tasks; move the middle one to Done index 0 → To do positions `[0,1]`, Done `[0]`, `completedAt` not null; move it back → `completedAt` null.
  - `"refuses a move to another board's column"`.
  - `"agency B can't update, move, delete, comment on or link agency A's task"`: each rejects with `AgencyTaskNotFound`; A's task unchanged.
  - `"a user can delete only their own comment"`.
  - `"listAgencyTasks filters by client, assignee and due"`: overdue / week / none buckets with a fixed `now`; done hidden unless `includeDone`; no task of agency B ever returned.
  - People (Review Focus 5): `listAssignableStaff(A)` excludes B's staff, team users and a deactivated A user; `setAgencyTaskAssignees(A, t, [bStaff])`, `[teamUser]` and `[deactivatedA]` reject; a deactivated A user already assigned stays in `peopleForTasks` output; a team user assigned on the team side is kept after `setAgencyTaskAssignees(A, t, [aStaff])` and has `fromAgency: false`.

- [ ] **Step 2: Run; expect FAIL.**

- [ ] **Step 3: Implement `tasks.ts`** via `tenantDb` only, and `people.ts` with `@/lib/prisma` reads selecting only `id, name, image`.

- [ ] **Step 4: ESLint rule.** Add the config block; run `npm run lint`. Expected: clean, and adding `import prisma from "@/lib/prisma"` to `tasks.ts` would error (check once, then remove).

- [ ] **Step 5: Run the tests; expect PASS.**

- [ ] **Step 6: Commit**

```bash
git add src/lib/agency-tasks/tasks.ts src/lib/agency-tasks/people.ts src/lib/agency-tasks/__tests__/tasks.integration.test.ts src/lib/agency-tasks/__tests__/people.integration.test.ts eslint.config.mjs
git commit -m "feat(agency-tasks): task writes, comments, links and agency-only assignees"
```

---

### Task 4: Portal task actions

**Files:**
- Create: `src/actions/portal-tasks.ts` ("use server")
- Test: `src/actions/__tests__/portal-tasks.test.ts`

**Interfaces:**
- Consumes: Tasks 2–3.
- Produces (each returns `{ ok: true, … } | { ok: false; error: string }`; reads use `portalAuth()`, writes `requirePortalWrite()` first, then `agencyHasTasks(agencyId)` → else `{ ok: false, error: "Tasks aren't turned on for your agency." }`; `AgencyTaskNotFound` → `{ ok: false, error: "Not found" }`; `revalidatePath("/portal/clients/<clientId>")` and `revalidatePath("/portal/tasks")` after writes):
  - `listPortalBoard(clientId)` → `{ ok: true; board: AgencyBoard; people: Record<taskId, (Person & { fromAgency: boolean })[]>; staff: Person[] }`
  - `listPortalTasks(filters)` → `{ ok: true; tasks: AgencyTaskListRow[]; people; staff; clients: { id; name }[] }`
  - `getPortalTask(taskId)` → `{ ok: true; task: AgencyTaskRow & { clientAccountId }; comments: { id; body; createdAt; author: Person; mine: boolean }[]; links: { id; url; title }[]; assignees; staff }`
  - `createPortalTask(clientId, columnRef, title)`, `updatePortalTask(taskId, patch)`, `movePortalTask(taskId, columnId, position)`, `deletePortalTask(taskId)`, `setPortalTaskAssignees(taskId, userIds)`, `addPortalTaskComment(taskId, body)`, `deletePortalTaskComment(commentId)`, `addPortalTaskLink(taskId, url, title)`, `removePortalTaskLink(linkId)`, `setPortalTaskOnReport(taskId, onReport: boolean)` (calls `setHidden(agencyId, clientAccountId, "TASK", taskId, !onReport, userId)`).
- No type re-exports without `from` (see `use-server-exports.test.ts`).

- [ ] **Step 1: Write the failing tests** (mock `@/lib/auth`, `@/lib/agency-tasks/*`, `next/cache`):
  - `"every write refuses in preview"`: `portalAuth` → preview context; each write returns `{ ok: false, error: "Preview is read-only" }` and no lib write is called. (`portal-write-guard.test.ts` also picks the file up by name.)
  - `"every action refuses when tool:tasks is off"`.
  - `"a foreign id returns Not found"`: lib throws `AgencyTaskNotFound` → `{ ok: false, error: "Not found" }`.
  - `"agencyId comes from the session, never the arguments"`: `createPortalTask` passes `me.agencyId` to `createAgencyTask`.
  - `"portal task code never queues email or notifications"`: read the source of `src/actions/portal-tasks.ts` and every file in `src/lib/agency-tasks/`; none matches `/queueEmail|createNotification|createReminder|sendEmail|whatsapp/i`.

- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement `src/actions/portal-tasks.ts`.**
- [ ] **Step 4: Run these tests plus `src/actions/__tests__/portal-write-guard.test.ts` and `use-server-exports.test.ts`; expect PASS.**
- [ ] **Step 5: Commit**

```bash
git add src/actions/portal-tasks.ts src/actions/__tests__/portal-tasks.test.ts
git commit -m "feat(agency-tasks): portal task actions behind requirePortalWrite and tool:tasks"
```

---

### Task 5: Team side: skip agency users in notifications; agency-owned projects

**Files:**
- Create: `src/lib/notifications/team-recipients.ts`
- Modify: `src/actions/email.ts` (`queueEmail`, `queueEmailWithRoleCheck`), `src/actions/notifications.ts` (`createNotification`, `createMentionNotifications`, `createRoleFilteredMentionNotifications`, `createRoleFilteredNotification`), `src/actions/reminders.ts` (`createReminder`: refuse when the session user is AGENCY — defensive; `auth()` already returns null for them)
- Test: `src/lib/notifications/__tests__/team-recipients.test.ts`, `src/actions/__tests__/agency-user-notifications.test.ts`, `src/lib/agency-tasks/__tests__/team-access.integration.test.ts`

**Interfaces:**
- Produces: `isAgencyUser(userId: string): Promise<boolean>`; `withoutAgencyUsers(userIds: string[]): Promise<string[]>` (one query; keeps order).

- [ ] **Step 1: Write the failing tests:**
  - `team-recipients.test.ts`: `withoutAgencyUsers(["team","agency","team2"])` → `["team","team2"]` with a mocked prisma returning roles.
  - `agency-user-notifications.test.ts`: with the user mocked as role AGENCY, `queueEmail` returns `{ success: true, queued: false, sent: false }` and doesn't write `emailQueue`; `queueEmailWithRoleCheck` returns `skipped: true, reason: "agency_user"`; `createNotification` returns `{ success: true }` without `notification.create`; mention helpers drop AGENCY ids before creating rows.
  - `team-access.integration.test.ts`: after `ensureAgencyBoard(A, aClient, agencyUser)`, the project appears in `loadProjectsPage` (`src/actions/projects-list.ts`, team ADMIN session, no agency scope) with owner = the agency user, and `getProjectForSettings(projectId)` (`src/actions/projects.ts`) for an ADMIN doesn't throw.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement** the helper and the early returns at each entry point.
- [ ] **Step 4: Run the new tests and the existing `src/actions/__tests__` email/notification tests; expect PASS.**
- [ ] **Step 5: Commit**

```bash
git add src/lib/notifications/team-recipients.ts src/lib/notifications/__tests__/team-recipients.test.ts src/actions/email.ts src/actions/notifications.ts src/actions/reminders.ts src/actions/__tests__/agency-user-notifications.test.ts src/lib/agency-tasks/__tests__/team-access.integration.test.ts
git commit -m "fix(notifications): team task notifications skip agency users"
```

---

### Task 6: Report data: TASK in "What we did", upcoming tasks, older Reports panel

**Files:**
- Modify: `src/lib/reports/work-done.ts` (`readWorkDone`), `src/lib/reports/report-core.ts` (`ClientReport.comingUpTasks`), `src/lib/reports/live-report.ts`, `src/lib/reports/client-report.ts` (monthly path: `comingUpTasks: []`), `src/lib/reports/work-panel-data.ts`, `src/actions/agency-workspace.ts` (`ownsWorkRef` case `TASK`), `src/lib/project-analytics/activity.ts` (`workDone` options), `src/lib/portal/reports.ts`
- Create: `src/lib/reports/coming-up-tasks.ts`
- Test: `src/lib/reports/__tests__/work-done-tasks.integration.test.ts`, `src/lib/reports/__tests__/coming-up-tasks.test.ts`, `src/lib/portal/__tests__/reports.test.ts` (extend)

**Interfaces:**
- Consumes: Task 2's `findAgencyBoard`, `agencyHasTasks`.
- Produces:
  - `readWorkDone` emits `{ kind: "TASK", text: task.title, url: null, ref: { kind: "TASK", refId: task.id } }` for agency-board tasks with `completedAt` in the month (respecting `includeHidden` like other kinds), only when `agencyHasTasks(agencyId)`.
  - `readComingUpTasks(agencyId: string, clientAccountId: string, now?: Date): Promise<{ id: string; title: string; dueDate: string }[]>` (YYYY-MM-DD, ascending, max 20; empty when the feature is off).
  - `ClientReport.comingUpTasks: { id: string; title: string; dueDate: string }[]` (live report fills it; others `[]`); `loadWorkPanelData` returns `upcoming` of the same shape.
  - `workDone(projectId, clientAccountId, start, end, opts?: { agencyBoardOnly?: boolean; hidden?: Set<string> })` — `agencyBoardOnly` filters `subproject: { isAgencyBoard: true }`; `hidden` skips `TASK:<id>` keys. `getPortalReport` passes `{ agencyBoardOnly: true, hidden: await listHidden(agencyId, client.id) }`.
  - Titles on client surfaces: `sanitizeHouseName` applied where the live report builds `workDone` and `comingUpTasks` (same as `getPortalReport`).

- [ ] **Step 1: Write the failing tests:**
  - `"a completed agency-board task shows in its month"`; `"a hidden task doesn't, unless includeHidden (then hidden: true)"`; `"a team-only subproject task never shows"`; `"moving it back out of Done removes it"` (Review Focus 2); `"feature off → no TASK items"` (WHITE_LABEL Canary B without `tool:tasks`).
  - `coming-up-tasks.test.ts` with fixed `now = 2026-12-10T12:00:00Z`: due 2026-12-10 and 2027-01-09 included; 2026-12-09 (overdue) and 2027-01-10 excluded; no due date excluded; done excluded; hidden excluded (Review Focus 3).
  - Live report: a title "Magnet Marketing blog refresh" comes out sanitized for a non-house agency (Review Focus 4).
  - `reports.test.ts`: `getPortalReport` calls `workDone` with `agencyBoardOnly: true` and the hidden set.
  - `ownsWorkRef`: `setWorkItemHidden(client, "TASK", foreignTaskId, true)` throws "Forbidden".
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** `ownsWorkRef` `TASK`: `db.task.findFirst({ where: { id: refId, subproject: { isAgencyBoard: true }, project: { clientAccountId } } })`.
- [ ] **Step 4: Run the new tests and `src/lib/reports/__tests__`, `src/lib/portal/__tests__`; expect PASS.**
- [ ] **Step 5: Commit**

```bash
git add src/lib/reports/work-done.ts src/lib/reports/report-core.ts src/lib/reports/live-report.ts src/lib/reports/client-report.ts src/lib/reports/work-panel-data.ts src/lib/reports/coming-up-tasks.ts src/actions/agency-workspace.ts src/lib/project-analytics/activity.ts src/lib/portal/reports.ts src/lib/reports/__tests__/work-done-tasks.integration.test.ts src/lib/reports/__tests__/coming-up-tasks.test.ts src/lib/portal/__tests__/reports.test.ts
git commit -m "feat(agency-tasks): finished and upcoming tasks on the client report"
```

---

### Task 7: Report and This month display

**Files:**
- Modify: `src/components/client-report/ComingUp.tsx`, `src/components/client-report/OverviewView.tsx`, `src/components/client-report/WorkView.tsx`, `src/components/agency-workspace/ClientWorkPanel.tsx`
- Test: `src/components/client-report/__tests__/live-sections.test.ts` (extend), `src/components/agency-workspace/__tests__/ClientWorkPanel.test.ts` (create or extend)

**Interfaces:**
- Consumes: `ClientReport.comingUpTasks`, `loadWorkPanelData().upcoming`.
- Produces: `ComingUp({ plan, tasks })`.

- [ ] **Step 1: Write the failing tests:**
  - Coming up renders when there are tasks but no plan text; lists `title` and "Due 12 Dec" (via existing `fmtDay`); hidden when both empty (update the existing "no plan hides Coming up" case to "no plan and no tasks").
  - `ClientWorkPanel`: a `TASK` item shows the "Task" label and the hide toggle; the Coming up block lists upcoming tasks above the textarea with a link "Open tasks" to `?tab=tasks`.
  - Client surfaces: no assignee names anywhere in the report output.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Tasks list first, then the plan text, in the same card.
- [ ] **Step 4: Run; expect PASS, plus `src/app/r/__tests__/no-platform-brand.test.ts`.**
- [ ] **Step 5: Commit**

```bash
git add src/components/client-report/ComingUp.tsx src/components/client-report/OverviewView.tsx src/components/client-report/WorkView.tsx src/components/agency-workspace/ClientWorkPanel.tsx src/components/client-report/__tests__/live-sections.test.ts src/components/agency-workspace/__tests__/ClientWorkPanel.test.ts
git commit -m "feat(agency-tasks): show tasks under What we did and Coming up"
```

---

### Task 8: Board components take an `actions` prop

**Files:**
- Create: `src/components/board/board-actions.ts`
- Modify: `src/components/board/kanban-board.tsx`, `board-column.tsx`, `add-task-form.tsx`, `task-card.tsx`
- Test: `src/components/board/__tests__/board-actions.test.tsx`

**Interfaces:**
- Produces:

```ts
export type BoardActions = {
  createTask(projectId: string, subprojectId: string, columnId: string, formData: FormData): Promise<{ error?: string }>;
  moveTask(taskId: string, columnId: string, position: number): Promise<unknown>;
  /** Absent: columns can't be reordered, renamed, marked done or deleted (no column menu, no add column). */
  columns?: { reorder: typeof reorderColumns; remove: typeof deleteColumn; setDone: typeof setColumnDone };
  /** Team-only card extras: bulk select, department chips. */
  teamExtras: boolean;
};
export const teamBoardActions: BoardActions;
```

  `KanbanBoard`, `BoardColumn`, `AddTaskForm`, `TaskCard` take `actions?: BoardActions` (default `teamBoardActions`), passed down. `TaskCard` keeps `openTaskModal(task.id)` from `useBoardStore`.

- [ ] **Step 1: Write the failing test:** render `KanbanBoard` with a portal-like `actions` (no `columns`, `teamExtras: false`, mocked `createTask`/`moveTask`): no "Add column" button, no column menu trigger, no selection checkbox, no department chip; submitting the add form calls the passed `createTask`, not `@/actions/tasks`. Team default: column menu present.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** No behaviour change for team callers.
- [ ] **Step 4: Run the new test and every existing `src/components/board` test; `npx tsc --noEmit`; expect PASS.**
- [ ] **Step 5: Commit**

```bash
git add src/components/board/board-actions.ts src/components/board/kanban-board.tsx src/components/board/board-column.tsx src/components/board/add-task-form.tsx src/components/board/task-card.tsx src/components/board/__tests__/board-actions.test.tsx
git commit -m "refactor(board): board components take their actions as a prop"
```

---

### Task 9: Tasks tab on the portal client page

**Files:**
- Modify: `src/lib/agency-workspace/client-setup.ts` (`ClientTab` adds `"tasks"`), `src/app/(portal)/portal/clients/[clientId]/page.tsx` (`TABS = ["this-month", "tasks", "results", "setup"]` when `tool:tasks`, else without)
- Create: `src/components/portal/tasks/PortalTaskBoard.tsx` (client; maps `AgencyBoard` → `ColumnWithTasks[]` with `email: ""`, `departments: []`; desktop `KanbanBoard` with portal actions; below 768px a list grouped by column with a "Move to" select per task), `src/components/portal/tasks/PortalTaskSheet.tsx` (opens on `useBoardStore().selectedTaskId`; fields per spec; "Show on report" switch; delete with confirm), `src/components/portal/tasks/portal-board-actions.ts` (`portalBoardActions(clientId): BoardActions` calling `createPortalTask` / `movePortalTask`)
- Test: `src/components/portal/tasks/__tests__/PortalTaskBoard.test.tsx`, `src/lib/agency-workspace/__tests__/client-setup.test.ts` (extend `pickClientTab`)

**Interfaces:**
- Consumes: Task 4 actions, Task 8 `BoardActions`.

- [ ] **Step 1: Write the failing tests:** `pickClientTab("tasks", steps, tabsWithTasks)` → `"tasks"`; with tasks off → falls back as today. `PortalTaskBoard`: renders three columns from virtual ids; a task card shows title, due date, comment and link counts; team-assigned user's avatar shown; at 375px renders the grouped list with 44px "Move to" control; the sheet shows "Show on report" checked by default and calls `setPortalTaskOnReport(id, false)` when switched off; a `{ ok: false, error }` result shows a toast with that error.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Tab label "Tasks". The page loads `listPortalBoard(clientId)` only when the tab is active.
- [ ] **Step 4: Run tests, `npm run lint`, `npx tsc --noEmit`; expect PASS.**
- [ ] **Step 5: Browser check** (`npm run dev` already allowed per constraints): as a Canary agency user, add, move, comment, link, assign, hide from report, delete; light and dark; 375px. Then preview as ADMIN: every write shows "Preview is read-only".
- [ ] **Step 6: Commit**

```bash
git add src/lib/agency-workspace/client-setup.ts "src/app/(portal)/portal/clients/[clientId]/page.tsx" src/components/portal/tasks src/lib/agency-workspace/__tests__/client-setup.test.ts
git commit -m "feat(agency-tasks): Tasks tab on the portal client page"
```

---

### Task 10: Portal Tasks page and nav

**Files:**
- Create: `src/app/(portal)/portal/tasks/page.tsx`, `src/components/portal/tasks/PortalTaskList.tsx`
- Modify: `src/components/portal/portal-nav.ts` (`portalNav(opts?: { tasks?: boolean })` adds `{ title: "Tasks", href: "/portal/tasks", icon: ListChecks }` between Clients and Analytics when `tasks`), `src/app/(portal)/portal/layout.tsx` (passes `agencyHasTasks`)
- Test: `src/components/portal/__tests__/portal-sidebar.test.ts` (extend; it tests `portalNav`), `src/components/portal/tasks/__tests__/PortalTaskList.test.tsx`

**Interfaces:**
- Consumes: `listPortalTasks`, `PortalTaskSheet` (Task 9).

- [ ] **Step 1: Write the failing tests:** nav has Tasks only with `{ tasks: true }`, and `isPortalNavActive("/portal/tasks", "/portal/tasks")` is true; `PortalTaskList` groups open tasks by client, filters Client / Assignee (incl. "Mine") / Due (Overdue, This week, No date), "Show done" reveals done tasks; empty state "No open tasks"; clicking a task opens the sheet.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Page: `portalAuth()`; feature off → `notFound()`. Filters in the URL (`?client=&assignee=&due=&done=1`).
- [ ] **Step 4: Run tests, lint, tsc; browser check light/dark/375px; expect PASS.**
- [ ] **Step 5: Commit**

```bash
git add "src/app/(portal)/portal/tasks/page.tsx" src/components/portal/tasks/PortalTaskList.tsx src/components/portal/portal-nav.ts "src/app/(portal)/portal/layout.tsx" src/components/portal/__tests__/portal-sidebar.test.ts src/components/portal/tasks/__tests__/PortalTaskList.test.tsx
git commit -m "feat(agency-tasks): portal Tasks page across clients"
```

---

### Task 11: Docs

**Files:**
- Create: `.claude/rules/agency-tasks.md` (paths: `src/lib/agency-tasks/**`, `src/actions/portal-tasks.ts`, `src/components/portal/tasks/**`, `src/app/(portal)/portal/tasks/**`, `src/components/board/board-actions.ts`)
- Modify: `CLAUDE.md` (feature index row "Agency tasks (portal board, Tasks page)"), `.claude/rules/database.md` (`Subproject.isAgencyBoard`, `WorkKind.TASK`), `.claude/rules/agency-workspace.md` (Tasks tab and report tie-in, one paragraph)

- [ ] **Step 1: Write the rules file** (under 40,000 chars): the board rule, people helper exception, feature key, report tie-in, notification filter, tests list.
- [ ] **Step 2: Full check:** `npx tsc --noEmit`, `npm run lint`, and Jest over `src/lib/agency-tasks src/actions/__tests__ src/lib/reports src/lib/portal src/components/board src/components/portal src/components/client-report src/components/agency-workspace`. Expected: all pass.
- [ ] **Step 3: Commit**

```bash
git add .claude/rules/agency-tasks.md CLAUDE.md .claude/rules/database.md .claude/rules/agency-workspace.md
git commit -m "docs(agency-tasks): rules file and feature index"
```
