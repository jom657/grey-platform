import { Users, LineChart } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface ProjectLinkChipsProps {
  clientCount: number;
  clientNames?: (string | null)[];
  hasAnalytics: boolean;
  analyticsBusinessName?: string | null;
}

const CHIP_BASE =
  "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium leading-[1.4] ring-1 ring-inset whitespace-nowrap";

export function ProjectLinkChips({
  clientCount,
  clientNames,
  hasAnalytics,
  analyticsBusinessName,
}: ProjectLinkChipsProps) {
  if (clientCount === 0 && !hasAnalytics) return null;

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex items-center gap-1">
        {clientCount > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={`${CHIP_BASE} bg-primary/12 text-primary ring-primary/25 cursor-help`}
              >
                <Users className="h-3 w-3" />
                Client{clientCount === 1 ? "" : "s"}: {clientCount}
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" className="text-xs">
              {clientNames && clientNames.length > 0
                ? clientNames.map((n) => n ?? "Unknown").join(", ")
                : `${clientCount} client user${clientCount === 1 ? "" : "s"} linked`}
            </TooltipContent>
          </Tooltip>
        )}
        {hasAnalytics && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={`${CHIP_BASE} bg-accent/12 text-accent ring-accent/25 cursor-help`}
              >
                <LineChart className="h-3 w-3" />
                Analytics
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" className="text-xs">
              {analyticsBusinessName
                ? `Linked to ${analyticsBusinessName}`
                : "Magnet analytics client linked"}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </TooltipProvider>
  );
}
