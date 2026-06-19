# Client Approvals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a per-project **Approvals** tab where the team links Google Drive folders and website links as "boards"; linked CLIENT users approve or request-changes on each item individually.

**Architecture:** Two new Prisma models (`ApprovalBoard`, `ApprovalItem`). Website board items are persisted rows (source of truth). Drive board files are listed **live** from the folder at read time and merged with persisted decision rows keyed by Drive file ID (rows lazy-created on first decision). Server actions in `src/actions/approvals.ts` gated by a new `requireApprovalAccess` guard. UI is a new tab body under `src/components/project/project-approvals/`. Notifications reuse the existing `Notification` + `EmailQueue` infra.

**Tech Stack:** Next.js 16 (App Router, server actions), React 19, Prisma 7 + PostgreSQL, Zod, NextAuth 5, shadcn/ui + Tailwind v4, React Email, Jest.

**Spec:** `docs/superpowers/specs/2026-06-19-client-approvals-design.md`

**Conventions reminder:**
- Prisma client is imported as `import prisma from "@/lib/prisma"` (default export). Generated client lives at `src/generated/prisma/` but enums/types are imported from `@prisma/client`.
- Server actions start with `"use server"` and call `revalidatePath("/projects/${projectId}")` after mutations.
- Migrations: `npx prisma migrate dev --name <name>` (uses the `mm_shadow` shadow DB). Run `npx prisma generate` after schema edits.
- Tests live next to actions in `src/actions/__tests__/*.test.ts`. Mirror `src/actions/__tests__/client-tickets.test.ts`.
- **Never commit unless the user explicitly asks** (per CLAUDE.md). The commit steps below stage + commit locally; if the executor's policy forbids auto-commit, stage only and surface the message for the user.

---

## File Structure

**Create:**
- `src/lib/approvals/access.ts` — `requireApprovalAccess` guard + `ApprovalAccess` type (kept out of `role-guards.ts` to avoid bloating it; re-exported from there for discoverability).
- `src/lib/approvals/merge.ts` — pure `mergeDriveItems()` helper (live Drive files ↔ persisted rows). Pure function = easy unit test, no DB/Drive mocking.
- `src/lib/approvals/notify.ts` — recipient resolution + notification/email dispatch for approval events.
- `src/actions/approvals.ts` — all server actions.
- `src/lib/email-templates/approval-review-requested.tsx` — React Email template (client-facing).
- `src/lib/email-templates/approval-changes-requested.tsx` — React Email template (team-facing).
- `src/components/project/project-approvals/ApprovalsTab.tsx` — tab root (board list ↔ detail switch).
- `src/components/project/project-approvals/BoardCard.tsx` — one card in the board list.
- `src/components/project/project-approvals/CreateBoardModal.tsx` — team-only board create.
- `src/components/project/project-approvals/BoardDetail.tsx` — item grid + controls.
- `src/components/project/project-approvals/ItemCard.tsx` — one approvable item.
- `src/components/project/project-approvals/types.ts` — shared client-facing view types.
- `src/actions/__tests__/approvals-access.test.ts`
- `src/actions/__tests__/approvals-merge.test.ts`
- `src/actions/__tests__/approvals-notify.test.ts`

**Modify:**
- `prisma/schema.prisma` — new models + enums + back-relations on `Project` and `User`.
- `src/lib/google-drive.ts` — add `thumbnailLink` to `DriveFileInfo` + `listFilesInFolder` fields.
- `src/lib/role-guards.ts` — re-export `requireApprovalAccess`.
- `prisma/schema.prisma` (`EmailType` enum) — add `APPROVAL_REVIEW_REQUESTED`, `APPROVAL_CHANGES_REQUESTED`.
- `src/lib/email-templates/index.ts` — export the two new templates.
- `src/actions/email.ts` — subject switch + send switch + digest mapper for the new types.
- `src/lib/notification-permissions.ts` — allow new events through for the right roles.
- `src/lib/activity.ts` — add approval activity type constants.
- `src/components/project/project-page-tabs.tsx` — register the Approvals tab + render the body.
- `src/app/(dashboard)/projects/[projectId]/page.tsx` — pass any new props the tab needs (e.g. whether project has a Drive folder; project members for assignee picker — already available).

---

## Phase 1 — Data layer

### Task 1: Prisma schema — models, enums, relations, migration

**Files:**
- Modify: `prisma/schema.prisma`

- [ ] **Step 1: Add the enums**

Add near the other enums in `prisma/schema.prisma`:

```prisma
enum ApprovalBoardType {
  DRIVE
  WEBSITE
}

enum ApprovalItemStatus {
  PENDING
  APPROVED
  CHANGES_REQUESTED
}

enum ApprovalItemKind {
  DRIVE_FILE
  LINK
}
```

- [ ] **Step 2: Add the models**

```prisma
model ApprovalBoard {
  id            String            @id @default(cuid())
  projectId     String
  name          String
  type          ApprovalBoardType
  driveFolderId String?
  assigneeId    String?
  createdById   String
  archived      Boolean           @default(false)
  createdAt     DateTime          @default(now())
  updatedAt     DateTime          @updatedAt

  project   Project        @relation(fields: [projectId], references: [id], onDelete: Cascade)
  assignee  User?          @relation("ApprovalBoardAssignee", fields: [assigneeId], references: [id], onDelete: SetNull)
  createdBy User           @relation("ApprovalBoardCreator", fields: [createdById], references: [id])
  items     ApprovalItem[]

  @@index([projectId])
}

model ApprovalItem {
  id          String             @id @default(cuid())
  boardId     String
  kind        ApprovalItemKind
  driveFileId String?
  url         String?
  label       String
  status      ApprovalItemStatus @default(PENDING)
  reason      String?
  decidedById String?
  decidedAt   DateTime?
  submittedAt DateTime?
  createdAt   DateTime           @default(now())
  updatedAt   DateTime           @updatedAt

  board     ApprovalBoard @relation(fields: [boardId], references: [id], onDelete: Cascade)
  decidedBy User?         @relation("ApprovalItemDecider", fields: [decidedById], references: [id], onDelete: SetNull)

  @@unique([boardId, driveFileId])
  @@index([boardId])
}
```

- [ ] **Step 3: Add back-relations**

On the `Project` model, add:

```prisma
  approvalBoards ApprovalBoard[]
```

On the `User` model, add (match the relation names exactly):

```prisma
  approvalBoardsAssigned ApprovalBoard[] @relation("ApprovalBoardAssignee")
  approvalBoardsCreated  ApprovalBoard[] @relation("ApprovalBoardCreator")
  approvalItemsDecided   ApprovalItem[]  @relation("ApprovalItemDecider")
```

- [ ] **Step 4: Add the two new EmailType values**

In the `EmailType` enum, append:

```prisma
  APPROVAL_REVIEW_REQUESTED
  APPROVAL_CHANGES_REQUESTED
```

- [ ] **Step 5: Create the migration + regenerate client**

Run: `npx prisma migrate dev --name add_client_approvals`
Expected: migration created under `prisma/migrations/<ts>_add_client_approvals/`, applied to dev DB, and `prisma generate` runs automatically. No errors.

- [ ] **Step 6: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS (no references to the new models yet, so this just confirms the generated client is valid).

- [ ] **Step 7: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(approvals): add ApprovalBoard + ApprovalItem schema"
```

---

### Task 2: Drive metadata — add `thumbnailLink`

**Files:**
- Modify: `src/lib/google-drive.ts:242-291`

- [ ] **Step 1: Add `thumbnailLink` to the `DriveFileInfo` interface**

Change the interface (around line 242) to:

```ts
export interface DriveFileInfo {
  id: string;
  name: string;
  mimeType: string;
  webViewLink: string;
  thumbnailLink: string | null;
  size: string;
  modifiedTime: string;
}
```

- [ ] **Step 2: Request the field + map it in `listFilesInFolder`**

In `listFilesInFolder`, change the `fields` string to include `thumbnailLink`:

```ts
      fields: "files(id, name, mimeType, webViewLink, thumbnailLink, size, modifiedTime)",
