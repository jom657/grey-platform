"use client";

import { BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * The user guide (public/guide, served at /guide). Anyone with the link can open it, but only the
 * team gets a link to it: the team sidebar footer shows this button, the portal shows a row for a
 * team viewer only. Agencies, clients and the landing page never link it.
 */
export const GUIDE_HREF = "/guide";

export function GuideHelpButton() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" asChild>
          <a href={GUIDE_HREF} target="_blank" rel="noopener" aria-label="Help guide">
            <BookOpen />
          </a>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        Help guide
      </TooltipContent>
    </Tooltip>
  );
}
