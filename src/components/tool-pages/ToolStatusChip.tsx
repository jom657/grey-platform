import { cn } from "@/lib/utils";
import type { ToolStatus } from "@/lib/tool-pages/types";

const LABEL: Record<ToolStatus, string> = { on: "On", off: "Off", setup: "Setup", problem: "Problem" };
const TONE: Record<ToolStatus, string> = {
  on: "border-primary/30 bg-primary/10 text-primary",
  off: "border-border bg-muted text-muted-foreground",
  setup: "border-border bg-accent text-accent-foreground",
  problem: "border-destructive/30 bg-destructive/10 text-destructive",
};

export function ToolStatusChip({ status, problem }: { status: ToolStatus; problem?: string | null }) {
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", TONE[status])}>
        {LABEL[status]}
      </span>
      {problem ? <span className="text-xs text-muted-foreground">{problem}</span> : null}
    </span>
  );
}