```

And in the `.map(...)` return object add:

```ts
      thumbnailLink: f.thumbnailLink || null,
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS. (If any existing caller constructs `DriveFileInfo` literally it will now error — search `DriveFileInfo` usages and add `thumbnailLink: null`. At time of writing only `listFilesInFolder` produces it.)

- [ ] **Step 4: Commit**

```bash
git add src/lib/google-drive.ts
git commit -m "feat(approvals): surface Drive thumbnailLink in file listing"
```

---

### Task 3: Access guard — `requireApprovalAccess`

**Files:**
- Create: `src/lib/approvals/access.ts`
- Modify: `src/lib/role-guards.ts`
- Test: `src/actions/__tests__/approvals-access.test.ts`

- [ ] **Step 1: Write the failing test**

Mock `@/lib/auth` and `@/lib/prisma` the same way `client-tickets.test.ts` does. Create `src/actions/__tests__/approvals-access.test.ts`:

```ts
import { requireApprovalAccess } from "@/lib/approvals/access";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    project: { findFirst: jest.fn() },
  },
}));

const mockAuth = auth as jest.Mock;
const mockUserFind = prisma.user.findUnique as jest.Mock;
const mockProjectFind = prisma.project.findFirst as jest.Mock;

beforeEach(() => jest.clearAllMocks());

test("throws Unauthorized with no session", async () => {
  mockAuth.mockResolvedValue(null);
  await expect(requireApprovalAccess("p1")).rejects.toThrow("Unauthorized");
});

test("CLIENT linked to project returns client access", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT" });
  mockProjectFind.mockResolvedValue({ id: "p1" });
  await expect(requireApprovalAccess("p1")).resolves.toEqual({ kind: "client", userId: "u1" });
});

test("CLIENT not linked is Forbidden", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "CLIENT" });
  mockProjectFind.mockResolvedValue(null);
  await expect(requireApprovalAccess("p1")).rejects.toThrow("Forbidden");
});

test("ADMIN returns team access without membership check", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u1" } });
  mockUserFind.mockResolvedValue({ role: "ADMIN" });
  await expect(requireApprovalAccess("p1")).resolves.toEqual({ kind: "team", userId: "u1", role: "ADMIN" });
});

test("MEMBER on project returns team access", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u2" } });
  mockUserFind.mockResolvedValue({ role: "MEMBER" });
  mockProjectFind.mockResolvedValue({ id: "p1" });
  await expect(requireApprovalAccess("p1")).resolves.toEqual({ kind: "team", userId: "u2", role: "MEMBER" });
});

test("MEMBER not on project is Forbidden", async () => {
  mockAuth.mockResolvedValue({ user: { id: "u2" } });
  mockUserFind.mockResolvedValue({ role: "MEMBER" });
  mockProjectFind.mockResolvedValue(null);
  await expect(requireApprovalAccess("p1")).rejects.toThrow("Forbidden");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/actions/__tests__/approvals-access.test.ts`
Expected: FAIL — cannot find module `@/lib/approvals/access`.

- [ ] **Step 3: Implement the guard**

Create `src/lib/approvals/access.ts` (logic mirrors `requireClientTicketAccess` in `role-guards.ts`):

```ts
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export type ApprovalAccess =
  | { kind: "client"; userId: string }
  | { kind: "team"; userId: string; role: "ADMIN" | "MANAGER" | "MEMBER" };

// Access gate for the Approvals surface. Throws on no session / no access —
// callers treat the throw as the forbidden path. Team = ADMIN/MANAGER/MEMBER
// project members (manage boards). Client = a Project.clientUsers member
// (decide only).
export async function requireApprovalAccess(projectId: string): Promise<ApprovalAccess> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!user) throw new Error("Unauthorized");

  if (user.role === "CLIENT") {
    const linked = await prisma.project.findFirst({
      where: { id: projectId, clientUsers: { some: { id: session.user.id } } },
      select: { id: true },
    });
    if (!linked) throw new Error("Forbidden");
    return { kind: "client", userId: session.user.id };
  }

  if (user.role === "ADMIN") {
    return { kind: "team", userId: session.user.id, role: "ADMIN" };
  }

  const member = await prisma.project.findFirst({
    where: {
      id: projectId,
      OR: [{ ownerId: session.user.id }, { members: { some: { id: session.user.id } } }],
    },
    select: { id: true },
  });
  if (!member) throw new Error("Forbidden");

  return { kind: "team", userId: session.user.id, role: user.role as "MANAGER" | "MEMBER" };
}
```

- [ ] **Step 4: Re-export from role-guards for discoverability**

Append to `src/lib/role-guards.ts`:

```ts
export { requireApprovalAccess, type ApprovalAccess } from "@/lib/approvals/access";
```

- [ ] **Step 5: Run to verify it passes**

Run: `npx jest src/actions/__tests__/approvals-access.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/approvals/access.ts src/lib/role-guards.ts src/actions/__tests__/approvals-access.test.ts
git commit -m "feat(approvals): add requireApprovalAccess guard"
```

---

## Phase 2 — Merge logic + server actions

### Task 4: Drive merge helper (pure function)

**Files:**
- Create: `src/lib/approvals/merge.ts`
- Test: `src/actions/__tests__/approvals-merge.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/actions/__tests__/approvals-merge.test.ts`:

```ts
import { mergeDriveItems, type PersistedDecision } from "@/lib/approvals/merge";
import type { DriveFileInfo } from "@/lib/google-drive";

const file = (id: string, name: string): DriveFileInfo => ({
  id,
  name,
  mimeType: "image/png",
  webViewLink: `https://drive.google.com/file/d/${id}/view`,
  thumbnailLink: null,
  size: "100",
  modifiedTime: "2026-06-19T00:00:00Z",
});

test("a file with no decision row renders as PENDING", () => {
  const merged = mergeDriveItems([file("f1", "a.png")], []);
  expect(merged).toHaveLength(1);
  expect(merged[0]).toMatchObject({ driveFileId: "f1", label: "a.png", status: "PENDING", itemId: null });
});

test("a decided file carries its persisted status + reason + itemId", () => {
  const decisions: PersistedDecision[] = [
    { id: "i1", driveFileId: "f1", status: "CHANGES_REQUESTED", reason: "fix logo", decidedAt: new Date("2026-06-18"), decidedByName: "Client A", submittedAt: null },
  ];
  const merged = mergeDriveItems([file("f1", "a.png")], decisions);
  expect(merged[0]).toMatchObject({
    itemId: "i1",
    driveFileId: "f1",
    status: "CHANGES_REQUESTED",
    reason: "fix logo",
    decidedByName: "Client A",
  });
});

test("a decision row whose file was deleted from Drive is dropped", () => {
  const decisions: PersistedDecision[] = [
    { id: "i1", driveFileId: "gone", status: "APPROVED", reason: null, decidedAt: new Date(), decidedByName: "Client A", submittedAt: null },
  ];
  const merged = mergeDriveItems([file("f1", "a.png")], decisions);
  expect(merged.map((m) => m.driveFileId)).toEqual(["f1"]);
});

