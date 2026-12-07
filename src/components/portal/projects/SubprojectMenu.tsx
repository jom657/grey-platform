"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { RenameField } from "@/components/board/column-edit-menu";
import { deleteSubprojectPrompt, subprojectMenuItems, systemReason, type ProjectTab } from "./portal-project-model";

const ITEM =
  "flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent";

export type SubprojectMenuPanelProps = {
  sub: ProjectTab;
  index: number;
  count: number;
  onRename: (name: string) => void;
  onToggleReport: (on: boolean) => void;
  /** Left out on the board: no Move up / down there. */
  onMove?: (dir: "left" | "right") => void;
  onDelete: () => void;
};

/** The sub-project menu's contents. A built-in sub-project has no Delete; a muted line says why. */
export function SubprojectMenuPanel({ sub, index, count, onRename, onToggleReport, onMove, onDelete }: SubprojectMenuPanelProps) {
  const [renaming, setRenaming] = useState(false);
  if (renaming) return <RenameField value={sub.name} label="Sub-project name" onSave={onRename} onCancel={() => setRenaming(false)} />;
  const reason = systemReason(sub.system);
  return (
    <div className="flex flex-col">
      {subprojectMenuItems(sub.system, index, count, !!onMove).map((item) => {
        switch (item.key) {
          case "rename":
            return (
              <button key={item.key} type="button" className={ITEM} onClick={() => setRenaming(true)}>
                <Pencil className="h-4 w-4 text-muted-foreground" />
                {item.label}
              </button>
            );
          case "report":
            return (
              <label key={item.key} className="flex min-h-[44px] items-center justify-between gap-3 rounded-lg px-2.5 text-sm text-foreground">
                {item.label}
                <Switch checked={sub.showOnReport} onCheckedChange={onToggleReport} aria-label={item.label} />
              </label>
            );
          case "left":
          case "right":
            return (
              <button key={item.key} type="button" className={ITEM} disabled={item.disabled} onClick={() => onMove?.(item.key as "left" | "right")}>
                {item.key === "left" ? <ArrowUp className="h-4 w-4 text-muted-foreground" /> : <ArrowDown className="h-4 w-4 text-muted-foreground" />}
                {item.label}
              </button>
            );
          case "delete":
            return (
              <div key={item.key}>
                <div className="my-1 h-px bg-border/60" />
                <button type="button" className={`${ITEM} text-destructive`} onClick={onDelete}>
                  <Trash2 className="h-4 w-4" />
                  {item.label}
                </button>
              </div>
            );
        }
      })}
      {reason && (
        <>
          <div className="my-1 h-px bg-border/60" />
          <p className="px-2.5 py-1.5 text-xs text-muted-foreground">{reason}</p>
        </>
      )}
    </div>
  );
}

/** A sub-project's options button (overview row or board header), with a confirm before delete. */
export function SubprojectMenu({
  sub,
  index,
  count,
  taskCount,
  onRename,
  onToggleReport,
  onMove,
  onDelete,
  align = "start",
}: Omit<SubprojectMenuPanelProps, "onRename" | "onToggleReport" | "onMove" | "onDelete"> & {
  /** Tasks in this sub-project when its board is loaded; undefined leaves the count out of the confirm. */
  taskCount?: number;
  onRename: (name: string) => Promise<boolean>;
  onToggleReport: (on: boolean) => Promise<boolean>;
  onMove?: (dir: "left" | "right") => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Options for ${sub.name}`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent align={align} className="w-64 p-1.5">
          <SubprojectMenuPanel
            sub={sub}
            index={index}
            count={count}
            onRename={async (name) => {
              if (await onRename(name)) setOpen(false);
            }}
            onToggleReport={(on) => void onToggleReport(on)}
            onMove={onMove ? (dir) => void onMove(dir) : undefined}
            onDelete={() => {
              setOpen(false);
              setConfirm(true);
            }}
          />
        </PopoverContent>
      </Popover>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete sub-project?</AlertDialogTitle>
            <AlertDialogDescription>{deleteSubprojectPrompt(sub.name, taskCount)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-[44px] bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void onDelete()}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
