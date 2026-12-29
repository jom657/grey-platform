import { cn } from "@/lib/utils";
import type { ToolStatus } from "@/lib/tool-pages/types";

export const STATUS_LABEL: Record<ToolStatus, string> = { on: "On", off: "Off", setup: "Needs setup", problem: "Problem" };
/** The one colour per status, shared by the chip, the filter and the bar above the table. */
export const STATUS_DOT: Record<ToolStatus, string> = {
  on: "bg-good",
  off: "bg-muted-foreground/50",
  setup: "bg-warn",
  problem: "bg-bad",
};
const TONE: Record<ToolStatus, string> = {
  on: "bg-[var(--good-soft)]",
  off: "bg-muted",
  setup: "bg-[var(--warn-soft)]",
  problem: "bg-[var(--bad-soft)]",
};

export function ToolStatusChip({ status, problem }: { status: ToolStatus; problem?: string | null }) {
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium text-foreground", TONE[status])}>
        <span aria-hidden className={cn("size-1.5 rounded-full", STATUS_DOT[status])} />
        {STATUS_LABEL[status]}
      </span>
      {problem ? <span className="text-xs text-muted-foreground">{problem}</span> : null}
    </span>
  );
}
