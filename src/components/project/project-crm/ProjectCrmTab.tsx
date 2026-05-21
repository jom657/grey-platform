"use client";

// Project CRM tab — one tab in the project page that hosts a sub-nav
// of Messages and Calendar. Only mounted when the project is linked to
// a HighLevel sub-account (gated upstream in ProjectPageTabs).
//
// We keep the sub-tab state local because both panels are self-contained
// fetch-on-mount components and the user rarely toggles between them
// mid-task. No URL state for now — adding ?sub= later is trivial.

import { useState } from "react";
import { Calendar as CalendarIcon, MessageSquare, Plug } from "lucide-react";
import { cn } from "@/lib/utils";
import { ProjectMessagesPanel } from "./ProjectMessagesPanel";
import { ProjectCalendarPanel } from "./ProjectCalendarPanel";

type SubTab = "messages" | "calendar";

export function ProjectCrmTab({
  projectId,
  locationId,
  locationName,
}: {
  projectId: string;
  locationId: string;
  locationName: string | null;
  /** Reserved for future per-action gating (e.g. who can send messages).
   *  Currently unused — every project member can read + send. */
  canManage: boolean;
}) {
  const [sub, setSub] = useState<SubTab>("messages");

  return (
    <div className="flex h-full flex-col">
      {/* Sub-tab strip — sits inside the main tab content area so it
          reads as a secondary navigation, not a peer of the project's
          top-level tabs. */}
      <div className="border-b px-3 py-2 md:px-6 flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-1">
          {(
            [
              { id: "messages", label: "Messages", Icon: MessageSquare },
              { id: "calendar", label: "Calendar", Icon: CalendarIcon },
            ] as const
          ).map(({ id, label, Icon }) => {
            const isActive = sub === id;
            return (
              <button
                key={id}
                onClick={() => setSub(id)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[13px] font-medium whitespace-nowrap transition-all",
                  isActive
                    ? "bg-primary/12 text-primary ring-1 ring-inset ring-primary/25"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                )}
              >
                <Icon
                  className={cn(
                    "h-3.5 w-3.5",
                    isActive ? "text-primary" : "text-muted-foreground"
                  )}
                />
                {label}
              </button>
            );
          })}
        </div>

        {/* Tiny linkage hint on the right so admins can confirm which
            sub-account they're looking at without leaving the tab. */}
        <div className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Plug className="h-3 w-3" />
          <span className="font-medium text-foreground/80 truncate max-w-[180px]">
            {locationName ?? "Linked sub-account"}
          </span>
          <span className="font-mono text-[10.5px]">
            {locationId.slice(0, 6)}…
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0">
        {sub === "messages" && (
          <ProjectMessagesPanel projectId={projectId} />
        )}
        {sub === "calendar" && (
          <ProjectCalendarPanel projectId={projectId} />
        )}
      </div>
    </div>
  );
}
