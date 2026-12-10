import { BarChart3, Bot, FolderKanban, Settings, Users } from "lucide-react";
import { PORTAL_TOOL_PAGES } from "./portal-tool-pages";

export type PortalNavItem = {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
};

export type PortalNav = {
  main: PortalNavItem[];
  tools: PortalNavItem[];
  settings: PortalNavItem;
  allAgencies: boolean;
};

/**
 * What the nav is built from. Plain data only, so a Server Component can pass it to the client
 * sidebar (icons are components and can't cross that line; the sidebar builds the nav itself).
 * `toolPages` is for tests.
 */
export type PortalNavOptions = {
  features: string[];
  viewer: "agency" | "team";
  tasks: boolean;
  /** At least one AI agent is on for this agency (enabledAgents is not empty). */
  agents: boolean;
  toolPages?: typeof PORTAL_TOOL_PAGES;
};

/** One nav for agency users and our team; the team additionally gets an All agencies entry. */
export function portalNav(opts: PortalNavOptions): PortalNav {
  const pages = opts.toolPages ?? PORTAL_TOOL_PAGES;
  return {
    main: [
      { title: "Clients", href: "/portal", icon: Users },
      ...(opts.tasks ? [{ title: "Projects", href: "/portal/projects", icon: FolderKanban }] : []),
      { title: "Analytics", href: "/portal/analytics", icon: BarChart3 },
      ...(opts.agents ? [{ title: "AI agents", href: "/portal/agents", icon: Bot }] : []),
    ],
    tools: pages
      .filter((p) => opts.features.includes(p.feature))
      .map(({ title, href, icon }) => ({ title, href, icon })),
    settings: { title: "Settings", href: "/portal/settings", icon: Settings },
    allAgencies: opts.viewer === "team",
  };
}

/** Active by path. Client pages and Add from Google belong to Clients. */
export function isPortalNavActive(href: string, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (href === "/portal") {
    return path === "/portal" || path.startsWith("/portal/clients") || path.startsWith("/portal/add-clients");
  }
  // The all-tasks list sits under Projects in the nav.
  if (href === "/portal/projects" && (path === "/portal/tasks" || path.startsWith("/portal/tasks/"))) return true;
  return path === href || path.startsWith(`${href}/`);
}