test("preserves Drive file order", () => {
  const merged = mergeDriveItems([file("f1", "a.png"), file("f2", "b.png")], []);
  expect(merged.map((m) => m.driveFileId)).toEqual(["f1", "f2"]);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/actions/__tests__/approvals-merge.test.ts`
Expected: FAIL — cannot find module `@/lib/approvals/merge`.

- [ ] **Step 3: Implement the merge helper**

Create `src/lib/approvals/merge.ts`:

```ts
import type { DriveFileInfo } from "@/lib/google-drive";
import type { ApprovalItemStatus } from "@prisma/client";

export interface PersistedDecision {
  id: string;
  driveFileId: string;
  status: ApprovalItemStatus;
  reason: string | null;
  decidedAt: Date | null;
  decidedByName: string | null;
  submittedAt: Date | null;
}

export interface MergedDriveItem {
  itemId: string | null;        // null until a decision row exists
  driveFileId: string;
  label: string;
  mimeType: string;
  webViewLink: string;
  thumbnailLink: string | null;
  status: ApprovalItemStatus;
  reason: string | null;
  decidedAt: Date | null;
  decidedByName: string | null;
  submittedAt: Date | null;
}

// Merge a live Drive listing with persisted decision rows. Drive is the source
// of truth for *which files exist*; persisted rows supply decisions. Files with
// no row render as PENDING (itemId null). Rows whose file no longer exists in
// Drive are dropped. Drive ordering is preserved.
export function mergeDriveItems(
  files: DriveFileInfo[],
  decisions: PersistedDecision[],
): MergedDriveItem[] {
  const byFileId = new Map(decisions.map((d) => [d.driveFileId, d]));
  return files.map((f) => {
    const d = byFileId.get(f.id);
    return {
      itemId: d?.id ?? null,
      driveFileId: f.id,
      label: f.name,
      mimeType: f.mimeType,
      webViewLink: f.webViewLink,
      thumbnailLink: f.thumbnailLink,
      status: d?.status ?? ("PENDING" as ApprovalItemStatus),
      reason: d?.reason ?? null,
      decidedAt: d?.decidedAt ?? null,
      decidedByName: d?.decidedByName ?? null,
      submittedAt: d?.submittedAt ?? null,
    };
  });
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest src/actions/__tests__/approvals-merge.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/approvals/merge.ts src/actions/__tests__/approvals-merge.test.ts
git commit -m "feat(approvals): add Drive-listing/decision merge helper"
```

---

### Task 5: Notification recipient + dispatch helper

**Files:**
- Create: `src/lib/approvals/notify.ts`
- Test: `src/actions/__tests__/approvals-notify.test.ts`

This isolates the trickiest rule (creator + assignee; approve = no email; assignee-less = creator only) into one testable unit.

- [ ] **Step 1: Write the failing test**

Create `src/actions/__tests__/approvals-notify.test.ts`:

```ts
import { resolveDecisionRecipients } from "@/lib/approvals/notify";

test("creator + assignee both notified, deduped", () => {
  const r = resolveDecisionRecipients({ createdById: "c1", assigneeId: "a1" });
  expect(new Set(r)).toEqual(new Set(["c1", "a1"]));
});

test("no assignee → creator only", () => {
  const r = resolveDecisionRecipients({ createdById: "c1", assigneeId: null });
  expect(r).toEqual(["c1"]);
});

test("assignee equals creator → single recipient", () => {
  const r = resolveDecisionRecipients({ createdById: "c1", assigneeId: "c1" });
  expect(r).toEqual(["c1"]);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/actions/__tests__/approvals-notify.test.ts`
Expected: FAIL — cannot find module `@/lib/approvals/notify`.

- [ ] **Step 3: Implement the helper**

Create `src/lib/approvals/notify.ts`:

```ts
import prisma from "@/lib/prisma";
import { EmailType } from "@prisma/client";
import { queueEmailWithRoleCheck } from "@/actions/email";

// Decision notifications target the board creator + assignee only (not the
// whole team). Deduped; assignee-less boards fall back to creator only.
export function resolveDecisionRecipients(board: {
  createdById: string;
  assigneeId: string | null;
}): string[] {
  const ids = new Set<string>([board.createdById]);
  if (board.assigneeId) ids.add(board.assigneeId);
  return [...ids];
}

// Fire in-app notifications to the given user ids. `emailType` null means
// in-app only (the approve case).
export async function notifyDecision(opts: {
  recipientIds: string[];
  projectId: string;
  boardName: string;
  itemLabel: string;
  decision: "APPROVED" | "CHANGES_REQUESTED";
  reason?: string | null;
  deciderName: string;
}): Promise<void> {
  const verb = opts.decision === "APPROVED" ? "approved" : "requested changes on";
  const title =
    opts.decision === "APPROVED"
      ? `Approved: ${opts.itemLabel}`
      : `Changes requested: ${opts.itemLabel}`;
  const message =
    opts.decision === "APPROVED"
      ? `${opts.deciderName} approved "${opts.itemLabel}" in ${opts.boardName}.`
      : `${opts.deciderName} requested changes on "${opts.itemLabel}" in ${opts.boardName}: ${opts.reason ?? ""}`;

  for (const userId of opts.recipientIds) {
    await prisma.notification.create({
      data: { userId, type: "TASK_UPDATED", title, message },
    });

    if (opts.decision === "CHANGES_REQUESTED") {
      await queueEmailWithRoleCheck(
        userId,
        EmailType.APPROVAL_CHANGES_REQUESTED,
        "TASK_UPDATED",
        {
          projectId: opts.projectId,
          metadata: {
            boardName: opts.boardName,
            itemLabel: opts.itemLabel,
            reason: opts.reason ?? "",
            deciderName: opts.deciderName,
          },
        },
      );
    }
  }
}

// Notify linked CLIENT users that items are ready for review.
export async function notifyReviewRequested(opts: {
  projectId: string;
  boardName: string;
  pendingCount: number;
}): Promise<void> {
  const project = await prisma.project.findUnique({
    where: { id: opts.projectId },
    select: { name: true, clientUsers: { select: { id: true } } },
  });
  if (!project) return;

  for (const c of project.clientUsers) {
    await prisma.notification.create({
      data: {
        userId: c.id,
        type: "PROJECT_UPDATED",
        title: `Ready for your review: ${opts.boardName}`,
        message: `${opts.pendingCount} item(s) in ${opts.boardName} need your approval on ${project.name}.`,
      },
    });
    await queueEmailWithRoleCheck(
      c.id,
      EmailType.APPROVAL_REVIEW_REQUESTED,
      "PROJECT_UPDATED",
      {
        projectId: opts.projectId,
        metadata: {
          boardName: opts.boardName,
          pendingCount: opts.pendingCount,
          projectName: project.name,
        },
      },
    );
  }
}
```

> Note: `notifyDecision` / `notifyReviewRequested` are exercised end-to-end via the action tests / manual verification; only the pure `resolveDecisionRecipients` rule is unit-tested here (the dispatchers are thin Prisma/email wrappers).

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest src/actions/__tests__/approvals-notify.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/approvals/notify.ts src/actions/__tests__/approvals-notify.test.ts
git commit -m "feat(approvals): add decision recipient resolution + notify helpers"
```

---

### Task 6: Email types wiring (templates + email.ts + permissions)

**Files:**
- Create: `src/lib/email-templates/approval-review-requested.tsx`
- Create: `src/lib/email-templates/approval-changes-requested.tsx`
- Modify: `src/lib/email-templates/index.ts`
- Modify: `src/actions/email.ts`
- Modify: `src/lib/notification-permissions.ts`

> The `EmailType` enum values were added in Task 1, Step 4. This task wires the templates + switches. There's no cheap unit test for the email render path; verify via `npx tsc --noEmit` and exercise during UI verification (Task 11).

- [ ] **Step 1: Inspect an existing template to copy its chrome**

Run: open `src/lib/email-templates/client-request-submitted.tsx` and note the imports (`@react-email/components`), the exported function name/prop shape, and the surrounding layout wrapper. The two new templates MUST follow the same structure (same `<Html><Body>` wrapper, same brand header) so they render consistently.

- [ ] **Step 2: Create the client-facing template**

Create `src/lib/email-templates/approval-review-requested.tsx`, mirroring `client-request-submitted.tsx`'s layout. Props + body:

```tsx
import { Html, Body, Container, Heading, Text, Section } from "@react-email/components";

interface ApprovalReviewRequestedEmailProps {
  recipientName: string;
  boardName: string;
  pendingCount: number;
  projectName: string;
  reviewUrl: string;
}

export function ApprovalReviewRequestedEmail({
  recipientName,
  boardName,
  pendingCount,
  projectName,
  reviewUrl,
}: ApprovalReviewRequestedEmailProps) {
  return (
    <Html>
      <Body style={{ fontFamily: "sans-serif", background: "#f5f6f8", margin: 0 }}>
        <Container style={{ maxWidth: 560, margin: "0 auto", padding: 24 }}>
          <Heading as="h2">Items are ready for your review</Heading>
          <Text>Hi {recipientName || "there"},</Text>
          <Text>
            {pendingCount} item(s) in <strong>{boardName}</strong> on {projectName} are
            ready for your approval.
          </Text>
          <Section style={{ marginTop: 16 }}>
            <a
              href={reviewUrl}
              style={{ background: "#18cfe3", color: "#05070b", padding: "10px 18px", borderRadius: 8, textDecoration: "none", fontWeight: 600 }}
            >
              Review now
            </a>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

export default ApprovalReviewRequestedEmail;
```

- [ ] **Step 3: Create the team-facing template**

Create `src/lib/email-templates/approval-changes-requested.tsx`:

```tsx
import { Html, Body, Container, Heading, Text, Section } from "@react-email/components";

interface ApprovalChangesRequestedEmailProps {
  recipientName: string;
  boardName: string;
  itemLabel: string;
  reason: string;
  deciderName: string;
  boardUrl: string;
}

export function ApprovalChangesRequestedEmail({
  recipientName,
  boardName,
  itemLabel,
  reason,
  deciderName,
  boardUrl,
}: ApprovalChangesRequestedEmailProps) {
  return (
    <Html>
      <Body style={{ fontFamily: "sans-serif", background: "#f5f6f8", margin: 0 }}>
        <Container style={{ maxWidth: 560, margin: "0 auto", padding: 24 }}>
          <Heading as="h2">Changes requested</Heading>
          <Text>Hi {recipientName || "there"},</Text>
          <Text>
            {deciderName} requested changes on <strong>{itemLabel}</strong> in {boardName}.
          </Text>
          <Section style={{ background: "#fff4f4", borderRadius: 8, padding: 12, marginTop: 12 }}>
            <Text style={{ margin: 0 }}><strong>Reason:</strong> {reason}</Text>
          </Section>
          <Section style={{ marginTop: 16 }}>
            <a
              href={boardUrl}
              style={{ background: "#18cfe3", color: "#05070b", padding: "10px 18px", borderRadius: 8, textDecoration: "none", fontWeight: 600 }}
            >
              Open board
            </a>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

export default ApprovalChangesRequestedEmail;
```

- [ ] **Step 4: Export the templates from the index**

In `src/lib/email-templates/index.ts`, add exports next to the existing ones (match the existing export style — likely `export { ApprovalReviewRequestedEmail } from "./approval-review-requested";`). Verify by opening the file first.

- [ ] **Step 5: Wire the subject switch in `email.ts`**

In `src/actions/email.ts`, the subject helper switch (around line 136). Add cases before the `default`:

```ts
    case "APPROVAL_REVIEW_REQUESTED": {
      const board = (metadata?.boardName as string) || "items";
      return `[${projectName || "Project"}] Ready for your review: ${board}`;
    }
    case "APPROVAL_CHANGES_REQUESTED": {
      const item = (metadata?.itemLabel as string) || "an item";
      return `[${projectName || "Project"}] Changes requested: ${item}`;
    }
```

- [ ] **Step 6: Wire the send switch in `email.ts`**

Add the import at the top (alongside `ClientRequestSubmittedEmail`):

```ts
  ApprovalReviewRequestedEmail,
  ApprovalChangesRequestedEmail,
```

In the big `switch` that builds `emailComponent` (the `CLIENT_REQUEST_SUBMITTED` case is around line 547), add:

```ts
      case "APPROVAL_REVIEW_REQUESTED": {
        emailComponent = ApprovalReviewRequestedEmail({
          recipientName: userName || "",
          boardName: (metadata.boardName as string) || "items",
          pendingCount: (metadata.pendingCount as number) || 0,
          projectName: (metadata.projectName as string) || "Project",
          reviewUrl: getProjectUrl(data.projectId!) + "?tab=approvals",
        });
        break;
      }

      case "APPROVAL_CHANGES_REQUESTED": {
        emailComponent = ApprovalChangesRequestedEmail({
          recipientName: userName || "",
          boardName: (metadata.boardName as string) || "a board",
          itemLabel: (metadata.itemLabel as string) || "an item",
          reason: (metadata.reason as string) || "",
          deciderName: (metadata.deciderName as string) || "Client",
          boardUrl: getProjectUrl(data.projectId!) + "?tab=approvals",
        });
        break;
      }
```

(`getProjectUrl` is already imported at the top of `email.ts`.)

- [ ] **Step 7: Wire the digest mapper**

Find the digest-type mapper switch (the `CLIENT_REQUEST_SUBMITTED` case around line 991). Add both new types to fold into the same bucket:

```ts
    case "APPROVAL_REVIEW_REQUESTED":
    case "APPROVAL_CHANGES_REQUESTED":
      // Approval emails fold into the generic updates bucket in digests; a
      // dedicated section is deferred (mirrors CLIENT_REQUEST_SUBMITTED).
      return "assigned";
```

(Use the SAME return value the `CLIENT_REQUEST_SUBMITTED` case returns — open the file to confirm; it returns the new-tasks/`"assigned"` bucket key. Match it exactly.)

- [ ] **Step 8: Allow the events through role permissions**

Open `src/lib/notification-permissions.ts`. Confirm `canReceiveNotification(event, role, context, userId)` allows `"PROJECT_UPDATED"` for CLIENT role and `"TASK_UPDATED"` for team roles. If either event is gated in a way that would block our recipients, add explicit allow handling so:
- `PROJECT_UPDATED` → reachable by CLIENT (used for review-requested to clients).
- `TASK_UPDATED` → reachable by ADMIN/MANAGER/MEMBER (used for changes-requested to team).

Make the minimal edit needed; if the existing rules already permit these, no change.

- [ ] **Step 9: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 10: Commit**

```bash
git add src/lib/email-templates src/actions/email.ts src/lib/notification-permissions.ts
git commit -m "feat(approvals): wire approval email templates + types"
```

---

### Task 7: Server actions — boards CRUD + read/merge

**Files:**
- Create: `src/actions/approvals.ts`
- Modify: `src/lib/activity.ts` (add activity type constants)

> These actions are integration-level (DB + Drive). They're verified by `tsc` + the UI verification pass; the pure logic they depend on (access, merge, recipients) is already unit-tested. Keep each action small and single-purpose.

- [ ] **Step 1: Add activity type constants**

In `src/lib/activity.ts`, find the `ActivityTypes` object and add:

```ts
  APPROVAL_BOARD_CREATED: "APPROVAL_BOARD_CREATED",
  APPROVAL_SUBMITTED: "APPROVAL_SUBMITTED",
  APPROVAL_DECIDED: "APPROVAL_DECIDED",
```

(Match the existing string-constant style in that object.)

- [ ] **Step 2: Create the actions file with the team read actions**

Create `src/actions/approvals.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { ApprovalBoardType } from "@prisma/client";
import { requireApprovalAccess } from "@/lib/approvals/access";
import { listFilesInFolder } from "@/lib/google-drive";
import { mergeDriveItems, type PersistedDecision, type MergedDriveItem } from "@/lib/approvals/merge";
import { logActivity, ActivityTypes } from "@/lib/activity";
import { resolveDecisionRecipients, notifyDecision, notifyReviewRequested } from "@/lib/approvals/notify";

export interface BoardSummary {
  id: string;
  name: string;
  type: ApprovalBoardType;
  driveFolderId: string | null;
  archived: boolean;
  assignee: { id: string; name: string | null; image: string | null } | null;
  counts: { pending: number; approved: number; changesRequested: number };
}

function rollup(items: { status: string }[]) {
  return {
    pending: items.filter((i) => i.status === "PENDING").length,
    approved: items.filter((i) => i.status === "APPROVED").length,
    changesRequested: items.filter((i) => i.status === "CHANGES_REQUESTED").length,
  };
}

export async function listApprovalBoards(projectId: string): Promise<BoardSummary[]> {
  await requireApprovalAccess(projectId); // throws → forbidden

  const boards = await prisma.approvalBoard.findMany({
    where: { projectId, archived: false },
    orderBy: { createdAt: "desc" },
    include: {
      assignee: { select: { id: true, name: true, image: true } },
      items: { select: { status: true } },
    },
  });

  return boards.map((b) => ({
    id: b.id,
    name: b.name,
    type: b.type,
    driveFolderId: b.driveFolderId,
    archived: b.archived,
    assignee: b.assignee,
    // For DRIVE boards this only counts files that have a decision row; the
    // live "pending" total is computed in getApprovalBoard. Good enough for
    // the list rollup (shows decided-state distribution).
    counts: rollup(b.items),
  }));
}
```

- [ ] **Step 3: Add the board detail read (with live Drive merge)**

Append to `src/actions/approvals.ts`:

```ts
export interface BoardDetail {
  id: string;
  name: string;
  type: ApprovalBoardType;
  driveFolderId: string | null;
  driveError: boolean;
  assignee: { id: string; name: string | null; image: string | null } | null;
  items: MergedDriveItem[];
  access: "team" | "client";
}

export async function getApprovalBoard(boardId: string): Promise<BoardDetail | null> {
  const board = await prisma.approvalBoard.findUnique({
    where: { id: boardId },
    include: {
      assignee: { select: { id: true, name: true, image: true } },
      items: {
        include: { decidedBy: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!board) return null;

  const access = await requireApprovalAccess(board.projectId); // throws → forbidden

  if (board.type === "WEBSITE") {
    const items: MergedDriveItem[] = board.items
      .filter((i) => i.kind === "LINK")
      .map((i) => ({
        itemId: i.id,
        driveFileId: "",
        label: i.label,
        mimeType: "text/url",
        webViewLink: i.url ?? "",
        thumbnailLink: null,
        status: i.status,
        reason: i.reason,
        decidedAt: i.decidedAt,
        decidedByName: i.decidedBy?.name ?? null,
        submittedAt: i.submittedAt,
      }));
    return {
      id: board.id, name: board.name, type: board.type, driveFolderId: null,
      driveError: false, assignee: board.assignee, items, access: access.kind,
    };
  }

  // DRIVE board: list live + merge
  let driveError = false;
  let files = board.driveFolderId ? await listFilesInFolder(board.driveFolderId) : [];
  if (files === null) { driveError = true; files = []; }

  const decisions: PersistedDecision[] = board.items
    .filter((i) => i.kind === "DRIVE_FILE" && i.driveFileId)
    .map((i) => ({
      id: i.id,
      driveFileId: i.driveFileId!,
      status: i.status,
      reason: i.reason,
      decidedAt: i.decidedAt,
      decidedByName: i.decidedBy?.name ?? null,
      submittedAt: i.submittedAt,
    }));

  return {
    id: board.id, name: board.name, type: board.type, driveFolderId: board.driveFolderId,
    driveError, assignee: board.assignee, items: mergeDriveItems(files, decisions), access: access.kind,
  };
}
```

- [ ] **Step 4: Add board create/update/archive (team only)**

Append:

```ts
const createBoardSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  type: z.nativeEnum(ApprovalBoardType),
  driveFolderId: z.string().trim().optional(),
  assigneeId: z.string().trim().optional(),
});

export async function createApprovalBoard(
  projectId: string,
  input: { name: string; type: "DRIVE" | "WEBSITE"; driveFolderId?: string; assigneeId?: string },
): Promise<{ success?: boolean; boardId?: string; error?: string }> {
  let access;
  try { access = await requireApprovalAccess(projectId); } catch (e) {
    return { error: e instanceof Error ? e.message : "Forbidden" };
  }
  if (access.kind !== "team") return { error: "Only team members can create boards" };

  const parsed = createBoardSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  if (parsed.data.type === "DRIVE" && !parsed.data.driveFolderId) {
    return { error: "A Drive folder is required for Drive boards" };
  }

  const board = await prisma.approvalBoard.create({
    data: {
      projectId,
      name: parsed.data.name,
      type: parsed.data.type,
      driveFolderId: parsed.data.type === "DRIVE" ? parsed.data.driveFolderId : null,
      assigneeId: parsed.data.assigneeId || null,
      createdById: access.userId,
    },
  });

  logActivity({
    projectId, userId: access.userId, type: ActivityTypes.APPROVAL_BOARD_CREATED,
    metadata: { boardName: board.name, type: board.type },
  });
  revalidatePath(`/projects/${projectId}`);
  return { success: true, boardId: board.id };
}

export async function archiveApprovalBoard(boardId: string): Promise<{ success?: boolean; error?: string }> {
  const board = await prisma.approvalBoard.findUnique({ where: { id: boardId }, select: { projectId: true } });
  if (!board) return { error: "Board not found" };
  let access;
  try { access = await requireApprovalAccess(board.projectId); } catch (e) {
    return { error: e instanceof Error ? e.message : "Forbidden" };
  }
  if (access.kind !== "team") return { error: "Forbidden" };

  await prisma.approvalBoard.update({ where: { id: boardId }, data: { archived: true } });
  revalidatePath(`/projects/${board.projectId}`);
  return { success: true };
}
```

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/actions/approvals.ts src/lib/activity.ts
git commit -m "feat(approvals): board CRUD + live Drive read actions"
```

---

### Task 8: Server actions — link items, submit, resubmit, decide

**Files:**
- Modify: `src/actions/approvals.ts`

- [ ] **Step 1: Add link item actions (website boards, team only)**

Append to `src/actions/approvals.ts`:

```ts
const linkSchema = z.object({
  url: z.string().trim().url("Must be a valid URL").refine((u) => /^https?:\/\//.test(u), "Must be http(s)"),
  label: z.string().trim().min(1, "Label is required").max(200),
});

async function teamGuardForBoard(boardId: string) {
  const board = await prisma.approvalBoard.findUnique({
    where: { id: boardId },
    select: { id: true, projectId: true, type: true, name: true, createdById: true, assigneeId: true },
  });
  if (!board) return { error: "Board not found" as const };
  let access;
  try { access = await requireApprovalAccess(board.projectId); } catch (e) {
    return { error: (e instanceof Error ? e.message : "Forbidden") as const };
  }
  if (access.kind !== "team") return { error: "Forbidden" as const };
  return { board, access };
}

export async function addLinkItem(
  boardId: string,
  input: { url: string; label: string },
): Promise<{ success?: boolean; error?: string }> {
  const g = await teamGuardForBoard(boardId);
  if ("error" in g) return { error: g.error };
  if (g.board.type !== "WEBSITE") return { error: "Links can only be added to website boards" };

  const parsed = linkSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  await prisma.approvalItem.create({
    data: { boardId, kind: "LINK", url: parsed.data.url, label: parsed.data.label, status: "PENDING" },
  });
  revalidatePath(`/projects/${g.board.projectId}`);
  return { success: true };
}

export async function removeLinkItem(itemId: string): Promise<{ success?: boolean; error?: string }> {
  const item = await prisma.approvalItem.findUnique({
    where: { id: itemId },
    select: { kind: true, board: { select: { projectId: true } } },
  });
  if (!item) return { error: "Item not found" };
  let access;
  try { access = await requireApprovalAccess(item.board.projectId); } catch (e) {
    return { error: e instanceof Error ? e.message : "Forbidden" };
  }
  if (access.kind !== "team") return { error: "Forbidden" };
  if (item.kind !== "LINK") return { error: "Only link items can be removed" };

  await prisma.approvalItem.delete({ where: { id: itemId } });
  revalidatePath(`/projects/${item.board.projectId}`);
  return { success: true };
}
```

- [ ] **Step 2: Add submit-for-review + resubmit (team only)**

Append:

```ts
export async function submitForReview(boardId: string): Promise<{ success?: boolean; error?: string }> {
  const g = await teamGuardForBoard(boardId);
  if ("error" in g) return { error: g.error };

  const now = new Date();
  // Stamp submittedAt on all PENDING items. For WEBSITE boards these are real
  // rows; for DRIVE boards there may be files with no row yet — those are
  // implicitly pending and treated as submitted when they get a decision.
  await prisma.approvalItem.updateMany({
    where: { boardId, status: "PENDING" },
    data: { submittedAt: now },
  });

  // Count current pending for the notification message.
  const pendingCount = await prisma.approvalItem.count({ where: { boardId, status: "PENDING" } });
  await notifyReviewRequested({ projectId: g.board.projectId, boardName: g.board.name, pendingCount });

  logActivity({
    projectId: g.board.projectId, userId: g.access.userId, type: ActivityTypes.APPROVAL_SUBMITTED,
    metadata: { boardName: g.board.name },
  });
  revalidatePath(`/projects/${g.board.projectId}`);
  return { success: true };
}

export async function resubmitItem(itemId: string): Promise<{ success?: boolean; error?: string }> {
  const item = await prisma.approvalItem.findUnique({
    where: { id: itemId },
    select: { status: true, board: { select: { projectId: true, name: true } } },
  });
  if (!item) return { error: "Item not found" };
  let access;
  try { access = await requireApprovalAccess(item.board.projectId); } catch (e) {
    return { error: e instanceof Error ? e.message : "Forbidden" };
  }
  if (access.kind !== "team") return { error: "Forbidden" };

  await prisma.approvalItem.update({
    where: { id: itemId },
    data: { status: "PENDING", reason: null, decidedById: null, decidedAt: null, submittedAt: new Date() },
  });
  await notifyReviewRequested({ projectId: item.board.projectId, boardName: item.board.name, pendingCount: 1 });
  revalidatePath(`/projects/${item.board.projectId}`);
  return { success: true };
}
```

- [ ] **Step 3: Add the client decision action (with Drive lazy-create)**

Append:

```ts
const decideSchema = z.object({
  decision: z.enum(["APPROVED", "CHANGES_REQUESTED"]),
  reason: z.string().trim().optional(),
});

// Decide on an item. For website/existing items pass `itemId`. For a Drive
// file with no row yet, pass `boardId` + `driveFileId` + `label` so the row
// can be lazy-created.
export async function decideApprovalItem(input: {
  itemId?: string;
  boardId?: string;
  driveFileId?: string;
  label?: string;
  decision: "APPROVED" | "CHANGES_REQUESTED";
  reason?: string;
}): Promise<{ success?: boolean; error?: string }> {
  const parsed = decideSchema.safeParse({ decision: input.decision, reason: input.reason });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  if (parsed.data.decision === "CHANGES_REQUESTED" && !parsed.data.reason) {
    return { error: "A reason is required when requesting changes" };
  }

  // Resolve the board (and project) from either the item or the board id.
  let boardRow;
  let existingItemId: string | null = null;
  if (input.itemId) {
    const item = await prisma.approvalItem.findUnique({
      where: { id: input.itemId },
      select: { id: true, board: { select: { id: true, projectId: true, name: true, createdById: true, assigneeId: true } } },
    });
    if (!item) return { error: "Item not found" };
    boardRow = item.board;
    existingItemId = item.id;
  } else if (input.boardId && input.driveFileId) {
    const board = await prisma.approvalBoard.findUnique({
      where: { id: input.boardId },
      select: { id: true, projectId: true, name: true, createdById: true, assigneeId: true },
    });
    if (!board) return { error: "Board not found" };
    boardRow = board;
  } else {
    return { error: "Missing item reference" };
  }

  let access;
  try { access = await requireApprovalAccess(boardRow.projectId); } catch (e) {
    return { error: e instanceof Error ? e.message : "Forbidden" };
  }
  if (access.kind !== "client") return { error: "Only clients can approve or request changes" };

  const now = new Date();
  const data = {
    status: parsed.data.decision,
    reason: parsed.data.decision === "CHANGES_REQUESTED" ? parsed.data.reason : null,
    decidedById: access.userId,
    decidedAt: now,
  };

  let label = input.label ?? "item";
  if (existingItemId) {
    const updated = await prisma.approvalItem.update({
      where: { id: existingItemId }, data, select: { label: true },
    });
    label = updated.label;
  } else {
    // Lazy-create the Drive decision row (unique on [boardId, driveFileId]).
    await prisma.approvalItem.upsert({
      where: { boardId_driveFileId: { boardId: boardRow.id, driveFileId: input.driveFileId! } },
      create: {
        boardId: boardRow.id, kind: "DRIVE_FILE", driveFileId: input.driveFileId!,
        label, ...data,
      },
      update: data,
    });
  }

  const deciderName =
    (await prisma.user.findUnique({ where: { id: access.userId }, select: { name: true } }))?.name ?? "Client";

  await notifyDecision({
    recipientIds: resolveDecisionRecipients({ createdById: boardRow.createdById, assigneeId: boardRow.assigneeId }),
    projectId: boardRow.projectId,
    boardName: boardRow.name,
    itemLabel: label,
    decision: parsed.data.decision,
    reason: parsed.data.reason,
    deciderName,
  });

  logActivity({
    projectId: boardRow.projectId, userId: access.userId, type: ActivityTypes.APPROVAL_DECIDED,
    metadata: { boardName: boardRow.name, itemLabel: label, decision: parsed.data.decision },
  });
  revalidatePath(`/projects/${boardRow.projectId}`);
  return { success: true };
}
```

> Note the upsert uses the compound unique `boardId_driveFileId` — Prisma's generated name for `@@unique([boardId, driveFileId])`. Confirm the exact key name in the generated client if the build complains.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/actions/approvals.ts
git commit -m "feat(approvals): link items, submit/resubmit, client decision actions"
```

---

## Phase 3 — UI

### Task 9: Register the Approvals tab

**Files:**
- Modify: `src/components/project/project-page-tabs.tsx`

- [ ] **Step 1: Extend the `Tab` union + `validTabs`**

In `src/components/project/project-page-tabs.tsx`:
- Line 27: add `| "approvals"` to the `Tab` type union.
- Lines 94-106: add `"approvals",` to the `validTabs` array.

- [ ] **Step 2: Import the icon + tab component**

Add `CheckCircle2` to the lucide import on line 24. Add near the other component imports (line 8-14):

```tsx
import { ApprovalsTab } from "./project-approvals/ApprovalsTab";
```

- [ ] **Step 3: Add the tab button**

In the tab button array (lines 230-241), add after the `ai` entry (and before the `crm` spread):

```tsx
              { id: "approvals",   label: "Approvals",      Icon: CheckCircle2 },
```

- [ ] **Step 4: Render the tab body**

In the content section (after the `ai` block, around line 305), add:

```tsx
        {tab === "approvals" && (
          <ApprovalsTab
            projectId={projectId}
            projectMembers={projectMembers}
            canManage={canManage}
          />
        )}
```

(`projectMembers` and `canManage` are already props of this component.)

- [ ] **Step 5: Stub the component so the build passes**

Create `src/components/project/project-approvals/ApprovalsTab.tsx` minimal stub (filled in Task 10):

```tsx
"use client";
export function ApprovalsTab(_props: { projectId: string; projectMembers: { id: string; name: string | null; email: string; image: string | null }[]; canManage: boolean }) {
  return <div className="p-6 text-sm text-muted-foreground">Approvals</div>;
}
```

- [ ] **Step 6: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/components/project/project-page-tabs.tsx src/components/project/project-approvals/ApprovalsTab.tsx
git commit -m "feat(approvals): register Approvals project tab"
```

---

### Task 10: Board list + create-board modal

**Files:**
- Create: `src/components/project/project-approvals/types.ts`
- Modify: `src/components/project/project-approvals/ApprovalsTab.tsx`
- Create: `src/components/project/project-approvals/BoardCard.tsx`
- Create: `src/components/project/project-approvals/CreateBoardModal.tsx`

- [ ] **Step 1: Shared client view types**

Create `src/components/project/project-approvals/types.ts`:

```ts
export type ProjectMember = { id: string; name: string | null; email: string; image: string | null };
```

- [ ] **Step 2: Build the board list + detail switch in `ApprovalsTab.tsx`**

Replace the stub with a client component that loads boards, shows the list (BoardCards), a "New board" button for `canManage`, and switches to `BoardDetail` when a card is clicked. Uses `useState` + `useEffect` to call `listApprovalBoards`/`getApprovalBoard` server actions, mirroring how other tab bodies fetch (`ProjectAnalyticsTab` pattern):

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Plus, CheckCircle2 } from "lucide-react";
import { listApprovalBoards, type BoardSummary } from "@/actions/approvals";
import { BoardCard } from "./BoardCard";
import { BoardDetail } from "./BoardDetail";
import { CreateBoardModal } from "./CreateBoardModal";
import type { ProjectMember } from "./types";

export function ApprovalsTab({
  projectId,
  projectMembers,
  canManage,
}: {
  projectId: string;
  projectMembers: ProjectMember[];
  canManage: boolean;
}) {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [openBoardId, setOpenBoardId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(() => {
    listApprovalBoards(projectId).then(setBoards).catch(() => setBoards([]));
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  if (openBoardId) {
    return (
      <BoardDetail
        boardId={openBoardId}
        canManage={canManage}
        onBack={() => { setOpenBoardId(null); load(); }}
      />
    );
  }

  return (
    <div className="p-3 md:p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Approvals</h2>
          <p className="text-sm text-muted-foreground">Link work for the client to review and sign off on.</p>
        </div>
        {canManage && (
          <Button size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> New board
          </Button>
        )}
      </div>

      {boards === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : boards.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed py-16 text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/20">
            <CheckCircle2 className="h-5 w-5 text-primary" />
          </div>
          <p className="font-semibold">No approval boards yet</p>
          <p className="text-sm text-muted-foreground">{canManage ? "Create one to share work with the client." : "Nothing to review right now."}</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {boards.map((b) => (
            <BoardCard key={b.id} board={b} onOpen={() => setOpenBoardId(b.id)} />
          ))}
        </div>
      )}

      {canManage && (
        <CreateBoardModal
          projectId={projectId}
          projectMembers={projectMembers}
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={() => { setCreateOpen(false); load(); }}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 3: BoardCard**

Create `src/components/project/project-approvals/BoardCard.tsx`:

```tsx
"use client";

import { Card } from "@/components/ui/card";
import { UserAvatar } from "@/components/shared/user-avatar";
import { FolderOpen, Globe } from "lucide-react";
import type { BoardSummary } from "@/actions/approvals";

export function BoardCard({ board, onOpen }: { board: BoardSummary; onOpen: () => void }) {
  const Icon = board.type === "DRIVE" ? FolderOpen : Globe;
  return (
    <Card
      onClick={onOpen}
      className="cursor-pointer p-4 transition-colors hover:bg-muted/40"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 ring-1 ring-inset ring-primary/20">
            <Icon className="h-4 w-4 text-primary" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">{board.name}</p>
            <p className="text-xs text-muted-foreground">{board.type === "DRIVE" ? "Drive folder" : "Website"}</p>
          </div>
        </div>
        {board.assignee && (
          <UserAvatar name={board.assignee.name} image={board.assignee.image} className="h-6 w-6 text-[10px]" />
        )}
      </div>
      <div className="mt-3 flex gap-3 text-xs tabular-nums text-muted-foreground">
        <span>{board.counts.approved} approved</span>
        <span className="text-amber-500">{board.counts.changesRequested} changes</span>
        <span>{board.counts.pending} pending</span>
      </div>
    </Card>
  );
}
```

- [ ] **Step 4: CreateBoardModal**

Create `src/components/project/project-approvals/CreateBoardModal.tsx`. Uses the shadcn Dialog + the `createApprovalBoard` action. Type toggle, conditional Drive-folder input, assignee select:

```tsx
"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createApprovalBoard } from "@/actions/approvals";
import type { ProjectMember } from "./types";

export function CreateBoardModal({
  projectId, projectMembers, open, onOpenChange, onCreated,
}: {
  projectId: string;
  projectMembers: ProjectMember[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<"DRIVE" | "WEBSITE">("DRIVE");
  const [driveFolderId, setDriveFolderId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true); setError(null);
    const res = await createApprovalBoard(projectId, {
      name, type,
      driveFolderId: type === "DRIVE" ? driveFolderId.trim() : undefined,
      assigneeId: assigneeId || undefined,
    });
    setSaving(false);
    if (res.error) { setError(res.error); return; }
    setName(""); setDriveFolderId(""); setAssigneeId("");
    onCreated();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>New approval board</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Homepage mockups" />
          </div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <div className="flex gap-2">
              <Button type="button" variant={type === "DRIVE" ? "default" : "outline"} size="sm" onClick={() => setType("DRIVE")}>Drive folder</Button>
              <Button type="button" variant={type === "WEBSITE" ? "default" : "outline"} size="sm" onClick={() => setType("WEBSITE")}>Website</Button>
            </div>
          </div>
          {type === "DRIVE" && (
            <div className="space-y-1.5">
              <Label>Drive folder ID or URL</Label>
              <Input value={driveFolderId} onChange={(e) => setDriveFolderId(e.target.value)} placeholder="Folder ID or share link" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Assignee (optional)</Label>
            <select
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {projectMembers.map((m) => (
                <option key={m.id} value={m.id}>{m.name ?? m.email}</option>
              ))}
            </select>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !name.trim() || (type === "DRIVE" && !driveFolderId.trim())}>
            {saving ? "Creating…" : "Create board"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
```

> The Drive folder input accepts a raw ID or a share URL. If a URL is pasted, the action stores it as-is; `listFilesInFolder` needs a bare folder ID. Add a small extractor in `createApprovalBoard` (parse `/folders/<id>` out of a URL) OR document that users paste the ID. For v1, add the extractor: before persisting, `const id = driveFolderId.match(/folders\/([\w-]+)/)?.[1] ?? driveFolderId;`. Add this to Task 7 Step 4's create action.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/project/project-approvals
git commit -m "feat(approvals): board list + create-board modal"
```

---

### Task 11: Board detail + item cards + decision controls

**Files:**
- Create: `src/components/project/project-approvals/BoardDetail.tsx`
- Create: `src/components/project/project-approvals/ItemCard.tsx`

- [ ] **Step 1: BoardDetail**

Create `src/components/project/project-approvals/BoardDetail.tsx` — loads `getApprovalBoard`, renders the item grid, the team's "Submit for review" + (website) add-link controls, and a back button:

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Send, Plus, AlertTriangle } from "lucide-react";
import { getApprovalBoard, addLinkItem, submitForReview, type BoardDetail as BoardDetailData } from "@/actions/approvals";
import { ItemCard } from "./ItemCard";

export function BoardDetail({ boardId, canManage, onBack }: { boardId: string; canManage: boolean; onBack: () => void }) {
  const [data, setData] = useState<BoardDetailData | null>(null);
  const [newUrl, setNewUrl] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    getApprovalBoard(boardId).then(setData).catch(() => setData(null));
  }, [boardId]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;

  const isTeam = data.access === "team";

  async function addLink() {
    setErr(null);
    const res = await addLinkItem(boardId, { url: newUrl.trim(), label: newLabel.trim() });
    if (res.error) { setErr(res.error); return; }
    setNewUrl(""); setNewLabel(""); load();
  }

  return (
    <div className="p-3 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <button onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to boards
        </button>
        {isTeam && (
          <Button size="sm" className="gap-1.5" onClick={() => submitForReview(boardId).then(load)}>
            <Send className="h-4 w-4" /> Submit for review
          </Button>
        )}
      </div>

      <h2 className="text-lg font-semibold tracking-tight">{data.name}</h2>

      {data.driveError && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
          <AlertTriangle className="h-4 w-4" /> Couldn’t load the Drive folder. Existing decisions are still shown.
        </div>
      )}

      {isTeam && data.type === "WEBSITE" && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
          <div className="flex-1 min-w-[160px]">
            <Input placeholder="Label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
          </div>
          <div className="flex-[2] min-w-[220px]">
            <Input placeholder="https://…" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} />
          </div>
          <Button size="sm" className="gap-1.5" onClick={addLink} disabled={!newUrl.trim() || !newLabel.trim()}>
            <Plus className="h-4 w-4" /> Add link
          </Button>
          {err && <p className="w-full text-sm text-destructive">{err}</p>}
        </div>
      )}

      {data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No items yet.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.items.map((item) => (
            <ItemCard
              key={item.itemId ?? item.driveFileId}
              boardId={boardId}
              boardType={data.type}
              item={item}
              canDecide={data.access === "client"}
              canManage={isTeam}
              onChanged={load}
            />
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: ItemCard**

Create `src/components/project/project-approvals/ItemCard.tsx` — thumbnail/link, status pill, and decision controls. Uses `decideApprovalItem`, `resubmitItem`, `removeLinkItem`:

```tsx
"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Check, X, ExternalLink, RotateCcw, Trash2, FileText } from "lucide-react";
import { decideApprovalItem, resubmitItem, removeLinkItem } from "@/actions/approvals";
import type { MergedDriveItem } from "@/lib/approvals/merge";

const STATUS_STYLE: Record<string, string> = {
  PENDING: "bg-muted text-muted-foreground",
  APPROVED: "bg-green-500/15 text-green-600 dark:text-green-400",
  CHANGES_REQUESTED: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
};
const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending", APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested",
};

export function ItemCard({
  boardId, boardType, item, canDecide, canManage, onChanged,
}: {
  boardId: string;
  boardType: "DRIVE" | "WEBSITE";
  item: MergedDriveItem;
  canDecide: boolean;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function decide(decision: "APPROVED" | "CHANGES_REQUESTED") {
    setBusy(true); setErr(null);
    const res = await decideApprovalItem({
      itemId: item.itemId ?? undefined,
      boardId: item.itemId ? undefined : boardId,
      driveFileId: item.itemId ? undefined : item.driveFileId,
      label: item.label,
      decision,
      reason: decision === "CHANGES_REQUESTED" ? reason.trim() : undefined,
    });
    setBusy(false);
    if (res.error) { setErr(res.error); return; }
    setReasonOpen(false); setReason(""); onChanged();
  }

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex h-32 items-center justify-center bg-muted/40">
        {boardType === "DRIVE" && item.thumbnailLink ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.thumbnailLink} alt={item.label} className="h-full w-full object-cover" />
        ) : (
          <FileText className="h-8 w-8 text-muted-foreground" />
        )}
      </div>
      <div className="space-y-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-medium">{item.label}</p>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[item.status]}`}>
            {STATUS_LABEL[item.status]}
          </span>
        </div>

        <a href={item.webViewLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
          <ExternalLink className="h-3 w-3" /> {boardType === "DRIVE" ? "View in Drive" : "Open site"}
        </a>

        {item.status === "CHANGES_REQUESTED" && item.reason && (
          <p className="rounded-md bg-amber-500/10 px-2 py-1 text-xs text-amber-700 dark:text-amber-300">{item.reason}</p>
        )}
        {item.decidedByName && item.status !== "PENDING" && (
          <p className="text-[11px] text-muted-foreground">by {item.decidedByName}</p>
        )}

        {canDecide && item.status === "PENDING" && !reasonOpen && (
          <div className="flex gap-2 pt-1">
            <Button size="sm" className="h-7 flex-1 gap-1" disabled={busy} onClick={() => decide("APPROVED")}>
              <Check className="h-3.5 w-3.5" /> Approve
            </Button>
            <Button size="sm" variant="outline" className="h-7 flex-1 gap-1" onClick={() => setReasonOpen(true)}>
              <X className="h-3.5 w-3.5" /> Changes
            </Button>
          </div>
        )}
        {canDecide && reasonOpen && (
          <div className="space-y-2 pt-1">
            <Textarea rows={2} placeholder="What needs to change?" value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="flex gap-2">
              <Button size="sm" className="h-7 flex-1" disabled={busy || !reason.trim()} onClick={() => decide("CHANGES_REQUESTED")}>Send</Button>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => { setReasonOpen(false); setReason(""); }}>Cancel</Button>
            </div>
          </div>
        )}

        {canManage && item.status === "CHANGES_REQUESTED" && (
          <Button size="sm" variant="outline" className="mt-1 h-7 w-full gap-1" onClick={() => item.itemId && resubmitItem(item.itemId).then(onChanged)}>
            <RotateCcw className="h-3.5 w-3.5" /> Re-submit
          </Button>
        )}
        {canManage && boardType === "WEBSITE" && item.itemId && (
          <Button size="sm" variant="ghost" className="mt-1 h-7 w-full gap-1 text-destructive" onClick={() => removeLinkItem(item.itemId!).then(onChanged)}>
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </Button>
        )}

        {err && <p className="text-xs text-destructive">{err}</p>}
      </div>
    </Card>
  );
}
```

- [ ] **Step 3: Typecheck + lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: PASS (lint may warn on the `<img>` — the eslint-disable comment is included).

- [ ] **Step 4: Commit**

```bash
git add src/components/project/project-approvals/BoardDetail.tsx src/components/project/project-approvals/ItemCard.tsx
git commit -m "feat(approvals): board detail + item cards + decision controls"
```

---

### Task 12: Manual verification (both themes + both roles)

**Files:** none (verification only)

- [ ] **Step 1: Run the dev server**

The user runs `npm run dev` themselves (per their workflow). Ask them to start it, or confirm it's running on localhost:3000.

- [ ] **Step 2: Team flow**

As an ADMIN/MANAGER/MEMBER on a project:
- Open a project → **Approvals** tab → "New board".
- Create a **Website** board, add 2 links → "Submit for review".
- Create a **Drive** board pointing at a real project Drive folder → confirm files list with thumbnails (or file-icon fallback) and all show **Pending**.

- [ ] **Step 3: Client flow**

As a linked CLIENT user (use a second account / incognito):
- Open the same project → **Approvals** tab → open each board.
- Approve one item; Request changes on another (confirm the reason box is required).
- Confirm decided items show status + reason + decider name, and decision controls disappear.

- [ ] **Step 4: Notifications**

- Confirm the CLIENT received an in-app notification + email when items were submitted.
- Confirm the board **creator + assignee** received an email on the **changes-requested** item, and **only an in-app** notification on the **approved** item (no email).
- Confirm no other team members got the decision emails.

- [ ] **Step 5: Themes**

Toggle light and dark mode on both the board list and board detail. Verify cards, status pills, and the Drive-error banner read correctly in both (per the design bar — no invisible whites).

- [ ] **Step 6: Final typecheck + lint + tests**

Run: `npx tsc --noEmit && npm run lint && npx jest src/actions/__tests__/approvals-*.test.ts`
Expected: all PASS (13 unit tests across access/merge/notify).

- [ ] **Step 7: Report results to the user**

Summarize what was verified with evidence (screenshots if available). Do not claim done until Steps 2-6 pass.

---

## Self-Review notes

- **Spec coverage:** Drive boards (Tasks 2,4,7,11) ✓; Website boards (Tasks 7,8,10,11) ✓; live Drive read + persisted decisions (Task 4 merge + Task 7 getApprovalBoard) ✓; required-reason disapproval (Task 8 decide + Task 11 reason box) ✓; re-submit (Task 8) ✓; team-manages/client-decides permissions (Task 3 guard + per-action `access.kind` checks) ✓; board assignee (Task 1 schema, Task 10 picker) ✓; notification routing — client on submit, team email only on disapprove, recipients = creator+assignee (Tasks 5,6,8) ✓; no audit table ✓ (out of scope).
- **Type consistency:** `MergedDriveItem` is produced by `mergeDriveItems` (Task 4) and consumed by `getApprovalBoard`, `BoardDetail`, `ItemCard` with the same field names. `BoardSummary`/`BoardDetail` action return types are imported into the components. `decideApprovalItem` input shape matches the `ItemCard` call site.
- **Known follow-ups (not v1):** decision history/audit, iframe preview, per-project default boards, pruning orphaned Drive decision rows, board edit (name/assignee) after create (only create + archive in v1 — add `updateApprovalBoard` later if needed).
