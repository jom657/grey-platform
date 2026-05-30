import { cn } from "@/lib/utils";

export const CATEGORY_LABEL: Record<string, string> = {
  FEATURE: "Feature request",
  BUG: "Bug",
  CONTENT: "Content change",
  SEO_CONCERN: "SEO concern",
  OTHER: "Other",
};

const CATEGORY_CLASS: Record<string, string> = {
  FEATURE: "bg-primary/12 text-primary ring-primary/25",
  BUG: "bg-rose-500/12 text-rose-500 ring-rose-500/25",
  CONTENT: "bg-accent/12 text-accent ring-accent/25",
  SEO_CONCERN: "bg-amber-500/12 text-amber-500 ring-amber-500/25",
  OTHER: "bg-muted text-muted-foreground ring-border",
};

export function CategoryBadge({ category }: { category: string | null }) {
  if (!category) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        CATEGORY_CLASS[category] ?? CATEGORY_CLASS.OTHER,
      )}
    >
      {CATEGORY_LABEL[category] ?? category}
    </span>
  );
}

export function UrgencyPill({ priority }: { priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT" }) {
  const map = {
    LOW:    { label: "Low",    cls: "bg-muted text-muted-foreground ring-border" },
    MEDIUM: { label: "Medium", cls: "bg-amber-500/12 text-amber-500 ring-amber-500/25" },
    HIGH:   { label: "High",   cls: "bg-rose-500/12 text-rose-500 ring-rose-500/25" },
    URGENT: { label: "Urgent", cls: "bg-rose-500/20 text-rose-500 ring-rose-500/40" },
  } as const;
  const v = map[priority];
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", v.cls)}>
      {v.label}
    </span>
  );
}

export function StatusPill({ columnName }: { columnName: string }) {
  const colorMap: Record<string, string> = {
    "New":         "bg-primary/12 text-primary ring-primary/25",
    "In Review":   "bg-amber-500/12 text-amber-500 ring-amber-500/25",
    "In Progress": "bg-sky-500/12 text-sky-500 ring-sky-500/25",
    "Done":        "bg-emerald-500/12 text-emerald-500 ring-emerald-500/25",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        colorMap[columnName] ?? "bg-muted text-muted-foreground ring-border",
      )}
    >
      <span className="mr-1 h-1.5 w-1.5 rounded-full bg-current" />
      {columnName}
    </span>
  );
}
