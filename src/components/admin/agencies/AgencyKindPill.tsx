import { cn } from "@/lib/utils";
import type { AgencyKind } from "@/lib/agencies/constants";

export function AgencyKindPill({ kind, className }: { kind: AgencyKind; className?: string }) {
  const whiteLabel = kind === "WHITE_LABEL";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        whiteLabel
          ? "bg-violet-500/12 text-violet-600 ring-violet-500/25 dark:text-violet-300"
          : "bg-primary/12 text-primary ring-primary/25",
        className,
      )}
    >
      {whiteLabel ? "White label" : "Our agency"}
    </span>
  );
}
