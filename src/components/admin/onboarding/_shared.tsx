"use client";

// Shared primitives for the onboarding builder tabs. Keeping these in one place
// so the Services and Forms tabs stay visually identical (same pills, same icon
// buttons, same run/refresh plumbing) — the whole point of a builder is that it
// feels like one tool, not two.

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";

export const fieldCls =
  "w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm outline-none transition-colors focus:border-primary/50 focus:ring-2 focus:ring-primary/25";

type ActionResult = { ok: boolean; error?: string };

// One shared run() that fires a server action, refreshes on success, and
// surfaces the error otherwise. Every mutation on both tabs goes through this.
export function useBuilderRun() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const run = (fn: () => Promise<ActionResult>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) router.refresh();
      else alert(res.error || "Something went wrong");
    });
  return { isPending, run };
}

// Move `id` one slot in `ids` by `dir`; returns the new order (or null on no-op).
export function moved(ids: string[], id: string, dir: -1 | 1): string[] | null {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

// ── Pills ───────────────────────────────────────────────────────────────────

export type PillTone = "neutral" | "primary" | "emerald" | "amber" | "mono";

const PILL_TONE: Record<PillTone, string> = {
  neutral: "bg-muted/70 text-muted-foreground ring-1 ring-inset ring-border/60",
  primary: "bg-primary/12 text-primary ring-1 ring-inset ring-primary/25",
  emerald: "bg-emerald-500/12 text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-400",
  amber: "bg-amber-500/12 text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400",
  mono: "font-mono text-[10px] text-muted-foreground/70",
};

export function Pill({
  tone = "neutral",
  className,
  children,
  ...rest
}: { tone?: PillTone } & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium leading-none tabular-nums",
        tone !== "mono" && "ring-1 ring-inset",
        PILL_TONE[tone],
        className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
}

// A pill that behaves as a button (used for the clickable "N forms" affordance).
export function PillButton({
  tone = "neutral",
  className,
  children,
  ...rest
}: { tone?: PillTone } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium leading-none tabular-nums transition-all hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50",
        PILL_TONE[tone],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ── Icon button with tooltip ─────────────────────────────────────────────────

export function IconButton({
  label,
  tone = "default",
  className,
  children,
  ...rest
}: {
  label: string;
  tone?: "default" | "danger";
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn(
            "grid size-8 place-items-center rounded-md text-muted-foreground transition-colors",
            "hover:bg-muted/70 hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
            "disabled:pointer-events-none disabled:opacity-40",
            tone === "danger" && "hover:bg-destructive/10 hover:text-destructive",
            className,
          )}
          {...rest}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

// ── Form field label wrapper ─────────────────────────────────────────────────

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-foreground/80">{label}</span>
        {hint && <span className="text-[10.5px] text-muted-foreground">{hint}</span>}
      </label>
      {children}
    </div>
  );
}

// ── Add/remove list-of-strings editor (select options + grant-access steps) ──

export function StringList({
  values,
  onChange,
  placeholder,
}: {
  values: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
}) {
  return (
    <div className="space-y-1.5">
      {values.map((v, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <span className="grid size-5 shrink-0 place-items-center rounded bg-muted/60 text-[10px] font-medium text-muted-foreground tabular-nums">
            {i + 1}
          </span>
          <Input
            value={v}
            placeholder={placeholder}
            onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))}
          />
          <button
            type="button"
            aria-label="Remove"
            className="grid size-7 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => onChange([...values, ""])}>
        <Plus className="mr-1 h-3.5 w-3.5" /> Add
      </Button>
    </div>
  );
}
