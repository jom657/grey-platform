"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";

/**
 * A table cell that shows the whole text (wrapped, up to 4 lines) and, when
 * editable, opens a roomy editor on click. Ctrl/⌘+Enter saves, Esc cancels.
 * `softLimit` only shows a counter warning; it never blocks saving.
 */
export function PhotoTextCell({
  label,
  value,
  editable,
  softLimit,
  onSave,
}: {
  label: string;
  value: string | null;
  editable: boolean;
  softLimit?: number;
  onSave: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const text = value?.trim() ?? "";

  const body = text ? (
    <span className="line-clamp-4 whitespace-pre-wrap break-words leading-relaxed">{text}</span>
  ) : (
    <span className="text-muted-foreground/70">{editable ? `Add ${label.toLowerCase()}` : "—"}</span>
  );

  if (!editable) {
    return (
      <div className="min-w-[220px]" title={text || undefined}>
        {body}
      </div>
    );
  }

  const over = softLimit != null && draft.length > softLimit;
  function save() {
    if (draft.trim() !== text) onSave(draft.trim());
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setDraft(value ?? "");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Edit ${label.toLowerCase()}`}
          className="group relative block w-full min-w-[220px] rounded-md px-2 py-1.5 -mx-2 -my-1.5 text-left ring-1 ring-inset ring-transparent transition-colors hover:bg-muted/50 hover:ring-border/60 focus-visible:outline-none focus-visible:ring-ring/60"
        >
          {body}
          <Pencil className="absolute right-1.5 top-1.5 h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[380px] p-3 space-y-2">
        <p className="text-[12px] font-semibold">{label}</p>
        <Textarea
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              save();
            }
          }}
          rows={5}
          className="text-[13px] leading-relaxed"
        />
        <div className="flex items-center gap-2">
          <span className={`text-[11px] tabular-nums ${over ? "text-amber-600 dark:text-amber-300" : "text-muted-foreground"}`}>
            {draft.length}
            {softLimit != null && ` / ${softLimit}`}
            {over && " · a bit long"}
          </span>
          <span className="ml-auto text-[11px] text-muted-foreground">Ctrl+Enter to save</span>
          <Button size="sm" variant="ghost" className="h-7" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button size="sm" className="h-7 bg-emerald-600 hover:bg-emerald-500 text-white" onClick={save}>
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
