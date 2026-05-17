# Client Access Unification

**Date:** 2026-05-17
**Status:** Draft — pending implementation plan

## Problem

CLIENT users currently have two parallel surfaces:

1. The `/portal` route group (`src/app/(client)/`), with its own navbar, dashboard, project list, board, and task modal — a duplicate, lower-fidelity copy of the main app.
2. The main `/dashboard` and `/projects` pages, which already render acceptably for CLIENT users (verified visually).

The portal is redundant. Additionally, two specific gaps remain:

- **Analytics leak**: the home dashboard's SEO Analytics summary aggregates *all* magnet clients regardless of who's viewing, exposing portfolio counts (e.g. "45 active clients") and other clients' performance to a CLIENT user.
- **No formal Client↔Project link**: today, CLIENT users are linked to projects by being added to the regular `members` list. That conflates the working team with the viewing client, makes "who can see this project" ambiguous, and complicates the analytics scope.

## Goals

1. Delete the `/portal` surface entirely; CLIENT users live inside the main app.
2. Introduce a dedicated Project ↔ CLIENT-user relation distinct from members.
3. Add an admin-facing UI on the Projects list row to manage a project's clients.
4. Scope the home dashboard's SEO Analytics section per-user so CLIENT users only see data from magnet clients linked to their projects.
5. Add row-level indicators on the Projects table showing whether a project has linked clients and/or analytics.

## Non-goals

- Migrating existing CLIENT users currently in `members` lists. They keep working as members; admins re-link them through the new flow when convenient.
- Building a separate CLIENT view of the `/analytics` page. That page remains admin/manager only.
- Allowing CLIENT users to edit anything other than comments (existing behavior preserved).

---

## Design

### 1. Data model

Add a new many-to-many relation between `Project` and `User`, alongside the existing `members` relation.

```prisma
model Project {
  // ...existing
  members      User[] @relation("ProjectMembers")
  clientUsers  User[] @relation("ProjectClients")
}

model User {
  // ...existing
  memberOf  Project[] @relation("ProjectMembers")
  clientOf  Project[] @relation("ProjectClients")
}
```

The `members` relation is unchanged in semantics — internal team only. The new `clientUsers` relation holds external CLIENT-role users who can view the project.

**Invariant:** every user in `clientUsers` has `role === "CLIENT"`. Enforced in the server action that adds them; not enforced at the DB layer (role can change on a user, in which case existing links remain but are inert — handled by filtering at read time).

