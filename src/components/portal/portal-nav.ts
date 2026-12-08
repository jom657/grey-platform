import { BarChart3, FolderKanban, Settings, UserCog, Users } from "lucide-react";

export type PortalNavItem = {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
};

export function portalNav(opts?: { tasks?: boolean; team?: { canManage: boolean } }): PortalNavItem[] {
  return [
    { title: "Clients", href: "/portal", icon: Users },
    ...(opts?.tasks ? [{ title: "Projects", href: "/portal/projects", icon: FolderKanban }] : []),
    { title: "Analytics", href: "/portal/analytics", icon: BarChart3 },
    // Our team, working in this agency: its connected accounts and settings.
    ...(opts?.team?.canManage
      ? [
          { title: "Accounts", href: "/portal/accounts", icon: UserCog },
          { title: "Settings", href: "/portal/settings", icon: Settings },
        ]
      : []),
  ];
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
