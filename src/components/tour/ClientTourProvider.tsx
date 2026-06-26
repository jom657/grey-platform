"use client";

import { useEffect } from "react";
import { useClientTour } from "@/stores/use-client-tour";
import { getClientTourState } from "@/actions/client-tour";
import { ClientTour } from "./ClientTour";

/** Mounted once in the dashboard layout for CLIENT users. Survives client-side
 *  navigation (never unmounts), seeds the primary project, and auto-starts the
 *  tour for brand-new clients. Renders the spotlight renderer. */
export function ClientTourProvider() {
  const setPrimaryProject = useClientTour((s) => s.setPrimaryProject);
  const start = useClientTour((s) => s.start);

  useEffect(() => {
    let cancelled = false;
    void getClientTourState().then((s) => {
      if (cancelled) return;
      setPrimaryProject(s.primaryProjectId);
      if (s.shouldAutoStart) {
        // Settle delay so the dashboard has painted before the spotlight.
        window.setTimeout(() => {
          if (!cancelled) start();
        }, 900);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [setPrimaryProject, start]);

  return <ClientTour />;
}
