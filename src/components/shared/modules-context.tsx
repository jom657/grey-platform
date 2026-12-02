"use client";

import { createContext, useContext } from "react";
import { isPathHidden } from "@/lib/platform/modules";

// The dashboard layout (server) reads PLATFORM_ENABLED_MODULES and hands the
// enabled keys down; client components can't read the env themselves.
const ModulesContext = createContext<string[]>([]);

export function ModulesProvider({ enabled, children }: { enabled: string[]; children: React.ReactNode }) {
  return <ModulesContext.Provider value={enabled}>{children}</ModulesContext.Provider>;
}

/** True when a link to this path should be hidden. */
export function useIsHidden(): (href: string) => boolean {
  const enabled = useContext(ModulesContext);
  return (href) => isPathHidden(href, enabled);
}
