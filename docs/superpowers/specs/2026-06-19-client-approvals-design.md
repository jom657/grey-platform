# Client Approvals — Design

**Date:** 2026-06-19
**Status:** Approved (design); ready for implementation plan

## Summary

A new per-project **Approvals** tab where the team links "work" for the client to review and sign off on. Each piece of work is a separate **board**. A board holds one or more **items** the linked CLIENT user approves or requests changes on, individually.

Two board types in v1:
- **Drive** — points at a Google Drive folder; each file in the folder is an approvable item. The file list is read **live** from Drive; decisions are persisted in our DB keyed by Drive file ID.
- **Website** — a named bucket of one or more links the team adds; each link is an approvable item. Client reviews by opening the link (link-out), then approves/requests-changes back in MagnetOS.

## Decisions (from brainstorming)

- **Source types:** Both Drive folders and website links in v1.
- **Website review mechanic:** Link out to the site in a new tab; the approve/disapprove action lives in MagnetOS (no iframe embedding — too many sites block framing).
- **Board ↔ item model:** A board has many items. Drive items auto-list from the folder; website items are links the team adds. (A website board is a bucket of many links, not one URL per board.)
- **Disapproval flow:** "Request changes" requires a reason. Item enters `CHANGES_REQUESTED`; team is notified; team can re-submit, flipping it back to `PENDING`.
- **Drive sync:** Live folder read each time the board opens. New files appear as `PENDING` automatically; decisions persist keyed by Drive file ID; deleted files drop off. No manual sync step.
- **Permissions:** Team (ADMIN/MANAGER/MEMBER project members) creates and manages boards. Only linked CLIENT users decide (approve / request changes). Team can view decisions but not make them.
- **Each board has an assigned team member.**
- **Notifications:**
  - Client is notified (in-app + email) when the team submits items for review.
  - Team email fires **only on "request changes"** (disapproval). On approval, team gets in-app only.
  - Decision notifications (in-app + the disapproval email) go to the **board creator + the assigned team member** only — not the whole team. If there is no assignee, falls back to the creator only.
  - All emails honor each user's email-frequency preference (instant / digest / off).
- **No decision-history/audit table in v1** (YAGNI). The item carries its single current decision + reason.

## Architecture (Approach A — dedicated models)

Chosen over reusing Subproject/Task/Column because the "live Drive listing + persisted decisions keyed by file ID" requirement fights the Task model — it would force creating/deleting/reconciling Task rows against a live folder on every open, and approve/request-changes-with-required-reason-and-assignee isn't column-drag semantics. Dedicated models keep the Drive board a thin decision layer over a live listing while still reusing the Notification + EmailQueue infra.

### Data model (Prisma — `prisma/schema.prisma`)

```prisma
enum ApprovalBoardType { DRIVE  WEBSITE }
enum ApprovalItemStatus { PENDING  APPROVED  CHANGES_REQUESTED }
enum ApprovalItemKind { DRIVE_FILE  LINK }

model ApprovalBoard {
  id            String   @id @default(cuid())
  projectId     String
  name          String
  type          ApprovalBoardType
  driveFolderId String?            // set when type = DRIVE
  assigneeId    String?            // the team member responsible for this board
  createdById   String
  archived      Boolean  @default(false)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  project    Project        @relation(fields: [projectId], references: [id], onDelete: Cascade)
  assignee   User?          @relation("ApprovalBoardAssignee", fields: [assigneeId], references: [id], onDelete: SetNull)
  createdBy  User           @relation("ApprovalBoardCreator", fields: [createdById], references: [id])
  items      ApprovalItem[]
}

model ApprovalItem {
  id           String   @id @default(cuid())
  boardId      String
  kind         ApprovalItemKind
  driveFileId  String?            // set when kind = DRIVE_FILE
  url          String?            // set when kind = LINK
  label        String             // file name or link title
  status       ApprovalItemStatus @default(PENDING)
  reason       String?            // required when status = CHANGES_REQUESTED
  decidedById  String?            // the CLIENT user who decided
  decidedAt    DateTime?
  submittedAt  DateTime?          // when the team pushed it to the client for review
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  board     ApprovalBoard @relation(fields: [boardId], references: [id], onDelete: Cascade)
  decidedBy User?         @relation("ApprovalItemDecider", fields: [decidedById], references: [id], onDelete: SetNull)

  @@unique([boardId, driveFileId])   // one decision row per Drive file per board
}
```

Add the back-relations on `Project` (`approvalBoards ApprovalBoard[]`) and `User` (the three named relations above).

**Persistence rules:**
- **Website board:** `ApprovalItem` rows (kind=`LINK`) are the source of truth — created/edited/removed by the team.
- **Drive board:** files listed live from `driveFolderId` at read time and merged with persisted decision rows by `driveFileId`. A file with no row renders as `PENDING`; a row is **lazy-created on first decision**. Files deleted from Drive drop off the merged list; orphaned rows are ignored (optional cleanup later).
- **Re-submit** clears an item's decision back to `PENDING` and stamps a fresh `submittedAt`.

### Server actions (`src/actions/approvals.ts`)

