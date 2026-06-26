"use client";

import { Compass } from "lucide-react";
import { useClientTour } from "@/stores/use-client-tour";

/** Prominent "Take a tour" badge for the client home header. The always-on,
 *  discoverable entry point into the guided tour (the sidebar Help icon is the
 *  quieter global fallback). */
export function TourLaunchBadge() {
  const start = useClientTour((s) => s.start);
  return (
    <button
      onClick={() => start()}
      className="group inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1.5 text-[12.5px] font-medium text-primary transition hover:border-primary/50 hover:bg-primary/15"
    >
      <Compass className="h-3.5 w-3.5 transition group-hover:rotate-12" />
      Take a tour
    </button>
  );
}
