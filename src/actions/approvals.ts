"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { ApprovalBoardType, Prisma } from "@prisma/client";
import { requireApprovalAccess } from "@/lib/approvals/access";
import { listDriveFolder, listFilesInFolder, type DriveFileInfo } from "@/lib/google-drive";
import { mergeDriveItems, type PersistedDecision, type MergedDriveItem } from "@/lib/approvals/merge";
import { logActivity, ActivityTypes } from "@/lib/activity";
import { resolveDecisionRecipients, notifyDecision, notifyReviewRequested } from "@/lib/approvals/notify";

// ── Read: board list ──────────────────────────────────────────────

export type AssigneeLite = { id: string; name: string | null; image: string | null };

export interface BoardSummary {
  id: string;
  name: string;
  type: ApprovalBoardType;
  driveFolderId: string | null;
  archived: boolean;
  assignees: AssigneeLite[];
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
      assignees: { select: { id: true, name: true, image: true } },
      items: { select: { status: true, kind: true, driveFileId: true } },
    },
  });

  // DRIVE boards: pending files have no decision row yet, so a plain row count
  // under-reports pending. List the folder live and count against the real
  // files (same merge the detail view uses). WEBSITE boards: rows are the
  // source of truth, so a row count is exact. Drive boards run in parallel.
  return Promise.all(
    boards.map(async (b) => {
      let counts = rollup(b.items);
      if (b.type === "DRIVE" && b.driveFolderId) {
        const files = await listFilesInFolder(b.driveFolderId);
        if (files !== null) {
          const decided = new Map(
            b.items
              .filter((i) => i.kind === "DRIVE_FILE" && i.driveFileId)
              .map((i) => [i.driveFileId as string, i.status]),
          );
          let pending = 0, approved = 0, changesRequested = 0;
          for (const f of files) {
            const s = decided.get(f.id) ?? "PENDING";
            if (s === "APPROVED") approved++;
            else if (s === "CHANGES_REQUESTED") changesRequested++;
            else pending++;
          }
          counts = { pending, approved, changesRequested };
        }
        // files === null (Drive unavailable): keep the row-count fallback.
      }
      return {
        id: b.id,
        name: b.name,
        type: b.type,
        driveFolderId: b.driveFolderId,
        archived: b.archived,
        assignees: b.assignees,
        counts,
      };
    }),
  );
}

// ── Read: board detail (live Drive merge) ─────────────────────────

export interface BoardDetail {
  id: string;
  name: string;
  type: ApprovalBoardType;
  driveFolderId: string | null;
  driveError: boolean;
  /** Why the folder couldn't be read, when there's a plain answer (drive.file). */
  driveErrorMessage?: string | null;
  assignees: AssigneeLite[];
  items: MergedDriveItem[];
  access: "team" | "client";
}

export async function getApprovalBoard(boardId: string): Promise<BoardDetail | null> {
  const board = await prisma.approvalBoard.findUnique({
    where: { id: boardId },
    include: {
      assignees: { select: { id: true, name: true, image: true } },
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
      driveError: false, assignees: board.assignees, items, access: access.kind,
    };
  }

  // DRIVE board: list live + merge
  let driveError = false;
  let driveErrorMessage: string | null = null;
  let files: DriveFileInfo[] = [];
  if (board.driveFolderId) {
    const listing = await listDriveFolder(board.driveFolderId);
    if (listing.ok) files = listing.files;
    else {
      driveError = true;
      // drive.file: a folder the platform didn't create gets the plain message.
      if (listing.reason === "not_visible") driveErrorMessage = listing.error;
    }
  }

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
    driveError, driveErrorMessage, assignees: board.assignees, items: mergeDriveItems(files, decisions), access: access.kind,
  };
}

// ── Write: board create / archive (team only) ─────────────────────

const createBoardSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  type: z.nativeEnum(ApprovalBoardType),
  driveFolderId: z.string().trim().optional(),
  assigneeIds: z.array(z.string().trim()).optional(),
});

// Accept either a bare Drive folder id or a share URL; listFilesInFolder needs
// the bare id, so pull it out of a `/folders/<id>` URL when present.
function extractFolderId(input: string): string {
  return input.match(/folders\/([\w-]+)/)?.[1] ?? input.trim();
}

export async function createApprovalBoard(
  projectId: string,
  input: { name: string; type: "DRIVE" | "WEBSITE"; driveFolderId?: string; assigneeIds?: string[] },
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

  const assigneeIds = (parsed.data.assigneeIds ?? []).filter(Boolean);
  const board = await prisma.approvalBoard.create({
    data: {
      projectId,
      name: parsed.data.name,
      type: parsed.data.type,
      driveFolderId: parsed.data.type === "DRIVE" ? extractFolderId(parsed.data.driveFolderId!) : null,
      createdById: access.userId,
      ...(assigneeIds.length ? { assignees: { connect: assigneeIds.map((id) => ({ id })) } } : {}),
    },
  });

  logActivity({
    projectId, userId: access.userId, type: ActivityTypes.APPROVAL_BOARD_CREATED,
    metadata: { boardName: board.name, type: board.type },
  });
  revalidatePath(`/projects/${projectId}`);
  return { success: true, boardId: board.id };
}

const updateBoardSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120).optional(),
  driveFolderId: z.string().trim().optional(),
  assigneeIds: z.array(z.string().trim()).optional(),
});

export async function updateApprovalBoard(
  boardId: string,
  input: { name?: string; driveFolderId?: string; assigneeIds?: string[] },
): Promise<{ success?: boolean; error?: string }> {
  const g = await teamGuardForBoard(boardId);
  if ("error" in g) return { error: g.error };

  const parsed = updateBoardSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  const data: Prisma.ApprovalBoardUpdateInput = {};
  if (parsed.data.name !== undefined) data.name = parsed.data.name;
  // Folder is only meaningful for DRIVE boards; ignore on website boards.
  if (parsed.data.driveFolderId !== undefined && g.board.type === "DRIVE") {
    if (!parsed.data.driveFolderId.trim()) return { error: "A Drive folder is required for Drive boards" };
    data.driveFolderId = extractFolderId(parsed.data.driveFolderId);
  }
  if (parsed.data.assigneeIds !== undefined) {
    data.assignees = { set: parsed.data.assigneeIds.filter(Boolean).map((id) => ({ id })) };
  }

  await prisma.approvalBoard.update({ where: { id: boardId }, data });
  revalidatePath(`/projects/${g.board.projectId}`);
  return { success: true };
}

export async function deleteApprovalBoard(boardId: string): Promise<{ success?: boolean; error?: string }> {
  const board = await prisma.approvalBoard.findUnique({ where: { id: boardId }, select: { projectId: true } });
  if (!board) return { error: "Board not found" };
  let access;
  try { access = await requireApprovalAccess(board.projectId); } catch (e) {
    return { error: e instanceof Error ? e.message : "Forbidden" };
  }
  if (access.kind !== "team") return { error: "Forbidden" };

  // Items cascade-delete via the board relation's onDelete: Cascade.
  await prisma.approvalBoard.delete({ where: { id: boardId } });
  revalidatePath(`/projects/${board.projectId}`);
  return { success: true };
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

// ── Write: link items (website boards, team only) ─────────────────

const linkSchema = z.object({
  url: z.string().trim().url("Must be a valid URL").refine((u) => /^https?:\/\//.test(u), "Must be http(s)"),
  label: z.string().trim().min(1, "Label is required").max(200),
});

async function teamGuardForBoard(boardId: string) {
  const board = await prisma.approvalBoard.findUnique({
    where: { id: boardId },
    select: { id: true, projectId: true, type: true, name: true, createdById: true },
  });
  if (!board) return { error: "Board not found" };
  let access;
  try { access = await requireApprovalAccess(board.projectId); } catch (e) {
    return { error: e instanceof Error ? e.message : "Forbidden" };
  }
  if (access.kind !== "team") return { error: "Forbidden" };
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

// ── Write: submit / resubmit (team only) ──────────────────────────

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

  const pendingCount = await prisma.approvalItem.count({ where: { boardId, status: "PENDING" } });
  await notifyReviewRequested({ projectId: g.board.projectId, boardId, boardName: g.board.name, pendingCount });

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
    select: { status: true, board: { select: { id: true, projectId: true, name: true } } },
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
  await notifyReviewRequested({ projectId: item.board.projectId, boardId: item.board.id, boardName: item.board.name, pendingCount: 1 });
  revalidatePath(`/projects/${item.board.projectId}`);
  return { success: true };
}

// ── Write: client decision ────────────────────────────────────────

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
  let boardRow: { id: string; projectId: string; name: string; createdById: string; assignees: { id: string }[] };
  let existingItemId: string | null = null;
  if (input.itemId) {
    const item = await prisma.approvalItem.findUnique({
      where: { id: input.itemId },
      select: { id: true, board: { select: { id: true, projectId: true, name: true, createdById: true, assignees: { select: { id: true } } } } },
    });
    if (!item) return { error: "Item not found" };
    boardRow = item.board;
    existingItemId = item.id;
  } else if (input.boardId && input.driveFileId) {
    const board = await prisma.approvalBoard.findUnique({
      where: { id: input.boardId },
      select: { id: true, projectId: true, name: true, createdById: true, assignees: { select: { id: true } } },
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
    recipientIds: resolveDecisionRecipients({ createdById: boardRow.createdById, assigneeIds: boardRow.assignees.map((a) => a.id) }),
    projectId: boardRow.projectId,
    boardId: boardRow.id,
    itemRef: existingItemId ?? input.driveFileId ?? "",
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