Gated by a new `requireApprovalAccess(projectId)` in `src/lib/role-guards.ts`, returning the same discriminated union shape as `requireClientTicketAccess`:
- `{ kind: "team", userId, role }` — ADMIN/MANAGER/MEMBER project members → manage
- `{ kind: "client", userId }` — `project.clientUsers` members → decide only

**Team actions** (require `kind: "team"`):
- `listApprovalBoards(projectId)` — boards + per-board status rollups
- `getApprovalBoard(boardId)` — for Drive boards, merges live `listFilesInFolder` with persisted decision rows
- `createApprovalBoard(projectId, { name, type, driveFolderId?, assigneeId? })`
- `updateApprovalBoard(boardId, {...})` / `archiveApprovalBoard(boardId)`
- `addLinkItem(boardId, { url, label })` / `updateLinkItem` / `removeLinkItem` — website boards only
- `submitForReview(boardId)` — stamps `submittedAt` on pending items, notifies the client (in-app + email)
- `resubmitItem(itemId)` — resets a `CHANGES_REQUESTED` item to `PENDING`, re-notifies the client

**Client actions** (require `kind: "client"`):
- `decideApprovalItem(itemId, "APPROVED")` — one-click; lazy-creates the Drive row if needed; in-app notify (creator + assignee)
- `decideApprovalItem(itemId, "CHANGES_REQUESTED", reason)` — `reason` required (Zod, non-empty); in-app + email notify (creator + assignee)

**Guardrails:**
- Write actions validate actor role against the action (client can't manage; team can't decide).
- `decideApprovalItem` re-verifies the item's board belongs to a project the CLIENT is linked to (no cross-project item IDs).
- Inputs Zod-validated; URLs must be http(s). `revalidatePath` on the project after mutations.

### UI (`src/components/project/project-approvals/`)

- **Tab:** add `"approvals"` to the `Tab` union + `validTabs` in `src/components/project/project-page-tabs.tsx`; `CheckCircle2` icon, label "Approvals". Visible to team and linked CLIENT users. Honors `?tab=approvals` deep-linking.
- **Board list view (default):** one card per board — name, type badge (Drive / Website), assignee avatar, status rollup (e.g. "3 approved · 1 changes requested · 2 pending"). Team sees a "New board" primary button.
- **Create-board modal (team only):** name, type toggle, Drive folder picker/paste (reuses existing Drive folder-id validation), assignee dropdown (project team members). Website boards skip the folder step.
- **Board detail view:** grid of item cards.
  - Drive item: thumbnail (Drive `thumbnailLink`, file-type-icon fallback) + filename + "View in Drive" link-out + status pill.
  - Website item: link title + URL + "Open site" link-out + status pill.
  - **Client controls:** Approve (one-click) and "Request changes" (required-reason box) on each `PENDING` item. Decided items show status, decider, timestamp, and reason.
  - **Team controls:** "Re-submit" on `CHANGES_REQUESTED` items; add/edit/remove links on website boards; "Submit for review" to push pending items to the client. Read-only on decisions.
- Inherits the app-canvas dark theme (cards use `analytics-subcard`/shadcn chrome). Verify both light and dark before reporting done.
- Add `thumbnailLink` to the fields requested in `listFilesInFolder` (`src/lib/google-drive.ts`).

### Notifications

Reuses `Notification` + `queueEmailWithRoleCheck` / `EmailQueue`. Adds `EmailType.APPROVAL_*` value(s) + a React Email template; reuses or adds an appropriate `NotificationType`.

| Trigger | In-app | Email | Recipients |
|---|---|---|---|
| Team submits items for review (`submitForReview` / `resubmitItem`) | ✅ | ✅ | Linked CLIENT users |
| Client approves an item | ✅ | ❌ | Board creator + assignee |
| Client requests changes (with reason) | ✅ | ✅ | Board creator + assignee |

If a board has no assignee, decision notifications go to the creator only.

## Error handling & edge cases

- **Drive unavailable / folder unset:** board detail shows a graceful "couldn't load folder" state; already-persisted decisions still render.
- **Stale Drive rows:** deleted files drop off the live list; orphaned decision rows ignored.
- **Concurrent decision:** `decideApprovalItem` idempotent on resulting status; last write wins, `decidedAt` updated.
- **CLIENT scoping:** every client action re-verifies project linkage server-side; item IDs can't cross projects.

## Testing

Jest unit tests mirroring the Client Requests approach:
- `requireApprovalAccess` role resolution (team vs client vs forbidden).
- Drive-list ↔ decision-row merge (new file → PENDING, decided file → persisted status, deleted file → dropped).
- Reason-required validation on `CHANGES_REQUESTED`.
- Notification recipient resolution: creator + assignee; approve = no email; assignee-less board = creator only.

## Out of scope (v1)

- Decision history / audit trail per item.
- Iframe-embedded website preview.
- Drive thumbnails beyond Drive's own `thumbnailLink`.
- CLIENT-initiated boards (team-only creation).
- Auto-submit-for-review on board creation (explicit "Submit for review" step).
- Per-item threaded discussion (single current reason only).
