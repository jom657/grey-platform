"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Plus, CheckCircle2, ShieldCheck } from "lucide-react";
import { listApprovalBoards, deleteApprovalBoard, type BoardSummary } from "@/actions/approvals";
import { BoardCard } from "./BoardCard";
import { BoardDetail } from "./BoardDetail";
import { CreateBoardModal } from "./CreateBoardModal";
import { EditBoardModal } from "./EditBoardModal";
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
  // Deep-link support: a notification can point at ?board=<id>&item=<ref>.
  // Read once on mount to auto-open that board and highlight the item.
  const searchParams = useSearchParams();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [openBoardId, setOpenBoardId] = useState<string | null>(() => searchParams.get("board"));
  const highlightItemRef = searchParams.get("item");
  const [createOpen, setCreateOpen] = useState(false);
  const [editBoard, setEditBoard] = useState<BoardSummary | null>(null);
  const [deleteBoard, setDeleteBoard] = useState<BoardSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(() => {
    listApprovalBoards(projectId).then(setBoards).catch(() => setBoards([]));
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  async function confirmDelete() {
    if (!deleteBoard) return;
    setDeleting(true);
    await deleteApprovalBoard(deleteBoard.id);
    setDeleting(false);
    setDeleteBoard(null);
    load();
  }

  if (openBoardId) {
    return (
      <BoardDetail
        boardId={openBoardId}
        canManage={canManage}
        projectMembers={projectMembers}
        highlightItemRef={highlightItemRef}
        onBack={() => { setOpenBoardId(null); load(); }}
      />
    );
  }

  return (
    <div className="p-3 md:p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/20">
            <ShieldCheck className="h-5 w-5 text-primary" />
          </span>
          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-primary/80">
              <CheckCircle2 className="h-3 w-3" /> Client sign-off
            </p>
            <h2 className="text-lg font-bold tracking-tight">Approvals</h2>
            <p className="text-sm text-muted-foreground">Link work for the client to review and sign off on.</p>
          </div>
        </div>
        {canManage && (
          <Button size="sm" className="gap-1.5 shadow-sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> New board
          </Button>
        )}
      </div>

      {boards === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : boards.length === 0 ? (
        <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-2xl border border-dashed border-border/70 py-20 text-center">
          <div className="pointer-events-none absolute -top-16 left-1/2 h-40 w-40 -translate-x-1/2 rounded-full bg-primary/10 blur-3xl" />
          <div className="relative mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/12 ring-1 ring-inset ring-primary/20">
            <CheckCircle2 className="h-6 w-6 text-primary" />
          </div>
          <p className="relative text-base font-semibold">No approval boards yet</p>
          <p className="relative mt-1 max-w-sm text-sm text-muted-foreground">
            {canManage
              ? "Create a board to share a Drive folder or website links with the client for review and sign-off."
              : "Nothing to review right now — your team hasn’t shared any work yet."}
          </p>
          {canManage && (
            <Button size="sm" className="relative mt-5 gap-1.5 shadow-sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New board
            </Button>
          )}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {boards.map((b, i) => (
            <BoardCard
              key={b.id}
              board={b}
              index={i}
              canManage={canManage}
              onOpen={() => setOpenBoardId(b.id)}
              onEdit={() => setEditBoard(b)}
              onDelete={() => setDeleteBoard(b)}
            />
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

      {canManage && editBoard && (
        <EditBoardModal
          boardId={editBoard.id}
          type={editBoard.type}
          members={projectMembers}
          initialName={editBoard.name}
          initialDriveFolderId={editBoard.driveFolderId}
          initialAssigneeIds={editBoard.assignees.map((a) => a.id)}
          open
          onOpenChange={(v) => { if (!v) setEditBoard(null); }}
          onSaved={() => { setEditBoard(null); load(); }}
        />
      )}

      <AlertDialog open={deleteBoard !== null} onOpenChange={(v) => { if (!v) setDeleteBoard(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this board?</AlertDialogTitle>
            <AlertDialogDescription>
              “{deleteBoard?.name}” and all its approval decisions will be permanently removed. Files in Google Drive are not affected. This can’t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); confirmDelete(); }}
              disabled={deleting}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {deleting ? "Deleting…" : "Delete board"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
