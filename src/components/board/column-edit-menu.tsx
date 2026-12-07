"use client";

// The simple column menu and add-column control used when a board passes `actions.columnEdit`
// (the agency portal). The team board keeps its own column menu (`actions.columns`).
import { useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, MoreVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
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
import { COLUMN_SWATCHES, editedText, moveId, sameColor } from "./board-model";
import type { BoardActions } from "./board-actions";

const ITEM =
  "flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent";

/** Inline rename: Save sends the name only when the user typed a different one. */
export function RenameField({ value, onSave, onCancel, label }: { value: string; onSave: (name: string) => void; onCancel: () => void; label: string }) {
  const [text, setText] = useState(value);
  const [edited, setEdited] = useState(false);
  const submit = () => {
    const next = editedText({ value: text.trim(), saved: value, edited });
    if (next === null) return onCancel();
    onSave(next);
  };
  return (
    <form
      className="space-y-2 p-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input
        autoFocus
        aria-label={label}
        className="min-h-[44px]"
        value={text}
        maxLength={80}
        onChange={(e) => {
          setText(e.target.value);
          setEdited(true);
        }}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" className="min-h-[44px] flex-1">
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" className="min-h-[44px]" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export type ColumnMenuPanelProps = {
  name: string;
  /** The column's `#rrggbb` colour. */
  color: string;
  isDone: boolean;
  taskCount: number;
  index: number;
  count: number;
  onRename: (name: string) => void;
  onRecolor: (color: string) => void;
  onToggleDone: () => void;
  onMove: (dir: "left" | "right") => void;
  onDelete: () => void;
};

/** Preset colour swatches; the current one is marked (aria-pressed and a ring). */
export function ColorSwatches({ current, onPick }: { current: string; onPick: (color: string) => void }) {
  return (
    <div role="group" aria-label="Colour" className="grid grid-cols-4 gap-0.5">
      {COLUMN_SWATCHES.map((s) => {
        const on = sameColor(current, s.value);
        return (
          <button
            key={s.value}
            type="button"
            aria-label={s.name}
            aria-pressed={on}
            title={s.name}
            onClick={() => !on && onPick(s.value)}
            className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-muted"
          >
            <span
              className={`h-6 w-6 rounded-full ${on ? "ring-2 ring-foreground ring-offset-2 ring-offset-popover" : ""}`}
              style={{ backgroundColor: s.value }}
            />
          </button>
        );
      })}
    </div>
  );
}

/** The column menu's contents: Rename, Colour, Mark as Done / not done, Move left/right, Delete (only when empty). */
export function ColumnMenuPanel({ name, color, isDone, taskCount, index, count, onRename, onRecolor, onToggleDone, onMove, onDelete }: ColumnMenuPanelProps) {
  const [renaming, setRenaming] = useState(false);
  if (renaming) return <RenameField value={name} label="Column name" onSave={onRename} onCancel={() => setRenaming(false)} />;
  const hasTasks = taskCount > 0;
  return (
    <div className="flex flex-col">
      <button type="button" className={ITEM} onClick={() => setRenaming(true)}>
        <Pencil className="h-4 w-4 text-muted-foreground" />
        Rename
      </button>
      <div className="px-1 py-1">
        <p className="px-1.5 pb-0.5 text-xs font-medium text-muted-foreground">Colour</p>
        <ColorSwatches current={color} onPick={onRecolor} />
      </div>
      <button type="button" className={ITEM} onClick={onToggleDone}>
        <CheckCircle2 className={`h-4 w-4 ${isDone ? "text-primary" : "text-muted-foreground"}`} />
        {isDone ? "Mark as not done" : "Mark as Done"}
      </button>
      <button type="button" className={ITEM} disabled={index <= 0} onClick={() => onMove("left")}>
        <ArrowLeft className="h-4 w-4 text-muted-foreground" />
        Move left
      </button>
      <button type="button" className={ITEM} disabled={index >= count - 1} onClick={() => onMove("right")}>
        <ArrowRight className="h-4 w-4 text-muted-foreground" />
        Move right
      </button>
      <div className="my-1 h-px bg-border/60" />
      <button type="button" className={`${ITEM} text-destructive`} disabled={hasTasks} onClick={onDelete}>
        <Trash2 className="h-4 w-4" />
        Delete
      </button>
      {hasTasks && <p className="px-2.5 pb-1 text-xs text-muted-foreground">Move or delete its tasks first</p>}
    </div>
  );
}

/** The column header menu for `actions.columnEdit`, with a confirm before delete. */
export function ColumnEditMenu({
  column,
  order,
  edit,
}: {
  column: { id: string; name: string; color: string; isDone: boolean; taskCount: number };
  /** Column ids in board order. */
  order: string[];
  edit: NonNullable<BoardActions["columnEdit"]>;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const index = order.indexOf(column.id);
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Options for column ${column.name}`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-60 p-1.5">
          <ColumnMenuPanel
            name={column.name}
            color={column.color}
            isDone={column.isDone}
            taskCount={column.taskCount}
            index={index}
            count={order.length}
            onRename={async (name) => {
              if (await edit.rename(column.id, name)) setOpen(false);
            }}
            onRecolor={async (color) => {
              if (await edit.recolor(column.id, color)) setOpen(false);
            }}
            onToggleDone={async () => {
              if (await edit.setDone(column.id, !column.isDone)) setOpen(false);
            }}
            onMove={async (dir) => {
              const next = moveId(order, column.id, dir);
              if (next) await edit.reorder(next);
            }}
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
            <AlertDialogTitle>Delete {column.name}?</AlertDialogTitle>
            <AlertDialogDescription>This removes the column. It can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-[44px] bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => void edit.remove(column.id)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** "Add column" for `actions.columnEdit`: a button that turns into a name field. */
export function AddColumnInline({ onCreate, className = "" }: { onCreate: (name: string) => Promise<boolean>; className?: string }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border px-4 text-sm font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-foreground ${className}`}
      >
        <Plus className="h-4 w-4" />
        Add column
      </button>
    );
  }
  return (
    <form
      className={`space-y-2 rounded-2xl border border-border/60 bg-card p-3 ${className}`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        const ok = await onCreate(name.trim());
        setBusy(false);
        if (ok) {
          setName("");
          setAdding(false);
        }
      }}
    >
      <Input
        autoFocus
        aria-label="Column name"
        placeholder="Column name"
        className="min-h-[44px]"
        value={name}
        maxLength={80}
        disabled={busy}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setAdding(false)}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" className="min-h-[44px] flex-1" disabled={busy || !name.trim()}>
          Add column
        </Button>
        <Button type="button" size="sm" variant="ghost" className="min-h-[44px]" onClick={() => setAdding(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
