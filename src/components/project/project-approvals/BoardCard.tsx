"use client";

import { UserAvatar } from "@/components/shared/user-avatar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FolderOpen, Globe, MoreVertical, Pencil, Trash2, ArrowUpRight } from "lucide-react";
import { SegmentedProgress, CountLegend } from "./approval-ui";
import type { BoardSummary } from "@/actions/approvals";

export function BoardCard({
  board, canManage, index = 0, onOpen, onEdit, onDelete,
}: {
  board: BoardSummary;
  canManage: boolean;
  index?: number;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const isDrive = board.type === "DRIVE";
  const Icon = isDrive ? FolderOpen : Globe;
  // Literal class strings (Tailwind can't compile interpolated class names).
  const chipClass = isDrive
    ? "bg-primary/12 ring-primary/25"
    : "bg-violet-500/12 ring-violet-500/25";
  const iconClass = isDrive ? "text-primary" : "text-violet-500";

  return (
    <div
      onClick={onOpen}
      className="group relative cursor-pointer overflow-hidden rounded-2xl border border-border/60 bg-card/60 p-4 shadow-xs backdrop-blur-sm transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg hover:shadow-primary/5 animate-in fade-in-50 slide-in-from-bottom-2"
      style={{ animationDelay: `${Math.min(index, 8) * 45}ms`, animationFillMode: "backwards" }}
    >
      {/* Corner glow — teal for Drive, violet for Website */}
      <div
        className={`pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-0 transition-opacity duration-300 group-hover:opacity-60 ${isDrive ? "bg-primary/20" : "bg-violet-500/20"}`}
      />

      <div className="relative flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${chipClass}`}>
            <Icon className={`h-[18px] w-[18px] ${iconClass}`} />
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold leading-tight">{board.name}</p>
            <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {isDrive ? "Drive folder" : "Website"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {board.assignees.length > 0 && (
            <div className="flex -space-x-2">
              {board.assignees.slice(0, 3).map((a) => (
                <UserAvatar key={a.id} name={a.name} image={a.image} className="h-6 w-6 text-[10px] ring-2 ring-card" />
              ))}
              {board.assignees.length > 3 && (
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-card">
                  +{board.assignees.length - 3}
                </div>
              )}
            </div>
          )}
          {canManage && (
            <DropdownMenu>
              <DropdownMenuTrigger
                onClick={(e) => e.stopPropagation()}
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground opacity-60 transition-all hover:bg-muted hover:text-foreground hover:opacity-100 focus:outline-none focus:opacity-100"
                aria-label="Board actions"
              >
                <MoreVertical className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onEdit(); }}>
                  <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={(e) => { e.stopPropagation(); onDelete(); }}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="relative mt-4 space-y-2">
        <SegmentedProgress
          approved={board.counts.approved}
          changes={board.counts.changesRequested}
          pending={board.counts.pending}
        />
        <CountLegend
          approved={board.counts.approved}
          changes={board.counts.changesRequested}
          pending={board.counts.pending}
        />
      </div>

      {/* Open affordance on hover */}
      <ArrowUpRight className="pointer-events-none absolute bottom-4 right-4 h-4 w-4 -translate-x-1 text-primary opacity-0 transition-all duration-300 group-hover:translate-x-0 group-hover:opacity-70" />
    </div>
  );
}
