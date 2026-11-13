---
paths:
  - "src/lib/client-tickets/**"
  - "src/actions/client-tickets.ts"
  - "src/components/project/project-requests/**"
  - "src/actions/comments.ts"
  - "src/lib/role-guards.ts"
---

# Client request tickets

CLIENT users submit ticket-style requests (features, bugs, content changes, SEO concerns) directly from inside their project. Submissions become regular Tasks in an auto-created "Client Requests" subproject with 4 columns (New / In Review / In Progress / Done). **No dedicated tab** — the subproject lives inside the normal Board tab and is visible to everyone (team + linked CLIENT users) so a single Kanban serves both sides.

- **Schema**: `Subproject.isClientRequests` flags the bucket per project (lazy-created on first submission via `src/lib/client-tickets/ensure-subproject.ts` — uses the transactional `tx` client for the post-insert readback so it actually sees the just-inserted row). `Task.requestCategory` carries the category enum (FEATURE / BUG / CONTENT / SEO_CONCERN / OTHER) — urgency reuses `Priority`. `EmailType.CLIENT_REQUEST_SUBMITTED` is a new email type with its own React Email template (`client-request-submitted.tsx`).
- **Server actions** (`src/actions/client-tickets.ts`): `submitClientTicket` / `listMyClientTickets` / `listProjectClientTickets` / `getClientTicket` / `editClientTicket`. Access gated by `requireClientTicketAccess(projectId)` and `canModifyClientTicket(taskId, userId)` in `src/lib/role-guards.ts`. The edit window closes the moment any non-creator comment lands.
- **Submission UI**: a "New request" primary button lives in the project header (CLIENT users only) — mounted in `project-page-tabs.tsx`, always visible regardless of active sub-tab. It opens `ClientRequestForm` (modal with title / description / category / urgency / multi-file attachments). On submit, the new task lands in the Client Requests subproject's "New" column.
- **Viewing UI**: tickets show up as cards inside the regular Board tab. Both team and CLIENT users can navigate the Client Requests subproject like any other — team gets full drag/edit; CLIENT gets read access plus the carve-outs below. There's no parallel ticket-list surface.
- **Notifications on submission**: owner + members get an in-app `TASK_CREATED` notification + a `CLIENT_REQUEST_SUBMITTED` email (excludes the submitter and other `clientUsers[]`). Honors per-user email frequency (instant / digest / off). Digest mapper folds these into the "assigned" bucket — a dedicated digest section is deferred.
- **Notifications on comments**: ticket comments auto-notify the counter-party (client → team or team → client) regardless of `@mention`, scoped only to tasks inside `isClientRequests` subprojects. Implemented in the trailing block of `createComment`.
- **Guard relaxation**: `attachments.ts` `createAttachment` accepts CLIENT users only when `canModifyClientTicket(taskId, userId)` is true; everywhere else `rejectIfClient()` stays in place. `comments.ts` already let any authenticated user comment — the new code only adds the counter-party fan-out for ticket tasks.
- **Files**: `src/components/project/project-requests/{ClientRequestForm,ticket-shared}.tsx` are all that's left of the UI layer after the earlier list/detail/tab components were retired in favor of the Board-tab approach.
- **Out of scope**: auto-notify on column changes (drag to Done), client-side delete, SLA timers, dedicated "Client requests" section in the daily digest, CLIENT-friendly TaskModal styling (the team modal opens for them too — its edit controls are guarded server-side but the UI doesn't visually adapt).
