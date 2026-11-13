import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The header row for each card on the agency page. */
export function SectionHeader({
  icon: Icon,
  title,
  subtitle,
  iconClass = "bg-primary/12 text-primary ring-primary/20",
  action,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  iconClass?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/50 px-5 py-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset", iconClass)}>
          <Icon className="h-[17px] w-[17px]" />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}
