"use client";

import { HelpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useClientTour } from "@/stores/use-client-tour";

/** Always-available "replay the tour" entry for CLIENT users. */
export function TourHelpButton() {
  const start = useClientTour((s) => s.start);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Take the tour"
          onClick={() => start()}
        >
          <HelpCircle />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        Take the tour
      </TooltipContent>
    </Tooltip>
  );
}