**Cardinality:** one project may have many `clientUsers` (a client's team), and one CLIENT user may belong to many projects (rare but supported).

**Migration:** Prisma migrate generates the join table. No data backfill — existing CLIENT users stay in `members` until admins re-link them.

---

### 2. Remove `/portal`

**Delete:**

- `src/app/(client)/` — entire directory (layout, portal pages, profile, projects/[id], subprojectId).
- `src/components/client/client-navbar.tsx`
- `src/components/client/client-project-board.tsx`
- `src/components/client/client-task-modal.tsx`
- `src/actions/client.ts` — unless any function is still imported elsewhere (verified during implementation; if so, those callers move to the unified actions).

**Modify:**

- [`src/components/auth/login-form.tsx:19`](src/components/auth/login-form.tsx#L19) — drop the CLIENT-special redirect, everyone goes to `/dashboard`.
- [`src/app/(dashboard)/dashboard/page.tsx`](src/app/(dashboard)/dashboard/page.tsx) — for CLIENT role, project scope filter becomes `{ clientUsers: { some: { id: session.user.id } } }` instead of owner/member. Task lists (Urgent/High, Overdue) keep the same shape but pull from `project.tasks` of those projects rather than `task.assignees` (CLIENT users are never assignees).
- [`src/app/(dashboard)/projects/page.tsx:22`](src/app/(dashboard)/projects/page.tsx#L22) — add CLIENT branch: `{ clientUsers: { some: { id: session.user.id } } }`. Hide the "Create project" button for CLIENT (already hidden — `canManage` is false for CLIENT).
- Sidebar `src/components/shared/sidebar.tsx` (or wherever nav items live) — hide "My Tasks", "Analytics", "Agents" nav items for CLIENT role. Show only Home + Projects.

**Existing PM board (`/projects/[id]/[subprojectId]`)** — extend to support read-only mode driven by `role === "CLIENT"`:

- Server-side: every mutation server action (`moveTask`, `updateTask`, `createTask`, `deleteTask`, `moveSubtask`, etc.) gains an early `role === "CLIENT"` reject. Comments stay allowed (existing client-portal behavior).
- Client-side: KanbanBoard reads role from session; when CLIENT, disable @dnd-kit sensors, hide "+ Add task" buttons, hide task edit controls in TaskModal. Comments and read-only viewing remain.

**Notification settings page**: already shared, no change.

---

### 3. Per-row "Manage clients" + analytics indicators

#### Row action (admin/manager only)

[`ProjectsTable`](src/components/project/projects-table.tsx) gets a "⋯" menu per row (admin/manager only) with **"Manage clients"** entry. Opens a dialog:

```
┌─ Manage clients · {Project Name} ────────────┐
│  Linked clients (2)                          │
│    • Jane Smith    [Remove]                  │
│    • John Doe      [Remove]                  │
│                                              │
│  Add client                                  │
│    [▾ Select CLIENT user...]   [Add]         │
│                                              │
│                              [Done]          │
└──────────────────────────────────────────────┘
```

Server actions in `src/actions/projects.ts`:

- `addProjectClient(projectId, userId)` — `requireAdminOrManager`, verify `user.role === "CLIENT"`, connect, `revalidatePath('/projects')`.
- `removeProjectClient(projectId, userId)` — same gating, disconnect.
- `listClientUsers()` — returns all `role === "CLIENT"` active users, for the picker.

Project members settings UI ([`src/components/project/project-members-settings.tsx`](src/components/project/project-members-settings.tsx)) — the existing "clientUsers" filter at line 237 becomes dead code; either delete that branch or refactor it to use the new relation. Decision: leave the members UI for working team only; CLIENT users only ever attach through the new dialog. Remove the CLIENT-filtering branch from the members modal.

#### Indicators on each row

Two small chips next to the project name (every viewer sees them; just informational):

- **Client chip**: shown when `_count.clientUsers > 0`. Style: `bg-primary/12 text-primary ring-primary/25` with a `Users` icon. Tooltip lists client user names.
- **Analytics chip**: shown when `magnetClientId !== null`. Style: `bg-accent/12 text-accent ring-accent/25` with a `LineChart` icon. Tooltip shows the linked magnet business name.

ProjectsTable query gains `_count.clientUsers` and (for the tooltip) `clientUsers: { select: { id, name, image } }` plus the magnet business name (a small extra fetch keyed by `magnetClientId` — single round-trip after the project query).

---

### 4. Analytics scoping

#### Home dashboard SEO summary

Refactor [`getHomeAnalyticsKpis`](src/actions/analytics.ts#L124) to scope by viewer:

- Look up the calling user's role.
- For ADMIN / MANAGER / MEMBER: behavior unchanged (all active clients).
- For CLIENT: fetch the user's `clientOf` projects, collect non-null `magnetClientId`s, filter the magnet client list to those IDs.
  - If the filtered list is empty: return `{ configured: true, scoped: "client-empty", ... }` with zeros. The dashboard renders a single small panel: *"Your analytics aren't connected yet — contact your account manager."*
  - Otherwise: run `computeKpis` + new `computeClientHeadline` over the scoped client list.

The CLIENT path means a single magnet client (or sometimes two) feeding into `computeKpis`, which already handles arbitrary cardinality — no math change.

#### Overall analysis card → single-client headline

Add `computeClientHeadline(clients, range, windowLabel)` to [`src/lib/magnet/analysis.ts`](src/lib/magnet/analysis.ts):

- Takes the scoped magnet client list.
- Reuses the same SEO-weighted sub-score math from `computeOverallAnalysis` but produces 2–3 narrative bullets describing *this client's* movement, not portfolio movement.
- Example output: `[{ label: "Rank", tone: "positive", text: "Average position improved 4 spots (20.5 → 16.5)." }, { label: "Traffic", tone: "positive", text: "Organic clicks up 12% (3,062 → 3,429)." }, { label: "Conversions", tone: "neutral", text: "Flat — 12 vs 12 last period." }]`
- For CLIENT viewers, the home page renders these bullets in the existing Overall Analysis card slot, replacing the "45 active clients" portfolio bullets.

For non-CLIENT viewers, the card uses the existing `computeOverallAnalysis` portfolio narrative — no change.

#### /analytics page

Unchanged. Still admin/manager only via `requireAdminOrManager()`. CLIENT users navigating directly hit an authorization error; the sidebar doesn't show the nav item for them.

---

## Files changed

**New:**

- `prisma/migrations/<timestamp>_add_project_client_users/migration.sql`
- `src/components/project/manage-project-clients-dialog.tsx`
- (possibly) `src/lib/magnet/analysis-client-headline.ts` or extend `analysis.ts`

**Modified:**

- `prisma/schema.prisma` — relation added
- `src/actions/projects.ts` — three new actions
- `src/actions/analytics.ts` — scope `getHomeAnalyticsKpis`
- `src/actions/tasks.ts`, `subtasks.ts`, `comments.ts`, `attachments.ts` — add CLIENT-mutation rejects (audit each)
- `src/lib/magnet/analysis.ts` — `computeClientHeadline`
- `src/app/(dashboard)/dashboard/page.tsx` — CLIENT branch in queries + headline card
- `src/app/(dashboard)/projects/page.tsx` — CLIENT branch in project filter, fetch `_count.clientUsers` + magnet name
- `src/components/project/projects-table.tsx` — row action menu, chips, dialog wiring
- `src/components/project/project-members-settings.tsx` — drop CLIENT filtering branch
- `src/components/auth/login-form.tsx` — drop CLIENT redirect
- `src/components/shared/sidebar.tsx` (or current nav source) — role-aware nav filter
- `src/components/board/kanban-board.tsx` + `src/components/task/task-modal.tsx` — read-only mode for CLIENT

**Deleted:**

- `src/app/(client)/**` (entire route group)
- `src/components/client/**`
- `src/actions/client.ts` (if no remaining imports — audit during implementation)

---

## Error handling & edge cases

- A CLIENT user demoted to MEMBER: their `clientOf` links remain but are inert. The home dashboard reads the user's current role and treats them as MEMBER. They lose access to the projects unless re-added as members. We don't auto-clean the join table on role change — admins can clean up via the dialog. Acceptable for now.
- A project's `magnetClientId` set to a magnet client that no longer exists (deleted in the source DB): existing behavior — `resolveMagnetClient` returns no-match. Same for the home headline; just renders empty.
- A CLIENT user with zero linked projects: lands on `/dashboard`, sees empty stat cards + "Your analytics aren't connected yet" panel. No error, no crash. Sidebar still shows Home + Projects; Projects page shows empty state.
- Anyone bookmarking `/portal/*`: route is gone, returns 404. Acceptable.

## Testing

- Unit: `computeClientHeadline` over fixtures — positive, negative, neutral, and missing-data cases.
- Manual:
  - As ADMIN: link/unlink CLIENT users via row dialog, verify chip toggles, verify analytics chip appears when magnet client linked.
  - As CLIENT (no projects linked): see empty dashboard with explanation panel.
  - As CLIENT (one project, magnet linked): see scoped KPIs matching that single magnet client's numbers, see single-client headline bullets.
  - As CLIENT (multiple projects, mixed magnet links): see scoped KPIs aggregating only the linked-and-magnet-bearing projects.
  - As CLIENT: visit `/projects/[id]/[subprojectId]` board — no drag, no add-task, can read tasks + add comments.
  - As CLIENT: visit `/analytics` directly — gets unauthorized.

## Open questions

None — all clarified during brainstorming.
