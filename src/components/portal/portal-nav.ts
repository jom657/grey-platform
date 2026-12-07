import { BarChart3, ListChecks, Users } from "lucide-react";

export type PortalNavItem = {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
};

export function portalNav(opts?: { tasks?: boolean }): PortalNavItem[] {
  return [
    { title: "Clients", href: "/portal", icon: Users },
    ...(opts?.tasks ? [{ title: "Tasks", href: "/portal/tasks", icon: ListChecks }] : []),
    { title: "Analytics", href: "/portal/analytics", icon: BarChart3 },
  ];
}

/** Active by path. Client pages and Add from Google belong to Clients. */
export function isPortalNavActive(href: string, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (href === "/portal") {
    return path === "/portal" || path.startsWith("/portal/clients") || path.startsWith("/portal/add-clients");
  }
  return path === href || path.startsWith(`${href}/`);
}
