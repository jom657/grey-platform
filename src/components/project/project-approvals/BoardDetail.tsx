"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ArrowLeft, Send, Plus, AlertTriangle, Pencil, Trash2, LayoutGrid, List, FolderOpen, Globe } from "lucide-react";
import { cn } from "@/lib/utils";
import { UserAvatar } from "@/components/shared/user-avatar";
import { getApprovalBoard, addLinkItem, submitForReview, deleteApprovalBoard, type BoardDetail as BoardDetailData } from "@/actions/approvals";
import { ItemCard } from "./ItemCard";
import { EditBoardModal } from "./EditBoardModal";
import { SegmentedProgress, CountLegend } from "./approval-ui";
import type { ProjectMember } from "./types";

export function BoardDetail({
  boardId, canManage, projectMembers, highlightItemRef, onBack,
}: {
  boardId: string;
  canManage: boolean;
  projectMembers: ProjectMember[];
  highlightItemRef?: string | null;
  onBack: () => void;
}) {
  const [data, setData] = useState<BoardDetailData | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [view, setView] = useState<"card" | "list">("card");
  const [filter, setFilter] = useState<"all" | "PENDING" | "APPROVED" | "CHANGES_REQUESTED">("all");

  const load = useCallback(() => {
    getApprovalBoard(boardId)
      .then((d) => { if (d) setData(d); else setNotFound(true); })
      .catch(() => setNotFound(true));
  }, [boardId]);
  useEffect(() => { load(); }, [load]);

  // canManage is the project-level flag; the server returns the authoritative
  // per-board access. Team controls show only when both agree.
  void canManage;

  if (notFound) return <div className="p-6 text-sm text-muted-foreground">This board is no longer available.</div>;
  if (!data) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;

  const isTeam = data.access === "team";
  const isDrive = data.type === "DRIVE";
  const TypeIcon = isDrive ? FolderOpen : Globe;
  const chipClass = isDrive ? "bg-primary/12 ring-primary/25" : "bg-violet-500/12 ring-violet-500/25";
  const iconClass = isDrive ? "text-primary" : "text-violet-500";
  const counts = {
    approved: data.items.filter((i) => i.status === "APPROVED").length,
    changes: data.items.filter((i) => i.status === "CHANGES_REQUESTED").length,
    pending: data.items.filter((i) => i.status === "PENDING").length,
  };
  const filters = [
    { key: "all" as const, label: "All", count: data.items.length },
    { key: "PENDING" as const, label: "Pending", count: counts.pending },
    { key: "APPROVED" as const, label: "Approved", count: counts.approved },
    { key: "CHANGES_REQUESTED" as const, label: "Changes", count: counts.changes },
  ];
  const visibleItems = filter === "all" ? data.items : data.items.filter((i) => i.status === filter);

  async function addLink() {
    setErr(null);
    const res = await addLinkItem(boardId, { url: newUrl.trim(), label: newLabel.trim() });
    if (res.error) { setErr(res.error); return; }
    setNewUrl(""); setNewLabel(""); load();
  }

  async function doDelete() {
    setDeleting(true);
    const res = await deleteApprovalBoard(boardId);
    setDeleting(false);
    setConfirmDelete(false);
    if (res.error) { setErr(res.error); return; }
    onBack(); // back to the board list
  }

  return (
    <div className="p-3 md:p-6 space-y-4">
      <button onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Back to boards
      </button>

      {/* Header panel */}
      <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card/60 p-4 shadow-xs backdrop-blur-sm md:p-5">
        <div className="pointer-events-none absolute -top-16 -right-10 h-40 w-40 rounded-full bg-primary/10 blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${chipClass}`}>
              <TypeIcon className={`h-5 w-5 ${iconClass}`} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-lg font-bold tracking-tight">{data.name}</h2>
                <span className="shrink-0 rounded-full bg-muted/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground ring-1 ring-inset ring-border/70">
                  {isDrive ? "Drive folder" : "Website"}
                </span>
              </div>
              {data.assignees.length > 0 && (
                <div className="mt-1.5 flex items-center gap-1.5">
                  <div className="flex -space-x-2">
                    {data.assignees.slice(0, 4).map((a) => (
                      <UserAvatar key={a.id} name={a.name} image={a.image} className="h-5 w-5 text-[9px] ring-2 ring-card" />
                    ))}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {data.assignees.length} assignee{data.assignees.length === 1 ? "" : "s"}
                  </span>
                </div>
              )}
            </div>
          </div>
          {isTeam && (
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditOpen(true)}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
              <Button size="sm" variant="outline" className="gap-1.5 text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
              <Button size="sm" className="gap-1.5 shadow-sm" onClick={() => submitForReview(boardId).then(load)}>
                <Send className="h-4 w-4" /> Submit for review
              </Button>
            </div>
          )}
        </div>

        {/* Summary progress */}
        <div className="relative mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-5">
          <SegmentedProgress approved={counts.approved} changes={counts.changes} pending={counts.pending} className="sm:max-w-xs" />
          <CountLegend approved={counts.approved} changes={counts.changes} pending={counts.pending} />
        </div>
      </div>

      {data.driveError && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {data.driveErrorMessage ?? "Couldn’t load the Drive folder."} Existing decisions are still shown.
        </div>
      )}

      {isTeam && data.type === "WEBSITE" && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border/60 bg-card/40 p-3">
          <div className="min-w-[160px] flex-1">
            <Input placeholder="Label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
          </div>
          <div className="min-w-[220px] flex-[2]">
            <Input placeholder="https://…" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} />
          </div>
          <Button size="sm" className="gap-1.5" onClick={addLink} disabled={!newUrl.trim() || !newLabel.trim()}>
            <Plus className="h-4 w-4" /> Add link
          </Button>
          {err && <p className="w-full text-sm text-destructive">{err}</p>}
        </div>
      )}

      {data.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/70 py-12 text-center text-sm text-muted-foreground">
          {isTeam
            ? isDrive ? "No files in the linked Drive folder yet." : "No links added yet — add one above."
            : "Nothing to review yet."}
        </div>
      ) : (
        <>
          {/* Items control row: status filters + view toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded-xl border border-border/60 bg-card/40 p-1">
              {filters.map((f) => {
                const active = filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setFilter(f.key)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                      active ? "bg-primary/15 text-primary ring-1 ring-inset ring-primary/25" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {f.label}
                    <span className={cn(
                      "rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
                      active ? "bg-primary/15 text-primary" : "bg-muted/70 text-muted-foreground",
                    )}>
                      {f.count}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {data.items.length} item{data.items.length === 1 ? "" : "s"}
              </p>
              <div className="inline-flex items-center rounded-lg border border-border/60 bg-card/40 p-0.5">
                <button
                  type="button"
                  onClick={() => setView("card")}
                  aria-label="Card view"
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-md transition-colors",
                    view === "card" ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <LayoutGrid className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setView("list")}
                  aria-label="List view"
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-md transition-colors",
                    view === "list" ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <List className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {visibleItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border/70 py-10 text-center text-sm text-muted-foreground">
              No {filters.find((f) => f.key === filter)?.label.toLowerCase()} items.
            </div>
          ) : (
            <div className={cn(view === "list" ? "space-y-2.5" : "grid gap-3 sm:grid-cols-2 lg:grid-cols-3")}>
              {visibleItems.map((item, i) => (
                <ItemCard
                  key={item.itemId ?? item.driveFileId}
                  boardId={boardId}
                  boardType={data.type}
                  item={item}
                  index={i}
                  canDecide={data.access === "client"}
                  canManage={isTeam}
                  onChanged={load}
                  layout={view}
                  highlighted={
                    !!highlightItemRef &&
                    (item.itemId === highlightItemRef || item.driveFileId === highlightItemRef)
                  }
                />
              ))}
            </div>
          )}
        </>
      )}

      {isTeam && editOpen && (
        <EditBoardModal
          boardId={boardId}
          type={data.type}
          members={projectMembers}
          initialName={data.name}
          initialDriveFolderId={data.driveFolderId}
          initialAssigneeIds={data.assignees.map((a) => a.id)}
          open={editOpen}
          onOpenChange={setEditOpen}
          onSaved={() => { setEditOpen(false); load(); }}
        />
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this board?</AlertDialogTitle>
            <AlertDialogDescription>
              “{data.name}” and all its approval decisions will be permanently removed. Files in Google Drive are not affected. This can’t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); doDelete(); }}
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
